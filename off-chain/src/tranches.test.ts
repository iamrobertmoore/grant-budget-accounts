import { mConStr0, mConStr1, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { dataJsonToCbor, readTeamSettings, readTranches } from "./history.js";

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

describe("dataJsonToCbor", () => {
  it("encodes Koios's JSON datums the way the chain does", () => {
    // A release Settings datum as Koios returns it, with the CBOR the chain holds.
    const proposed = {
      constructor: 0,
      fields: [
        { constructor: 0, fields: [{ int: 100000000 }] },
        { constructor: 0, fields: [{ constructor: 0, fields: [{ int: 40000000 }] }] },
        { constructor: 0, fields: [{ int: 1796998937000 }] },
      ],
    };
    const hex = dataJsonToCbor(proposed);
    expect(readTranches(hex)).toEqual({ locked: 100000000n, next: 40000000n });
    expect(dataJsonToCbor({ constructor: 1, fields: [] })).toBe("d87a80");
    expect(dataJsonToCbor({ bytes: "abcd" })).toBe("42abcd");
    expect(dataJsonToCbor({ int: -1 })).toBe("20");
  });
});

describe("readTeamSettings", () => {
  const team = (members: string[]) => mConStr0([members, 1]);
  it("tells a notice to close from an ordinary team change", () => {
    const hex = (next: unknown) => serializeData(mConStr0([team(["aa".repeat(28)]), next, next ? mConStr0([5]) : mConStr1([])]) as never);
    expect(readTeamSettings(hex(mConStr0([team([])])))).toEqual({ current: { frozen: false }, next: { frozen: true } });
    expect(readTeamSettings(hex(mConStr0([team(["bb".repeat(28)])])))).toEqual({ current: { frozen: false }, next: { frozen: false } });
    expect(readTeamSettings(serializeData(mConStr0([team([]), mConStr1([]), mConStr1([])]) as never))).toEqual({ current: { frozen: true }, next: null });
  });
});
