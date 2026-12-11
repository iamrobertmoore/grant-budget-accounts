import { describe, expect, it } from "vitest";

import { excluding } from "./refusal.js";

describe("excluding", () => {
  const utxo = (txHash: string, outputIndex: number) => ({ input: { txHash, outputIndex } });
  const wallet = {
    getChangeAddress: async () => "addr_test1",
    getUtxos: async () => [utxo("aa", 0), utxo("aa", 3), utxo("bb", 1)],
    signTx: async (tx: string) => `${tx}+signed`,
  };

  it("hides spent collateral from input selection and nothing else", async () => {
    const spent = new Set(["aa#3"]);
    const w = excluding(wallet, spent);
    expect((await w.getUtxos()).map((u) => `${u.input.txHash}#${u.input.outputIndex}`)).toEqual(["aa#0", "bb#1"]);
    spent.add("bb#1");
    expect(await w.getUtxos()).toHaveLength(1);
    expect(await w.signTx("tx")).toBe("tx+signed");
    expect(await w.getChangeAddress()).toBe("addr_test1");
  });
});
