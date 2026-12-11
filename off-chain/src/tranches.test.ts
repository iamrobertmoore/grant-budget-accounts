import { mConStr0, mConStr1, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { readTranches } from "./history.js";

const enc = (d: unknown) => serializeData(d as never, "Mesh");

describe("readTranches", () => {
  it("reads what is locked, with no release announced", () => {
    const hex = enc(mConStr0([mConStr0([300_000_000]), mConStr1([]), mConStr1([])]));
    expect(readTranches(hex)).toEqual({ locked: 300_000_000n, next: null });
  });
  it("reads an announced release", () => {
    const hex = enc(mConStr0([mConStr0([300_000_000]), mConStr0([mConStr0([100_000_000])]), mConStr0([1_796_994_626_000])]));
    expect(readTranches(hex)).toEqual({ locked: 300_000_000n, next: 100_000_000n });
  });
  it("reads small amounts and everything released", () => {
    expect(readTranches(enc(mConStr0([mConStr0([0]), mConStr1([]), mConStr1([])])))).toEqual({ locked: 0n, next: null });
    expect(readTranches(enc(mConStr0([mConStr0([23]), mConStr1([]), mConStr1([])])))).toEqual({ locked: 23n, next: null });
  });
  it("says null for a datum that is not a release Settings", () => {
    expect(readTranches(enc(mConStr0([mConStr0([[], 1]), mConStr1([]), mConStr1([])])))).toBeNull();
  });
});
