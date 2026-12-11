// Small rewrites of library transaction parts before they are built.

/** Walk nested parts, replacing what `f` returns a value for. */
export function mapParts<T>(parts: T, f: (p: Record<string, unknown>) => unknown): T {
  const walk = (p: unknown): unknown => {
    if (Array.isArray(p)) return p.map(walk);
    if (p && typeof p === "object" && Object.getPrototypeOf(p) === Object.prototype) {
      const replaced = f(p as Record<string, unknown>);
      if (replaced !== undefined) return replaced;
      return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, walk(v)]));
    }
    return p;
  };
  return walk(parts) as T;
}

/**
 * Set the lovelace of the parts' output labelled `label`. The library's mint
 * and launch parts lock a 1.5 ADA minimum: a grant is funded in its mint, and
 * Settings instances get headroom for larger values.
 */
export function withLovelace<T>(parts: T, label: string, lovelace: bigint): T {
  return mapParts(parts, (p) => {
    const out = p.output as { amount?: { coin: string } } | undefined;
    if (p.kind !== "output" || p.label !== label || !out?.amount) return undefined;
    return { ...p, output: { ...out, amount: { ...out.amount, coin: lovelace.toString() } } };
  });
}
