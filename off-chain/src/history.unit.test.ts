import { mConStr0, mConStr1, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { dataJsonToCbor, decodePlutusData, type PlutusData, readTeamSettings } from "./history.js";

// The audit page decodes every datum it shows with decodePlutusData, and
// re-encodes Koios's JSON datums with dataJsonToCbor. Both must agree with
// the chain's own encoding (Mesh's serializer stands in for it here).

const enc = (d: unknown) => serializeData(d as never, "Mesh");

/** Plutus data JSON with ints as strings, the way Koios returns them. */
const asJson = (d: PlutusData): unknown => {
  if ("int" in d) return { int: d.int.toString() };
  if ("bytes" in d) return d;
  if ("list" in d) return { list: d.list.map(asJson) };
  if ("map" in d) return { map: d.map.map(({ k, v }) => ({ k: asJson(k), v: asJson(v) })) };
  return { constructor: d.constructor, fields: d.fields.map(asJson) };
};

describe("decodePlutusData", () => {
  it("reads integers of every width, negatives included", () => {
    for (const n of [0n, 23n, 24n, 255n, 256n, 65_535n, 65_536n, 4_294_967_295n, 4_294_967_296n, 2n ** 63n - 1n]) {
      expect(decodePlutusData(enc(n))).toEqual({ int: n });
    }
    expect(decodePlutusData(enc(-1n))).toEqual({ int: -1n });
    expect(decodePlutusData(enc(-1_000_000n))).toEqual({ int: -1_000_000n });
  });

  it("reads constructors 0 to 6, 7 and up, and lists inside them", () => {
    expect(decodePlutusData(enc(mConStr0([1, "ab"])))).toEqual({ constructor: 0, fields: [{ int: 1n }, { bytes: "ab" }] });
    expect(decodePlutusData(enc(mConStr1([])))).toEqual({ constructor: 1, fields: [] });
    expect(decodePlutusData("d905009f01ff")).toEqual({ constructor: 7, fields: [{ int: 1n }] });
    expect(decodePlutusData("d8668218c89f01ff")).toEqual({ constructor: 200, fields: [{ int: 1n }] });
  });

  it("reads long byte strings cut into chunks", () => {
    const long = "ab".repeat(100);
    expect(decodePlutusData(dataJsonToCbor({ bytes: long }))).toEqual({ bytes: long });
  });

  it("refuses CBOR that is not Plutus data", () => {
    expect(() => decodePlutusData("f5")).toThrow();
    expect(() => decodePlutusData("c0" + "00")).toThrow(/tag/);
  });
});

describe("dataJsonToCbor and decodePlutusData", () => {
  const samples: PlutusData[] = [
    { int: 0n },
    { int: -24n },
    { int: 18_446_744_073_709_551_615n },
    { bytes: "" },
    { bytes: "00".repeat(64) },
    { bytes: "01".repeat(65) },
    { list: [] },
    { list: [{ int: 1n }, { list: [] }, { bytes: "ff" }] },
    { map: [{ k: { bytes: "aa" }, v: { int: 7n } }] },
    { constructor: 0, fields: [] },
    { constructor: 6, fields: [{ int: 1n }] },
    { constructor: 7, fields: [] },
    { constructor: 127, fields: [{ list: [] }] },
    { constructor: 128, fields: [{ int: 2n }] },
    { constructor: 0, fields: [{ constructor: 0, fields: [{ constructor: 1, fields: [] }] }, { map: [] }] },
  ];

  it("round-trips every shape", () => {
    for (const d of samples) expect(decodePlutusData(dataJsonToCbor(asJson(d)))).toEqual(d);
  });

  it("encodes the way Mesh does for the datums this project writes", () => {
    const datums = [
      mConStr0([mConStr0([300_000_000]), mConStr1([]), mConStr1([])]),
      mConStr0([mConStr0([["aa".repeat(28)], 1]), mConStr1([]), mConStr1([])]),
      mConStr0([2_000_000, 100, mConStr1([])]),
    ];
    for (const d of datums) {
      const hex = enc(d);
      expect(dataJsonToCbor(asJson(decodePlutusData(hex)))).toBe(hex);
    }
  });

  it("refuses JSON that is not Plutus data", () => {
    expect(() => dataJsonToCbor({ text: "hello" })).toThrow(/Not Plutus data/);
  });
});

describe("readTeamSettings", () => {
  const team = (members: string[]) => mConStr0([members, 1]);

  it("sees a team that can still pay", () => {
    expect(readTeamSettings(enc(mConStr0([team(["aa".repeat(28)]), mConStr1([]), mConStr1([])])))).toEqual({
      current: { frozen: false },
      next: null,
    });
  });

  it("sees notice given: an empty team proposed", () => {
    expect(readTeamSettings(enc(mConStr0([team(["aa".repeat(28)]), mConStr0([team([])]), mConStr0([1_796_994_626_000])])))).toEqual({
      current: { frozen: false },
      next: { frozen: true },
    });
  });

  it("sees the team emptied", () => {
    expect(readTeamSettings(enc(mConStr0([team([]), mConStr1([]), mConStr1([])])))).toEqual({
      current: { frozen: true },
      next: null,
    });
  });

  it("says null for a datum of another shape", () => {
    expect(readTeamSettings(enc(42))).toBeNull();
    expect(readTeamSettings("zz")).toBeNull();
  });
});
