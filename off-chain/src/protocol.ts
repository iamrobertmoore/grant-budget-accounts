import {
  type BuiltTx,
  type Data,
  deserializeDatum,
  mConStr,
  mConStr0,
  networkConfig,
  type NetworkInput,
  type PlutusScript,
  resolveScriptHash,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  addressToData,
  launchParts,
  SETTINGS_TOKEN_NAME,
  settingsScript,
  settingsScriptAddress,
} from "@contracts-library/meshjs";

import type { ChainProvider } from "./chain.js";
import { keyHashOf } from "./keys.js";
import { withLovelace } from "./parts.js";

// The grant protocol's own configuration: where fees go, how much, and a pause
// switch. It lives in an unmodified library Settings instance (the untyped
// `settings` validator: this record has four fields), and our grant_guard
// validator reads it as a reference input, located by its NFT. Changing it
// goes through the library's delayed propose/apply.

/** Fees and the pause switch, as stored in the protocol Settings. */
export type ProtocolConfig = {
  /** Where fees are paid. */
  feeAddress: string;
  /** Lovelace owed once per grant, when it opens. */
  flatFee: bigint;
  /** Basis points owed on every lovelace that enters a grant account. */
  feeBps: number;
  /** While true, no grant can open or take deposits. */
  paused: boolean;
};

/** Everything needed to re-derive the protocol Settings. Public; persist it. */
export type ProtocolDeployment = {
  seedUtxo: { txHash: string; outputIndex: number };
  /** Key allowed to propose and apply changes. */
  authKeyHash: string;
  applyDelay: number;
  /** The configuration as launched (the fee address is read from here). */
  config: { feeAddress: string; flatFee: string; feeBps: number; paused: boolean };
};

/** `GrantProtocol` as Plutus data, matching on-chain/lib/grant.ak. */
export function protocolData(c: ProtocolConfig): Data {
  return mConStr0([addressToData(c.feeAddress), c.flatFee, c.feeBps, mConStr(c.paused ? 1 : 0, [])]);
}

export function protocolScript(d: ProtocolDeployment): PlutusScript {
  const auth = { kind: "key", hash: d.authKeyHash } as const;
  return settingsScript({
    seedUtxo: d.seedUtxo,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: d.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });
}

/** The NFT that identifies the protocol Settings UTxO, and its address. */
export function protocolRef(d: ProtocolDeployment, networkId: number) {
  const script = protocolScript(d);
  const policy = resolveScriptHash(script.code, script.version);
  return {
    policy,
    name: SETTINGS_TOKEN_NAME,
    unit: policy + SETTINGS_TOKEN_NAME,
    address: settingsScriptAddress(script, networkId),
  };
}

export function configOf(d: ProtocolDeployment): ProtocolConfig {
  return { ...d.config, flatFee: BigInt(d.config.flatFee) };
}

/**
 * Smallest fee output paid. A fee below the ledger's minimum output (1% of a
 * small top-up) is rounded up to this; the validator only checks "at least".
 */
export const MIN_FEE_OUTPUT = 1_000_000n;

/** The fee as paid: what is owed, but never below the minimum output. */
export function feePaid(owed: bigint): bigint {
  return owed === 0n ? 0n : owed < MIN_FEE_OUTPUT ? MIN_FEE_OUTPUT : owed;
}

/** The fee owed when `opened` grants open with `lovelaceIn` entering accounts. */
export function feeOwed(c: ProtocolConfig, opened: number, lovelaceIn: bigint): bigint {
  return BigInt(opened) * c.flatFee + (lovelaceIn * BigInt(c.feeBps)) / 10_000n;
}

/**
 * The fee owed in a stablecoin budget's asset when `assetIn` of it enters
 * accounts, on top of the lovelace part. Rounded down, as grant_guard does.
 */
export function assetFeeOwed(c: ProtocolConfig, assetIn: bigint): bigint {
  return (assetIn * BigInt(c.feeBps)) / 10_000n;
}

/** The fee cap grant_guard holds the protocol to: 5% and 10 ADA. */
export const MAX_FEE_BPS = 500;
export const MAX_FLAT_FEE = 10_000_000n;

/** Is the protocol's fee inside the cap? If not, grant_guard lets no money in. */
export function feeWithinCap(c: Pick<ProtocolConfig, "flatFee" | "feeBps">): boolean {
  return c.feeBps >= 0 && c.feeBps <= MAX_FEE_BPS && c.flatFee >= 0n && c.flatFee <= MAX_FLAT_FEE;
}

/** Launch the protocol Settings, owned by the wallet's key. */
export async function launchProtocol(input: {
  provider: ChainProvider;
  network: NetworkInput;
  wallet: TxWallet;
  config: ProtocolConfig;
  applyDelay?: number;
}): Promise<{ built: BuiltTx; deployment: ProtocolDeployment }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");
  const deployment: ProtocolDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash: keyHashOf(changeAddress),
    applyDelay: input.applyDelay ?? 0,
    config: { ...input.config, flatFee: input.config.flatFee.toString() },
  };
  const parts = withLovelace(launchParts({
    script: protocolScript(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: { current: protocolData(input.config), next: null, nextApply: null },
    applyAuth: { kind: "key", hash: deployment.authKeyHash },
    networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
  }), "settings", 3_000_000n);
  return { built: await builder.build(parts, { payer: input.wallet }), deployment };
}

type PlutusJson = { constructor?: number | bigint; fields?: PlutusJson[]; int?: number | bigint };

/** The protocol Settings UTxO and its current fees and pause switch. */
export async function readProtocol(
  provider: ChainProvider,
  d: ProtocolDeployment,
  networkId: number,
): Promise<{ utxo: UTxO; config: ProtocolConfig }> {
  const ref = protocolRef(d, networkId);
  const utxos = await provider.fetchAddressUTxOs(ref.address);
  const utxo = utxos.find((u) => u.output.amount.some((a) => a.unit === ref.unit));
  if (!utxo) throw new Error(`Protocol settings not found at ${ref.address}`);
  const json = deserializeDatum<PlutusJson>(utxo.output.plutusData!);
  const fields = json.fields?.[0]?.fields ?? [];
  const config: ProtocolConfig = {
    feeAddress: d.config.feeAddress,
    flatFee: BigInt(fields[1]?.int ?? 0),
    feeBps: Number(fields[2]?.int ?? 0),
    paused: Number(fields[3]?.constructor ?? 0) === 1,
  };
  const { dataHash: _drop, ...output } = utxo.output;
  return { utxo: { ...utxo, output }, config };
}
