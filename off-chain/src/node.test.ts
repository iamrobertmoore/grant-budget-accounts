import { BlockfrostProvider, KoiosProvider, YaciProvider } from "@meshsdk/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createProvider, loadEnv } from "./node.js";

// Offline: which chain provider the environment selects. No env files are
// read (loadEnv gets an empty list), so only the variables set here count.
const KEYS = [
  "CARDANO_NETWORK",
  "MNEMONIC",
  "INDEXER_URL",
  "YACI_ADMIN_URL",
  "DEMETER_API_KEY",
  "DEMETER_URL",
  "BLOCKFROST_API_KEY",
  "KOIOS_API_KEY",
];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.MNEMONIC = "test words only";
  process.env.CARDANO_NETWORK = "preprod";
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function provider() {
  const env = loadEnv([]);
  if (!env.ok) throw new Error(`missing: ${env.missing.join(", ")}`);
  return env.env.provider;
}

describe("chain provider selection", () => {
  it("defaults to keyless Koios on a public network", () => {
    expect(provider()).toEqual({ kind: "koios", network: "preprod", token: undefined });
    expect(createProvider(provider())).toBeInstanceOf(KoiosProvider);
  });

  it("passes a Koios token when one is set", () => {
    process.env.KOIOS_API_KEY = "token";
    expect(provider()).toEqual({ kind: "koios", network: "preprod", token: "token" });
  });

  it("names Koios mainnet by its api subdomain", () => {
    process.env.CARDANO_NETWORK = "mainnet";
    expect(provider()).toMatchObject({ kind: "koios", network: "api" });
  });

  it("uses Blockfrost when its key is set", () => {
    process.env.BLOCKFROST_API_KEY = "preprodabc";
    expect(provider()).toEqual({ kind: "blockfrost-key", projectId: "preprodabc" });
    expect(createProvider(provider())).toBeInstanceOf(BlockfrostProvider);
  });

  it("prefers Demeter over Blockfrost and Koios", () => {
    process.env.DEMETER_API_KEY = "dmtr";
    process.env.BLOCKFROST_API_KEY = "preprodabc";
    expect(provider()).toEqual({
      kind: "blockfrost",
      url: "https://dmtr.cardano-preprod.blockfrost-m1.demeter.run/api/v0",
    });
  });

  it("takes a Demeter endpoint with the key in a header", () => {
    process.env.DEMETER_API_KEY = "dmtr";
    process.env.DEMETER_URL = "https://cardano-preprod.blockfrost-m1.dmtr.host/";
    expect(provider()).toEqual({
      kind: "blockfrost",
      url: "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0",
      apiKey: "dmtr",
    });
    expect(createProvider(provider())).toBeInstanceOf(BlockfrostProvider);
  });

  it("lets a local devnet win over every key", () => {
    process.env.INDEXER_URL = "http://localhost:8080/api/v1/";
    process.env.DEMETER_API_KEY = "dmtr";
    expect(provider()).toMatchObject({ kind: "yaci" });
    expect(createProvider(provider())).toBeInstanceOf(YaciProvider);
  });

  it("still requires a wallet mnemonic", () => {
    delete process.env.MNEMONIC;
    expect(loadEnv([])).toEqual({ ok: false, missing: ["MNEMONIC"] });
  });
});
