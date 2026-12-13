import type { GrantEvent } from "grant-budget-accounts-off-chain/browser";

import { explorer } from "../chain";
import { capScripts, type GrantState, loadGrant, published, publishedTeamKey, triedOf } from "../data";
import { append, clear, h } from "../dom";
import { ada, day, duration, short } from "../format";
import { status, verdictPanel } from "../status";
import { engineConsole } from "../engine";
import { gatesFor, replayFor } from "./replay";
import { connected } from "../wallet";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The public audit page: no wallet, every figure read from the chain.

const SCRIPT_RIM: Record<string, string> = {
  lovelace_spending_limit: "per-payment cap",
  lovelace_spending_period_limit: "weekly cap",
  asset_spending_limit: "per-payment cap",
  asset_spending_period_limit: "weekly cap",
  full_recipient_allow_list: "payee list",
  grant_guard: "grant guard",
  tranche_floor: "milestone lock",
};

export function payeeName(s: GrantState, address: string): string {
  const showcase = publishedTeamKey(s.mintTx);
  const pub = showcase ?? published.find((p) => p.mintTx === s.mintTx);
  const named = pub?.payeeNames?.[address];
  if (named) return named;
  if (pub?.contractorAddress === address) return "Contractor";
  if (pub?.teamAddress === address) return showcase ? "Team (public key)" : "Team";
  if (address === s.grant.deployment.refundAddress) return "Funder";
  return "";
}

/** A scale with ticks, a fill, the cap and optional refused-attempt marks. */
const when = (t: number) =>
  new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function scale(value: bigint, max: bigint, opts: { ink?: "allowed" | "funder"; cap?: bigint; attempts?: bigint[]; locked?: bigint; fmt?: (n: bigint) => string } = {}) {
  const pct = (v: bigint) => (max > 0n ? Math.min(100, Number((v * 10000n) / max) / 100) : 0);
  const full = opts.cap !== undefined && value >= opts.cap;
  return h(
    "div",
    { class: "scale", role: "presentation" },
    h(
      "div",
      { class: "track" },
      h("div", {
        class: `fill${opts.ink === "funder" ? " funder" : ""}${full ? " full" : ""}`,
        style: `width:${pct(value)}%`,
      }),
      opts.locked ? h("div", { class: "locked", style: `width:${pct(opts.locked)}%` }) : null,
    ),
    opts.locked ? h("div", { class: "tick cap", style: `left:${pct(opts.locked)}%` }) : null,
    [1, 2, 3].map((q) => h("div", { class: "tick", style: `left:${q * 25}%` })),
    opts.cap !== undefined ? h("div", { class: "tick cap", style: `left:${pct(opts.cap)}%` }) : null,
    (opts.attempts ?? []).map((a) => h("div", { class: "attempt", style: `left:${pct(a)}%`, title: `Refused: ${(opts.fmt ?? ada)(a)}` })),
  );
}

