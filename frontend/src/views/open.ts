import { type Budget, configOf, feeOutput, Grant, type GrantRules, keyHashOf } from "grant-budget-accounts-off-chain/browser";

import { confirmed, explorer, networkInput, provider } from "../chain";
import { protocolDeployment, testStablecoin } from "../data";
import { append, clear, h } from "../dom";
import { ada, ADA, money, oneOf, short, tickerOf, toUnits } from "../format";
import { connected } from "../wallet";

// Open a grant: the funder sets the team, the rules and the money, and signs
// three transactions. The third mints the account and carries its record.

function check(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.innerHTML = '<path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg;
}

/** ADA a stablecoin grant keeps for the min-ADA each payment carries out. */
const STABLE_FLOAT = 20n * ADA;

const STEPS = ["Team, guard and seed", "Scripts published on chain", "Account minted and funded"];
const TRANCHE_STEPS = ["Team, guard and seed", "Milestone lock set", "Scripts published on chain", "Account minted and funded"];

export function openView(root: HTMLElement): void {
  const me = connected();
  const protocol = protocolDeployment();
  const field = (id: string, label: string, input: HTMLElement, hint?: string) =>
    h("label", { class: "field", for: id }, label, input, hint ? h("span", { class: "hint" }, hint) : null);
  // What the grant counts in: ADA, or the network's test stablecoin when the wallet holds some.
  const stable = testStablecoin();
  let budget: Budget | null = null;
  const unitTags: HTMLElement[] = [];
  const unit = (input: HTMLElement, u: string) => {
    const tag = h("span", {}, u);
    if (u === "ADA") unitTags.push(tag);
    return h("div", { class: "input-unit" }, input, tag);
  };
  const budgetSel = h("select", { id: "budget" }, h("option", { value: "ada" }, "ADA"));
  const stableOpt = stable ? h("option", { value: "stable", disabled: true }, `${stable.ticker} (none in this wallet)`) : null;
  if (stableOpt) budgetSel.append(stableOpt);
  const budgetHint = h("span", { class: "hint" }, stable
    ? `A grant can count in a stablecoin. Here that's ${stable.ticker}, a test token with no value; hold some in this wallet to choose it.`
    : "");
  const budgetField = h("label", { class: "field", for: "budget" }, "Budget in", budgetSel, budgetHint);
  if (stable && stableOpt && me) {
    void me.wallet.getBalance().then((assets) => {
      if (!assets.some((a) => a.unit === stable.unit && BigInt(a.quantity) > 0n)) return;
      stableOpt.disabled = false;
      stableOpt.textContent = stable.ticker;
      budgetHint.textContent = `${stable.ticker} is a test stablecoin with no value. A ${stable.ticker} grant also holds ${ada(STABLE_FLOAT)} for the ADA each payment must carry.`;
    }).catch(() => undefined);
  }
  budgetSel.addEventListener("change", () => {
    budget = budgetSel.value === "stable" && stable ? { policyId: stable.policyId, assetName: stable.assetName, ticker: stable.ticker, decimals: stable.decimals } : null;
    for (const t of unitTags) t.textContent = tickerOf(budget);
    updateFee();
  });

  const members = h("textarea", { id: "members", spellcheck: "false", placeholder: "addr_test1…" }, me?.address ?? "");
  const threshold = h("input", { id: "threshold", inputmode: "numeric", value: "1" });
  const payees = h("textarea", { id: "payees", spellcheck: "false", placeholder: "addr_test1…" });
  const perPayment = h("input", { id: "per", inputmode: "decimal", value: "20" });
  const weekly = h("input", { id: "weekly", inputmode: "decimal", value: "40" });
  const delay = h("input", { id: "delay", inputmode: "numeric", value: "24" });
  const amount = h("input", { id: "amount", inputmode: "decimal", value: "100" });
  const lockedIn = h("input", { id: "locked", inputmode: "decimal", value: "0" });
  let steps4 = false;
  const feeNote = h("span", { class: "hint" });
  const updateFee = () => {
    if (!protocol) return;
    try {
      const value = toUnits(amount.value, budget);
      const { fee, assetFee } = budget ? feeOutput(configOf(protocol), 1, STABLE_FLOAT, value) : feeOutput(configOf(protocol), 1, value, 0n);
      const parts = budget ? `${ada(fee)} and ${money(assetFee, budget)}` : ada(fee);
      feeNote.textContent = `Protocol fee on opening: ${parts}. Network fees and about 60 ADA of refundable script deposits come on top.`;
    } catch {
      feeNote.textContent = "";
    }
  };
  amount.addEventListener("input", updateFee);
  updateFee();

  const steps = h("ol", { class: "steps", "aria-live": "polite" });
  // What's happening now, with a clock while the chain works, so a slow step never looks stuck.
  const status = h("p", { class: "muted small", style: "margin-top:10px", "aria-live": "polite" });
  let ticking: ReturnType<typeof setInterval> | undefined;
  const say = (text: string, clock = false) => {
    if (ticking) clearInterval(ticking);
    ticking = undefined;
    status.textContent = text;
    if (!clock) return;
    const start = Date.now();
    const tick = () => { status.textContent = `${text}: ${Math.round((Date.now() - start) / 1000)} s`; };
    tick();
    ticking = setInterval(tick, 1000);
  };
  const out = h("div", { "aria-live": "polite" });
  const go = h("button", { class: "btn", type: "submit", disabled: !me || !protocol }, "Sign and open the grant");

  const drawSteps = (done: number, hashes: string[]) => {
    clear(steps).append(...(steps4 ? TRANCHE_STEPS : STEPS).map((t, i) =>
      h("li", { class: i < done ? "done" : i === done ? "now" : "" },
        h("span", { class: "mark", "aria-hidden": "true" }, i < done ? check() : `${i + 1}`),
        h("span", {}, t, hashes[i] ? h("a", { class: "mono small", style: "margin-left:8px", href: explorer.tx(hashes[i]!), target: "_blank", rel: "noopener" }, short(hashes[i]!, 8, 4)) : null))));
  };

  const form = h("form", { class: "form", onsubmit: async (ev: Event) => {
    ev.preventDefault();
    const w = connected();
    if (!w || !protocol) return;
    clear(out);
    let team: string[];
    let payeeList: string[];
    let rules: GrantRules;
    let value: bigint;
    let locked: bigint;
    let t: number;
    let delayMs: number;
    try {
      const lines = (el: HTMLTextAreaElement) => el.value.split(/\s+/).filter(Boolean);
      team = lines(members).map((m) => (/^[0-9a-f]{56}$/i.test(m) ? m.toLowerCase() : keyHashOf(m)));
      payeeList = [...new Set(lines(payees).concat(lines(members).filter((m) => m.startsWith("addr"))))];
      t = Number(threshold.value);
      if (!team.length) throw new Error("Add at least one team key.");
      if (!Number.isInteger(t) || t < 1 || t > team.length) throw new Error("Signatures needed must be between 1 and the number of team keys.");
      if (!payeeList.length) throw new Error("Add at least one payee.");
      const per = toUnits(perPayment.value, budget);
      const week = toUnits(weekly.value, budget);
      if (per > week) throw new Error("One payment cannot be allowed more than the whole week.");
      value = toUnits(amount.value, budget);
      if (value < 5n * oneOf(budget)) throw new Error(`Fund the grant with at least ${money(5n * oneOf(budget), budget)}.`);
      locked = toUnits(lockedIn.value || "0", budget);
      if (locked < 0n || locked > value) throw new Error("The locked part must be between 0 and what you fund the grant with.");
      delayMs = Math.round(Number(delay.value) * 3_600_000);
      if (!(delayMs >= 60_000)) throw new Error("The team-change delay must be at least a minute.");
      rules = { perPaymentCap: Number(per), periodMs: 604_800_000, periodCap: Number(week), payees: payeeList, ...(budget ? { budget } : {}) };
    } catch (e) {
      out.append(h("div", { class: "notice error" }, String((e as Error).message)));
      return;
    }
    go.disabled = true;
    go.setAttribute("aria-busy", "true");
    const hashes: string[] = [];
    steps4 = locked > 0n;
    const total = steps4 ? 4 : 3;
    drawSteps(0, hashes);
    say("Preparing transaction 1…");
    try {
      const { mintTx } = await Grant.open({
        provider,
        network: networkInput,
        funder: w.wallet,
        team: { members: team, threshold: t },
        rules,
        applyDelay: delayMs,
        protocol,
        ...(rules.budget ? { lovelace: STABLE_FLOAT, amount: value } : { lovelace: value }),
        locked,
        submit: async (built) => {
          say(`Sign transaction ${hashes.length + 1} of ${total} in your wallet.`);
          await built.sign();
          const tx = await provider.submitTx(built.signedTx!);
          hashes.push(tx);
          say(`Transaction ${hashes.length} of ${total} sent. Waiting for the chain to include it, usually under a minute`, true);
          drawSteps(hashes.length - 1, hashes);
          await confirmed(tx);
          drawSteps(hashes.length, hashes);
          say(`Preparing transaction ${hashes.length + 1}…`);
          return tx;
        },
      });
      out.append(h("div", { class: "notice ok" }, "The grant is open. Its public page needs only the last transaction's hash. ",
        h("a", { href: `#/g/${mintTx}` }, "Open its audit page")));
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      out.append(h("div", { class: "notice error" },
        /declined|cancel/i.test(m) ? "You declined a signature. "
          : /shut ?down|no longer be used|disconnect/i.test(m) ? "Your wallet disconnected from the page (wallets do this after a while). Reload the page, connect again and retry. "
          : `${m.length > 300 ? `${m.slice(0, 300)}…` : m} `,
        hashes.length ? "Transactions already on chain stay there; the grant is not open until the last one lands." : "Nothing was sent."));
    } finally {
      say("");
      go.disabled = false;
      go.removeAttribute("aria-busy");
    }
  } },
    h("div", { class: "two" },
      field("members", "Team keys", members, "One per line: a preprod address or a key hash. Team addresses are added to the payees, because a payment's change goes back to them."),
      h("div", { class: "form" },
        field("threshold", "Signatures needed per payment", threshold),
        field("delay", "Team-change delay", unit(delay, "hours"), "You can change the team, but only this long after announcing it."))),
    field("payees", "Payees", payees, "One preprod address per line. Money can go nowhere else."),
    budgetField,
    h("div", { class: "two" },
      field("per", "Largest single payment", unit(perPayment, "ADA"), "A payment must be strictly below this."),
      field("weekly", "Most paid in one week", unit(weekly, "ADA"))),
    h("div", { class: "two" },
      field("amount", "Fund it with", unit(amount, "ADA"), undefined),
      field("locked", "Locked until milestones", unit(lockedIn, "ADA"), "Part of the grant the team cannot touch until you release it. 0 for none.")),
    feeNote,
    h("div", { class: "row" }, go, me ? h("span", { class: "muted small" }, `Funder: ${short(me.address, 12, 8)}. Everything left returns here on close.`) : null),
    steps,
    status,
    out,
  );

  append(clear(root), [
    h("header", { class: "grant-head" },
      h("h1", {}, "Open a grant"),
      h("p", { class: "muted", style: "max-width:68ch" }, "You set who may pay, where money may go, and how fast. The scripts hold the team to it: no one, you included, can move the money outside these rules while the grant is open.")),
    !protocol ? h("div", { class: "notice error" }, "No fee protocol is published for this network, so grants cannot be opened here.") : null,
    !me ? h("div", { class: "notice", style: "margin-bottom:24px" }, "Connect the funder's wallet (top right) to open a grant. It signs three transactions, four with a milestone lock.") : null,
    h("section", { class: "sheet sheet-pad" }, form),
  ]);
}
