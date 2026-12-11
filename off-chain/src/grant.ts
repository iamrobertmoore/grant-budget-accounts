import {
  applyParamsToScript,
  type Asset,
  type BuiltTx,
  deserializeDatum,
  certificate,
  guard,
  metadata,
  type NativeScript,
  type PartEntry,
  resolveNativeScriptHash,
  serializeRewardAddress,
  withdrawal,
  type IEvaluator,
  type IFetcher,
  mConStr0,
  mConStr1,
  networkConfig,
  type NetworkInput,
  output,
  type PlutusScript,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  spend,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  addressToData,
  applyParts,
  credentialToData,
  fullRecipientAllowListScript,
  launchParts,
  lovelaceSpendingLimitScript,
  lovelaceSpendingPeriodLimitScript,
  proposalTiming,
  proposeParts,
  registerWithdrawalScript,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  settingsScript,
  settingsScriptAddress,
  slotStart,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  type WalletConfig,
  walletCloseParts,
  walletConfigToData,
  type WalletDatum,
  walletDepositParts,
  walletMintParts,
  walletSpendParts,
} from "@contracts-library/meshjs";

import { bundledBlueprint } from "./blueprint.generated.js";
import { type ChainProvider, chainTime, PROPOSE_TTL_MS } from "./chain.js";
import { type ChainReader, GRANT_METADATA_LABEL, grantRecord, readGrantRecord } from "./history.js";
import { keyHashOf } from "./keys.js";
import { mapParts, withLovelace } from "./parts.js";
import { configOf, feeOwed, feePaid, type ProtocolDeployment, protocolRef, readProtocol } from "./protocol.js";

export { keyHashOf };

// A grant budget account: one library Smart wallet holding the grant, with
// three stock spender scripts that every payment must pass, and one library
// Settings instance holding who may pay (the team's keys and how many must
// sign). All of that is the unmodified contracts-library.
//
//   per-payment cap  lovelace_spending_limit        net outflow < cap
//   per-period cap   lovelace_spending_period_limit  sum per fixed period <= cap
//   payee list       full_recipient_allow_list       every output's address
//
// Our own validator, grant_guard (on-chain/validators/grant_guard.ak), runs
// twice per grant: as the wallet's admin (fee at opening, refund to the funder
// at close, no reconfiguring) and as its only deposit script (fee on every
// top-up). Only the funder can propose a change to the team, and it takes
// effect only after the Settings apply delay.

/** Lovelace locked with the team Settings: room for a team of about ten. */
export const TEAM_LOVELACE = 3_000_000n;

/** Lovelace of the wallet's one-shot seed output. */
const SEED_LOVELACE = 2_000_000n;

/** Asset name of the grant account's NFT: hex of "GRANT". */
export const GRANT_TOKEN_NAME = "4752414e54";

/** The rules a funder sets when opening a grant. Lovelace only. */
export type GrantRules = {
  /** Each payment's net outflow must be strictly below this (lovelace). */
  perPaymentCap: number;
  /** Fixed period length (ms) for the period cap, e.g. 604_800_000 for a week. */
  periodMs: number;
  /** Total paid per period may not exceed this (lovelace). */
  periodCap: number;
  /**
   * Addresses allowed to receive anything from a payment transaction. The
   * library checks every output, so this must include the address the paying
   * team member takes change at.
   */
  payees: string[];
};

/** Everything needed to re-derive a grant's scripts. Persist it; it is public. */
export type GrantDeployment = {
  /** The opener's key: pays fees and holds the seed and reference scripts. Also the funder, unless `funderMultisig` is set. */
  funderKeyHash: string;
  /**
   * A funder that is a committee: a native `atLeast` multisig of these keys.
   * Every funder action (open, team change, release, close) then needs
   * `required` of them to sign. grant_guard and the Settings take it as a
   * script credential, authorised by a zero withdrawal from it.
   */
  funderMultisig?: FunderMultisig;
  /** Where the remainder goes at close (the funder's own address). */
  refundAddress: string;
  /** Seed of the team Settings instance; also makes this grant's guard unique. */
  teamSeed: { txHash: string; outputIndex: number };
  /** Seed of the wallet (the one-shot NFT). */
  walletSeed: { txHash: string; outputIndex: number };
  /** Minimum ms between a team-change proposal and its apply. */
  applyDelay: number;
  rules: GrantRules;
  /** The protocol (fees) this grant pays into. */
  protocol: ProtocolDeployment;
  /** Transaction whose outputs 0 to 3 (4 with tranches) hold the wallet and spender scripts. */
  refsTx: string;
  /**
   * Optional milestone tranches: part of the grant stays locked until the
   * funder releases it. `seed` makes the funder's release Settings unique;
   * `locked` is what was held back at opening (lovelace).
   */
  tranches?: {
    seed: { txHash: string; outputIndex: number };
    locked: number;
    /** Transaction that launched the release Settings and holds the floor's reference script. */
    refTx?: string;
  };
};

export type FunderMultisig = { keys: string[]; required: number };