function meters(s: GrantState) {
  const r = s.grant.deployment.rules;
  const periodCap = BigInt(r.periodCap);
  const perCap = BigInt(r.perPaymentCap);
  const weekSpent = s.period.current ? s.period.spent : 0n;
  const weekAttempts = s.refusals.filter((x) => x.reached).map((x) => BigInt(x.reached!));
  const capScript = capScripts(s.budget).perPayment;
  const payAttempts = s.refusals.filter((x) => x.script === capScript && triedOf(x) !== undefined).map((x) => triedOf(x)!);
  const weekMax = weekAttempts.some((a) => a > periodCap) ? periodCap + periodCap / 4n : periodCap;
  const periodLabel = duration(r.periodMs) === "7 days" ? "This week" : `This period (${duration(r.periodMs)})`;
  return h(
    "section",
    { class: "sheet sheet-pad meters", "aria-label": "Budget" },
    h(
      "div",
      { class: "meter" },
      h(
        "div",
        { class: "meter-top" },
        h("span", { class: "meter-label" }, s.open ? "Left in the grant" : "Closed: refunded to the funder"),
        h("span", { class: "meter-figure" }, s.fmt(s.balance), h("small", {}, `of ${s.fmt(s.funded)} funded`)),
      ),
      scale(s.balance, s.funded > 0n ? s.funded : 1n, { ink: "funder", ...(s.open && s.tranches?.locked ? { locked: s.tranches.locked } : {}) }),
      h("p", { class: "meter-note" }, `${s.fmt(s.paid)} paid out in ${plural(s.events.filter((e) => e.kind === "paid").length, "payment")}.`),
      s.open && s.tranches?.locked
        ? h("p", { class: "meter-note" },
            h("strong", {}, `${s.fmt(s.tranches.locked)} locked`), ` until the funder releases the next milestone. ${s.fmt(s.balance > s.tranches.locked ? s.balance - s.tranches.locked : 0n)} can be spent now.`,
            s.tranches.pending ? ` A release down to ${s.fmt(s.tranches.pending.locked)} is announced for ${when(s.tranches.pending.applyAfter)}.` : "")
        : null,
    ),
    h(
      "div",
      { class: "meter" },
      h(
        "div",
        { class: "meter-top" },
        h("span", { class: "meter-label" }, periodLabel),
        h("span", { class: "meter-figure" }, s.fmt(weekSpent), h("small", {}, `of ${s.fmt(periodCap)} allowed`)),
      ),
      scale(weekSpent, weekMax, { cap: periodCap, attempts: weekAttempts, fmt: s.fmt }),
      h(
        "p",
        { class: "meter-note" },
        s.period.current
          ? `${s.fmt(periodCap - weekSpent)} can still go out before ${new Date(s.period.end).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`
          : `Nothing paid this period yet. The cap resets every ${duration(r.periodMs)}.`,
      ),
    ),
    h(
      "div",
      { class: "meter" },
      h(
        "div",
        { class: "meter-top" },
        h("span", { class: "meter-label" }, "One payment"),
        h("span", { class: "meter-figure" }, "under ", s.fmt(perCap), h("small", {}, `largest so far ${s.fmt(s.largestPaid)}`)),
      ),
      scale(s.largestPaid, perCap + perCap / 2n, { cap: perCap, attempts: payAttempts, fmt: s.fmt }),
      h("p", { class: "meter-note" }, "Any single payment of the cap or more is refused, whoever signs it.", payAttempts.length || weekAttempts.length ? " Red marks are refused attempts." : ""),
    ),
  );
}

