export const ADA = 1_000_000n;

/** Lovelace as ADA, trimmed: 15 ADA, 2.9 ADA, 0.17 ADA. */
export function ada(lovelace: bigint | number): string {
  const l = BigInt(lovelace);
  const neg = l < 0n;
  const v = neg ? -l : l;
  const whole = v / ADA;
  const frac = (v % ADA).toString().padStart(6, "0").replace(/0+$/, "").slice(0, 2);
  return `${neg ? "−" : ""}${whole.toLocaleString("en-GB")}${frac ? `.${frac}` : ""} ADA`;
}

export const short = (s: string, a = 8, b = 6) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s);

export function day(epochSeconds: number): string {
  if (!epochSeconds) return "";
  return new Date(epochSeconds * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function duration(ms: number): string {
  const h = ms / 3_600_000;
  if (h >= 48 && h % 24 === 0) return `${h / 24} days`;
  if (h >= 1) return `${Math.round(h * 10) / 10} hours`;
  const m = ms / 60_000;
  if (m >= 1) return `${Math.round(m)} minutes`;
  return `${Math.round(ms / 1000)} seconds`;
}

export function toLovelace(input: string): bigint {
  const t = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(t)) throw new Error(`"${input}" is not an ADA amount`);
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * ADA + BigInt(f.padEnd(6, "0"));
}
