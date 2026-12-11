import { bundledBlueprint } from "./blueprint.generated.js";
import { chainTime } from "./chain.js";
import { createWalletFromEnv, loadEnv, resolveNetwork } from "./node.js";

// Status for `just dev` / `npm start`: the bundled blueprint, whether the
// environment is ready to submit, and where it points. It degrades to guidance
// when the blueprint or the environment is missing. The blueprint is bundled
// from ../blueprint/plutus.json before this runs (the npm "pre" hooks call
// scripts/bundle-blueprint.mjs).
//
// The grant's own runs are separate scripts:
//   npx tsx src/lifecycle.ts   # one grant's whole life (just lifecycle)
//   npx tsx src/showcase.ts    # rerun the live grant's script on your wallet

async function main(): Promise<void> {
  if (bundledBlueprint === null) {
    console.log("No blueprint bundled.");
    console.log("Build the on-chain component first:  just -f ../on-chain/Justfile build");
    return;
  }

  console.log("Bundled on-chain blueprint:");
  for (const v of bundledBlueprint.validators) {
    console.log(`  ${v.title}: ${v.compiledCode.length} hex chars`);
  }
  console.log("");

  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }

  const { wallet, provider } = await createWalletFromEnv(env.env);
  await resolveNetwork(env.env, provider);
  console.log(`Network:  ${env.env.provider.kind === "yaci" ? "local devnet" : env.env.network}`);
  console.log(`Provider: ${env.env.provider.kind}`);
  console.log(`Wallet:   ${await wallet.getChangeAddress()}`);
  console.log(`Chain at: ${new Date(await chainTime(provider)).toISOString()}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
