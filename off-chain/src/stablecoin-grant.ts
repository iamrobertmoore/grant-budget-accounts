import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type BuiltTx, MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { quantityOf } from "./budget.js";
import { Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, koiosReader } from "./history.js";
import { type ChainProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "./node.js";
import { launchProtocol, type ProtocolDeployment } from "./protocol.js";
import { collateralOf, excluding, markInvalid, refusalEvaluator } from "./refusal.js";
import { mintTusd, TUSD, tusdBudget } from "./stablecoin.js";

// A grant counted in a stablecoin: 5,000 tUSD (a test token with no value),
// of which 4,000 stays locked until the funder releases it. 500 tUSD a
// payment, 1,500 tUSD a week, two payees. The script runs it on chain:
//
//   1. mint tUSD if the funder holds too little (recorded in <network>-tusd.json);
//   2. open the grant, paying the fee in ADA and tUSD;
//   3. pay the contractor 400 tUSD, then 450 tUSD;
//   4. land three refused attempts as invalid transactions: 550 tUSD in one
//      payment, 50 tUSD to an address off the list, and 200 tUSD with only
//      150 tUSD released.
//
//   npx tsx src/stablecoin-grant.ts
//
// Resumable: writes ../deployments/<network>-stablecoin.json after each step.

const ADA = 1_000_000n;
const GRANT = 5_000n * TUSD;

const env = loadEnv();
if (!env.ok) {
  console.error(`Missing: ${env.missing.join(", ")} (see .env.example)`);
  process.exit(1);
}
const { wallet: funder, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const name = env.env.provider.kind === "yaci" ? "devnet" : env.env.network;
const outFile = `../deployments/${name}-stablecoin.json`;
const tusdFile = `../deployments/${name}-tusd.json`;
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
const outsider = await derived(2);

const record: Record<string, any> = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf-8")) : {};
const save = (extra: Record<string, unknown>) => {
  Object.assign(record, extra);
  mkdirSync("../deployments", { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`);
};
const budget = tusdBudget(keyHashOf(funderAddress));
const unit = budget.policyId + budget.assetName;
// The budget goes in the record too, so the home page can write refusals in tUSD.
save({ network: name, budget, teamAddress: team.address, teamKeyHash: teamKey, contractorAddress: contractor.address });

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
  // The grant plus its fee, in tUSD.
  const holds = (await provider.fetchAddressUTxOs(funderAddress)).reduce((n, u) => n + quantityOf(u.output.amount, unit), 0n);
  if (holds < GRANT + GRANT / 50n) {
    const minted = await mintTusd({ provider, network, wallet: funder, quantity: 100_000n * TUSD });
    const tx = await run("Mint 100,000 tUSD (test token)", minted.built, funderAddress);
    const tusd = existsSync(tusdFile) ? JSON.parse(readFileSync(tusdFile, "utf-8")) : {};
    const mints = [...(tusd.mints ?? []), { tx, quantity: (100_000n * TUSD).toString(), to: funderAddress }];
    writeFileSync(
      tusdFile,
      `${JSON.stringify({ network: name, note: "A test token with no value.", ...budget, unit, policy: { type: "sig", keyHash: keyHashOf(funderAddress) }, mints }, null, 2)}\n`,
    );
  }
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
    rules: {
      perPaymentCap: Number(500n * TUSD),
      periodMs: 604_800_000,
      periodCap: Number(1_500n * TUSD),
      payees: [contractor.address, team.address],
      budget,
    },
    applyDelay: name === "devnet" ? 20_000 : 30 * 60_000,
    protocol,
    // ADA that rides along with each payment as its min-ADA.
    lovelace: 20n * ADA,
    amount: GRANT,
    locked: 4_000n * TUSD,
    submit: async (built) => {
      const tx = await run(`Open (${++n}/4)`, built, funderAddress);
      // Let every replica behind the provider's CDN catch up before the next build reads it.
      if (name !== "devnet") await new Promise((r) => setTimeout(r, 20_000));
      return tx;
    },
  });
  grant = opened.grant;
  save({ mintTx: opened.mintTx, openTxs: opened.txs, fee: { lovelace: opened.fee.toString(), tusd: opened.assetFee.toString() } });
}

const pay = (amount: bigint, to = contractor.address) => grant.pay({ member: team.wallet, signers: [teamKey], payee: to, amount });
const payments: string[] = record.payments ?? [];
if (payments.length < 1) {
  payments.push(await run("Pay the contractor 400 tUSD", pay(400n * TUSD), team.address));
  save({ payments });
}

// Refused attempts, landed on chain as invalid transactions (collateral taken, grant untouched).
const refused: { attempt: string; script: string; tx: string; amount: string }[] = record.refused ?? [];
const spentCollateral = new Set<string>();
async function refuse(attempt: string, script: string, amount: bigint, to = contractor.address) {
  if (refused.some((r) => r.script === script)) return;
  // A fresh builder each time: a builder assumes its earlier transactions landed valid.
  const evaluator = refusalEvaluator(provider);
  const attacker = new Grant({ provider, network, evaluator, deployment: grant.deployment });
  const built = await attacker.pay({
    member: excluding(team.wallet, spentCollateral, () => provider.fetchAddressUTxOs(team.address)),
    signers: [teamKey],
    payee: to,
    amount,
  });
  if (!evaluator.last) throw new Error(`${attempt}: the scripts accepted it`);
  await built.sign();
  const spent = collateralOf(built.signedTx!);
  for (const c of spent) spentCollateral.add(c);
  const tx = await provider.submitTx(markInvalid(built.signedTx!));
  console.log(`Refused on chain, ${attempt}: ${tx}`);
  refused.push({ attempt, script, tx, amount: amount.toString() });
  save({ refused });
  for (let i = 0; i < 150; i++) {
    const refs = (await provider.fetchAddressUTxOs(team.address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`);
    if (refs.some((r) => r.startsWith(tx)) && !refs.some((r) => spent.includes(r))) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// 600 tUSD released, 400 tUSD spent this week.
await refuse("550 tUSD in one payment (cap 500 tUSD)", "asset_spending_limit", 550n * TUSD);
await refuse("50 tUSD to an address not on the payee list", "full_recipient_allow_list", 50n * TUSD, outsider.address);
if (payments.length < 2) {
  payments.push(await run("Pay the contractor 450 tUSD", pay(450n * TUSD), team.address));
  save({ payments });
}
// 150 tUSD left above the 4,000 tUSD floor; 850 of 1,500 tUSD spent this week.
await refuse("200 tUSD with 150 tUSD released (4,000 tUSD locked)", "tranche_floor", 200n * TUSD);

console.log(`\nWrote ${outFile}. Audit page: #/g/${record.mintTx}`);
