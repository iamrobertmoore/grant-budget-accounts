import { describe, expect, it } from "vitest";

import { mapParts, withLovelace } from "./parts.js";

// mapParts and withLovelace rewrite library transaction parts before they are
// built. A slip here funds the wrong output, so each edge is pinned down.

const parts = () => ({
  kind: "group",
  items: [
    { kind: "output", label: "account", output: { address: "addr_a", amount: { coin: "1500000", assets: [{ unit: "x", quantity: "1" }] } } },
    { kind: "output", label: "settings", output: { address: "addr_s", amount: { coin: "1500000" } } },
    { kind: "mint", label: "account", output: { amount: { coin: "1" } } },
    { kind: "output", label: "account", output: { address: "addr_b" } },
  ],
});

describe("withLovelace", () => {
  it("sets the lovelace of the labelled output only", () => {
    const out = withLovelace(parts(), "settings", 3_000_000n);
    expect(out.items[1]!.output.amount!.coin).toBe("3000000");
    expect(out.items[0]!.output.amount!.coin).toBe("1500000");
  });

  it("keeps the rest of the output, its assets included", () => {
    const out = withLovelace(parts(), "account", 100_000_000n);
    expect(out.items[0]).toEqual({
      kind: "output",
      label: "account",
      output: { address: "addr_a", amount: { coin: "100000000", assets: [{ unit: "x", quantity: "1" }] } },
    });
  });

  it("leaves parts of another kind alone, even with the same label", () => {
    const out = withLovelace(parts(), "account", 100_000_000n);
    expect(out.items[2]).toEqual({ kind: "mint", label: "account", output: { amount: { coin: "1" } } });
  });

  it("leaves an output with no amount alone", () => {
    const out = withLovelace(parts(), "account", 100_000_000n);
    expect(out.items[3]).toEqual({ kind: "output", label: "account", output: { address: "addr_b" } });
  });

  it("does not change its input", () => {
    const before = parts();
    const copy = structuredClone(before);
    withLovelace(before, "account", 7n);
    expect(before).toEqual(copy);
  });

  it("changes nothing when no output has the label", () => {
    expect(withLovelace(parts(), "nothing", 7n)).toEqual(parts());
  });

  it("writes amounts beyond 2^53 exactly", () => {
    const big = 45_000_000_000_000_001n;
    expect(withLovelace(parts(), "settings", big).items[1]!.output.amount!.coin).toBe(big.toString());
  });
});

describe("mapParts", () => {
  it("walks nested objects and arrays", () => {
    const seen: string[] = [];
    mapParts({ a: [{ id: "x", b: { id: "y" } }], c: { id: "z" } }, (p) => {
      if (typeof p.id === "string") seen.push(p.id);
      return undefined;
    });
    expect(seen.sort()).toEqual(["x", "y", "z"]);
  });

  it("does not descend into a part it replaced", () => {
    const seen: string[] = [];
    const out = mapParts({ id: "outer", inner: { id: "inner" } }, (p) => {
      seen.push(String(p.id));
      return p.id === "outer" ? { id: "new" } : undefined;
    });
    expect(out).toEqual({ id: "new" });
    expect(seen).toEqual(["outer"]);
  });

  it("leaves class instances, bigints and primitives as they are", () => {
    class Script {
      constructor(readonly code: string) {}
    }
    const script = new Script("abcd");
    const out = mapParts({ script, n: 5n, s: "t", nothing: null }, () => undefined);
    expect(out.script).toBe(script);
    expect(out.n).toBe(5n);
    expect(out.s).toBe("t");
    expect(out.nothing).toBeNull();
  });

  it("can replace a part with a falsy value", () => {
    expect(mapParts([{ drop: true }, { keep: true }], (p) => (p.drop ? null : undefined))).toEqual([null, { keep: true }]);
  });
});
