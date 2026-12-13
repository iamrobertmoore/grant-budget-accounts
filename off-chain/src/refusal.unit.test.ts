import { describe, expect, it } from "vitest";

import { collateralOf, markInvalid, refusalText } from "./refusal.js";

// The pure helpers behind on-chain refusals: flipping a signed transaction's
// is_valid flag without touching its body or witnesses, reading its
// collateral, and turning an evaluation error into text a test can search.

// Hand-built transactions: [body, witnesses, is_valid, auxiliary data].
const body = "a3008001800200"; // { 0: [], 1: [], 2: 0 }
const txid = "11".repeat(32);
const bodyWithCollateral = `a4008001800200${"0d"}81825820${txid}03`; // ... 13: [[txid, 3]]
const witnesses = "a0";
const valid = (b = body) => `84${b}${witnesses}f5f6`;

describe("markInvalid", () => {
  it("flips is_valid from true to false and nothing else", () => {
    expect(markInvalid(valid())).toBe(`84${body}${witnesses}f4f6`);
  });

  it("keeps the body bytes, so the id and signatures still hold", () => {
    const marked = markInvalid(valid(bodyWithCollateral));
    expect(marked.startsWith(`84${bodyWithCollateral}${witnesses}`)).toBe(true);
    expect(marked.length).toBe(valid(bodyWithCollateral).length);
  });

  it("refuses a transaction already marked invalid", () => {
    expect(() => markInvalid(`84${body}${witnesses}f4f6`)).toThrow(/cannot mark it invalid/);
  });
});

describe("collateralOf", () => {
  it("lists collateral inputs as txHash#index", () => {
    expect(collateralOf(valid(bodyWithCollateral))).toEqual([`${txid}#3`]);
  });

  it("is empty when there is no collateral", () => {
    expect(collateralOf(valid())).toEqual([]);
  });
});

describe("refusalText", () => {
  it("is empty when the attempt succeeded", async () => {
    expect(await refusalText(Promise.resolve("tx"))).toBe("");
  });

  it("includes the cause, where the failing script's hash usually is", async () => {
    const e = new Error("Transaction evaluation failed", { cause: new Error("script abc123 failed: fee_rule") });
    const text = await refusalText(Promise.reject(e));
    expect(text).toContain("Transaction evaluation failed");
    expect(text).toContain("script abc123 failed: fee_rule");
  });

  it("includes structured error fields, bigints and all", async () => {
    const text = await refusalText(Promise.reject({ code: 3010, data: { budget: 14_000_000_000n, hash: "deadbeef" } }));
    expect(text).toContain("3010");
    expect(text).toContain("14000000000");
    expect(text).toContain("deadbeef");
  });

  it("survives a circular error", async () => {
    const e: Record<string, unknown> = { message: "loop" };
    e.self = e;
    await expect(refusalText(Promise.reject(e))).resolves.toContain("[object Object]");
  });

  it("follows at most four causes", async () => {
    let e: Error = new Error("cause-5");
    for (let k = 4; k >= 0; k--) e = new Error(`cause-${k}`, { cause: e });
    const text = await refusalText(Promise.reject(e));
    expect(text).toContain("cause-3");
    expect(text).not.toContain("Error: cause-4");
  });

  it("reads a plain string rejection", async () => {
    expect(await refusalText(Promise.reject("refused by tranche_floor"))).toContain("refused by tranche_floor");
  });
});
