import {
  type Asset,
  type BuiltTx,
  deserializeAddress,
  deserializeDatum,
  type IFetcher,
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
  applyParts,
  fullRecipientAllowListScript,
  launchParts,
  lovelaceSpendingLimitScript,
  lovelaceSpendingPeriodLimitScript,
  proposalTiming,
  proposeParts,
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

import type { GiftCardProvider } from "./contract.js";
import { chainTime, PROPOSE_TTL_MS } from "./settings.js";

// A grant budget account: one library Smart wallet holding the grant, with
// three stock spender scripts that every payment must pass, and one library
// Settings instance holding who may pay (the team's keys and how many must
// sign). Everything on chain here is the unmodified contracts-library.
//
//   per-payment cap  lovelace_spending_limit        net outflow < cap
//   per-period cap   lovelace_spending_period_limit  sum per fixed period <= cap
//   payee list       full_recipient_allow_list       every output's address
//
// Only the funder can propose a change to the team, and it takes effect only
// after the Settings apply delay. The funder closes the account and takes back
// whatever is left.

/** Lovelace locked with the team Settings: room for a team of about ten. */
export const TEAM_LOVELACE = 3_000_000n;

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
  funderKeyHash: string;
  /** Seed of the team Settings instance. */
  teamSeed: { txHash: string; outputIndex: number };
  /** Seed of the wallet (the one-shot NFT). */
  walletSeed: { txHash: string; outputIndex: number };
  /** Minimum ms between a team-change proposal and its apply. */
  applyDelay: number;
  rules: GrantRules;
};

export type GrantInput = {
  provider: GiftCardProvider;
  network: NetworkInput;
};

const key = (hash: string) => ({ kind: "key", hash }) as const;

function networkIdOf(network: NetworkInput): 0 | 1 {
  return networkConfig(network).networkId === 1 ? 1 : 0;
}

/** Payment key hash behind an address. */
export function keyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`${address} has no payment key`);
  return pubKeyHash;
}

/** The team Settings script: only the funder may propose or apply. */
export function teamScript(d: GrantDeployment): PlutusScript {
  return settingsScript({
    seedUtxo: d.teamSeed,
    proposeAuth: key(d.funderKeyHash),
    applyAuth: key(d.funderKeyHash),
    applyDelay: d.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });
}

/** Every script of a grant, derived from its deployment. */
export function grantScripts(d: GrantDeployment, networkId: 0 | 1) {
  const team = teamScript(d);
  const teamPolicy = resolveScriptHash(team.code, team.version);
  const wallet = smartWalletScript({
    seedUtxo: d.walletSeed,
    settingsPolicy: teamPolicy,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: GRANT_TOKEN_NAME,
    admin: key(d.funderKeyHash),
  });
  const walletHash = resolveScriptHash(wallet.code, wallet.version);
  const pin = { wallet: { kind: "script", hash: walletHash } as const, walletTokenName: GRANT_TOKEN_NAME };
  const perPayment = lovelaceSpendingLimitScript({ ...pin, bound: d.rules.perPaymentCap });
  const perPeriod = lovelaceSpendingPeriodLimitScript({
    ...pin,
    interval: d.rules.periodMs,
    maxSpend: d.rules.periodCap,
  });
  const payees = fullRecipientAllowListScript({ ...pin, allowed: d.rules.payees });
  const hash = (s: PlutusScript) => resolveScriptHash(s.code, s.version);
  return {
    team,
    teamPolicy,
    teamAddress: settingsScriptAddress(team, networkId),
    wallet,
    walletHash,
    walletAddress: smartWalletScriptAddress(wallet, networkId),
    walletUnit: walletHash + GRANT_TOKEN_NAME,
    spenders: [perPayment, perPeriod, payees],
    hashes: { perPayment: hash(perPayment), perPeriod: hash(perPeriod), payees: hash(payees) },
  };
}

/** Spending-period state as stored in the wallet datum. */
export type PeriodState = { period: number; accSpend: number };

