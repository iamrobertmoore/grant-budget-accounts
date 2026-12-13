import { explorer } from "../chain";
import { published, triedOf } from "../data";
import { clear, h } from "../dom";
import { engineConsole } from "../engine";
import { moneyOf, short, tickerOf } from "../format";
import { currentField } from "../hero";
import { chip } from "../status";

const RULE_NAME: Record<string, string> = {
  lovelace_spending_limit: "per-payment cap",
  lovelace_spending_period_limit: "weekly cap",
  asset_spending_limit: "per-payment cap",
  asset_spending_period_limit: "weekly cap",
  full_recipient_allow_list: "payee list",
  tranche_floor: "milestone lock",
};

/** Every refusal the project published, as a strip of real transactions. */
function tape(): HTMLElement | null {
  let items = published.flatMap((g) => (g.refused ?? []).map((r) => ({ r, g })));
  if (!items.length) return null;
  // Long enough to fill a wide screen before it repeats.
  while (items.length < 8) items = items.concat(items);
  const one = (k: number) =>
    h("div", { class: "tape-run", "aria-hidden": k ? "true" : null },
      items.map(({ r, g }) =>
        h("a", { class: "tape-item", href: explorer.tx(r.tx), target: "_blank", rel: "noopener", tabindex: k ? -1 : null },
          h("i", { "aria-hidden": "true" }),
          h("b", {}, "Refused"),
          h("span", {}, triedOf(r) !== undefined ? `${moneyOf(g.budget)(triedOf(r)!)}, ` : "", RULE_NAME[r.script] ?? r.script),
          h("code", {}, r.script),
          h("span", { class: "tx" }, short(r.tx, 8, 6)))));
  return h("div", { class: "tape", role: "region", "aria-label": "Payments refused on chain, each linked to its preprod transaction" },
    h("div", { class: "tape-track" }, one(0), one(1)));
}

/** The showcase grant's signing key, shown whole: the rules, not secrecy, protect the money. */
function keyPlate(): HTMLElement | null {
  const g = published[0];
  if (!g?.teamSigningKey) return null;
  const raw = g.teamSigningKey.replace(/^5820/, "");
  const groups = raw.match(/.{1,4}/g) ?? [raw];
  const copy = h("button", { class: "key-copy", type: "button" }, "Copy");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(raw);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select and copy";
    }
    setTimeout(() => (copy.textContent = "Copy"), 1800);
  });
  return h("div", { class: "key-plate" },
    h("div", { class: "key-head" },
      h("span", {}, "Team signing key, ed25519, preprod"),
      copy),
    h("code", { class: "key-hex" }, groups.map((s, i) => h("span", { style: `--i:${i}` }, s))));
}