function rules(s: GrantState) {
  const d = s.grant.deployment;
  const team = s.team;
  return h(
    "aside",
    { class: "sheet sheet-pad rules", "aria-label": "Rules" },
    h("h2", { style: "margin-bottom:16px" }, "The rules"),
    h(
      "dl",
      {},
      h("div", {}, h("dt", {}, "Money can only go to"),
        h("dd", {}, h("ul", {}, d.rules.payees.map((p) =>
          h("li", {}, payeeName(s, p) ? h("strong", {}, `${payeeName(s, p)} `) : null, h("a", { class: "addr", href: explorer.address(p), target: "_blank", rel: "noopener" }, short(p, 14, 8))),
        )))),
      h("div", {}, h("dt", {}, "Who can pay"),
        h("dd", {}, team.members.length
          ? `${team.threshold} of ${team.members.length} team key${team.members.length > 1 ? "s" : ""} must sign`
          : "No team: the grant is closed"),
        team.members.length ? h("dd", {}, h("ul", {}, team.members.map((m) => h("li", { class: "addr" }, short(m, 12, 8))))) : null),
      s.pending
        ? h("div", {}, h("dt", {}, "Team change waiting"),
            h("dd", { class: "pending" }, `${s.pending.threshold} of ${s.pending.members.length} keys, from ${new Date(s.pending.applyAfter).toLocaleString("en-GB")}`))
        : null,
      s.tranches
        ? h("div", {}, h("dt", {}, "Locked for milestones"),
            h("dd", {}, s.tranches.locked
              ? `${s.fmt(s.tranches.locked)} stays in the account until the funder releases it. tranche_floor refuses any payment that would dip into it.`
              : "Everything is released."),
            s.tranches.pending ? h("dd", { class: "pending" }, `Release announced: down to ${s.fmt(s.tranches.pending.locked)} from ${when(s.tranches.pending.applyAfter)}`) : null)
        : null,
      d.funderMultisig
        ? h("div", {}, h("dt", {}, "The funder"),
            h("dd", {}, `A committee: any ${d.funderMultisig.required} of ${d.funderMultisig.keys.length} keys must sign to act for the funder.`),
            h("dd", {}, h("ul", {}, d.funderMultisig.keys.map((k) => h("li", { class: "addr" }, short(k, 12, 8))))))
        : null,
      h("div", {}, h("dt", {}, "Changing the team"), h("dd", {}, `Only the funder can, and only ${duration(d.applyDelay)} after announcing it on chain.`)),
      h("div", {}, h("dt", {}, "Closing"), h("dd", {}, `Only the funder, after ${duration(d.applyDelay)} of notice in which the team keeps paying. Everything left goes back to `,
        h("a", { class: "addr", href: explorer.address(d.refundAddress), target: "_blank", rel: "noopener" }, short(d.refundAddress, 12, 8)), ".")),
      h("div", {}, h("dt", {}, "Protocol fee"), h("dd", {}, `${ada(s.fee.flat)} to open, plus ${s.fee.bps / 100}% of money paid in${s.budget ? `, the ${s.budget.ticker} part paid in ${s.budget.ticker}` : ""}.`)),
    ),
  );
}

type Entry = { ink: "allowed" | "refused" | "funder"; word: string; rim: string; what: Node | string; detail?: string; mono?: boolean; amount?: bigint; struck?: boolean; ramp?: { value: bigint; cap: bigint; label: string }; tx: string; time: number };

/** A fee as paid: lovelace, plus the stablecoin part for a stablecoin grant. */
function feeDetail(s: GrantState, fee: bigint, assetFee: bigint): string {
  return `Protocol fee ${ada(fee)}${s.budget && assetFee > 0n ? ` and ${s.fmt(assetFee)}` : ""}`;
}

