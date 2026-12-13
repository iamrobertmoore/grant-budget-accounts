import { describe, expect, it } from "vitest";

import { ada, duration, money, moneyOf, oneOf, short, tickerOf, toLovelace, toUnits } from "./format";

describe("format", () => {
  it("reads ADA amounts exactly, and refuses anything else", () => {
    expect(toLovelace("15")).toBe(15_000_000n);
    expect(toLovelace("2.9")).toBe(2_900_000n);
    expect(toLovelace("1,000.000001")).toBe(1_000_000_001n);
    expect(() => toLovelace("1e6")).toThrow();
    expect(() => toLovelace("-3")).toThrow();
    expect(() => toLovelace("0.0000001")).toThrow();
  });

  it("writes lovelace as ADA", () => {
    expect(ada(15_000_000n)).toBe("15 ADA");
    expect(ada(2_900_000n)).toBe("2.9 ADA");
    expect(ada(1_234_567_890n)).toBe("1,234.56 ADA");
    // A non-zero amount never reads as zero.
    expect(ada(1n)).toBe("0.000001 ADA");
    expect(ada(1_000_010n)).toBe("1.00001 ADA");
    expect(ada(0n)).toBe("0 ADA");
  });

  it("names periods and shortens hashes", () => {
    expect(duration(604_800_000)).toBe("7 days");
    expect(duration(24 * 3_600_000)).toBe("24 hours");
    expect(duration(3_600_000)).toBe("1 hour");
    expect(duration(60_000)).toBe("1 minute");
    expect(duration(1_000)).toBe("1 second");
    expect(duration(300_000)).toBe("5 minutes");
    expect(short("a".repeat(64), 4, 4)).toBe("aaaa…aaaa");
  });

  const tusd = { ticker: "tUSD", decimals: 6 };

  it("writes a stablecoin grant's amounts in its unit, never as ADA", () => {
    expect(money(25_000_000n, tusd)).toBe("25.00 tUSD");
    expect(money(1_234_567_890n, tusd)).toBe("1,234.56 tUSD");
    expect(money(500_000n, tusd)).toBe("0.50 tUSD");
    expect(money(0n, tusd)).toBe("0.00 tUSD");
    expect(money(1n, tusd)).toBe("0.000001 tUSD");
    expect(money(5n, { ticker: "X", decimals: 1 })).toBe("0.5 X");
    expect(money(-3_000_000n, tusd)).toBe("−3.00 tUSD");
    expect(money(25_000_000n, tusd)).not.toContain("ADA");
    expect(moneyOf(tusd)(150_000_000n)).toBe("150.00 tUSD");
    expect(money(7n, { ticker: "PTS", decimals: 0 })).toBe("7 PTS");
  });

  it("writes an ADA grant's amounts exactly as before", () => {
    expect(money(15_000_000n, null)).toBe("15 ADA");
    expect(moneyOf(undefined)(2_900_000n)).toBe("2.9 ADA");
    expect(tickerOf(null)).toBe("ADA");
    expect(tickerOf(tusd)).toBe("tUSD");
    expect(oneOf(null)).toBe(1_000_000n);
    expect(oneOf({ ticker: "X", decimals: 2 })).toBe(100n);
  });

  it("reads amounts typed in the grant's unit", () => {
    expect(toUnits("25", tusd)).toBe(25_000_000n);
    expect(toUnits("1,000.5", tusd)).toBe(1_000_500_000n);
    expect(toUnits("15", null)).toBe(15_000_000n);
    expect(() => toUnits("0.0000001", tusd)).toThrow(/tUSD/);
    expect(() => toUnits("1.5", { ticker: "PTS", decimals: 0 })).toThrow();
    expect(toUnits("12", { ticker: "PTS", decimals: 0 })).toBe(12n);
  });
});
