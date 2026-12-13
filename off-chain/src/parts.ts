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

/**
 * Add `quantity` of `unit` (policy id + asset name) to the parts' output
 * labelled `label`: a stablecoin grant is funded with its asset in the mint.
 */
export function withAsset<T>(parts: T, label: string, unit: string, quantity: bigint): T {
  if (quantity === 0n) return parts;
  const policy = unit.slice(0, 56);
  const name = unit.slice(56);
  return mapParts(parts, (p) => {
    const out = p.output as { amount?: { coin: string; multiasset?: Record<string, Record<string, string>> } } | undefined;
    if (p.kind !== "output" || p.label !== label || !out?.amount) return undefined;
    const multiasset = { ...(out.amount.multiasset ?? {}) };
    const held = { ...(multiasset[policy] ?? {}) };
    held[name] = (BigInt(held[name] ?? "0") + quantity).toString();
    multiasset[policy] = held;
    return { ...p, output: { ...out, amount: { ...out.amount, multiasset } } };
  });
}
