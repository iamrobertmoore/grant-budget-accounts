import { type BuiltTx, keyHashOf } from "grant-budget-accounts-off-chain/browser";

import { confirmed, explorer, provider } from "../chain";
import { type GrantState, grantFor, loadGrant } from "../data";
import { append, clear, h } from "../dom";
import { duration, short, tickerOf, toUnits } from "../format";
import { status } from "../status";
import { connected, readingChain } from "../wallet";

// The funder's desk: top up, change the team or release a milestone tranche
// (announce, then apply after the delay), close. Each action is one transaction signed in the funder's wallet.

async function send(out: HTMLElement, word: string, rim: string, build: () => Promise<BuiltTx>): Promise<string | null> {
  try {
    clear(out).append(h("span", { class: "muted small" }, "Building and checking against the rules…"));
    const built = await build();
    clear(out).append(h("span", { class: "muted small" }, "Sign in your wallet…"));
    await built.sign();
    const tx = await provider.submitTx(built.signedTx!);
    clear(out).append(h("span", { class: "muted small" }, "Submitted. Waiting for a block…"));
    await confirmed(tx);
    clear(out).append(
      status({ tone: "funder", word, note: rim, land: true }),
      h("a", { href: explorer.tx(tx), target: "_blank", rel: "noopener" }, `View the transaction (${short(tx, 8, 4)})`),
    );
    return tx;
  } catch (e) {
    const m = String((e as Error)?.message ?? e);
    clear(out).append(h("div", { class: "notice error" },
      /declined|refused by user|cancel/i.test(m) ? "You declined the signature. Nothing was sent." : m.length > 300 ? `${m.slice(0, 300)}…` : m));
    return null;
  }
}

function busy(btn: HTMLButtonElement, on: boolean) {
  btn.disabled = on;
  if (on) btn.setAttribute("aria-busy", "true");
  else btn.removeAttribute("aria-busy");
}

