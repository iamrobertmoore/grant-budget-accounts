import { describe, expect, it } from "vitest";

import { budgetAsset, budgetUnit, quantityOf } from "./budget.js";
import { feeOutput } from "./grant.js";
import { type ChainReader, grantHistory, type TxView } from "./history.js";
import { feeWithinCap } from "./protocol.js";

const tusd = { policyId: "ab".repeat(28), assetName: "74555344", ticker: "tUSD", decimals: 6 };
const unit = tusd.policyId + tusd.assetName;
const protocol = { feeAddress: "fee", flatFee: 2_000_000n, feeBps: 100, paused: false };

describe("budgets", () => {
  it("name ADA as the empty asset and lovelace, a stablecoin by its policy and name", () => {
    expect(budgetAsset(undefined)).toEqual({ policy: "", name: "" });
    expect(budgetUnit(undefined)).toBe("lovelace");
    expect(budgetAsset(tusd)).toEqual({ policy: tusd.policyId, name: "74555344" });
    expect(budgetUnit(tusd)).toBe(unit);
    expect(quantityOf([{ unit, quantity: "5" }, { unit: "lovelace", quantity: "9" }, { unit, quantity: "2" }], unit)).toBe(7n);
  });

  it("owe the fee in lovelace and in the asset", () => {
    // Opening: 2 ADA flat plus 1% of 20 ADA; 1% of 1,000 tUSD in tUSD.
    expect(feeOutput(protocol, 1, 20_000_000n, 1_000_000_000n)).toEqual({ fee: 2_200_000n, assetFee: 10_000_000n });
    // A tUSD-only top-up owes no lovelace, but its fee output needs min-ADA.
    expect(feeOutput(protocol, 0, 0n, 100_000_000n)).toEqual({ fee: 1_500_000n, assetFee: 1_000_000n });
    // An ADA grant: as before.
    expect(feeOutput(protocol, 0, 10_000_000n, 0n)).toEqual({ fee: 1_000_000n, assetFee: 0n });
    // Rounded down, as grant_guard does.
    expect(feeOutput(protocol, 0, 0n, 199n).assetFee).toBe(1n);
  });

  it("hold the protocol to the fee cap", () => {
    expect(feeWithinCap({ flatFee: 2_000_000n, feeBps: 100 })).toBe(true);
    expect(feeWithinCap({ flatFee: 10_000_000n, feeBps: 500 })).toBe(true);
    expect(feeWithinCap({ flatFee: 10_000_001n, feeBps: 100 })).toBe(false);
    expect(feeWithinCap({ flatFee: 2_000_000n, feeBps: 501 })).toBe(false);
    expect(feeWithinCap({ flatFee: -1n, feeBps: 100 })).toBe(false);
  });
});

describe("a stablecoin grant's history", () => {
  const where = {
    walletAddress: "wallet",
    walletUnit: "nft",
    teamAddress: "team",
    teamUnit: "teamnft",
    feeAddress: "fee",
    refundAddress: "funder",
    unit,
  };
  const side = (address: string, lovelace: bigint, assets: Record<string, bigint> = {}) => ({
    address,
    lovelace,
    units: Object.keys(assets),
    assets,
  });
  const account = (lovelace: bigint, t: bigint) => side("wallet", lovelace, { nft: 1n, [unit]: t });
  const txs: TxView[] = [
    { hash: "open", time: 1, block: 1, index: 0, valid: true, inputs: [side("funder", 100_000_000n, { [unit]: 2_000_000_000n })], outputs: [account(20_000_000n, 1_000_000_000n), side("fee", 2_200_000n, { [unit]: 10_000_000n })] },
    { hash: "top", time: 2, block: 2, index: 0, valid: true, inputs: [account(20_000_000n, 1_000_000_000n)], outputs: [account(20_000_000n, 1_100_000_000n), side("fee", 1_500_000n, { [unit]: 1_000_000n })] },
    { hash: "pay", time: 3, block: 3, index: 0, valid: true, inputs: [account(20_000_000n, 1_100_000_000n)], outputs: [side("payee", 1_500_000n, { [unit]: 80_000_000n }), account(18_500_000n, 1_020_000_000n), side("lead", 3_000_000n)] },
    { hash: "close", time: 4, block: 4, index: 0, valid: true, inputs: [account(18_500_000n, 1_020_000_000n)], outputs: [side("funder", 18_500_000n, { [unit]: 1_020_000_000n })] },
  ];
  const reader: ChainReader = {
    addressTxs: async (a) => (a === "wallet" ? txs.map((t) => t.hash) : []),
    tx: async (h) => txs.find((t) => t.hash === h)!,
    metadata: async () => ({}),
  };

  it("counts every amount in tUSD, and the fee in both", async () => {
    const events = await grantHistory(reader, where);
    expect(events.map((e) => e.kind)).toEqual(["opened", "topped-up", "paid", "closed"]);
    expect(events[0]).toMatchObject({ amount: 1_000_000_000n, lovelace: 20_000_000n, fee: 2_200_000n, assetFee: 10_000_000n });
    expect(events[1]).toMatchObject({ amount: 100_000_000n, lovelace: 0n, assetFee: 1_000_000n });
    expect(events[2]).toMatchObject({ amount: 80_000_000n, lovelace: 1_500_000n, to: "payee", balance: 1_020_000_000n });
    expect(events[3]).toMatchObject({ refunded: 1_020_000_000n, lovelace: 18_500_000n });
  });

  it("calls a close that keeps back any tUSD a refusal", async () => {
    const short: TxView = { ...txs[3]!, outputs: [side("funder", 18_500_000n, { [unit]: 1_000_000_000n }), side("thief", 2_000_000n, { [unit]: 20_000_000n })] };
    const events = await grantHistory({ ...reader, tx: async (h) => (h === "close" ? short : txs.find((t) => t.hash === h)!) }, where);
    expect(events.at(-1)?.kind).toBe("refused");
  });
});
