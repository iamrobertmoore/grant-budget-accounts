export const ADA = 1_000_000n;

/** Lovelace as ADA, trimmed: 15 ADA, 2.9 ADA, 0.17 ADA. */
export function ada(lovelace: bigint | number): string {
  const l = BigInt(lovelace);
  const neg = l < 0n;
  const v = neg ? -l : l;
  const whole = v / ADA;
  const frac = shownFraction(v % ADA, 6, 0);
  return `${neg ? "−" : ""}${whole.toLocaleString("en-GB")}${frac ? `.${frac}` : ""} ADA`;
}

/**
 * The fraction of an amount as shown: up to two digits (at least `min`), but
 * never all zeros when it is not zero, so 1 lovelace reads 0.000001 ADA.
 */
function shownFraction(rest: bigint, decimals: number, min: number): string {
  const all = rest.toString().padStart(decimals, "0");
  const two = all.slice(0, 2).padEnd(min, "0");
  if (rest > 0n && /^0*$/.test(two)) return all.replace(/0+$/, "");
  return min > 0 ? two : two.replace(/0+$/, "");
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export const short = (s: string, a = 8, b = 6) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s);

export function day(epochSeconds: number): string {
  if (!epochSeconds) return "";
  return new Date(epochSeconds * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function duration(ms: number): string {
  const h = ms / 3_600_000;
  if (h >= 48 && h % 24 === 0) return `${h / 24} days`;
  if (h >= 1) return plural(Math.round(h * 10) / 10, "hour");
  const m = ms / 60_000;
  if (m >= 1) return plural(Math.round(m), "minute");
  return plural(Math.round(ms / 1000), "second");
}

export function toLovelace(input: string): bigint {
  const t = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(t)) throw new Error(`"${input}" is not an ADA amount`);
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * ADA + BigInt(f.padEnd(6, "0"));
}

/** What a grant counts in: ADA (null or absent), or a stablecoin's ticker and decimals. */
export type Unit = { ticker: string; decimals: number } | null | undefined;

/** The unit's name: "ADA" or the stablecoin's ticker. */
export const tickerOf = (u: Unit): string => (u ? u.ticker : "ADA");

/** One whole unit in base units: 1 ADA is 1,000,000 lovelace; 1 tUSD is 10^6. */
export const oneOf = (u: Unit): bigint => (u ? 10n ** BigInt(u.decimals) : ADA);

/**
 * An amount in the grant's unit. ADA as `ada` writes it (15 ADA, 2.9 ADA);
 * a stablecoin with two decimals, as money is written: 25.00 tUSD.
 */
export function money(amount: bigint | number, u: Unit): string {
  if (!u) return ada(amount);
  const n = BigInt(amount);
  const neg = n < 0n;
  const v = neg ? -n : n;
  const one = oneOf(u);
  const whole = v / one;
  const cents = u.decimals >= 2 ? shownFraction(v % one, u.decimals, 2) : u.decimals === 1 ? (v % one).toString() : "";
  return `${neg ? "−" : ""}${whole.toLocaleString("en-GB")}${cents ? `.${cents}` : ""} ${u.ticker}`;
}

/** A formatter bound to one grant's unit. */
export const moneyOf = (u: Unit) => (amount: bigint | number) => money(amount, u);

/** Read an amount typed in the grant's unit into base units, exactly. */
export function toUnits(input: string, u: Unit): bigint {
  if (!u) return toLovelace(input);
  const t = input.trim().replace(/,/g, "");
  const frac = u.decimals > 0 ? `(\\.\\d{1,${u.decimals}})?` : "";
  if (!new RegExp(`^\\d+${frac}$`).test(t)) throw new Error(`"${input}" is not a ${u.ticker} amount`);
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * oneOf(u) + BigInt(f.padEnd(u.decimals, "0") || "0");
}
