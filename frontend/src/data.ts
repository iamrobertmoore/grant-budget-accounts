import {
  configOf,
  decodeTeamSettings,
  Grant,
  type GrantEvent,
  grantHistory,
  type ProtocolDeployment,
  readPeriodState,
} from "grant-budget-accounts-off-chain/browser";

import { networkInput, provider, reader } from "./chain";
import { NETWORK } from "./chain";

// Everything the audit page shows, read from public chain data only.

/** A refused attempt: what it tried to pay, and for the weekly cap the week's total it would have reached (lovelace, as strings). */
export type Refusal = { attempt: string; script: string; tx: string; lovelace?: string; reached?: string };

/** A published deployment: a grant opened by the project's scripts. */
type Showcase = {
  network: string;
  mintTx: string;
  teamAddress?: string;
  teamKeyHash?: string;
  teamSigningKey?: string;
  contractorAddress?: string;
  refused?: Refusal[];
};

const files = import.meta.glob<{ default: unknown }>("../../deployments/*.json", { eager: true });

/** Grants the project published, newest first, for this network. */
export const published: (Showcase & { title: string; open: boolean })[] = [];
for (const [path, mod] of Object.entries(files)) {
  const d = mod.default as Showcase;
  if (d.network !== NETWORK) continue;
  if (path.endsWith("-showcase.json") && d.mintTx) {
    published.unshift({ ...d, title: "Try to take this grant", open: true });
  }
}
// The other published grants go after the showcase, which stays first.
const LATER: [string, string][] = [
  ["-milestones.json", "A grant paid by milestones"],
  ["-committee.json", "A grant owned by a 2-of-3 committee"],
];
for (const [suffix, title] of LATER) {
  for (const [path, mod] of Object.entries(files)) {
    const d = mod.default as Showcase;
    if (d.network === NETWORK && path.endsWith(suffix) && d.mintTx) published.push({ ...d, title, open: true });
  }
}

/** Refusals known for a grant: published ones plus those made in this browser. */
export function knownRefusals(mintTx: string): Refusal[] {
  const fromFiles = published.find((p) => p.mintTx === mintTx)?.refused ?? [];
  const local = JSON.parse(localStorage.getItem(`refused:${mintTx}`) ?? "[]") as Refusal[];
  const seen = new Set<string>();
  return [...fromFiles, ...local].filter((r) => (seen.has(r.tx) ? false : (seen.add(r.tx), true)));
}

export function rememberRefusal(mintTx: string, r: Refusal): void {
  const local = JSON.parse(localStorage.getItem(`refused:${mintTx}`) ?? "[]") as Refusal[];
  localStorage.setItem(`refused:${mintTx}`, JSON.stringify([...local, r]));
}

export type GrantState = {
  mintTx: string;
  grant: Grant;
  open: boolean;
  balance: bigint;
  funded: bigint;
  paid: bigint;
  period: { end: number; spent: bigint; current: boolean };
  team: { members: string[]; threshold: number };
  pending: { members: string[]; threshold: number; applyAfter: number } | null;
  /** Milestone tranches: what stays locked until the funder releases it (null: no tranches). */
  tranches: { locked: bigint; pending: { locked: bigint; applyAfter: number } | null } | null;
  fee: { flat: bigint; bps: number; address: string };
  events: GrantEvent[];
  refusals: Refusal[];
  largestPaid: bigint;
};

const cache = new Map<string, Promise<Grant>>();

export function grantFor(mintTx: string): Promise<Grant> {
  if (!cache.has(mintTx)) {
    const p = Grant.fromChain({ provider, network: networkInput }, reader, mintTx);
    p.catch(() => cache.delete(mintTx));
    cache.set(mintTx, p);
  }
  return cache.get(mintTx)!;
}

export async function loadGrant(mintTx: string): Promise<GrantState> {
  const grant = await grantFor(mintTx);
  const refusals = knownRefusals(mintTx);
  const [events, wallet, teamUtxo, tranches] = await Promise.all([
    grantHistory(reader, grant.where(), refusals.map((r) => r.tx)),
    grant.walletUtxo().catch(() => null),
    grant.teamUtxo().catch(() => null),
    grant.tranches().catch(() => null),
  ]);
  const funded = events.reduce(
    (n, e) => (e.kind === "opened" || e.kind === "topped-up" ? n + e.lovelace : n),
    0n,
  );
  const payments = events.filter((e): e is Extract<GrantEvent, { kind: "paid" }> => e.kind === "paid");
  const paid = payments.reduce((n, e) => n + e.lovelace, 0n);
  const balance = wallet ? BigInt(wallet.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0") : 0n;
  const state = wallet ? readPeriodState(wallet, grant.scripts.hashes.perPeriod) : { period: 0, accSpend: 0 };
  const now = Date.now();
  const team = teamUtxo ? decodeTeamSettings(teamUtxo) : null;
  const cfg = configOf(grant.deployment.protocol);
  return {
    mintTx,
    grant,
    open: wallet !== null,
    balance,
    funded,
    paid,
    period: { end: state.period, spent: BigInt(state.accSpend), current: state.period > now },
    team: team?.current ?? { members: [], threshold: 0 },
    pending: team?.pending ? { ...team.pending.team, applyAfter: team.pending.applyAfter } : null,
    tranches,
    fee: { flat: BigInt(cfg.flatFee), bps: cfg.feeBps, address: cfg.feeAddress },
    events,
    refusals,
    largestPaid: payments.reduce((m, e) => (e.lovelace > m ? e.lovelace : m), 0n),
  };
}

/** The published team key of a showcase grant, if this grant has one. */
export function publishedTeamKey(mintTx: string): Showcase | null {
  const s = published.find((p) => p.mintTx === mintTx && p.teamSigningKey);
  return s ?? null;
}

/** The fee protocol grants opened here pay into. */
export function protocolDeployment(): ProtocolDeployment | null {
  const f = Object.entries(files).find(([p]) => p.endsWith(`/${NETWORK}-protocol.json`));
  return f ? (f[1].default as ProtocolDeployment) : null;
}
