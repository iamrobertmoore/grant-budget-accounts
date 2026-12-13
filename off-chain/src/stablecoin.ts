import {
  type BuiltTx,
  mint,
  type NativeScript,
  type NetworkInput,
  output,
  resolveNativeScriptHash,
  TxBuilder,
  type TxWallet,
} from "@meshsdk/core";

import type { Budget } from "./budget.js";
import type { ChainProvider } from "./chain.js";
import { keyHashOf } from "./keys.js";

// tUSD, a test stablecoin for devnet and preprod: 6 decimals, minted under a
// native script that only one key (the funder's) can sign. It is a test
// token with no value, here so a grant can be counted in a stablecoin.

/** "tUSD" as an asset name (hex). */
export const TUSD_NAME = "74555344";
export const TUSD_TICKER = "tUSD";
export const TUSD_DECIMALS = 6;

/** One whole tUSD in base units. */
export const TUSD = 1_000_000n;

/** The minting policy: the key `keyHash` must sign. */
export function tusdPolicy(keyHash: string): NativeScript {
  return { type: "sig", keyHash };
}

/** tUSD minted by `keyHash`, as a grant budget. */
export function tusdBudget(keyHash: string): Budget {
  return {
    policyId: resolveNativeScriptHash(tusdPolicy(keyHash)),
    assetName: TUSD_NAME,
    ticker: TUSD_TICKER,
    decimals: TUSD_DECIMALS,
  };
}

/** Lovelace sent along with minted tUSD, above the output's minimum. */
const MINT_LOVELACE = 2_000_000n;

/**
 * Build a mint of `quantity` base units of tUSD, signed by `wallet` (whose
 * payment key owns the policy), sent to `to` (default: the wallet itself).
 */
export async function mintTusd(input: {
  provider: ChainProvider;
  network: NetworkInput;
  wallet: TxWallet;
  quantity: bigint;
  to?: string;
}): Promise<{ built: BuiltTx; budget: Budget }> {
  if (input.quantity <= 0n) throw new Error("Mint a positive amount of tUSD");
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { changeAddress } = await builder.readPayer(input.wallet);
  const keyHash = keyHashOf(changeAddress);
  const budget = tusdBudget(keyHash);
  const built = await builder.build(
    [
      mint.native({ script: tusdPolicy(keyHash), assets: { [TUSD_NAME]: input.quantity } }),
      output({
        address: input.to ?? changeAddress,
        value: { lovelace: MINT_LOVELACE, [budget.policyId + TUSD_NAME]: input.quantity },
      }),
    ],
    { payer: input.wallet },
  );
  return { built, budget };
}
