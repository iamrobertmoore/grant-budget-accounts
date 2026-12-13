import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { keyHashOf } from "./keys.js";
import { createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "./node.js";
import { mintTusd, TUSD } from "./stablecoin.js";

// Mint tUSD, the project's test stablecoin, under a policy only the MNEMONIC's
// key can sign. It is a test token with no value.
//
//   npx tsx src/mint-tusd.ts                  100,000 tUSD to the funder
//   npx tsx src/mint-tusd.ts 5000 addr_test1...  5,000 tUSD to another address
//
// Records the policy and every mint in ../deployments/<network>-tusd.json,
// which the frontend reads to offer tUSD on the open page.

const env = loadEnv();
if (!env.ok) {
  console.error(`Missing: ${env.missing.join(", ")} (see .env.example)`);
  process.exit(1);
}
const [wholeArg, to] = process.argv.slice(2);
const whole = BigInt(wholeArg ?? "100000");
const { wallet, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const name = env.env.provider.kind === "yaci" ? "devnet" : env.env.network;
const outFile = `../deployments/${name}-tusd.json`;
const funder = await wallet.getChangeAddress();
if (name === "devnet" && "addressTopup" in provider) {
  await provider.addressTopup(funder, "100");
  await new Promise((r) => setTimeout(r, 3000));
}

const { built, budget } = await mintTusd({ provider, network, wallet, quantity: whole * TUSD, ...(to ? { to } : {}) });
await built.sign();
await built.submit();
console.log(`Minted ${whole.toLocaleString("en-GB")} tUSD to ${to ?? funder}: ${built.txHash}`);
await waitForTx(provider, built.txHash, to ?? funder, 600_000);

const record = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf-8")) : {};
const mints = [...(record.mints ?? []), { tx: built.txHash, quantity: (whole * TUSD).toString(), to: to ?? funder }];
mkdirSync("../deployments", { recursive: true });
writeFileSync(
  outFile,
  `${JSON.stringify({ network: name, note: "A test token with no value.", ...budget, unit: budget.policyId + budget.assetName, policy: { type: "sig", keyHash: keyHashOf(funder) }, mints }, null, 2)}\n`,
);
console.log(`Wrote ${outFile}`);
