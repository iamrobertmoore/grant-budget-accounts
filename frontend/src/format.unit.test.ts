import { describe, expect, it } from "vitest";

import { ADA, ada, day, duration, short, toLovelace } from "./format";

// Edges of the display helpers: an amount must never read as more than the
// account holds, and what a person types must become exactly that many lovelace.

describe("ada", () => {
  it("writes whole amounts without a fraction", () => {
    expect(ada(0n)).toBe("0 ADA");
    expect(ada(ADA)).toBe("1 ADA");
    expect(ada(1_000_000_000_000n)).toBe("1,000,000 ADA");
  });

  it("cuts the fraction to two places and never rounds up", () => {
    expect(ada(2_999_999n)).toBe("2.99 ADA");
    expect(ada(170_000n)).toBe("0.17 ADA");
    expect(ada(500_000n)).toBe("0.5 ADA");
  });

  it("takes a plain number as well as a bigint", () => {
    expect(ada(2_500_000)).toBe(ada(2_500_000n));
  });

  it("marks a negative amount with a minus sign", () => {
    expect(ada(-15_000_000n)).toBe("−15 ADA");
    expect(ada(-2_900_000n)).toBe("−2.9 ADA");
  });
});

describe("toLovelace", () => {
  it("reads whole and fractional ADA exactly", () => {
    expect(toLovelace("0")).toBe(0n);
    expect(toLovelace("1.5")).toBe(1_500_000n);
    expect(toLovelace("0.000001")).toBe(1n);
    expect(toLovelace("  25  ")).toBe(25_000_000n);
  });

  it("reads amounts past 2^53 lovelace without losing any", () => {
    expect(toLovelace("45000000000.000001")).toBe(45_000_000_000_000_001n);
  });

  it("refuses half-written and foreign forms", () => {
    for (const bad of ["", " ", "1.", ".5", "1.2.3", "abc", "1 000", "+5", "0x10", "Infinity", "NaN"]) {
      expect(() => toLovelace(bad), bad).toThrow(/is not an ADA amount/);
    }
  });

  it("round-trips with ada for amounts of two decimals or fewer", () => {
    for (const s of ["1", "2.5", "0.17", "1234.56"]) {
      expect(ada(toLovelace(s))).toBe(`${Number(s).toLocaleString("en-GB")} ADA`);
    }
  });
});

describe("duration", () => {
  it("speaks in days only for whole days of two or more", () => {
    expect(duration(72 * 3_600_000)).toBe("3 days");
    expect(duration(48 * 3_600_000)).toBe("2 days");
    expect(duration(49 * 3_600_000)).toBe("49 hours");
    expect(duration(36 * 3_600_000)).toBe("36 hours");
  });

  it("gives hours to one decimal place", () => {
    expect(duration(90 * 60_000)).toBe("1.5 hours");
  });

  it("falls back to minutes, then seconds", () => {
    expect(duration(59 * 60_000)).toBe("59 minutes");
    expect(duration(59_000)).toBe("59 seconds");
    expect(duration(0)).toBe("0 seconds");
  });
});

describe("short", () => {
  it("leaves a string that is short enough alone", () => {
    const s = "a".repeat(15);
    expect(short(s)).toBe(s);
  });

  it("keeps the start and the end of a long one", () => {
    const hash = "0123456789abcdef".repeat(4);
    expect(short(hash)).toBe(`${hash.slice(0, 8)}…${hash.slice(-6)}`);
    expect(short(hash, 10, 6)).toBe(`${hash.slice(0, 10)}…${hash.slice(-6)}`);
  });
});

describe("day", () => {
  it("is empty for a missing time", () => {
    expect(day(0)).toBe("");
  });

  it("writes a date the British way", () => {
    // Midday UTC, so every time zone shows the same date.
    expect(day(Date.UTC(2026, 11, 13, 12) / 1000)).toBe("13 Dec 2026");
  });
});