/** The team a grant is left with after notice to close: nobody can sign. */
export const FROZEN_TEAM: WalletConfig = { members: [], threshold: 1 };

/** Is this the team notice leaves behind? */
export const isFrozen = (t: WalletConfig) => t.members.length === 0;

/** The funder committee as a native script: `required` of `keys` must sign. */
export function funderNative(m: FunderMultisig): NativeScript {
  return { type: "atLeast", required: m.required, scripts: m.keys.map((keyHash) => ({ type: "sig", keyHash })) };
}

type FunderBasis = Pick<GrantDeployment, "funderKeyHash" | "funderMultisig">;

/** Who the funder is on chain: a key, or the committee's native script. */
export function funderCredential(d: FunderBasis) {
  return d.funderMultisig
    ? ({ kind: "script", hash: resolveNativeScriptHash(funderNative(d.funderMultisig)) } as const)
    : key(d.funderKeyHash);
}

/**
 * How a transaction shows the funder approves. A key funder signs (the
 * library's parts add the signer themselves; `parts` adds it where we build
 * by hand). A committee runs its native script as a zero withdrawal, which
 * its keys sign; the library is told to leave that to us.
 */
function funderApproval(d: FunderBasis): { authorizer?: { manual: true }; parts: PartEntry[] } {
  if (!d.funderMultisig) return { parts: [guard.pubKey({ keyHash: d.funderKeyHash })] };
  return {
    authorizer: { manual: true },
    parts: [withdrawal.native({ script: funderNative(d.funderMultisig), amount: 0n })],
  };
}

export type GrantInput = {
  provider: ChainProvider;
  network: NetworkInput;
  /** Overrides the builder's evaluator (see refusal.ts for the attack panel's). */
  evaluator?: IEvaluator | null;
};

type Seed = { txHash: string; outputIndex: number };

const key = (hash: string) => ({ kind: "key", hash }) as const;
const hashOf = (s: PlutusScript) => resolveScriptHash(s.code, s.version);

function networkIdOf(network: NetworkInput): 0 | 1 {
  return networkConfig(network).networkId === 1 ? 1 : 0;
}

function trancheCode(): string {
  const v = bundledBlueprint?.validators.find((x) => x.title === "tranche_floor.tranche_floor.withdraw");
  if (!v) throw new Error("tranche_floor is not in the blueprint: build the on-chain component first");
  return v.compiledCode;
}

function guardCode(): string {
  const v = bundledBlueprint?.validators.find((x) => x.title === "grant_guard.grant_guard.withdraw");
  if (!v) throw new Error("grant_guard is not in the blueprint: build the on-chain component first");
  return v.compiledCode;
}

/** The parts of a deployment that fix the guard (known before the wallet). */
type GuardBasis = Pick<GrantDeployment, "funderKeyHash" | "funderMultisig" | "refundAddress" | "teamSeed" | "applyDelay" | "protocol">;

/** One instance of grant_guard: `admin` or the deposit `gate`. */
export function guardScript(role: "admin" | "gate", d: GuardBasis, networkId: 0 | 1): PlutusScript {
  const ref = protocolRef(d.protocol, networkId);
  const code = applyParamsToScript(
    guardCode(),
    [
      role === "admin" ? mConStr0([]) : mConStr1([]),
      credentialToData(funderCredential(d)),
      addressToData(d.refundAddress),
      // The grant's own team Settings: closing reads it for the notice.
      hashOf(teamScript(d)),
      SETTINGS_TOKEN_NAME,
      ref.policy,
      ref.name,
    ],
    "Mesh",
  );
  return { code, version: "V3" };
}

/**
 * Where a grant keeps its wallet seed and reference scripts: the funder's
 * payment key with the admin guard as stake credential. Ordinary wallets do
 * not list it, so their coin selection never spends what sits there; the
 * funder reclaims it after closing.
 */
export function holderAddress(d: GuardBasis, networkId: 0 | 1): string {
  const admin = guardScript("admin", d, networkId);
  return serializeAddressObj(pubKeyAddress(d.funderKeyHash, hashOf(admin), true), networkId);
}

/** The team Settings script: only the funder may propose or apply. */
export function teamScript(d: Pick<GrantDeployment, "teamSeed" | "funderKeyHash" | "funderMultisig" | "applyDelay">) {
  return settingsScript({
    seedUtxo: d.teamSeed,
    proposeAuth: funderCredential(d),
    applyAuth: funderCredential(d),
    applyDelay: d.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });
}

/** The funder's release Settings: holds `Tranches { locked }`, funder-only, same delay as team changes. */
export function releaseScript(
  d: Pick<GrantDeployment, "funderKeyHash" | "funderMultisig" | "applyDelay"> & { tranches: NonNullable<GrantDeployment["tranches"]> },
) {
  return settingsScript({
    seedUtxo: d.tranches.seed,
    proposeAuth: funderCredential(d),
    applyAuth: funderCredential(d),
    applyDelay: d.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });
}

