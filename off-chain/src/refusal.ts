import { deserializeTx, OfflineEvaluatorScalus, RedeemerTag } from "@meshsdk/core-cst";
import type { IEvaluator, IFetcher } from "@meshsdk/core";

// For demonstrations only: a transaction the scripts refuse is normally caught
// by local evaluation before it is signed. This evaluator lets it through
// with a fixed budget, so it can be signed and submitted and the node itself
// refuses it (phase-2 validation, before it reaches a block: no collateral is
// taken). Never use it for a transaction you mean to land.

const TAGS: Record<number, "SPEND" | "MINT" | "CERT" | "REWARD" | "VOTE" | "PROPOSE"> = {
  [RedeemerTag.Spend]: "SPEND",
  [RedeemerTag.Mint]: "MINT",
  [RedeemerTag.Cert]: "CERT",
  [RedeemerTag.Reward]: "REWARD",
  [RedeemerTag.Voting]: "VOTE",
  [RedeemerTag.Proposing]: "PROPOSE",
};

/** Budget given to each redeemer of a refused transaction (fits the tx limit for 5). */
const BUDGET = { mem: 2_500_000, steps: 1_500_000_000 };

export type Refusal = { reason: string };

/**
 * An evaluator that behaves like the default one, except that when a script
 * fails it records why (in `last`) and returns a fixed budget instead of
 * throwing.
 */
export function refusalEvaluator(fetcher: IFetcher): IEvaluator & { last: Refusal | null } {
  const base = new OfflineEvaluatorScalus(fetcher);
  const self = {
    last: null as Refusal | null,
    acceptsKnownUtxos: true,
    configure: (context: Parameters<NonNullable<IEvaluator["configure"]>>[0]) => base.configure?.(context),
    async evaluateTx(tx: string, utxos?: Parameters<IEvaluator["evaluateTx"]>[1], txs?: string[]) {
      self.last = null;
      try {
        return await base.evaluateTx(tx, utxos, txs);
      } catch (e) {
        self.last = { reason: String((e as Error).message ?? e).split("\n")[0]! };
        const redeemers = deserializeTx(tx).witnessSet().redeemers()?.values() ?? [];
        return redeemers.map((r) => ({ tag: TAGS[r.tag()]!, index: Number(r.index()), budget: BUDGET }));
      }
    },
  };
  return self;
}
