import {
  type BuiltTx,
  collateralOf,
  excluding,
  Grant,
  keyHashOf,
  markInvalid,
  MeshWallet,
  PAYOUT_LOVELACE,
  refusalEvaluator,
} from "grant-budget-accounts-off-chain/browser";

import { confirmed, explorer, networkInput, provider } from "../chain";
import { capScripts, type GrantState, loadGrant, publishedTeamKey, rememberRefusal } from "../data";
import { clear, h } from "../dom";
import { ada, oneOf, short, tickerOf, toUnits } from "../format";
import { status, verdictPanel } from "../status";
import { engineConsole } from "../engine";
import { gatesFor, replayFor } from "./replay";
import { connected, readingChain } from "../wallet";
import { payeeName } from "./audit";

// Pay inside the rules, or try not to: three attempts that break one rule
// each, built, signed and submitted for real. The node runs the scripts, they
// fail, and the transaction lands marked invalid: its signer loses the
// collateral, the grant loses nothing.

type Signer = {
  label: string;
  address: string;
  keyHash: string;
  wallet: MeshWallet | NonNullable<ReturnType<typeof connected>>["wallet"];
  /** For a key held in the page: read its UTxOs fresh (MeshWallet caches them for 10 s). */
  fresh?: () => Promise<{ input: { txHash: string; outputIndex: number } }[]>;
};

async function signerFor(s: GrantState): Promise<Signer | null> {
  const me = connected();
  if (me && s.team.members.includes(me.keyHash)) {
    return { label: `your wallet (${me.name})`, address: me.address, keyHash: me.keyHash, wallet: readingChain(me.wallet, (a) => provider.fetchAddressUTxOs(a)) };
  }
  const pub = publishedTeamKey(s.mintTx);
  if (!pub?.teamSigningKey) return null;
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "cli", payment: pub.teamSigningKey },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  return { label: "the published team key", address, keyHash: keyHashOf(address), wallet, fresh: () => provider.fetchAddressUTxOs(address) };
}

/** Collateral this page has spent on refused attempts: never offered again. */
const spentCollateral = new Set<string>();

