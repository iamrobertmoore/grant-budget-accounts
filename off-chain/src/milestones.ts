import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { type BuiltTx, MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, koiosReader } from "./history.js";
import { type ChainProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchProtocol, type ProtocolDeployment } from "./protocol.js";
import { collateralOf, excluding, markInvalid, refusalEvaluator } from "./refusal.js";

// A grant paid by milestones: 150 ADA, of which 100 ADA stays locked until
// the funder releases it. The script runs the whole story on chain:
//
//   1. open it, with the locked tranche;
//   2. the team pays 25 ADA, everything released so far;
//   3. the team tries 28 ADA, inside both caps but 3 ADA into the locked
//      tranche: tranche_floor refuses it (landed as an invalid transaction,
//      so the refusal is on record);
//   4. the funder announces a release down to 40 ADA, waits out the delay,
//      and applies it;
//   5. the team pays 25 ADA from the newly released money.
//
//   npx tsx src/milestones.ts
//
// Resumable: writes ../deployments/<network>-milestones.json after each step.

const ADA = 1_000_000n;

const env = loadEnv();
if (!env.ok) {
  console.error(`Missing: ${env.missing.join(", ")} (see .env.example)`);
  process.exit(1);
}
const { wallet: funder, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const name = env.env.provider.kind === "yaci" ? "devnet" : env.env.network;
const outFile = `../deployments/${name}-milestones.json`;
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

const record: Record<string, any> = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf-8")) : {};
const save = (extra: Record<string, unknown>) => {
  Object.assign(record, extra);
  mkdirSync("../deployments", { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`);
};
save({ network: name, teamAddress: team.address, teamKeyHash: teamKey, contractorAddress: contractor.address });

async function run(step: string, built: BuiltTx | Promise<BuiltTx>, waitAt: string): Promise<string> {
  const tx = await built;
  await tx.sign();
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

let grant: Grant;
if (record.mintTx) {
  grant = await Grant.fromChain({ provider, network }, reader(), record.mintTx);
  console.log(`Resuming grant ${record.mintTx}`);
} else {
  await run(
    "Fund the team key (fees and collateral)",
    new TxBuilder({ network, provider }).build([output({ address: team.address, value: { lovelace: 30n * ADA } })], { payer: funder }),
    team.address,
  );
  let protocol: ProtocolDeployment;
  if (name === "devnet") {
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
    team: { members: [teamKey], threshold: 1 },
    rules: { perPaymentCap: 30_000_000, periodMs: 604_800_000, periodCap: 60_000_000, payees: [contractor.address, team.address] },
    applyDelay: name === "devnet" ? 20_000 : 30 * 60_000,
    protocol,
    lovelace: 150n * ADA,
    locked: 100n * ADA,
    submit: async (built) => {
      const tx = await run(`Open (${++n}/4)`, built, funderAddress);
      // Let every replica behind the provider's CDN catch up before the next build reads it.
      if (name !== "devnet") await new Promise((r) => setTimeout(r, 20_000));
      return tx;
    },
  });
  grant = opened.grant;
  save({ mintTx: opened.mintTx, openTxs: opened.txs });
}

const pay = (lovelace: bigint) => grant.pay({ member: team.wallet, signers: [teamKey], payee: contractor.address, lovelace });

if (!record.firstPayment) {
  save({ firstPayment: await run("Pay the contractor 25 ADA (all that is released)", pay(25n * ADA), team.address) });
}

if (!record.refused?.length) {
  const evaluator = refusalEvaluator(provider);
  const attacker = new Grant({ provider, network, evaluator, deployment: grant.deployment });
  const built = await attacker.pay({
    member: excluding(team.wallet, new Set(), () => provider.fetchAddressUTxOs(team.address)),
    signers: [teamKey],
    payee: contractor.address,
    lovelace: 28n * ADA,
  });
  if (!evaluator.last) throw new Error("The scripts accepted a payment into the locked tranche");
  await built.sign();
  const spent = collateralOf(built.signedTx!);
  const tx = await provider.submitTx(markInvalid(built.signedTx!));
  console.log(`Refused on chain, 28 ADA with 25 ADA released: ${tx}`);
  save({
    refused: [{ attempt: "28 ADA with 25 ADA released (100 ADA locked)", script: "tranche_floor", tx, lovelace: (28n * ADA).toString() }],
  });
  for (let i = 0; i < 150; i++) {
    const refs = (await provider.fetchAddressUTxOs(team.address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`);
    if (refs.some((r) => r.startsWith(tx)) && !refs.some((r) => spent.includes(r))) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const tranches = await grant.tranches();
if (tranches && tranches.locked === 100n * ADA && !tranches.pending) {
  const proposal = await grant.proposeRelease(funder, 40n * ADA);
  save({ releaseProposed: await run("Announce milestone 1: release 60 ADA", proposal.built, funderAddress), releaseAfter: proposal.applyAfter });
}
if ((await grant.tranches())?.pending) {
  console.log(`Waiting until ${new Date(record.releaseAfter).toISOString()} to apply the release`);
  await waitUntil(provider as ChainProvider, record.releaseAfter, 3_600_000);
  save({ released: await run("Apply milestone 1", grant.applyRelease(funder), funderAddress) });
}

if (!record.secondPayment) {
  save({ secondPayment: await run("Pay the contractor 25 ADA from the released tranche", pay(25n * ADA), team.address) });
}
console.log(`\nWrote ${outFile}. Audit page: #/g/${record.mintTx}`);