export function homeView(root: HTMLElement): void {
  const g = published[0];
  const input = h("input", { id: "tx", placeholder: "The hash of a grant's opening transaction", spellcheck: "false", autocomplete: "off" });
  const err = h("p", { class: "small", style: "color:var(--refused-text)", "aria-live": "polite" });
  const refusedCount = published.reduce((n, p) => n + (p.refused?.length ?? 0), 0);

  clear(root).append(
    h("section", { class: "hero" },
      currentField(["payee list", "20 ADA a payment", "40 ADA a week"]),
      h("div", { class: "hero-copy" },
        h("h1", {}, g ? "This grant's key is public. Try to take the money." : "Grant money that can only move inside the rules"),
        h("p", { class: "hero-sub" },
          g ? "Grant Accounts keeps grant money in a Cardano script account. This grant's key can pay its two listed payees, one of them the key's own address, up to 20 ADA a payment and 40 ADA a week. That much is anyone's to move. Try to take more, or pay anyone else." : "Grant Accounts keeps grant money in a Cardano script account. The team pays its own invoices, but only to listed payees, under a per-payment and a weekly cap, and never from a tranche the funder hasn't released.",
          refusedCount ? " The script that owns the rule refuses it, and the page sends the attempt as an invalid transaction so the refusal stays on chain." : ""),
        h("div", { class: "row hero-actions" },
          g ? h("a", { class: "btn big", href: `#/g/${g.mintTx}/pay` }, "Try to take it") : null,
          g ? h("a", { class: "btn secondary big", href: `#/g/${g.mintTx}` }, "Watch the grant") : null,
          h("a", { class: g ? "text-link" : "btn", href: "#/open" }, "Open your own grant")),
        keyPlate())),
    tape() ?? "",
    h("p", { class: "for-line" },
      h("strong", {}, "For funders too small for custom treasury contracts: "),
      "community hubs and committees paying out treasury money in small pieces, protocol treasuries, and funded teams paying their own contractors. The team pays its own invoices without being handed the whole grant. Whoever funds the account pays 2 ADA plus 1%; the team spending from it never pays."),
    h("section", { class: "roles", "aria-label": "Who does what" },
      h("div", {},
        h("h3", {}, "The funder"),
        h("p", {}, "Sets the payees and caps once, locks tranches until milestones are met, and can close after notice to take back the rest. Pays 2 ADA plus 1% of what it puts in.")),
      h("div", {},
        h("h3", {}, "The team"),
        h("p", {}, "Pays its own invoices the moment they arrive, with no committee sign-off, inside the rules. Can't be cut off without warning: closing takes notice on chain.")),
      h("div", {},
        h("h3", {}, "Anyone"),
        h("p", {}, "Audits a grant from one transaction hash, with no wallet: balance, every payment, and every refusal with the script that made it."))),
    engineConsole({
      title: "Every payment, checked on chain",
      balance: "500 ADA",
      gates: [
        { label: "Listed payees only", short: "Payee", script: "full_recipient_allow_list" },
        { label: "Under 20 ADA a payment", short: "Cap", script: "lovelace_spending_limit" },
        { label: "40 ADA a week", short: "Week", script: "lovelace_spending_period_limit" },
      ],
      packets: [
        { amount: "25 ADA", refusedAt: 1 },
        { amount: "15 ADA", refusedAt: null },
        { amount: "5 ADA", refusedAt: 0 },
        { amount: "15 ADA", refusedAt: null },
        { amount: "15 ADA", refusedAt: 2 },
      ],
      label: "An animation of a grant account: payments that keep to the payee list, the per-payment cap and the weekly cap reach a payee; others stop at the script that refuses them.",
    }),
    h("section", {},
      h("h2", { style: "margin-bottom:12px" }, "Published grants"),
      h("div", { class: "grant-list" },
        published.length === 0 ? h("p", { class: "muted" }, "No grants are published for this network yet.") : null,
        published.map((p) =>
          h("a", { class: "sheet grant-row", href: `#/g/${p.mintTx}` },
            h("div", {}, h("div", { class: "t" }, p.title), h("div", { class: "muted small mono" }, short(p.mintTx, 12, 8), p.budget ? ` · counted in ${tickerOf(p.budget)}` : "")),
            p.refused?.length ? h("span", { class: "muted small" }, `${p.refused.length} refused on chain`) : h("span", {}),
            chip(p.open ? "allowed" : "funder", p.open ? "Open" : "Closed"),
          ))),
    ),
    h("section", { class: "section-gap" },
      h("h2", { style: "margin-bottom:12px" }, "Audit any grant"),
      h("form", { class: "row", onsubmit: (ev: Event) => {
        ev.preventDefault();
        const v = input.value.trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(v)) {
          err.textContent = "That is not a transaction hash: it should be 64 hexadecimal characters.";
          return;
        }
        location.hash = `#/g/${v}`;
      } },
        h("label", { for: "tx", class: "field", style: "flex:1;min-width:280px" }, "Opening transaction", input),
        h("button", { class: "btn secondary", type: "submit", style: "align-self:end" }, "Audit")),
      err),
  );
}
