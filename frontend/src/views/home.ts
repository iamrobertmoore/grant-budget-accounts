import { published } from "../data";
import { clear, h } from "../dom";
import { short } from "../format";
import { chip } from "../status";
import { engineConsole } from "../engine";

export function homeView(root: HTMLElement): void {
  const input = h("input", { id: "tx", placeholder: "The hash of a grant's opening transaction", spellcheck: "false", autocomplete: "off" });
  const err = h("p", { class: "small", style: "color:var(--refused-text)", "aria-live": "polite" });
  clear(root).append(
    h("section", { class: "home-lead" },
      h("h1", {}, "Grant money that can only move inside the rules"),
      h("p", {}, "A funder locks a grant in a script account with a team, a payee list and spending caps. The team pays without asking, the funder keeps control, and anyone can audit every movement from one link, no wallet needed."),
      h("div", { class: "row" },
        published[0] ? h("a", { class: "btn", href: `#/g/${published[0].mintTx}` }, "Try to take the live grant") : null,
        h("a", { class: published[0] ? "btn secondary" : "btn", href: "#/open" }, "Open a grant"))),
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
        published.map((g) =>
          h("a", { class: "sheet grant-row", href: `#/g/${g.mintTx}` },
            h("div", {}, h("div", { class: "t" }, g.title), h("div", { class: "muted small mono" }, short(g.mintTx, 12, 8))),
            g.refused?.length ? h("span", { class: "muted small" }, `${g.refused.length} refused on chain`) : h("span", {}),
            chip(g.open ? "allowed" : "funder", g.open ? "Open" : "Closed"),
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
