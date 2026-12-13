import { capScripts, type GrantState, triedOf } from "../data";
import type { Gate, Packet } from "../engine";
import { tickerOf } from "../format";

/** One gate per spending script, in the order the engine draws them. */
export function gatesFor(s: GrantState): Gate[] {
  const r = s.grant.deployment.rules;
  const caps = capScripts(s.budget);
  return [
    { label: "Listed payees only", short: "Payee", script: "full_recipient_allow_list" },
    { label: `Under ${s.fmt(BigInt(r.perPaymentCap))} a payment`, short: "Cap", script: caps.perPayment },
    { label: `${s.fmt(BigInt(r.periodCap))} a week`, short: "Week", script: caps.perPeriod },
    ...(s.grant.deployment.tranches ? [{ label: "Locked tranche", short: "Lock", script: "tranche_floor" }] : []),
  ];
}

/** The grant's own history as engine packets: newest refusal first, alternating with payments. */
export function replayFor(s: GrantState, gates: Gate[]): { packets: Packet[]; paid: number; refused: number } {
  const gateOf = new Map(gates.map((g, i) => [g.script, i]));
  const newest = [...s.events].reverse();
  const refused: Packet[] = newest.flatMap((e) => {
    if (e.kind !== "refused") return [];
    const r = s.refusals.find((x) => x.tx === e.tx);
    const at = r ? gateOf.get(r.script) : undefined;
    const tried = r ? triedOf(r) : undefined;
    return r && at !== undefined ? [{ amount: tried !== undefined ? s.fmt(tried) : tickerOf(s.budget), refusedAt: at }] : [];
  });
  const paid: Packet[] = newest.flatMap((e) => (e.kind === "paid" ? [{ amount: s.fmt(e.amount), refusedAt: null }] : []));
  const packets: Packet[] = [];
  for (let i = 0; i < Math.max(refused.length, paid.length); i++) {
    if (refused[i]) packets.push(refused[i]!);
    if (paid[i]) packets.push(paid[i]!);
  }
  return { packets, paid: paid.length, refused: refused.length };
}
