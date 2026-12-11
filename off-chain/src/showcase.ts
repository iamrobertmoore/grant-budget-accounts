import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type BuiltTx, MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, koiosReader } from "./history.js";
import { type ChainProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "./node.js";
import { launchProtocol, type ProtocolDeployment } from "./protocol.js";
import { collateralOf, excluding, markInvalid, refusalEvaluator } from "./refusal.js";

// The open invitation: a funded grant whose team key is published, so anyone
// can sign as the team and try to take the money. Only the rules stand in the
// way: 20 ADA a payment, 40 ADA a week, two payees. It opens with two real
// payments and the three refused attempts the attack panel makes, landed on
// chain as invalid transactions (collateral taken, grant untouched).
//
//   npx tsx src/showcase.ts
//
// Writes ../deployments/<network>-showcase.json, which the frontend reads.
// The team key is generated here, unrelated to MNEMONIC, and is public.

const ADA = 1_000_000n;

const env = loadEnv();
if (!env.ok) {
  console.error(`Missing: ${env.missing.join(", ")} (see .env.example)`);
  process.exit(1);
}
const { wallet: funder, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const name = env.env.provider.kind === "yaci" ? "devnet" : env.env.network;
const outFile = `../deployments/${name}-showcase.json`;
const funderAddress = await funder.getChangeAddress();
if (name === "devnet" && "addressTopup" in provider) {
  await provider.addressTopup(funderAddress, "2000");
  await new Promise((r) => setTimeout(r, 3000));
}

const fresh = existsSync(outFile) ? null : `5820${randomBytes(32).toString("hex")}`;
const record = fresh ? { teamSigningKey: fresh } : JSON.parse(readFileSync(outFile, "utf-8"));
const team = new MeshWallet({
  networkId: env.env.networkId,
  fetcher: provider,
  submitter: provider,
  key: { type: "cli", payment: record.teamSigningKey },
});
await team.init();
const teamAddress = await team.getChangeAddress();
const teamKey = keyHashOf(teamAddress);
const contractor = new MeshWallet({
  networkId: env.env.networkId,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: env.env.mnemonic },
  accountIndex: 3,
});
await contractor.init();
const contractorAddress = await contractor.getChangeAddress();
const outsider = new MeshWallet({
  networkId: env.env.networkId,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: env.env.mnemonic },
  accountIndex: 2,
});
await outsider.init();
const outsiderAddress = await outsider.getChangeAddress();

const save = (extra: Record<string, unknown>) => {
  Object.assign(record, extra);
  mkdirSync("../deployments", { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`);
};
save({ network: name, teamAddress, teamKeyHash: teamKey, contractorAddress });

async function run(step: string, built: BuiltTx | Promise<BuiltTx>, waitAt: string): Promise<string> {
  const tx = await built;
  await tx.sign();
  await tx.submit();
  console.log(`${step}: ${tx.txHash}`);
  await waitForTx(provider as ChainProvider, tx.txHash, waitAt, 600_000);
  return tx.txHash;
}

/** A history reader on the same backend as the provider. */
function blockfrostOrKoios() {
  const c = env.ok ? env.env.provider : null;
  if (c?.kind === "yaci") return blockfrostReader(c.url.replace(/\/+$/, ""));
  if (c?.kind === "blockfrost") return blockfrostReader(c.url, c.apiKey);
  if (c?.kind === "blockfrost-key") return blockfrostReader(`https://cardano-${name}.blockfrost.io/api/v0`, c.projectId);
  return koiosReader(name, c?.kind === "koios" ? c.token : undefined);
}

let grant: Grant;
if (record.mintTx) {
  // Resume: the grant is open; finish what is missing.
  grant = await Grant.fromChain({ provider, network }, blockfrostOrKoios(), record.mintTx);
  console.log(`Resuming grant ${record.mintTx}`);
} else {
  // Fees and collateral for whoever signs as the team.
  await run(
    "Fund the published team key",
    new TxBuilder({ network, provider }).build([output({ address: teamAddress, value: { lovelace: 60n * ADA } })], { payer: funder }),
    teamAddress,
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
  const opening: string[] = [];
  const opened = await Grant.open({
    provider,
    network,
    funder,
    team: { members: [teamKey], threshold: 1 },
    rules: { perPaymentCap: 20_000_000, periodMs: 604_800_000, periodCap: 40_000_000, payees: [contractorAddress, teamAddress] },
    applyDelay: name === "devnet" ? 20_000 : 24 * 3_600_000,
    protocol,
    lovelace: 500n * ADA,
    submit: async (built) => {
      const h = await run(`Open (${opening.length + 1}/3)`, built, funderAddress);
      opening.push(h);
      return h;
    },
  });
  grant = opened.grant;
  save({ mintTx: opened.mintTx, openTxs: opened.txs });

  const pay = (lovelace: bigint, to = contractorAddress) =>
    grant.pay({ member: team, signers: [teamKey], payee: to, lovelace });
  save({ payments: [await run("Pay the contractor 15 ADA", pay(15n * ADA), teamAddress)] });
  save({ payments: [...record.payments, await run("Pay the contractor 15 ADA", pay(15n * ADA), teamAddress)] });
}

// The three attempts the attack panel makes, on chain for good.
const refused: { attempt: string; script: string; tx: string; lovelace: string; reached?: string }[] = record.refused ?? [];
const spentCollateral = new Set<string>();
for (const [attempt, script, lovelace, to] of [
  ["25 ADA in one payment (cap 20 ADA)", "lovelace_spending_limit", 25n * ADA, contractorAddress],
  ["5 ADA to an address not on the payee list", "full_recipient_allow_list", 5n * ADA, outsiderAddress],
  ["15 ADA more this week (30 of 40 ADA spent)", "lovelace_spending_period_limit", 15n * ADA, contractorAddress],
] as const) {
  if (refused.some((r) => r.script === script)) continue;
  // A fresh builder each time: a builder assumes its earlier transactions
  // landed valid, and an invalid one spends only its collateral.
  const evaluator = refusalEvaluator(provider);
  const attacker = new Grant({ provider, network, evaluator, deployment: grant.deployment });
  const built = await attacker.pay({ member: excluding(team, spentCollateral, () => provider.fetchAddressUTxOs(teamAddress)), signers: [teamKey], payee: to, lovelace });
  if (!evaluator.last) throw new Error(`${attempt}: the scripts accepted it`);
  await built.sign();
  const spent = collateralOf(built.signedTx!);
  for (const c of spent) spentCollateral.add(c);
  const tx = await provider.submitTx(markInvalid(built.signedTx!));
  console.log(`Refused on chain, ${attempt}: ${tx}`);
  // What the attempt would have paid, and for the weekly cap the week's total
  // it would have reached (30 ADA already spent): the audit page draws both.
  refused.push({
    attempt,
    script,
    tx,
    lovelace: lovelace.toString(),
    ...(script === "lovelace_spending_period_limit" ? { reached: (30n * ADA + lovelace).toString() } : {}),
  });
  save({ refused });
  // Only the collateral moves: wait until the key's UTxOs no longer list it
  // and the collateral return is there, before the next attempt picks inputs.
  for (let i = 0; i < 150; i++) {
    const refs = (await provider.fetchAddressUTxOs(teamAddress)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`);
    if (refs.some((r) => r.startsWith(tx))) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
}
console.log(`\nWrote ${outFile}. Audit page: #/g/${record.mintTx}`);