/** The `Tranches { locked }` value held in the release Settings. */
export const tranchesToData = (locked: bigint | number) => mConStr0([Number(locked)]);

/** Every script of a grant, derived from its deployment. */
export function grantScripts(d: Omit<GrantDeployment, "refsTx">, networkId: 0 | 1) {
  const team = teamScript(d);
  const teamPolicy = hashOf(team);
  const admin = guardScript("admin", d, networkId);
  const gate = guardScript("gate", d, networkId);
  const wallet = smartWalletScript({
    seedUtxo: d.walletSeed,
    settingsPolicy: teamPolicy,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: GRANT_TOKEN_NAME,
    admin: { kind: "script", hash: hashOf(admin) },
  });
  const walletHash = hashOf(wallet);
  const pin = { wallet: { kind: "script", hash: walletHash } as const, walletTokenName: GRANT_TOKEN_NAME };
  const perPayment = lovelaceSpendingLimitScript({ ...pin, bound: d.rules.perPaymentCap });
  const perPeriod = lovelaceSpendingPeriodLimitScript({
    ...pin,
    interval: d.rules.periodMs,
    maxSpend: d.rules.periodCap,
  });
  const payees = fullRecipientAllowListScript({ ...pin, allowed: d.rules.payees });
  const release = d.tranches ? releaseScript({ ...d, tranches: d.tranches }) : null;
  const releasePolicy = release ? hashOf(release) : null;
  const floor: PlutusScript | null = releasePolicy
    ? {
        code: applyParamsToScript(
          trancheCode(),
          [credentialToData({ kind: "script", hash: walletHash }), GRANT_TOKEN_NAME, releasePolicy, SETTINGS_TOKEN_NAME],
          "Mesh",
        ),
        version: "V3",
      }
    : null;
  return {
    team,
    teamPolicy,
    teamAddress: settingsScriptAddress(team, networkId),
    admin,
    gate,
    holder: holderAddress(d, networkId),
    wallet,
    walletHash,
    walletAddress: smartWalletScriptAddress(wallet, networkId),
    walletUnit: walletHash + GRANT_TOKEN_NAME,
    spenders: floor ? [perPayment, perPeriod, payees, floor] : [perPayment, perPeriod, payees],
    /** Scripts published as reference scripts, in output order. */
    referenced: [wallet, perPayment, perPeriod, payees],
    /** The floor spender (tranches only); its reference script sits in `tranches.refTx`. */
    floor,
    /** The funder's release Settings and the floor it feeds, when the grant has tranches. */
    release,
    releasePolicy,
    releaseAddress: release ? settingsScriptAddress(release, networkId) : null,
    hashes: {
      perPayment: hashOf(perPayment),
      perPeriod: hashOf(perPeriod),
      payees: hashOf(payees),
      gate: hashOf(gate),
      admin: hashOf(admin),
      ...(floor ? { floor: hashOf(floor) } : {}),
    },
  };
}

/** Spending-period state as stored in the wallet datum. */
export type PeriodState = { period: number; accSpend: number };

function walletDatum(
  hashes: { perPayment: string; perPeriod: string; payees: string; gate: string; floor?: string },
  period: PeriodState,
): WalletDatum {
  return {
    spenders: [
      { scriptHash: hashes.perPayment, data: 0 },
      { scriptHash: hashes.perPeriod, data: spendingPeriodStateToData(period) },
      { scriptHash: hashes.payees, data: 0 },
      ...(hashes.floor ? [{ scriptHash: hashes.floor, data: 0 }] : []),
    ],
    depositors: [{ scriptHash: hashes.gate, data: 0 }],
  };
}

/** The period state recorded in a wallet UTxO's inline datum. */
export function readPeriodState(utxo: UTxO, perPeriodHash: string): PeriodState {
  // WalletDatum = Constr 0 [spenders: Map<ByteArray, Data>, depositors: Map]
  const datum = deserializeDatum(utxo.output.plutusData!) as {
    fields: [{ map: { k: { bytes: string }; v: { fields: [{ int: number }, { int: number }] } }[] }];
  };
  const entry = datum.fields[0].map.find((e) => e.k.bytes === perPeriodHash);
  if (!entry) throw new Error("wallet datum has no period-limit entry");
  return { period: Number(entry.v.fields[0].int), accSpend: Number(entry.v.fields[1].int) };
}

/** Use reference scripts (from `refs`) wherever the parts attach one of them. */
function byReference<T>(parts: T, refs: Map<string, UTxO>): T {
  return mapParts(parts, (p) => {
    if (p.type !== "attached" || typeof p.scriptHash !== "string") return undefined;
    const utxo = refs.get(p.scriptHash);
    if (!utxo) return undefined;
    const { input, utxo: resolved } = referenceInput({ utxo }) as unknown as { input: unknown; utxo: unknown };
    return {
      type: "reference",
      input,
      utxo: resolved,
      version: p.version,
      scriptHash: p.scriptHash,
    };
  });
}

function teamDatum(config: WalletConfig): SettingsDatum {
  return { current: walletConfigToData(config), next: null, nextApply: null };
}