function walletDatum(
  hashes: { perPayment: string; perPeriod: string; payees: string },
  period: PeriodState,
): WalletDatum {
  return {
    spenders: [
      { scriptHash: hashes.perPayment, data: 0 },
      { scriptHash: hashes.perPeriod, data: spendingPeriodStateToData(period) },
      { scriptHash: hashes.payees, data: 0 },
    ],
    depositors: [],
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

/**
 * Set the lovelace of the parts' output labelled `label`. The library's mint
 * and launch parts lock a 1.5 ADA minimum: a grant is funded in its mint, and
 * the team Settings gets headroom for a larger pending team.
 */
function withLovelace<T>(parts: T, label: string, lovelace: bigint): T {
  const walk = (p: unknown): unknown => {
    if (Array.isArray(p)) return p.map(walk);
    const part = p as { kind?: string; label?: string; output?: { amount: { coin: string } } };
    if (part && part.kind === "output" && part.label === label && part.output) {
      return { ...part, output: { ...part.output, amount: { ...part.output.amount, coin: lovelace.toString() } } };
    }
    return p;
  };
  return walk(parts) as T;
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
  const { dataHash: _drop, ...output } = utxo.output;
  return { ...utxo, output };
}

/** A grant account, for funders and team members. */
export class Grant {
  readonly deployment: GrantDeployment;
  readonly scripts: ReturnType<typeof grantScripts>;
  private readonly input: GrantInput;
  private readonly builder: TxBuilder;

  constructor(input: GrantInput & { deployment: GrantDeployment }) {
    this.input = input;
    this.deployment = input.deployment;
    this.scripts = grantScripts(input.deployment, networkIdOf(input.network));
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  /**
   * Open a grant in two transactions (one would exceed the 16 KB limit):
   * launch the team Settings (members and threshold), then mint the account
   * with its three rules, holding `lovelace`. The funder's wallet pays, signs
   * and supplies both one-shot seeds. `submit` signs, submits and waits for
   * each transaction. Top the account up later with `fund`.
   */
  static async open(
    input: GrantInput & {
      funder: TxWallet;
      team: WalletConfig;
      rules: GrantRules;
      applyDelay: number;
      /** Lovelace the account starts with. */
      lovelace: bigint;
      submit: (built: BuiltTx) => Promise<string>;
    },
  ): Promise<{ grant: Grant; txs: string[] }> {
    const builder = new TxBuilder({ network: input.network, provider: input.provider });
    const networkId = networkIdOf(input.network);

    // 1. The team Settings: who may pay, changed only by the funder, late.
    const first = await builder.readPayer(input.funder);
    const teamSeed = first.utxos[0];
    if (teamSeed === undefined) throw new Error("The funder's wallet has no UTxOs");
    const funderKeyHash = keyHashOf(first.changeAddress);
    const teamOnly = {
      funderKeyHash,
      teamSeed: { txHash: teamSeed.txHash, outputIndex: teamSeed.outputIndex },
      applyDelay: input.applyDelay,
    };
    const launch = await builder.build(
      withLovelace(launchParts({
        script: teamScript({ ...teamOnly, walletSeed: teamOnly.teamSeed, rules: input.rules }),
        seedUtxo: toMeshUtxo(teamSeed),
        datum: teamDatum(input.team),
        applyAuth: key(funderKeyHash),
        networkId,
      }), "settings", TEAM_LOVELACE),
      { payer: input.funder },
    );
    const teamTx = await input.submit(launch);

    // 2. The account: its seed is any UTxO the funder holds now.
    const second = await builder.readPayer(input.funder);
    const walletSeed = second.utxos[0];
    if (walletSeed === undefined) throw new Error("The funder's wallet has no UTxOs");
    const deployment: GrantDeployment = {
      ...teamOnly,
      walletSeed: { txHash: walletSeed.txHash, outputIndex: walletSeed.outputIndex },
      rules: input.rules,
    };
    const grant = new Grant({ ...input, deployment });
    const s = grant.scripts;
    const mint = await builder.build(
      withLovelace(
        walletMintParts({
          script: s.wallet,
          walletTokenName: GRANT_TOKEN_NAME,
          seedUtxo: toMeshUtxo(walletSeed),
          datum: walletDatum(s.hashes, { period: 0, accSpend: 0 }),
          admin: key(funderKeyHash),
          registerScripts: s.spenders,
          networkId,
        }),
        "wallet",
        input.lovelace,
      ),
      { payer: input.funder },
    );
    const mintTx = await input.submit(mint);
    return { grant, txs: [teamTx, mintTx] };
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

  /** Lovelace held by the account. */
  async balance(): Promise<bigint> {
    const u = await this.walletUtxo();
    return BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
  }

  /** Build a deposit of `lovelace` into the account, paid by `wallet`. */
  async fund(wallet: TxWallet, lovelace: bigint): Promise<BuiltTx> {
    const walletUtxo = await this.walletUtxo();
    const period = readPeriodState(walletUtxo, this.scripts.hashes.perPeriod);
    const parts = walletDepositParts({
      script: this.scripts.wallet,
      walletUtxo,
      datum: walletDatum(this.scripts.hashes, period),
      deposit: [{ unit: "lovelace", quantity: lovelace.toString() }],
    });
    return this.builder.build(parts, { payer: wallet });
  }

  /**
   * Build a payment of `lovelace` to `payee`, signed by `signers` (team key
   * hashes) and paid for by `member`, whose change address must be on the
   * payee list. The validity window sits inside the current period, as the
   * period cap requires. Builds even when a rule will reject it: the chain
   * (or the local evaluator) is the judge.
   */
  async pay(input: {
    member: TxWallet;
    signers: string[];
    payee: string;
    lovelace: bigint;
    now?: number;
  }): Promise<BuiltTx> {
    const { periodMs } = this.deployment.rules;
    const now = input.now ?? (await chainTime(this.input.provider as IFetcher));
    const validFrom = slotStart(this.builder, now);
    const periodEnd = (Math.floor(validFrom / periodMs) + 1) * periodMs;
    const validUntil = Math.min(slotStart(this.builder, now + PROPOSE_TTL_MS), periodEnd);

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
      datum: walletDatum(this.scripts.hashes, { period: periodEnd, accSpend }),
      payoutAddress: input.payee,
      payoutAmount: [{ unit: "lovelace", quantity: input.lovelace.toString() }],
      changeAmount,
      signers: input.signers,
      spenderScripts: this.scripts.spenders,
      validFrom,
      validUntil,
    });
    return this.builder.build(parts, { payer: input.member });
  }

  /**
   * Build a proposal to replace the team (members and threshold). Only the
   * funder can sign it. Returns the earliest time it can be applied.
   */
  async proposeTeam(
    funder: TxWallet,
    team: WalletConfig,
    now?: number,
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
      proposeAuth: key(this.deployment.funderKeyHash),
    });
    const built = await this.builder.build(parts, { payer: funder });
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
      applyAuth: key(this.deployment.funderKeyHash),
    });
    return this.builder.build(parts, { payer: funder });
  }

  /** Build the close: burn the NFT; everything left returns to the funder. */
  async close(funder: TxWallet): Promise<BuiltTx> {
    const parts = walletCloseParts({
      script: this.scripts.wallet,
      walletTokenName: GRANT_TOKEN_NAME,
      walletUtxo: await this.walletUtxo(),
      admin: key(this.deployment.funderKeyHash),
      deregisterScripts: this.scripts.spenders,
    });
    return this.builder.build(parts, { payer: funder });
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
