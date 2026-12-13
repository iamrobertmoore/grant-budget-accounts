import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { type BuiltTx, MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, koiosReader } from "./history.js";
import { type ChainProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchProtocol, type ProtocolDeployment } from "./protocol.js";
import { collateralOf, excluding, markInvalid, refusalEvaluator } from "./refusal.js";

// A community hub's budget for one round, the way a committee would fund it:
// 300 ADA, two listed local payees (a venue and a caterer), at most 60 ADA a
// payment and 100 ADA a week. The hub lead's own address is listed too, as
// on every grant: the payee list checks each output, change included.
// The script runs the round on chain:
//
//   1. open it;
//   2. the hub pays the venue 45 ADA and the caterer 30 ADA;
//   3. the hub tries to pay 20 ADA to an address that isn't listed: the payee
//      list refuses it (landed as an invalid transaction, so it's on record);
//   4. the round ends: the funder gives notice, waits it out and closes the
//      account, and the rest comes back.
//
//   npx tsx src/hub.ts
//
// Resumable: writes ../deployments/<network>-hub.json after each step.

const ADA = 1_000_000n;

const env = loadEnv();
if (!env.ok) {
  console.error(`Missing: ${env.missing.join(", ")} (see .env.example)`);
  process.exit(1);
}
const { wallet: funder, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const name = env.env.provider.kind === "yaci" ? "devnet" : env.env.network;
const outFile = `../deployments/${name}-hub.json`;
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
const hub = await derived(20);
const hubKey = keyHashOf(hub.address);
const venue = await derived(21);
const caterer = await derived(22);
const unlisted = await derived(23);

const record: Record<string, any> = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf-8")) : {};
const save = (extra: Record<string, unknown>) => {
  Object.assign(record, extra);
  mkdirSync("../deployments", { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`);
};
save({
  network: name,
  teamAddress: hub.address,
  teamKeyHash: hubKey,
  payeeNames: { [venue.address]: "Venue", [caterer.address]: "Caterer", [hub.address]: "Hub lead" },
});

async function run(step: string, built: BuiltTx | Promise<BuiltTx>, waitAt: string): Promise<string> {
  const tx = await built;
  await tx.sign();
  await tx.submit();
  console.log(`${step}: ${tx.txHash}`);
  await waitForTx(provider as ChainProvider, tx.txHash, waitAt, 600_000);
  // A public indexer can show the tx before it shows the grant's new state.
  if (name !== "devnet") await new Promise((r) => setTimeout(r, 20_000));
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
    "Fund the hub lead's key (fees and collateral)",
    new TxBuilder({ network, provider }).build([output({ address: hub.address, value: { lovelace: 30n * ADA } })], { payer: funder }),
    hub.address,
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
    team: { members: [hubKey], threshold: 1 },
    rules: { perPaymentCap: 60_000_000, periodMs: 604_800_000, periodCap: 100_000_000, payees: [venue.address, caterer.address, hub.address] },
    applyDelay: name === "devnet" ? 20_000 : 10 * 60_000,
    protocol,
    lovelace: 300n * ADA,
    submit: async (built) => run(`Open (${++n}/4)`, built, funderAddress),
  });
  grant = opened.grant;
  save({ mintTx: opened.mintTx, openTxs: opened.txs });
}

const pay = (payee: string, lovelace: bigint) => grant.pay({ member: hub.wallet, signers: [hubKey], payee, lovelace });

if (!record.venuePayment) save({ venuePayment: await run("Pay the venue 45 ADA", pay(venue.address, 45n * ADA), hub.address) });
if (!record.catererPayment) save({ catererPayment: await run("Pay the caterer 30 ADA", pay(caterer.address, 30n * ADA), hub.address) });

if (!record.refused?.length) {
  const evaluator = refusalEvaluator(provider);
  const attacker = new Grant({ provider, network, evaluator, deployment: grant.deployment });
  const built = await attacker.pay({
    member: excluding(hub.wallet, new Set(), () => provider.fetchAddressUTxOs(hub.address)),
    signers: [hubKey],
    payee: unlisted.address,
    lovelace: 20n * ADA,
  });
  if (!evaluator.last) throw new Error("The scripts accepted a payment to an unlisted address");
  await built.sign();
  const spent = collateralOf(built.signedTx!);
  const tx = await provider.submitTx(markInvalid(built.signedTx!));
  console.log(`Refused on chain, 20 ADA to an unlisted address: ${tx}`);
  save({
    refused: [{ attempt: "20 ADA to an address not on the hub's payee list", script: "full_recipient_allow_list", tx, lovelace: (20n * ADA).toString() }],
  });
  for (let i = 0; i < 150; i++) {
    const refs = (await provider.fetchAddressUTxOs(hub.address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`);
    if (refs.some((r) => r.startsWith(tx)) && !refs.some((r) => spent.includes(r))) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

if (!record.notice) {
  const notice = await grant.giveNotice(funder);
  save({ notice: await run("The round ends: notice to close", notice.built, funderAddress), noticeApplyAfter: notice.applyAfter });
}
if (!record.noticeEnded) {
  console.log(`Waiting until ${new Date(record.noticeApplyAfter).toISOString()}`);
  await waitUntil(provider as ChainProvider, record.noticeApplyAfter + 1000, 3_600_000);
  save({ noticeEnded: await run("Notice over: the hub's key is removed", grant.applyTeam(funder), funderAddress) });
}
if (!record.closed) save({ closed: await run("Close: the rest goes back to the funder", grant.close(funder), funderAddress) });
console.log(`\nWrote ${outFile}. Audit page: #/g/${record.mintTx}`);