export async function manageView(root: HTMLElement, mintTx: string): Promise<void> {
  clear(root).append(h("p", { class: "skeleton", role: "status" }, "Reading the grant from the chain…"));
  let s: GrantState;
  try {
    s = await loadGrant(mintTx);
  } catch (e) {
    clear(root).append(h("div", { class: "notice error", role: "alert" }, String((e as Error).message ?? e)));
    return;
  }
  const me = connected();
  const head = h("header", { class: "grant-head" },
    h("h1", {}, "Manage the grant"),
    h("div", { class: "meta" }, h("a", { href: `#/g/${mintTx}` }, "Back to the ledger"), h("span", {}, `${s.fmt(s.balance)} held`)));
  const committee = s.grant.deployment.funderMultisig;
  if (committee) {
    clear(root).append(head, h("div", { class: "notice" },
      `This grant's funder is a committee: ${committee.required} of ${committee.keys.length} keys sign each funder action. Build and co-sign those with the command-line library (off-chain/), where each key adds its signature; this page signs with one wallet only.`));
    return;
  }
  if (!me || me.keyHash !== s.grant.deployment.funderKeyHash) {
    clear(root).append(head, h("div", { class: "notice" }, me ? "The connected wallet is not this grant's funder. Only the funder can top up, change the team or close." : "Connect the funder's wallet to manage this grant."));
    return;
  }
  const grant = await grantFor(mintTx);
  const funder = readingChain(me.wallet, (a) => provider.fetchAddressUTxOs(a));

  // Top up
  const topAmount = h("input", { id: "top", inputmode: "decimal", value: "50", autocomplete: "off" });
  const topOut = h("div", { class: "row", "aria-live": "polite" });
  const topBtn = h("button", { class: "btn", type: "submit" }, "Top up");
  const topForm = h("form", { class: "form", onsubmit: async (ev: Event) => {
    ev.preventDefault();
    busy(topBtn, true);
    try {
      const value = toUnits(topAmount.value, s.budget);
      await send(topOut, "Received", "deposit gate", () => grant.fund(funder, value));
    } catch (e) {
      clear(topOut).append(h("div", { class: "notice error" }, String((e as Error).message)));
    }
    busy(topBtn, false);
  } },
    h("label", { class: "field", for: "top" }, "Add to the grant", h("div", { class: "input-unit" }, topAmount, h("span", {}, tickerOf(s.budget))),
      h("span", { class: "hint" }, s.budget
        ? `The protocol takes ${s.fee.bps / 100}% of what you add, in ${s.budget.ticker}, with 1.5 ADA riding along on the fee output.`
        : `The protocol takes ${s.fee.bps / 100}% of what you add, at least 1 ADA.`)),
    h("div", { class: "row" }, topBtn), topOut);

  // Team change
  const now = Date.now();
  const teamOut = h("div", { class: "row", "aria-live": "polite" });
  let teamBody: HTMLElement;
  if (s.pending) {
    const ready = now >= s.pending.applyAfter;
    const applyBtn = h("button", { class: "btn", type: "button", disabled: !ready }, "Apply the change");
    applyBtn.addEventListener("click", async () => {
      busy(applyBtn, true);
      await send(teamOut, "Changed", "team change", () => grant.applyTeam(funder));
      busy(applyBtn, false);
    });
    teamBody = h("div", { class: "form" },
      h("p", { class: "pending" }, s.pending.members.length === 0
        ? "Notice to close: the team will be emptied and can no longer pay."
        : `${s.pending.threshold} of ${s.pending.members.length} keys: ${s.pending.members.map((m) => short(m, 6, 4)).join(", ")}`),
      h("p", { class: "muted small" }, ready ? "The delay has passed: you can apply it now." : `It can apply from ${new Date(s.pending.applyAfter).toLocaleString("en-GB")}.`),
      h("div", { class: "row" }, applyBtn), teamOut);
  } else {
    const members = h("textarea", { id: "members", spellcheck: "false" }, s.team.members.join("\n"));
    const threshold = h("input", { id: "threshold", inputmode: "numeric", value: String(s.team.threshold) });
    const proposeBtn = h("button", { class: "btn secondary", type: "submit" }, "Announce the change");
    teamBody = h("form", { class: "form", onsubmit: async (ev: Event) => {
      ev.preventDefault();
      busy(proposeBtn, true);
      try {
        const keys = members.value.split(/\s+/).filter(Boolean).map((m) => (/^[0-9a-f]{56}$/i.test(m) ? m.toLowerCase() : keyHashOf(m)));
        const t = Number(threshold.value);
        if (!keys.length || !Number.isInteger(t) || t < 1 || t > keys.length) throw new Error("Give at least one key and a threshold between 1 and the number of keys.");
        await send(teamOut, "Notice", "team change", async () => (await grant.proposeTeam(funder, { members: keys, threshold: t })).built);
      } catch (e) {
        clear(teamOut).append(h("div", { class: "notice error" }, String((e as Error).message)));
      }
      busy(proposeBtn, false);
    } },
      h("label", { class: "field", for: "members" }, "Team keys", members, h("span", { class: "hint" }, "One per line: a preprod address or a 56-character key hash.")),
      h("label", { class: "field", for: "threshold" }, "Signatures needed", threshold),
      h("p", { class: "muted small" }, `Announcing puts the change on chain. It can apply ${duration(grant.deployment.applyDelay)} later, so the team sees it coming.`),
      h("div", { class: "row" }, proposeBtn), teamOut);
  }

  // Milestone tranches: lower what stays locked (announce, then apply).
  let trancheSection: HTMLElement | null = null;
  if (s.tranches) {
    const relOut = h("div", { class: "row", "aria-live": "polite" });
    let relBody: HTMLElement;
    if (s.tranches.pending) {
      const p = s.tranches.pending;
      const ready = now >= p.applyAfter;
      const applyBtn = h("button", { class: "btn", type: "button", disabled: !ready }, `Release ${s.fmt(s.tranches.locked - p.locked)}`);
      applyBtn.addEventListener("click", async () => {
        busy(applyBtn, true);
        await send(relOut, "Released", "milestone", () => grant.applyRelease(funder));
        busy(applyBtn, false);
      });
      relBody = h("div", { class: "form" },
        h("p", { class: "pending" }, `Announced: ${s.fmt(p.locked)} stays locked, ${s.fmt(s.tranches.locked - p.locked)} becomes spendable.`),
        h("p", { class: "muted small" }, ready ? "The delay has passed: you can apply it now." : `It can apply from ${new Date(p.applyAfter).toLocaleString("en-GB")}.`),
        h("div", { class: "row" }, applyBtn), relOut);
    } else {
      const next = h("input", { id: "keep", inputmode: "decimal", value: String(Number(s.tranches.locked / 2n) / 1_000_000), autocomplete: "off" });
      const relBtn = h("button", { class: "btn secondary", type: "submit", disabled: s.tranches.locked === 0n }, "Announce the release");
      relBody = h("form", { class: "form", onsubmit: async (ev: Event) => {
        ev.preventDefault();
        busy(relBtn, true);
        try {
          const keep = toUnits(next.value || "0", s.budget);
          if (keep < 0n || keep >= s.tranches!.locked) throw new Error(`Keep less than the ${s.fmt(s.tranches!.locked)} locked now.`);
          await send(relOut, "Notice", "milestone", async () => (await grant.proposeRelease(funder, keep)).built);
        } catch (e) {
          clear(relOut).append(h("div", { class: "notice error" }, String((e as Error).message)));
        }
        busy(relBtn, false);
      } },
        h("p", { class: "muted small" }, s.tranches.locked ? `${s.fmt(s.tranches.locked)} is locked now.` : "Everything is released."),
        h("label", { class: "field", for: "keep" }, "Keep locked after this milestone", h("div", { class: "input-unit" }, next, h("span", {}, tickerOf(s.budget))),
          h("span", { class: "hint" }, `The rest becomes spendable ${duration(grant.deployment.applyDelay)} after you announce it. 0 releases everything.`)),
        h("div", { class: "row" }, relBtn), relOut);
    }
    trancheSection = h("section", { class: "sheet sheet-pad section-gap", "aria-label": "Milestones" },
      h("h2", { style: "margin-bottom:16px" }, s.tranches.pending ? "Release waiting" : "Release a milestone"), relBody);
  }

  // Close: notice first (an empty team, applied after the delay), then the refund.
  const closeOut = h("div", { class: "row", "aria-live": "polite" });
  const frozen = s.team.members.length === 0;
  const noticePending = s.pending?.members.length === 0;
  let closeBody: HTMLElement;
  if (!s.open) {
    // Closed: the account is gone. What can be left are the script deposits.
    const reclaim = h("button", { class: "btn secondary", type: "button" }, "Reclaim the script deposits");
    reclaim.addEventListener("click", async () => {
      busy(reclaim, true);
      await send(closeOut, "Returned", "script deposits", () => grant.reclaim(funder));
      busy(reclaim, false);
    });
    closeBody = h("div", { class: "form" },
      h("p", { class: "muted small" }, "This grant is closed and what was left has gone back to you. The scripts it published on chain hold refundable deposits (about 60 ADA): reclaim them here. If they're already back, the page says there's nothing to reclaim."),
      h("div", { class: "row" }, reclaim), closeOut);
  } else if (frozen) {
    const closeBtn = h("button", { class: "btn secondary", type: "button" }, `Close and take back ${s.fmt(s.balance)}`);
    closeBtn.addEventListener("click", async () => {
      if (!confirm(`Close this grant? ${s.fmt(s.balance)} goes back to ${short(grant.deployment.refundAddress, 12, 8)}. This cannot be undone.`)) return;
      busy(closeBtn, true);
      const tx = await send(closeOut, "Closed", "by the funder", () => grant.close(funder));
      busy(closeBtn, false);
      if (tx) {
        const reclaim = h("button", { class: "btn secondary", type: "button" }, "Reclaim the script deposits");
        reclaim.addEventListener("click", async () => {
          busy(reclaim, true);
          await send(closeOut, "Returned", "script deposits", () => grant.reclaim(funder));
        });
        closeOut.append(reclaim);
      }
    });
    closeBody = h("div", { class: "form" }, h("p", { class: "muted small" }, "The notice has run out and the team can no longer pay."), h("div", { class: "row" }, closeBtn), closeOut);
  } else if (noticePending) {
    closeBody = h("p", { class: "muted small" }, now >= s.pending!.applyAfter
      ? "The notice has run out. Press Apply the change under Notice to close above: that ends the team's spending, and then you can close and take back what is left."
      : `Notice given. From ${new Date(s.pending!.applyAfter).toLocaleString("en-GB")}, press Apply the change under Notice to close above, then close and take back what is left.`);
  } else {
    const noticeBtn = h("button", { class: "btn secondary", type: "button", disabled: !!s.pending }, "Give notice to close");
    noticeBtn.addEventListener("click", async () => {
      if (!confirm(`Give notice to close this grant? In ${duration(grant.deployment.applyDelay)} the team can no longer pay, and you can take back what is left.`)) return;
      busy(noticeBtn, true);
      await send(closeOut, "Notice", "closing", async () => (await grant.giveNotice(funder)).built);
      busy(noticeBtn, false);
    });
    closeBody = h("div", { class: "form" },
      h("p", { class: "muted small" }, `Closing takes notice: the team keeps paying inside the rules for ${duration(grant.deployment.applyDelay)}, then you take back what is left.${s.pending ? " Apply or wait out the team change above first." : ""}`),
      h("div", { class: "row" }, noticeBtn), closeOut);
  }

  append(clear(root), [
    head,
    h("div", { class: "work-grid" },
      h("section", { class: "sheet sheet-pad", "aria-label": "Top up" }, h("h2", { style: "margin-bottom:16px" }, "Top up"), topForm),
      h("section", { class: "sheet sheet-pad", "aria-label": "Team" }, h("h2", { style: "margin-bottom:16px" }, s.pending ? (s.pending.members.length === 0 ? "Notice to close" : "Team change waiting") : "Change the team"), teamBody),
    ),
    trancheSection,
    h("section", { class: "sheet sheet-pad section-gap", "aria-label": "Close" },
      h("h2", { style: "margin-bottom:8px" }, "Close the grant"),
      h("p", { class: "muted", style: "margin-bottom:16px;max-width:68ch" }, "Closing burns the grant's token and returns everything it holds to your refund address. The guard script refuses a close that sends it anywhere else, and a close before the notice has run out."),
      closeBody),
  ]);
}
