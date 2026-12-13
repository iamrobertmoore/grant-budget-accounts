// What a grant's budget is counted in: ADA, or one named native asset (a
// stablecoin). Caps, the tranche floor, the fee and the refund all count it.
// Plain code with no Mesh behind it, so a frontend can use it as it is.

/** A grant budget in one native asset. Absent from the rules: the budget is ADA. */
export type Budget = {
  /** Policy id (hex). */
  policyId: string;
  /** Asset name (hex). */
  assetName: string;
  /** What people call it, e.g. "tUSD". */
  ticker: string;
  /** Decimal places of one whole unit, e.g. 6. */
  decimals: number;
};

/** The asset a budget counts, as validator parameters: ADA is ("", ""). */
export function budgetAsset(budget?: Budget | null): { policy: string; name: string } {
  return budget ? { policy: budget.policyId, name: budget.assetName } : { policy: "", name: "" };
}

/** The unit a budget counts, as Mesh and the indexers name it: "lovelace" for ADA. */
export function budgetUnit(budget?: Budget | null): string {
  return budget ? budget.policyId + budget.assetName : "lovelace";
}

/** How much of `unit` an amount list holds. */
export function quantityOf(amount: readonly { unit: string; quantity: string }[], unit: string): bigint {
  return amount.filter((a) => a.unit === unit).reduce((n, a) => n + BigInt(a.quantity), 0n);
}
