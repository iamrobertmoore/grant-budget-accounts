import { type IFetcher, type ISubmitter, KoiosProvider } from "@meshsdk/core";

// Chain plumbing shared by the grant code, with no Node-only dependencies, so
// it is safe in a browser bundle as well as a backend.

/**
 * Where the grant code reads the chain and sends transactions. Every Mesh
 * provider (BlockfrostProvider, YaciProvider, KoiosProvider) is both. Give a
 * MeshWallet the same provider object: its UTxO reads are cached for 10 s, and
 * a submit clears that cache.
 */
export type ChainProvider = IFetcher & ISubmitter;

/**
 * Shape of the CIP-57 blueprint produced by the on-chain `aiken build`. Only
 * the fields this library reads are named; the index signatures tolerate the
 * many other fields a real plutus.json carries (preamble, redeemer, datum, ...).
 * The build inlines it into ./blueprint.generated.ts (see
 * scripts/bundle-blueprint.mjs).
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/**
 * How long a Settings propose transaction stays valid. It must outlast block
 * production (about 20 s on public networks) plus submission; apply waits for
 * it to end.
 */
export const PROPOSE_TTL_MS = 180_000;

/**
 * The chain's "now": the latest block's time (POSIX ms). Validity ranges built
 * from it never start ahead of the slot the node checks them against, as the
 * local clock can while the next block is pending.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  if (fetcher instanceof KoiosProvider) {
    // Koios serves the tip at /tip, not Blockfrost's /blocks/latest.
    const [tip] = await fetcher.get("tip");
    return Number(tip.block_time) * 1000;
  }
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}