function entries(s: GrantState): Entry[] {
  const perCap = BigInt(s.grant.deployment.rules.perPaymentCap);
  const periodCap = BigInt(s.grant.deployment.rules.periodCap);
  const refusal = new Map(s.refusals.map((r) => [r.tx, r]));
  return s.events.map((e: GrantEvent): Entry => {
    const byFunder = s.grant.deployment.funderMultisig ? "by the committee" : "by the funder";
    switch (e.kind) {
      case "opened":
        return { ink: "funder", word: "Opened", rim: byFunder, what: "Grant opened and funded", detail: feeDetail(s, e.fee, e.assetFee), amount: e.amount, tx: e.tx, time: e.time };
      case "topped-up":
        return { ink: "funder", word: "Received", rim: "deposit gate", what: "Topped up", detail: feeDetail(s, e.fee, e.assetFee), amount: e.amount, tx: e.tx, time: e.time };
      case "paid": {
        const who = payeeName(s, e.to);
        return { ink: "allowed", word: "Paid", rim: `${s.grant.scripts.spenders.length} rules passed`, what: who ? `Paid to ${who}` : "Paid", detail: short(e.to, 14, 8), amount: e.amount, ramp: { value: e.amount, cap: perCap, label: `${s.fmt(e.amount)} against the ${s.fmt(perCap)} payment cap` }, tx: e.tx, time: e.time };
      }
      case "refused": {
        const r = refusal.get(e.tx);
        const tried = r ? triedOf(r) : undefined;
        const ramp = r?.reached
          ? { value: BigInt(r.reached), cap: periodCap, label: `The week would have reached ${s.fmt(BigInt(r.reached))} of ${s.fmt(periodCap)}` }
          : tried !== undefined && r?.script === capScripts(s.budget).perPayment
            ? { value: tried, cap: perCap, label: `${s.fmt(tried)} against the ${s.fmt(perCap)} payment cap` }
            : undefined;
        return { ink: "refused", word: "Refused", rim: r ? (SCRIPT_RIM[r.script] ?? r.script) : "the rules", what: r?.attempt ? `Tried: ${r.attempt}` : "A transaction the rules refused", detail: r?.script, mono: true, amount: tried, struck: true, ramp, tx: e.tx, time: e.time };
      }
      case "team-proposed":
        return { ink: "funder", word: "Notice", rim: "team change", what: "Funder announced a team change", detail: "It can apply only after the delay", tx: e.tx, time: e.time };
      case "team-applied":
        return { ink: "funder", word: "Changed", rim: "team change", what: "Team change applied", tx: e.tx, time: e.time };
      case "notice-given":
        return { ink: "funder", word: "Notice", rim: "to close", what: "Funder gave notice to close", detail: `The team keeps paying for ${duration(s.grant.deployment.applyDelay)}`, tx: e.tx, time: e.time };
      case "notice-ended":
        return { ink: "funder", word: "Frozen", rim: "notice over", what: "Notice ran out", detail: "The team can no longer pay; the funder may close", tx: e.tx, time: e.time };
      case "release-proposed":
        return { ink: "funder", word: "Notice", rim: "milestone", what: "Funder announced a tranche release", detail: `${s.fmt(e.releasing)} becomes spendable after the delay`, tx: e.tx, time: e.time };
      case "released":
        return { ink: "funder", word: "Released", rim: "milestone", what: "Tranche released", detail: e.locked > 0n ? `${s.fmt(e.locked)} still locked` : "Nothing left locked", amount: e.released, tx: e.tx, time: e.time };
      case "closed":
        return { ink: "funder", word: "Closed", rim: byFunder, what: "Closed, remainder refunded", detail: short(e.to, 14, 8), amount: e.refunded, tx: e.tx, time: e.time };
    }
  });
}

/** The showcase's published threat model: what the public team key can and cannot do. */
function threatModel(s: GrantState) {
  const r = s.grant.deployment.rules;
  const li = (strong: string, rest: string) => h("li", {}, h("strong", {}, strong), ` ${rest}`);
  return h("section", { class: "sheet sheet-pad threat section-gap", "aria-label": "Threat model" },
    h("h2", { style: "margin-bottom:6px" }, "What the published key can and cannot do"),
    h("p", { class: "muted", style: "margin-bottom:20px;max-width:70ch" }, "The team key below is public on purpose. Holding it makes you the team. Everything it cannot do is enforced by the scripts on chain, not by this page."),
    h("div", { class: "two" },
      h("div", {}, h("h3", { style: "margin-bottom:8px" }, "Can"),
        h("ul", { class: "plain" },
          li("Pay inside the rules:", `under ${s.fmt(BigInt(r.perPaymentCap))} a payment, ${s.fmt(BigInt(r.periodCap))} a week, to the two listed payees. One payee is the key's own address, so up to ${s.fmt(BigInt(r.periodCap))} a week can be taken this way. That is the rule working, and it shows as Paid.`),
          li("Spend the key's own ADA,", "which pays fees and collateral. If someone drains it, the attack buttons stop until it is topped up; the grant is untouched."))),
      h("div", {}, h("h3", { style: "margin-bottom:8px" }, "Cannot"),
        h("ul", { class: "plain" },
          li("Pay the cap or more at once.", "lovelace_spending_limit refuses it."),
          li("Pay anyone else.", "full_recipient_allow_list checks every output, change included."),
          li("Go past the weekly cap.", "lovelace_spending_period_limit keeps the week's running total in the datum."),
          li("Change the team, the rules or close the grant.", `Only the funder can. A team change waits ${duration(s.grant.deployment.applyDelay)} on chain first, and so does a close: the team keeps paying during that notice.`),
          li("Redirect the refund.", "grant_guard sends everything left to the funder's address at close.")))),
    h("h3", { style: "margin:20px 0 8px" }, "Honest limits"),
    h("ul", { class: "plain" },
      li("Weeks are fixed windows.", `Up to ${s.fmt(2n * BigInt(r.periodCap))} can move in a short time across the boundary between two weeks.`),
      li("The funder can always close", "after notice, and take back what is left. That is the point of a grant the funder controls."),
      li("Unaudited.", "This runs on the preprod test network with test ADA. The contracts library it builds on is pre-release.")),
  );
}

