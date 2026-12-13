import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import type { ChainProvider } from "./chain.js";
import { dataJsonToCbor, decodePlutusData } from "./history.js";
import { keyHashOf } from "./keys.js";
import {
  configOf,
  feeOwed,
  feePaid,
  MIN_FEE_OUTPUT,
  type ProtocolConfig,
  type ProtocolDeployment,
  protocolData,
  protocolRef,
  readProtocol,
} from "./protocol.js";

// Pure parts of the protocol module: the fee arithmetic (which must agree with
// fee_owed in on-chain/lib/grant.ak to the lovelace), the GrantProtocol datum,
// and reading the protocol Settings back from a UTxO.

const ADA = 1_000_000n;

// The live preprod protocol instance (public: deployments/preprod-protocol.json).
const deployment: ProtocolDeployment = {
  seedUtxo: { txHash: "c991f36bd9453b9695b14240edbec0c3ae5b94b7cfb1e3414ba4227fb725984c", outputIndex: 1 },
  authKeyHash: "f26a1b184c4fc1b110da463fab262f821774552434c61fd5e6e92c4e",
  applyDelay: 0,
  config: {
    feeAddress:
      "addr_test1qrex5xccf38urvgsmfrrl2ex97ppwaz4ys6vv874um5jcns2j0suhuxcsdvank0pmx9gvvwjcwht9yqdq7swgg0efhfswhds5k",
    flatFee: "2000000",
    feeBps: 100,
    paused: false,
  },
};

const config: ProtocolConfig = configOf(deployment);

/** The on-chain formula, written out again as the reference. */
const onChainOwed = (c: ProtocolConfig, opened: bigint, lovelaceIn: bigint) =>
  opened * c.flatFee + (lovelaceIn * BigInt(c.feeBps)) / 10_000n;

describe("feeOwed", () => {
  it("charges the flat fee per grant opened plus 1% of what enters", () => {
    expect(feeOwed(config, 1, 100n * ADA)).toBe(3n * ADA);
    expect(feeOwed(config, 2, 200n * ADA)).toBe(6n * ADA);
  });

  it("charges no flat fee on a top-up", () => {
    expect(feeOwed(config, 0, 50n * ADA)).toBe(ADA / 2n);
    expect(feeOwed(config, 0, 0n)).toBe(0n);
  });

  it("rounds down exactly where the validator does", () => {
    // 1% of 100 ADA less one lovelace is 999_999.99: 999_999 is owed.
    expect(feeOwed(config, 1, 100n * ADA - 1n)).toBe(2n * ADA + 999_999n);
    expect(feeOwed(config, 0, 99n)).toBe(0n);
    expect(feeOwed(config, 0, 100n)).toBe(1n);
  });

  it("agrees with the on-chain formula over many amounts and rates", () => {
    let x = 0x2545f4914f6cdd1dn;
    const next = () => {
      // xorshift64: deterministic, so a failure is reproducible.
      x ^= (x << 13n) & 0xffffffffffffffffn;
      x ^= x >> 7n;
      x ^= (x << 17n) & 0xffffffffffffffffn;
      return x;
    };
    for (let k = 0; k < 500; k++) {
      const c: ProtocolConfig = {
        ...config,
        flatFee: next() % (10n * ADA),
        feeBps: Number(next() % 501n),
      };
      const opened = Number(next() % 4n);
      const lovelaceIn = next() % (1_000_000n * ADA);
      expect(feeOwed(c, opened, lovelaceIn)).toBe(onChainOwed(c, BigInt(opened), lovelaceIn));
    }
  });
});

describe("feePaid", () => {
  it("pays nothing when nothing is owed", () => {
    expect(feePaid(0n)).toBe(0n);
  });

  it("rounds a fee below the minimum output up to it", () => {
    expect(feePaid(1n)).toBe(MIN_FEE_OUTPUT);
    expect(feePaid(MIN_FEE_OUTPUT - 1n)).toBe(MIN_FEE_OUTPUT);
  });

  it("pays larger fees exactly", () => {
    expect(feePaid(MIN_FEE_OUTPUT)).toBe(MIN_FEE_OUTPUT);
    expect(feePaid(MIN_FEE_OUTPUT + 1n)).toBe(MIN_FEE_OUTPUT + 1n);
    expect(feePaid(3n * ADA)).toBe(3n * ADA);
  });

  it("never pays less than is owed", () => {
    for (const owed of [0n, 1n, 999_999n, 1_000_000n, 1_000_001n, 123_456_789n]) {
      expect(feePaid(owed) >= owed).toBe(true);
    }
  });
});

describe("configOf", () => {
  it("reads the stored flat fee as lovelace", () => {
    expect(config).toEqual({
      feeAddress: deployment.config.feeAddress,
      flatFee: 2_000_000n,
      feeBps: 100,
      paused: false,
    });
    expect(typeof config.flatFee).toBe("bigint");
  });
});

