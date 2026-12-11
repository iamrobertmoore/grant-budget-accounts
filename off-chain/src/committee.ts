import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { type BuiltTx, MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, koiosReader } from "./history.js";
import { type ChainProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchProtocol, type ProtocolDeployment } from "./protocol.js";

// A grant owned by a committee: a native 2-of-3 multisig is the funder. The
// opener's wallet pays the fees; the committee's keys approve.
//
//   1. open 40 ADA, approved by committee keys 1 and 2;
//   2. the team pays the contractor 10 ADA;
//   3. committee keys 1 and 2 give notice to close (an empty team, after the delay);
//   4. committee keys 1 and 3 close it, and everything left goes back.
//
//   npx tsx src/committee.ts
//
// Resumable: writes ../deployments/<network>-committee.json after each step.

const ADA = 1_000_000n;

const env = loadEnv();
if (!env.ok) {
  console.error(`Missing: ${env.missing.join(", ")} (see .env.example)`);
  process.exit(1);
}
const { wallet: funder, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const name = env.env.provider.kind === "yaci" ? "devnet" : env.env.network;
const outFile = `../deployments/${name}-committee.json`;
const funderAddress = await funder.getChangeAddress();
if (name === "devnet" && "addressTopup" in provider) {
  await provider.addressTopup(funderAddress, "2000");
  await new Promise((r) => setTimeout(r, 3000));
}

const derived = async (accountIndex: number) => {
  const w = new MeshWallet({
    networkId: env.env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.env.mnemonic },
    accountIndex,
  });
  await w.init();
  return { wallet: w, address: await w.getChangeAddress() };
};
const team = await derived(4);
const teamKey = keyHashOf(team.address);
const contractor = await derived(3);
const members = [await derived(5), await derived(6), await derived(7)];
const committee = { keys: members.map((m) => keyHashOf(m.address)), required: 2 };

const record: Record<string, any> = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf-8")) : {};
const save = (extra: Record<string, unknown>) => {
  Object.assign(record, extra);
  mkdirSync("../deployments", { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`);
};
save({ network: name, teamAddress: team.address, teamKeyHash: teamKey, contractorAddress: contractor.address, committee });

async function run(step: string, built: BuiltTx | Promise<BuiltTx>, waitAt: string, signers?: MeshWallet[]): Promise<string> {
  const tx = await built;
  await tx.sign(signers ? { signers } : undefined);
  await tx.submit();
  console.log(`${step}: ${tx.txHash}`);
  await waitForTx(provider as ChainProvider, tx.txHash, waitAt, 600_000);
  return tx.txHash;
}

function reader() {
  const c = env.ok ? env.env.provider : null;
  if (c?.kind === "yaci") return blockfrostReader(c.url.replace(/\/+$/, ""));
  if (c?.kind === "blockfrost") return blockfrostReader(c.url, c.apiKey);
  if (c?.kind === "blockfrost-key") return blockfrostReader(`https://cardano-${name}.blockfrost.io/api/v0`, c.projectId);
  return koiosReader(name, c?.kind === "koios" ? c.token : undefined);
}

const [one, two, three] = members.map((m) => m.wallet) as [MeshWallet, MeshWallet, MeshWallet];

let grant: Grant;
if (record.mintTx) {
  grant = await Grant.fromChain({ provider, network }, reader(), record.mintTx);
  console.log(`Resuming grant ${record.mintTx}`);
} else {
  let protocol: ProtocolDeployment;
  if (name === "devnet") {
    await run(
      "Fund the team key (fees and collateral)",
      new TxBuilder({ network, provider }).build([output({ address: team.address, value: { lovelace: 30n * ADA } })], { payer: funder }),
      team.address,
    );
    const launched = await launchProtocol({
      provider,
      network,
      wallet: funder,
      config: { feeAddress: funderAddress, flatFee: 2n * ADA, feeBps: 100, paused: false },
    });
    await run("Launch a devnet protocol", launched.built, funderAddress);
    protocol = launched.deployment;
  } else {
    protocol = JSON.parse(readFileSync("grant-protocol.json", "utf-8"));
  }
  let n = 0;
  const opened = await Grant.open({
    provider,
    network,
    funder,
    funderMultisig: committee,
    // On preprod this committee already funds the earlier grant, so its stake credential is registered.
    registerFunder: name === "devnet",
    team: { members: [teamKey], threshold: 1 },
    rules: { perPaymentCap: 20_000_000, periodMs: 604_800_000, periodCap: 30_000_000, payees: [contractor.address, team.address] },
    applyDelay: name === "devnet" ? 20_000 : 10 * 60_000,
    protocol,
    lovelace: 40n * ADA,
    submit: async (built) => {
      // The opener pays; committee keys 1 and 2 approve.
      const tx = await run(`Open (${++n}/4)`, built, funderAddress, [funder, one, two]);
      if (name !== "devnet") await new Promise((r) => setTimeout(r, 20_000));
      return tx;
    },
  });
  grant = opened.grant;
  save({ mintTx: opened.mintTx, openTxs: opened.txs });
}

if (!record.payment) {
  save({
    payment: await run(
      "Pay the contractor 10 ADA",
      grant.pay({ member: team.wallet, signers: [teamKey], payee: contractor.address, lovelace: 10n * ADA }),
      team.address,
    ),
  });
}

if (!record.notice) {
  const notice = await grant.giveNotice(funder);
  save({ notice: await run("Give notice to close, approved by committee keys 1 and 2", notice.built, funderAddress, [funder, one, two]), noticeApplyAfter: notice.applyAfter });
}
if (!record.noticeEnded) {
  await waitUntil(provider as ChainProvider, record.noticeApplyAfter + 1000);
  save({ noticeEnded: await run("Notice over: the team is emptied (keys 2 and 3)", grant.applyTeam(funder), funderAddress, [funder, two, three]) });
}
if (!record.closed) {
  save({ closed: await run("Close, approved by committee keys 1 and 3", grant.close(funder), funderAddress, [funder, one, three]) });
}
console.log(`\nWrote ${outFile}. Audit page: #/g/${record.mintTx}`);