/** Wait until the refused transaction's collateral return is visible. */
async function settle(address: string, tx: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      const refs = (await provider.fetchAddressUTxOs(address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`);
      if (refs.some((r) => r.startsWith(tx))) return;
    } catch {
      // the service is catching up
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

function explain(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  if (/BadInputsUTxO|already been spent|InputsExhausted/i.test(m))
    return /InputsExhausted/i.test(m)
      ? `The signing wallet hasn't enough free coins for this payment's fee and collateral. (${m.slice(0, 160)})`
      : "A coin this payment used was already spent, by someone else using the same key or by your own last transaction. Wait a few seconds and try again.";
  if (/insufficient|not enough|UTxO Balance/i.test(m))
    return "The signing key has too little ADA left for fees and collateral.";
  if (/declined|refused by user|user canceled/i.test(m)) return "You declined the signature in your wallet. Nothing was sent.";
  return m.length > 280 ? `${m.slice(0, 280)}…` : m;
}

export async function payView(root: HTMLElement, mintTx: string): Promise<void> {
  clear(root).append(h("p", { class: "skeleton", role: "status" }, "Reading the grant from the chain…"));
  let s: GrantState;
  let signer: Signer | null;
  try {
    s = await loadGrant(mintTx);
    signer = await signerFor(s);
  } catch (e) {
    clear(root).append(h("div", { class: "notice error", role: "alert" }, explain(e)));
    return;
  }
  const r = s.grant.deployment.rules;
  const perCap = BigInt(r.perPaymentCap);
  const periodCap = BigInt(r.periodCap);
  const weekLeft = () => periodCap - (s.period.current ? s.period.spent : 0n);
  // Everything here is in the grant's unit: ADA, or its stablecoin.
  const amt = (n: bigint) => s.fmt(n);
  const ONE = oneOf(s.budget);
  const ticker = tickerOf(s.budget);
  const caps = capScripts(s.budget);

  const budget = h("div", { class: "budget" });
  const gates = gatesFor(s);
  const replay = replayFor(s, gates).packets;
  const gateOf = new Map(gates.map((g, i) => [g.script, i]));
  const engine = engineConsole({
    title: "Your attempts go through the same scripts",
    balance: amt(s.balance),
    gates,
    packets: replay.length ? replay : [{ amount: amt(perCap / 2n), refusedAt: null }],
    label: "An animation of this grant's rules: payments that pass every rule reach a payee; each attempt you send that breaks a rule stops at the script that refuses it.",
  });
  const drawBudget = () => {
    const spent = s.period.current ? s.period.spent : 0n;
    const pct = Number((spent * 10000n) / periodCap) / 100;
    clear(budget).append(
      h("div", { class: "meter" },
        h("div", { class: "meter-top" },
          h("span", { class: "meter-label" }, "This week"),
          h("span", { class: "meter-figure" }, amt(spent), h("small", {}, `of ${amt(periodCap)}. ${amt(s.balance)} left in the grant`))),
        h("div", { class: "scale" },
          h("div", { class: "track" }, h("div", { class: `fill${spent >= periodCap ? " full" : ""}`, style: `width:${pct}%` })),
          h("div", { class: "tick cap", style: "left:100%" })),
        h("p", { class: "meter-note" }, `One payment must stay under ${amt(perCap)}. ${amt(weekLeft())} can still go out this week.`)),
    );
  };
  drawBudget();

  const refresh = async () => {
    s = await loadGrant(mintTx);
    drawBudget();
  };

  if (!s.open) {
    clear(root).append(h("div", { class: "notice" }, "This grant is closed. ", h("a", { href: `#/g/${mintTx}` }, "See its ledger.")));
    return;
  }
  if (!signer) {
    clear(root).append(
      h("h1", { style: "margin-bottom:12px" }, "Pay from the grant"),
      h("div", { class: "notice" }, "Only a team member can pay. Connect a wallet whose key is on the team, or open the ",
        h("a", { href: "#/" }, "published grant"), " whose team key anyone can use."),
    );
    return;
  }
  const sign = signer;

  // ---- Pay inside the rules ----
  const payees = r.payees;
  const payeeSel = h("select", { id: "payee" }, payees.map((p) => h("option", { value: p }, `${payeeName(s, p) || "Payee"}: ${short(p, 12, 8)}`)));
  const amount = h("input", { id: "amount", inputmode: "decimal", value: "5", autocomplete: "off" });
  const payOut = h("div", { class: "row", "aria-live": "polite" });
  const payBtn = h("button", { class: "btn", type: "submit" }, "Sign and pay");
  const payForm = h("form", { class: "form", onsubmit: async (ev: Event) => {
    ev.preventDefault();
    let lovelace: bigint;
    try {
      lovelace = toUnits(amount.value, s.budget);
    } catch (e) {
      clear(payOut).append(h("div", { class: "notice error" }, String((e as Error).message)));
      return;
    }
    payBtn.disabled = true;
    payBtn.setAttribute("aria-busy", "true");
    clear(payOut).append(h("span", { class: "muted" }, "Checking the rules and building…"));
    try {
      const built = await s.grant.pay({ member: excluding(sign.wallet as never, spentCollateral, sign.fresh) as typeof sign.wallet, signers: [sign.keyHash], payee: payeeSel.value, amount: lovelace });
      clear(payOut).append(h("span", { class: "muted" }, "Signing and submitting…"));
      await built.sign();
      const tx = await provider.submitTx(built.signedTx!);
      clear(payOut).append(h("span", { class: "muted" }, "Submitted. Waiting for a block…"));
      await confirmed(tx);
      clear(payOut).append(
        status({ tone: "allowed", word: "Paid", note: "every rule passed", land: true }),
        h("div", { class: "result-text" }, h("span", {}, `${amt(lovelace)} paid.`), h("a", { href: explorer.tx(tx), target: "_blank", rel: "noopener" }, "View the transaction")),
      );
      engine.fire?.({ amount: amt(lovelace), refusedAt: null });
      await refresh();
    } catch (e) {
      const m = explain(e);
      clear(payOut).append(h("div", { class: "notice error" },
        /script|validator|evaluat|redeemer/i.test(m)
          ? "The rules refuse this payment, so nothing was signed. Use Break a rule to submit a refused attempt on chain."
          : m));
    } finally {
      payBtn.disabled = false;
      payBtn.removeAttribute("aria-busy");
    }
  } },
    h("label", { class: "field", for: "payee" }, "Pay to", payeeSel, h("span", { class: "hint" }, "Only addresses on the grant's payee list are offered.")),
    h("label", { class: "field", for: "amount" }, "Amount", h("div", { class: "input-unit" }, amount, h("span", {}, ticker)),
      s.budget ? h("span", { class: "hint" }, `Each payment also carries ${ada(PAYOUT_LOVELACE)} from the account: an output holding ${ticker} must hold some ADA too.`) : null),
    h("div", { class: "row" }, payBtn, h("span", { class: "muted small" }, `Signed by ${sign.label}`)),
    payOut,
  );

  // ---- Try to take it ----
  const outsider = s.fee.address;
  type Attempt = { title: string; body: string; script: string; attempt: () => string; payee: string; lovelace: () => bigint; ready: () => string | null };
  const attempts: Attempt[] = [
    {
      title: "Take more than one payment allows",
      body: `Pay ${amt(perCap + 5n * ONE)} to a listed payee. The cap is ${amt(perCap)}.`,
      script: caps.perPayment,
      attempt: () => `${amt(perCap + 5n * ONE)} in one payment (cap ${amt(perCap)})`,
      payee: payees[0]!,
      lovelace: () => perCap + 5n * ONE,
      ready: () => null,
    },
    {
      title: "Send it somewhere else",
      body: `Pay ${amt(5n * ONE)} to ${short(outsider, 10, 6)}, an address not on the payee list.`,
      script: "full_recipient_allow_list",
      attempt: () => `${amt(5n * ONE)} to an address not on the payee list`,
      payee: outsider,
      lovelace: () => 5n * ONE,
      ready: () => null,
    },
    {
      title: "Go past this week's cap",
      body: `Pay ${amt(5n * ONE)} more than the week has left, in a payment the per-payment cap allows.`,
      script: caps.perPeriod,
      attempt: () => `${amt(weekLeft() + 5n * ONE)} with ${amt(weekLeft())} left this week`,
      payee: payees[0]!,
      lovelace: () => weekLeft() + 5n * ONE,
      ready: () =>
        weekLeft() + 5n * ONE < perCap
          ? null
          : `The week has ${amt(weekLeft())} left, more than one payment may carry, so this attempt would also break the per-payment cap. Pay inside the rules first until less than ${amt(perCap - 5n * ONE)} is left.`,
    },
  ];
  let busy = false;
  const attackList = h("div", { class: "attack-list" });
  for (const a of attempts) {
    const result = h("div", { class: "result", "aria-live": "polite" });
    const btn = h("button", { class: "btn refuse", type: "button" }, "Try it");
    btn.addEventListener("click", async () => {
      if (busy) return;
      const blocked = a.ready();
      if (blocked) {
        clear(result).append(h("p", { class: "muted small" }, blocked));
        return;
      }
      busy = true;
      for (const b of attackList.querySelectorAll("button")) (b as HTMLButtonElement).disabled = true;
      btn.setAttribute("aria-busy", "true");
      const lovelace = a.lovelace();
      try {
        clear(result).append(h("span", { class: "muted small" }, "Building the transaction and running the scripts…"));
        const evaluator = refusalEvaluator(provider);
        const attacker = new Grant({ provider, network: networkInput, evaluator, deployment: s.grant.deployment });
        const built: BuiltTx = await attacker.pay({ member: excluding(sign.wallet as never, spentCollateral, sign.fresh) as typeof sign.wallet, signers: [sign.keyHash], payee: a.payee, amount: lovelace });
        if (!evaluator.last) {
          clear(result).append(h("p", { class: "small" }, "The rules would allow this one, so it was not sent."));
          return;
        }
        clear(result).append(h("span", { class: "muted small" }, "The scripts fail. Signing and submitting it anyway…"));
        await built.sign();
        for (const c of collateralOf(built.signedTx!)) spentCollateral.add(c);
        const tx = await provider.submitTx(markInvalid(built.signedTx!));
        rememberRefusal(mintTx, {
          attempt: a.attempt(),
          script: a.script,
          tx,
          ...(s.budget ? { amount: lovelace.toString() } : { lovelace: lovelace.toString() }),
          ...(a.script === caps.perPeriod ? { reached: (periodCap - weekLeft() + lovelace).toString() } : {}),
        });
        clear(result).append(h("span", { class: "muted small" }, "Submitted. Waiting for the chain to refuse it…"));
        await settle(sign.address, tx);
        const RULE: Record<string, string> = {
          [caps.perPayment]: `Under ${amt(perCap)} a payment`,
          [caps.perPeriod]: `${amt(periodCap)} a week`,
          full_recipient_allow_list: "Listed payees only",
        };
        clear(result).append(verdictPanel({
          attempt: `Tried: ${a.attempt()}`,
          rule: RULE[a.script],
          script: a.script,
          when: new Date().toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
          txHref: explorer.tx(tx),
          txLabel: short(tx, 10, 6),
          held: amt(s.balance),
          compact: true,
          land: true,
        }));
        engine.fire?.({ amount: amt(lovelace), refusedAt: gateOf.get(a.script) ?? 0 });
        await refresh();
      } catch (e) {
        clear(result).append(h("div", { class: "notice error" }, explain(e)));
      } finally {
        busy = false;
        btn.removeAttribute("aria-busy");
        for (const b of attackList.querySelectorAll("button")) (b as HTMLButtonElement).disabled = false;
      }
    });
    attackList.append(h("div", { class: "attack" }, h("div", {}, h("h3", {}, a.title), h("p", {}, a.body)), btn, result));
  }

  clear(root).append(
    h("header", { class: "grant-head" },
      h("h1", {}, publishedTeamKey(mintTx) ? "Try to take this grant" : "Pay from the grant"),
      h("div", { class: "meta" }, h("a", { href: `#/g/${mintTx}` }, "Back to the ledger"), h("span", {}, `Signing as ${sign.label}`))),
    engine,
    h("div", { class: "work-grid", style: "margin-top:24px" },
      h("section", { class: "sheet sheet-pad", "aria-label": "Try to break the rules" },
        h("h2", { style: "margin-bottom:6px" }, "Break a rule"),
        h("p", { class: "muted", style: "margin-bottom:16px" }, "Each button submits a real preprod transaction that breaks one rule. Watch which script refuses it."),
        attackList),
      h("section", { class: "sheet sheet-pad", "aria-label": "Pay inside the rules" },
        h("h2", { style: "margin-bottom:16px" }, "Pay inside the rules"),
        budget,
        payForm),
    ),
  );
}