describe("protocolData", () => {
  const fields = (c: ProtocolConfig) => {
    const d = decodePlutusData(serializeData(protocolData(c) as never, "Mesh"));
    if (!("constructor" in d)) throw new Error("not a constructor");
    return d;
  };

  it("is GrantProtocol { fee_address, flat_fee, fee_bps, paused } in that order", () => {
    const d = fields(config);
    expect(d.constructor).toBe(0);
    expect(d.fields).toHaveLength(4);
    expect(d.fields[1]).toEqual({ int: 2_000_000n });
    expect(d.fields[2]).toEqual({ int: 100n });
    expect(d.fields[3]).toEqual({ constructor: 0, fields: [] });
  });

  it("encodes the fee address as the key that owns it", () => {
    const address = fields(config).fields[0] as { constructor: number; fields: { constructor: number; fields: { bytes: string }[] }[] };
    // Address { payment_credential: VerificationKey(hash), .. }
    expect(address.constructor).toBe(0);
    expect(address.fields[0]!.constructor).toBe(0);
    expect(address.fields[0]!.fields[0]!.bytes).toBe(keyHashOf(config.feeAddress));
  });

  it("encodes paused as True", () => {
    expect(fields({ ...config, paused: true }).fields[3]).toEqual({ constructor: 1, fields: [] });
  });
});

describe("protocolRef", () => {
  it("is the same for the same deployment", () => {
    expect(protocolRef(deployment, 0)).toEqual(protocolRef(deployment, 0));
  });

  it("names the Settings NFT by its policy and the library token name", () => {
    const ref = protocolRef(deployment, 0);
    expect(ref.policy).toMatch(/^[0-9a-f]{56}$/);
    expect(ref.unit).toBe(ref.policy + ref.name);
    expect(ref.address.startsWith("addr_test1")).toBe(true);
    expect(protocolRef(deployment, 1).address.startsWith("addr1")).toBe(true);
  });

  it("changes with the seed UTxO, so every launch is its own instance", () => {
    const other = { ...deployment, seedUtxo: { ...deployment.seedUtxo, outputIndex: 0 } };
    expect(protocolRef(other, 0).policy).not.toBe(protocolRef(deployment, 0).policy);
  });

  it("changes with the key allowed to change it", () => {
    const other = { ...deployment, authKeyHash: "00".repeat(28) };
    expect(protocolRef(other, 0).policy).not.toBe(protocolRef(deployment, 0).policy);
  });

  it("sits at a script address, which has no payment key", () => {
    expect(() => keyHashOf(protocolRef(deployment, 0).address)).toThrow(/no payment key/);
  });
});

describe("readProtocol", () => {
  const ref = protocolRef(deployment, 0);

  /** A SettingsDatum { current, next: None, next_apply: None } as CBOR. */
  const settingsDatum = (flatFee: bigint, feeBps: number, paused: boolean) =>
    dataJsonToCbor({
      constructor: 0,
      fields: [
        {
          constructor: 0,
          fields: [
            { constructor: 0, fields: [] },
            { int: flatFee.toString() },
            { int: feeBps },
            { constructor: paused ? 1 : 0, fields: [] },
          ],
        },
        { constructor: 1, fields: [] },
        { constructor: 1, fields: [] },
      ],
    });

  const providerWith = (utxos: unknown[]) =>
    ({ fetchAddressUTxOs: async (address: string) => (address === ref.address ? utxos : []) }) as unknown as ChainProvider;

  const utxo = (plutusData: string, unit = ref.unit) => ({
    input: { txHash: "ab".repeat(32), outputIndex: 0 },
    output: {
      address: ref.address,
      amount: [
        { unit: "lovelace", quantity: "3000000" },
        { unit, quantity: "1" },
      ],
      plutusData,
      dataHash: "cd".repeat(32),
    },
  });

  it("reads the current fees and pause switch from the Settings UTxO", async () => {
    const { config: read, utxo: found } = await readProtocol(providerWith([utxo(settingsDatum(5n * ADA, 250, true))]), deployment, 0);
    expect(read).toEqual({ feeAddress: deployment.config.feeAddress, flatFee: 5n * ADA, feeBps: 250, paused: true });
    // The datum hash is dropped: the UTxO is used as an inline-datum reference.
    expect("dataHash" in found.output).toBe(false);
  });

  it("finds the Settings UTxO by its NFT, not by address alone", async () => {
    const decoy = utxo(settingsDatum(0n, 0, false), `${"ee".repeat(28)}${ref.name}`);
    const real = utxo(settingsDatum(2n * ADA, 100, false));
    const { config: read } = await readProtocol(providerWith([decoy, real]), deployment, 0);
    expect(read.flatFee).toBe(2n * ADA);
    expect(read.feeBps).toBe(100);
  });

  it("refuses to guess when the Settings UTxO is missing", async () => {
    await expect(readProtocol(providerWith([]), deployment, 0)).rejects.toThrow(/not found/);
  });
});
