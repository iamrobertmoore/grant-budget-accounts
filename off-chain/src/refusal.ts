import { deserializeTx, OfflineEvaluatorScalus, RedeemerTag, Serialization, TxCBOR } from "@meshsdk/core-cst";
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

/**
 * Mark a signed transaction "scripts expected to fail" (is_valid = false).
 * The flag sits outside the body, so the id and the signatures still hold.
 * A node accepts such a transaction only if a script really fails: then it
 * goes into a block with its collateral taken and nothing else happening,
 * a permanent, public record that the chain refused it. If every script
 * passes, the node rejects it and nothing is spent.
 */
export function markInvalid(signedCbor: string): string {
  const tx = Serialization.Transaction.fromCbor(TxCBOR(signedCbor));
  const prefix = `84${tx.body().toCbor()}${tx.witnessSet().toCbor()}`;
  const flag = signedCbor.slice(prefix.length, prefix.length + 2);
  if (!signedCbor.startsWith(prefix) || flag !== "f5") {
    throw new Error("Unexpected transaction layout: cannot mark it invalid");
  }
  return `${prefix}f4${signedCbor.slice(prefix.length + 2)}`;
}

/** The collateral inputs of a signed transaction, as "txHash#index". */
export function collateralOf(signedCbor: string): string[] {
  const tx = Serialization.Transaction.fromCbor(TxCBOR(signedCbor));
  return (tx.body().collateral()?.values() ?? []).map((i) => `${i.transactionId()}#${i.index()}`);
}

type UtxoWallet = {
  getChangeAddress(): Promise<string>;
  getUtxos(): Promise<{ input: { txHash: string; outputIndex: number } }[]>;
  signTx(tx: string, partialSign?: boolean, returnFullTx?: boolean): Promise<string>;
  getNetworkId?(): Promise<number>;
};

/**
 * A wallet that never offers the given inputs ("txHash#index"). After an
 * invalid transaction its collateral is gone, but an indexer may still list
 * it for a while; pass the collateral you have spent to keep later builds off it.
 */
export function excluding<W extends UtxoWallet>(
  wallet: W,
  spent: Set<string>,
  /** Read the UTxOs fresh (a MeshWallet caches its own for 10 s). */
  fetchUtxos?: () => Promise<{ input: { txHash: string; outputIndex: number } }[]>,
): W {
  return new Proxy(wallet, {
    get(target, prop, receiver) {
      if (prop === "getUtxos") {
        return async () =>
          (await (fetchUtxos ?? (() => target.getUtxos()))()).filter(
            (u) => !spent.has(`${u.input.txHash}#${u.input.outputIndex}`),
          );
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/**
 * Everything an evaluation error says, its cause included, as one string: a
 * refused transaction's error names the failing script's hash, so a test can
 * check which script refused it. Resolves to "" if the attempt succeeded.
 */
export async function refusalText(attempt: Promise<unknown>): Promise<string> {
  const e = await attempt.then(
    () => undefined,
    (err: unknown) => err,
  );
  if (e === undefined) return "";
  const parts: string[] = [];
  for (let x: unknown = e, depth = 0; x && depth < 4; x = (x as { cause?: unknown }).cause, depth++) {
    parts.push(String(x));
    try {
      parts.push(JSON.stringify(x, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
    } catch {
      // A circular structure: the message is enough.
    }
  }
  return parts.join("\n");
}
