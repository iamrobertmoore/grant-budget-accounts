// Status marks for the ledger, the attack panel and the audit page's hero.
// One family: a chip with a drawn 16px icon (1.75 stroke), the outcome in
// words, and the script that decided it named beside it as data.

import { h } from "./dom";

export type Tone = "allowed" | "refused" | "funder";

const ICONS: Record<Tone, string> = {
  // A shield, struck through: the rules held.
  refused: `<path d="M8 1.6 13.4 3.6v4c0 3.3-2.2 5.7-5.4 6.8C4.8 13.3 2.6 10.9 2.6 7.6v-4Z"/><path d="m6 6.1 4 4M10 6.1l-4 4"/>`,
  // A tick in a ring: every spender passed it.
  allowed: `<circle cx="8" cy="8" r="6.3"/><path d="m5.2 8.2 2 1.9 3.7-4"/>`,
  // A key: the funder's own authority.
  funder: `<circle cx="5" cy="8" r="2.7"/><path d="M7.7 8H14M11.6 8v2.3M13.9 8v1.9"/>`,
};

export function icon(tone: Tone): HTMLElement {
  const span = h("span", { class: "status-icon", "aria-hidden": "true" });
  span.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[tone]}</svg>`;
  return span;
}

/** The outcome as a chip: icon and one word. */
export function chip(tone: Tone, word: string): HTMLElement {
  return h("span", { class: `chip ${tone}` }, icon(tone), h("span", {}, word));
}

/**
 * A chip with what decided it and when, for a ledger cell or a result line.
 * `land` plays the one authored motion: the mark resolves into place.
 */
export function status(opts: { tone: Tone; word: string; note?: string; date?: string; land?: boolean }): HTMLElement {
  return h("div", { class: `status${opts.land ? " land" : ""}` },
    chip(opts.tone, opts.word),
    opts.note ? h("span", { class: "status-note" }, opts.note) : null,
    opts.date ? h("span", { class: "status-date" }, opts.date) : null);
}

/**
 * The verdict panel: the latest refused attempt, laid out as a receipt of
 * what was tried, which rule and script refused it, and what the grant lost.
 */
export function verdictPanel(opts: {
  attempt: string;
  rule?: string;
  script?: string;
  when: string;
  txHref: string;
  txLabel: string;
  held: string;
  count?: number;
  land?: boolean;
  compact?: boolean;
}): HTMLElement {
  const row = (k: string, v: Node | string) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
  return h("figure", { class: `verdict${opts.compact ? " compact" : ""}${opts.land ? " land" : ""}`, "aria-label": opts.compact ? "Refused attempt" : "Latest refused attempt" },
    h("div", { class: "verdict-head" },
      chip("refused", "Refused on chain"),
      h("span", { class: "verdict-when" }, opts.when)),
    h("p", { class: "verdict-attempt" }, opts.attempt),
    h("dl", { class: "verdict-facts" },
      opts.rule ? row("Rule", opts.rule) : null,
      opts.script ? row("Refused by", h("code", {}, opts.script)) : null,
      row("Grant lost", h("strong", {}, "Nothing")),
      row("Grant holds", opts.held),
      row("Transaction", h("a", { href: opts.txHref, target: "_blank", rel: "noopener", class: "mono" }, opts.txLabel))),
    opts.count === undefined
      ? null
      : h("figcaption", { class: "verdict-foot" },
          `${opts.count === 1 ? "1 attempt" : `${opts.count} attempts`} refused so far. Each one is a real transaction, kept on chain as invalid.`));
}