/** One amount on a fixed ramp: the cap sits two thirds along, so an attempt past it shows. */
function ramp(r: { value: bigint; cap: bigint; label: string }) {
  const max = r.cap + r.cap / 2n;
  const pct = (v: bigint) => Math.min(100, Number((v * 10000n) / max) / 100);
  const over = r.value >= r.cap;
  return h("div", { class: "ramp", title: r.label, role: "img", "aria-label": r.label },
    h("i", { class: over ? "over" : "", style: `width:${pct(r.value)}%` }),
    h("b", { style: `left:${pct(r.cap)}%` }));
}

function ledger(s: GrantState) {
  const rows = entries(s).reverse();
  return h(
    "section",
    { class: "ledger", "aria-label": "Ledger" },
    h("div", { class: "ledger-head" },
      h("h2", {}, "Every movement, newest first"),
      h("p", { class: "muted small" }, `${plural(rows.length, "entry", "entries")}, read from the chain just now.${rows.some((r) => r.ink === "refused") ? " Each refused attempt was sent as an invalid transaction on purpose, so the refusal is on record: the sender forfeited collateral, the grant lost nothing." : ""}`)),
    h("div", { class: "sheet" },
      h("table", { class: "entries" },
        h("thead", {}, h("tr", {}, h("th", {}, "Status"), h("th", {}, "What happened"), h("th", { class: "num" }, "Amount"), h("th", { class: "num" }, "Transaction"))),
        h("tbody", {}, rows.map((r) =>
          h("tr", { class: r.ink === "refused" ? "refused" : "" },
            h("td", { class: "status-cell" }, status({ tone: r.ink, word: r.word, note: r.rim, date: day(r.time) })),
            h("td", { class: "what" }, h("strong", {}, r.what), r.detail ? h("span", { class: `muted small${r.mono ? " mono" : ""}` }, r.detail) : null),
            h("td", { class: "num" },
              r.amount !== undefined
                ? h("span", { class: r.struck ? "struck" : "", style: "font-weight:600" }, s.fmt(r.amount))
                : h("span", { class: "muted" }, "nothing moved"),
              r.struck && r.amount !== undefined ? h("span", { class: "visually-hidden" }, " (refused, nothing moved)") : null,
              r.ramp ? ramp(r.ramp) : null),
            h("td", { class: "num" }, h("a", { class: "mono", href: explorer.tx(r.tx), target: "_blank", rel: "noopener" }, short(r.tx, 8, 4))),
          ),
        )),
      ),
    ),
  );
}