/**
 * An inline-datum UTxO without the provider's `dataHash`. Some indexers (Yaci
 * Store, for datums holding a CBOR map) report a hash that is not the hash of
 * the inline datum they return, which Mesh rightly refuses. Inline datums need
 * no hash, so drop it.
 */
function inlineOnly(utxo: UTxO): UTxO {
  if (!utxo.output.plutusData) return utxo;
  const { dataHash: _drop, ...rest } = utxo.output;
  return { ...utxo, output: rest };
}

/** Min-UTxO for an output carrying a reference script of `bytes`, with margin. */
const refLovelace = (bytes: number) => BigInt(bytes + 400) * 4_310n;

/** A grant account, for funders and team members. */
export class Grant {
  readonly deployment: GrantDeployment;
  readonly scripts: ReturnType<typeof grantScripts>;
  private readonly input: GrantInput;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;

  constructor(input: GrantInput & { deployment: GrantDeployment }) {
    this.input = input;
    this.deployment = input.deployment;
    this.networkId = networkIdOf(input.network);
    this.scripts = grantScripts(input.deployment, this.networkId);
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
      ...(input.evaluator !== undefined ? { evaluator: input.evaluator } : {}),
    });
  }

  /**
   * Open a grant holding `lovelace`, in three transactions (16 KB each at most):
   *
   *   1. the team Settings (members and threshold), the admin guard's stake
   *      registration, and the wallet's one-shot seed at the holder address;
   *      with tranches, then the funder's release Settings in its own;
   *   2. the wallet and spender scripts, published as reference scripts;
   *   3. the account itself: NFT, three rules, the deposit gate, the funding,
   *      and the protocol fee, which the admin guard enforces.
   *
   * The funder's wallet pays and signs. `submit` signs, submits and waits.
   */
  static async open(
    input: GrantInput & {
      funder: TxWallet;
      team: WalletConfig;
      rules: GrantRules;
      applyDelay: number;
      protocol: ProtocolDeployment;
      /** Lovelace the account starts with (the fee is paid on top). */
      lovelace: bigint;
      /** Of `lovelace`, how much stays locked until the funder releases it. */
      locked?: bigint;
      /** A committee as the funder (its keys sign what `submit` is given); `funder` still pays. */
      funderMultisig?: FunderMultisig;
      /** false when the committee's stake credential is already registered (it funds another grant). */
      registerFunder?: boolean;
      submit: (built: BuiltTx) => Promise<string>;
    },
  ): Promise<{ grant: Grant; txs: string[]; mintTx: string; fee: bigint }> {
    const builder = new TxBuilder({ network: input.network, provider: input.provider });
    const networkId = networkIdOf(input.network);
    const opening: string[] = [];

    // 0. A committee funder: register its native script's stake credential
    // (once per committee), so its zero withdrawals can authorise.
    if (input.funderMultisig && input.registerFunder !== false) {
      const native = funderNative(input.funderMultisig);
      const reward = serializeRewardAddress(resolveNativeScriptHash(native), true, networkId);
      const reg = await builder.build(
        [certificate.stakeRegistration({ stake: reward, witness: { native } })],
        { payer: input.funder },
      );
      opening.push(await input.submit(reg));
    }

    const { utxos, changeAddress } = await builder.readPayer(input.funder);
    const teamSeed = utxos[0];
    if (teamSeed === undefined) throw new Error("The funder's wallet has no UTxOs");
    const basis: GuardBasis & { applyDelay: number } = {
      funderKeyHash: keyHashOf(changeAddress),
      ...(input.funderMultisig ? { funderMultisig: input.funderMultisig } : {}),
      refundAddress: changeAddress,
      teamSeed: { txHash: teamSeed.txHash, outputIndex: teamSeed.outputIndex },
      protocol: input.protocol,
      applyDelay: input.applyDelay,
    };
    const holder = holderAddress(basis, networkId);
    const approval = funderApproval(basis);
    const locked = input.locked ?? 0n;
    if (locked < 0n || locked > input.lovelace) throw new Error("The locked part must be between 0 and the grant's amount");
    const releaseSeed = locked > 0n ? utxos[1] : undefined;
    if (locked > 0n && releaseSeed === undefined) {
      throw new Error("A grant with tranches needs two UTxOs in the funder's wallet: send yourself a small amount first");
    }
    const tranches: GrantDeployment["tranches"] = releaseSeed
      ? { seed: { txHash: releaseSeed.txHash, outputIndex: releaseSeed.outputIndex }, locked: Number(locked) }
      : undefined;

    // 1. Team Settings, admin guard registration, wallet seed.
    const first = await builder.build(
      [
        withLovelace(
          launchParts({
            script: teamScript(basis),
            seedUtxo: toMeshUtxo(teamSeed),
            datum: teamDatum(input.team),
            applyAuth: funderCredential(basis),
            ...approval.authorizer && { authorizer: approval.authorizer },
            networkId,
          }),
          "settings",
          TEAM_LOVELACE,
        ),
        basis.funderMultisig ? approval.parts : [],
        registerWithdrawalScript(guardScript("admin", basis, networkId)),
        output({ address: holder, value: { lovelace: SEED_LOVELACE } }),
      ],
      { payer: input.funder },
    );
    const firstTx = await input.submit(first);
    let seedUtxo: UTxO | undefined;
    // A public indexer can serve the tx before its address index catches up.
    for (let i = 0; i < 30 && !seedUtxo; i++) {
      seedUtxo = (await input.provider.fetchAddressUTxOs(holder)).find((u) => u.input.txHash === firstTx);
      if (!seedUtxo) await new Promise((r) => setTimeout(r, 2000));
    }
    if (!seedUtxo) throw new Error("The wallet seed did not appear at the holder address");
    const walletSeed: Seed = { txHash: seedUtxo.input.txHash, outputIndex: seedUtxo.input.outputIndex };

    const draft = { ...basis, walletSeed, rules: input.rules, ...(tranches ? { tranches } : {}) };
    const s = grantScripts(draft, networkId);

    // 1b. With tranches: the funder's release Settings, holding what stays
    // locked, and the floor's reference script. Its own transaction: the
    // library's launch parts label their Settings output, so two launches
    // cannot share one, and the reference scripts fill transaction 2.
    opening.push(firstTx);
    if (tranches && releaseSeed && s.floor) {
      const release = await builder.build(
        [
          output({ address: holder, value: { lovelace: refLovelace(s.floor.code.length / 2) }, scriptRef: s.floor }),
          withLovelace(
            launchParts({
              script: releaseScript({ ...basis, tranches }),
              seedUtxo: toMeshUtxo(releaseSeed),
              datum: { current: tranchesToData(locked), next: null, nextApply: null },
              applyAuth: funderCredential(basis),
              ...approval.authorizer && { authorizer: approval.authorizer },
              networkId,
            }),
            "settings",
            TEAM_LOVELACE,
          ),
          basis.funderMultisig ? approval.parts : [],
        ],
        { payer: input.funder },
      );
      tranches.refTx = await input.submit(release);
      opening.push(tranches.refTx);
    }

    // 2. Reference scripts.

    const refs = await builder.build(
      s.referenced.map((script) =>
        output({
          address: holder,
          value: { lovelace: refLovelace(script.code.length / 2) },
          scriptRef: script,
        }),
      ),
      { payer: input.funder },
    );
    const refsTx = await input.submit(refs);

    // 3. The account, funded, with the fee paid.
    const grant = new Grant({ ...input, deployment: { ...draft, refsTx } });
    const { utxo: protocolUtxo, config } = await readProtocol(input.provider, input.protocol, networkId);
    const fee = feePaid(feeOwed(config, 1, input.lovelace));
    const mint = await builder.build(
      byReference(
        [
          withLovelace(
            walletMintParts({
              script: s.wallet,
              walletTokenName: GRANT_TOKEN_NAME,
              seedUtxo: seedUtxo,
              datum: walletDatum(s.hashes, { period: 0, accSpend: 0 }),
              admin: { kind: "script", hash: hashOf(s.admin) },
              authorizer: { scriptCbor: s.admin.code },
              registerScripts: [...s.spenders, s.gate],
              networkId,
            }),
            "wallet",
            input.lovelace,
          ),
          approval.parts,
          // The grant describes itself: its audit page needs only this tx's hash.
          metadata({ metadataLabel: GRANT_METADATA_LABEL, value: grantRecord(grant.deployment) }),
          referenceInput({ utxo: protocolUtxo }),
          output({ address: configOf(input.protocol).feeAddress, value: { lovelace: fee } }),
        ],
        await grant.refs(),
      ),
      { payer: input.funder },
    );
    const mintTx = await input.submit(mint);
    return { grant, txs: [...opening, refsTx, mintTx], mintTx, fee };
  }

  /** A grant read back from its opening (mint) transaction's metadata. */
  static async fromChain(input: GrantInput, reader: ChainReader, mintTx: string): Promise<Grant> {
    const deployment = await readGrantRecord(reader, mintTx);
    if (!deployment) throw new Error(`${mintTx} is not a grant's opening transaction`);
    return new Grant({ ...input, deployment });
  }

  /** Where this grant's history lives, for `grantHistory`. */
  where() {
    return {
      walletAddress: this.scripts.walletAddress,
      walletUnit: this.scripts.walletUnit,
      teamAddress: this.scripts.teamAddress,
      teamUnit: this.scripts.teamPolicy + SETTINGS_TOKEN_NAME,
      feeAddress: this.deployment.protocol.config.feeAddress,
      refundAddress: this.deployment.refundAddress,
      releaseAddress: this.scripts.releaseAddress,
      releaseUnit: this.scripts.releasePolicy ? this.scripts.releasePolicy + SETTINGS_TOKEN_NAME : null,
    };
  }

  /**
   * The outputs of `tx`, retried for a while: a public indexer behind a CDN
   * can answer 404 for a transaction another of its replicas already serves.
   */
  private async outputsOf(tx: string, tries = 15): Promise<UTxO[]> {
    for (let i = 1; ; i++) {
      try {
        const utxos = await this.input.provider.fetchUTxOs(tx);
        if (utxos.length > 0 || i >= tries) return utxos;
      } catch (e) {
        if (i >= tries) throw e;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  /** The reference-script UTxOs, by script hash. */
  async refs(): Promise<Map<string, UTxO>> {
    const utxos = await this.outputsOf(this.deployment.refsTx);
    const table = new Map<string, UTxO>();
    this.scripts.referenced.forEach((script, i) => {
      const u = utxos.find((x) => x.input.outputIndex === i);
      if (u) table.set(hashOf(script), u);
    });
    const { floor } = this.scripts;
    const floorTx = this.deployment.tranches?.refTx;
    if (floor && floorTx) {
      // Output 0 of the release transaction.
      const u = (await this.outputsOf(floorTx)).find((x) => x.input.outputIndex === 0);
      if (u) table.set(hashOf(floor), u);
    }
    return table;
  }

  /** The account UTxO (the one holding the grant NFT). */
  async walletUtxo(): Promise<UTxO> {
    const utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.walletAddress);
    const found = utxos.find((u) =>
      u.output.amount.some((a) => a.unit === this.scripts.walletUnit && a.quantity === "1"),
    );
    if (!found) throw new Error(`Grant account not found at ${this.scripts.walletAddress}`);
    return inlineOnly(found);
  }

  /** The team Settings UTxO and its datum. */
  async teamUtxo(): Promise<UTxO> {
    const unit = this.scripts.teamPolicy + SETTINGS_TOKEN_NAME;
    const utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.teamAddress);
    const found = utxos.find((u) => u.output.amount.some((a) => a.unit === unit));
    if (!found) throw new Error(`Team settings not found at ${this.scripts.teamAddress}`);
    return inlineOnly(found);
  }

  /** How this grant's funder approves a transaction (see `funderApproval`). */
  private approval() {
    return funderApproval(this.deployment);
  }

  /** The committee's zero withdrawal, for parts the library built with a manual authorizer. */
  private committeeParts(): PartEntry[] {
    return this.deployment.funderMultisig ? this.approval().parts : [];
  }

  /** The funder's release Settings UTxO (grants with tranches only). */
  async releaseUtxo(): Promise<UTxO> {
    const { releaseAddress, releasePolicy } = this.scripts;
    if (!releaseAddress || !releasePolicy) throw new Error("This grant has no tranches");
    const unit = releasePolicy + SETTINGS_TOKEN_NAME;
    const found = (await this.input.provider.fetchAddressUTxOs(releaseAddress)).find((u) =>
      u.output.amount.some((a) => a.unit === unit),
    );
    if (!found) throw new Error(`Release settings not found at ${releaseAddress}`);
    return inlineOnly(found);
  }

  /** What is still locked, and any release the funder has announced. */
  async tranches(): Promise<{ locked: bigint; pending: { locked: bigint; applyAfter: number } | null } | null> {
    if (!this.scripts.release) return null;
    return decodeReleaseSettings(await this.releaseUtxo()).view;
  }

  /**
   * Announce a release: after the delay, only `locked` stays held back.
   * Funder only. Returns the earliest time it can be applied.
   */
  async proposeRelease(funder: TxWallet, locked: bigint, now?: number): Promise<{ built: BuiltTx; applyAfter: number }> {
    if (!this.scripts.release) throw new Error("This grant has no tranches");
    const validFrom = now ?? (await chainTime(this.input.provider as IFetcher));
    const utxo = await this.releaseUtxo();
    const timing = { validFrom, applyDelay: this.deployment.applyDelay, ttlMs: PROPOSE_TTL_MS };
    const parts = proposeParts({
      ...timing,
      script: this.scripts.release,
      settingsUtxo: utxo,
      datum: decodeReleaseSettings(utxo).datum,
      newValue: tranchesToData(locked),
      proposeAuth: funderCredential(this.deployment),
      ...this.approval().authorizer && { authorizer: this.approval().authorizer },
    });
    const built = await this.builder.build([parts, this.committeeParts()], { payer: funder });
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  /** Apply an announced release (funder only, after the delay). */
  async applyRelease(funder: TxWallet, now?: number): Promise<BuiltTx> {
    if (!this.scripts.release) throw new Error("This grant has no tranches");
    const validFrom = now ?? (await chainTime(this.input.provider as IFetcher));
    const utxo = await this.releaseUtxo();
    const parts = applyParts({
      script: this.scripts.release,
      settingsUtxo: utxo,
      datum: decodeReleaseSettings(utxo).datum,
      validFrom,
      applyAuth: funderCredential(this.deployment),
      ...this.approval().authorizer && { authorizer: this.approval().authorizer },
    });
    return this.builder.build([parts, this.committeeParts()], { payer: funder });
  }

  /** Lovelace held by the account. */
  async balance(): Promise<bigint> {
    const u = await this.walletUtxo();
    return BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
  }

  /**
   * Build a deposit of `lovelace` into the account, paid by `wallet`, with the
   * protocol fee on it. `fee` overrides the amount paid (the attack panel uses
   * it to show the deposit gate refusing a short fee).
   */
  async fund(wallet: TxWallet, lovelace: bigint, opts: { fee?: bigint } = {}): Promise<BuiltTx> {
    const walletUtxo = await this.walletUtxo();
    const period = readPeriodState(walletUtxo, this.scripts.hashes.perPeriod);
    const { utxo: protocolUtxo, config } = await readProtocol(
      this.input.provider,
      this.deployment.protocol,
      this.networkId,
    );
    const fee = opts.fee ?? feePaid(feeOwed(config, 0, lovelace));
    const parts = [
      walletDepositParts({
        script: this.scripts.wallet,
        walletUtxo,
        datum: walletDatum(this.scripts.hashes, period),
        deposit: [{ unit: "lovelace", quantity: lovelace.toString() }],
        depositorScripts: [this.scripts.gate],
      }),
      referenceInput({ utxo: protocolUtxo }),
      fee > 0n ? output({ address: configOf(this.deployment.protocol).feeAddress, value: { lovelace: fee } }) : [],
    ];
    return this.builder.build(byReference(parts, await this.refs()), { payer: wallet });
  }

  /**
   * Build a payment of `lovelace` to `payee`, signed by `signers` (team key
   * hashes) and paid for by `member`, whose change address must be on the
   * payee list. The validity window sits inside the current period, as the
   * period cap requires. A payment that breaks a rule fails to build: the
   * scripts are evaluated before anything is signed.
   */
  async pay(input: {
    member: TxWallet;
    signers: string[];
    payee: string;
    lovelace: bigint;
    now?: number;
    /**
     * For the threat tests only: build the payment as an attacker would, with
     * a forged running total in the continuing datum or a validity window
     * that runs past the end of the period. The scripts must refuse both.
     */
    tamper?: { accSpend?: number; validUntil?: number };
  }): Promise<BuiltTx> {
    const { periodMs } = this.deployment.rules;
    const now = input.now ?? (await chainTime(this.input.provider as IFetcher));
    const validFrom = slotStart(this.builder, now);
    const periodEnd = (Math.floor(validFrom / periodMs) + 1) * periodMs;
    const validUntil = input.tamper?.validUntil ?? Math.min(slotStart(this.builder, now + PROPOSE_TTL_MS), periodEnd);

    const walletUtxo = await this.walletUtxo();
    const prev = readPeriodState(walletUtxo, this.scripts.hashes.perPeriod);
    const accSpend = (prev.period === periodEnd ? prev.accSpend : 0) + Number(input.lovelace);
    const changeAmount: Asset[] = walletUtxo.output.amount.map((a) =>
      a.unit === "lovelace"
        ? { unit: a.unit, quantity: (BigInt(a.quantity) - input.lovelace).toString() }
        : a,
    );
    const parts = walletSpendParts({
      script: this.scripts.wallet,
      walletUtxo,
      settingsUtxo: await this.teamUtxo(),
      datum: walletDatum(this.scripts.hashes, { period: periodEnd, accSpend: input.tamper?.accSpend ?? accSpend }),
      payoutAddress: input.payee,
      payoutAmount: [{ unit: "lovelace", quantity: input.lovelace.toString() }],
      changeAmount,
      signers: input.signers,
      spenderScripts: this.scripts.spenders,
      validFrom,
      validUntil,
    });
    const withFloor = this.scripts.release ? [parts, referenceInput({ utxo: await this.releaseUtxo() })] : parts;
    return this.builder.build(byReference(withFloor, await this.refs()), { payer: input.member });
  }

  /**
   * Build a proposal to replace the team (members and threshold). Only the
   * funder can sign it. Returns the earliest time it can be applied.
   */
  async proposeTeam(
    funder: TxWallet,
    team: WalletConfig,
    now?: number,
    /** For the threat tests only: claim another key as the proposer. */
    asKey?: string,
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const validFrom = now ?? (await chainTime(this.input.provider as IFetcher));
    const utxo = await this.teamUtxo();
    const timing = { validFrom, applyDelay: this.deployment.applyDelay, ttlMs: PROPOSE_TTL_MS };
    const parts = proposeParts({
      ...timing,
      script: this.scripts.team,
      settingsUtxo: utxo,
      datum: decodeTeamSettings(utxo).datum,
      newValue: walletConfigToData(team),
      proposeAuth: asKey ? key(asKey) : funderCredential(this.deployment),
      ...!asKey && this.approval().authorizer && { authorizer: this.approval().authorizer },
    });
    const built = await this.builder.build([parts, asKey ? [] : this.committeeParts()], { payer: funder });
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  /** Build the apply of a pending team change (funder only, after the delay). */
  async applyTeam(funder: TxWallet, now?: number): Promise<BuiltTx> {
    const validFrom = now ?? (await chainTime(this.input.provider as IFetcher));
    const utxo = await this.teamUtxo();
    const parts = applyParts({
      script: this.scripts.team,
      settingsUtxo: utxo,
      datum: decodeTeamSettings(utxo).datum,
      validFrom,
      applyAuth: funderCredential(this.deployment),
      ...this.approval().authorizer && { authorizer: this.approval().authorizer },
    });
    return this.builder.build([parts, this.committeeParts()], { payer: funder });
  }

  /**
   * Give notice to close: propose an empty team. Once it applies, after the
   * grant's delay, the team can sign nothing and the funder may close. Until
   * then the team keeps paying inside the rules.
   */
  async giveNotice(funder: TxWallet, now?: number): Promise<{ built: BuiltTx; applyAfter: number }> {
    return this.proposeTeam(funder, FROZEN_TEAM, now);
  }

  /**
   * Build the close: burn the NFT and send everything the account holds to
   * the refund address (the admin guard refuses anything less). Needs the
   * notice applied first (`giveNotice`, then `applyTeam`): the guard reads the
   * team Settings and refuses while the team has members. `refundTo`
   * overrides the destination (the attack panel uses it).
   */
  async close(funder: TxWallet, opts: { refundTo?: string } = {}): Promise<BuiltTx> {
    const walletUtxo = await this.walletUtxo();
    const held = BigInt(walletUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
    const parts = [
      walletCloseParts({
        script: this.scripts.wallet,
        walletTokenName: GRANT_TOKEN_NAME,
        walletUtxo,
        admin: { kind: "script", hash: hashOf(this.scripts.admin) },
        authorizer: { scriptCbor: this.scripts.admin.code },
        deregisterScripts: [...this.scripts.spenders, this.scripts.gate],
      }),
      this.approval().parts,
      referenceInput({ utxo: await this.teamUtxo() }),
      output({
        address: opts.refundTo ?? this.deployment.refundAddress,
        value: { lovelace: held },
      }),
    ];
    return this.builder.build(byReference(parts, await this.refs()), { payer: funder });
  }

  /** After closing: return the seed-holder's reference-script deposits. */
  async reclaim(funder: TxWallet): Promise<BuiltTx> {
    const utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.holder);
    if (utxos.length === 0) throw new Error("Nothing to reclaim");
    return this.builder.build(
      utxos.map((utxo) => spend.pubKey({ utxo })),
      { payer: funder },
    );
  }
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
  list?: PlutusJson[];
};

const constrIndex = (v: PlutusJson | undefined): number | null =>
  typeof v?.constructor === "number" || typeof v?.constructor === "bigint" ? Number(v.constructor) : null;

/** Decode a WalletConfig (`Constr 0 [members, threshold]`). */
export function decodeTeam(v: PlutusJson | undefined): WalletConfig {
  if (constrIndex(v) !== 0 || !v?.fields?.[0]?.list || v.fields[1]?.int === undefined) {
    throw new Error("Team settings value is not a WalletConfig");
  }
  return {
    members: v.fields[0].list.map((m) => m.bytes ?? ""),
    threshold: Number(v.fields[1].int),
  };
}

/** The team Settings datum: the current team and any pending change. */
export function decodeTeamSettings(utxo: UTxO): {
  datum: SettingsDatum;
  current: WalletConfig;
  pending: { team: WalletConfig; applyAfter: number } | null;
} {
  const json = deserializeDatum<PlutusJson>(utxo.output.plutusData!);
  const [cur, next, nextApply] = json.fields ?? [];
  const current = decodeTeam(cur);
  const pending =
    constrIndex(next) === 0 && constrIndex(nextApply) === 0
      ? { team: decodeTeam(next!.fields![0]), applyAfter: Number(nextApply!.fields![0]!.int) }
      : null;
  return {
    current,
    pending,
    datum: {
      current: walletConfigToData(current),
      next: pending ? walletConfigToData(pending.team) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}

/** The release Settings datum: what is locked now, and any announced release. */
export function decodeReleaseSettings(utxo: UTxO): {
  datum: SettingsDatum;
  view: { locked: bigint; pending: { locked: bigint; applyAfter: number } | null };
} {
  const json = deserializeDatum<PlutusJson>(utxo.output.plutusData!);
  const [cur, next, nextApply] = json.fields ?? [];
  const lockedOf = (v: PlutusJson | undefined) => {
    if (constrIndex(v) !== 0 || v?.fields?.[0]?.int === undefined) throw new Error("Release settings value is not Tranches");
    return BigInt(v.fields[0].int);
  };
  const locked = lockedOf(cur);
  const pending =
    constrIndex(next) === 0 && constrIndex(nextApply) === 0
      ? { locked: lockedOf(next!.fields![0]), applyAfter: Number(nextApply!.fields![0]!.int) }
      : null;
  return {
    view: { locked, pending },
    datum: {
      current: tranchesToData(locked),
      next: pending ? tranchesToData(pending.locked) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}
