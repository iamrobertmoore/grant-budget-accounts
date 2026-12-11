import { describe, expect, it } from "vitest";

import { ada, duration, short, toLovelace } from "./format";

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
  });

  it("names periods and shortens hashes", () => {
    expect(duration(604_800_000)).toBe("7 days");
    expect(duration(24 * 3_600_000)).toBe("24 hours");
    expect(duration(300_000)).toBe("5 minutes");
    expect(short("a".repeat(64), 4, 4)).toBe("aaaa…aaaa");
  });
});