export async function auditView(root: HTMLElement, mintTx: string): Promise<void> {
  clear(root).append(h("p", { class: "skeleton", role: "status" }, "Reading the grant from the chain: its opening transaction, its account and every movement since. This takes a few seconds…"));
  let s: GrantState;
  try {
    s = await loadGrant(mintTx);
  } catch (e) {
    clear(root).append(
      h("div", { class: "notice error", role: "alert" },
        h("strong", {}, "This grant could not be read. "),
        `${String((e as Error).message ?? e).replace(/\.?$/, ".")}`,
        " Check the transaction hash, or try again in a minute if the chain service is busy. ",
        h("a", { href: "#/" }, "Audit another grant")),
    );
    return;
  }
  const showcase = publishedTeamKey(mintTx);
  const me = connected();
  const isFunder = me?.keyHash === s.grant.deployment.funderKeyHash;
  const isTeam = me ? s.team.members.includes(me.keyHash) : false;
  const refusedCount = s.events.filter((e) => e.kind === "refused").length;
  const lastRefusal = [...s.events].reverse().find((e) => e.kind === "refused");
  const lastNamed = lastRefusal ? s.refusals.find((r) => r.tx === lastRefusal.tx) : undefined;
  const limits = s.grant.deployment.rules;
  const caps = capScripts(s.budget);
  const RULE: Record<string, string> = {
    [caps.perPayment]: `Under ${s.fmt(BigInt(limits.perPaymentCap))} a payment`,
    [caps.perPeriod]: `${s.fmt(BigInt(limits.periodCap))} a week`,
    full_recipient_allow_list: "Listed payees only",
    tranche_floor: "Locked milestone tranche",
  };
  const hero = lastRefusal
    ? verdictPanel({
        attempt: lastNamed ? `Tried: ${lastNamed.attempt}` : "A transaction that broke the rules",
        rule: lastNamed ? RULE[lastNamed.script] : undefined,
        script: lastNamed?.script,
        when: new Date(lastRefusal.time * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
        txHref: explorer.tx(lastRefusal.tx),
        txLabel: short(lastRefusal.tx, 10, 6),
        held: s.fmt(s.balance),
        land: true,
      })
    : null;
  const gates = gatesFor(s);
  const { packets, paid: paidCount, refused: refusedShown } = replayFor(s, gates);
  const engine = packets.length
    ? engineConsole({
        title: "Replaying this grant's transactions",
        balance: s.fmt(s.balance),
        gates,
        packets,
        label: `An animation replaying this grant's ${plural(paidCount, "payment")} and ${plural(refusedShown, "refused attempt")}: each payment passes every rule, each refused attempt stops at the script that refused it.`,
      })
    : null;
  append(clear(root), [
    h("section", { class: "stage" },
    h("div", { class: "head-grid" },
    h("header", { class: "grant-head" },
      h("h1", {}, showcase ? "A grant anyone can try to take" : "Grant account"),
      h("p", { class: "lead" }, "The money only moves inside the rules below."),
      h("div", { class: "meta" },
        h("span", {}, "Opened in ", h("a", { class: "mono", href: explorer.tx(mintTx), target: "_blank", rel: "noopener" }, short(mintTx, 10, 6))),
        s.grant.deployment.funderMultisig
          ? h("span", {}, `Funder: a ${s.grant.deployment.funderMultisig.required}-of-${s.grant.deployment.funderMultisig.keys.length} committee`)
          : h("span", {}, "Funder ", h("span", { class: "addr" }, short(s.grant.deployment.funderKeyHash, 8, 6))),
        h("span", {}, refusedCount ? `${plural(refusedCount, "attempt")} refused on chain` : "No refused attempts yet"),
      ),
      showcase
        ? h("p", { class: "muted", style: "max-width:68ch" }, "Its team key is published, so anyone can sign as the team. Try it: each attempt is a real preprod transaction.")
        : null,
      h("div", { class: "grant-actions" },
        s.open && (showcase || isTeam) ? h("a", { class: showcase ? "btn" : "btn secondary", href: `#/g/${mintTx}/pay` }, showcase ? "Try to take it" : "Pay from the grant") : null,
        s.open && isFunder ? h("a", { class: "btn secondary", href: `#/g/${mintTx}/manage` }, "Manage as funder") : null,
        h("button", { class: "btn secondary", type: "button", onclick: (ev: Event) => {
          void navigator.clipboard.writeText(location.href);
          (ev.currentTarget as HTMLButtonElement).textContent = "Link copied";
        } }, "Copy audit link"),
      ),
    ),
    hero ?? h("span", {})),
    engine),
    h("div", { class: "audit-grid" }, h("div", { class: "main-col" }, meters(s), ledger(s)), rules(s)),
    showcase ? threatModel(s) : null,
  ]);
}
