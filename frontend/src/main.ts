import "./polyfills";
import "./styles.css";

import { backend, NETWORK } from "./chain";
import { clear, h } from "./dom";
import { short } from "./format";
import { auditView } from "./views/audit";
import { homeView } from "./views/home";
import { manageView } from "./views/manage";
import { openView } from "./views/open";
import { payView } from "./views/pay";
import { connect, connected, disconnect, installed, onWallet, restore } from "./wallet";

const mark = () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 28 28");
  svg.setAttribute("width", "28");
  svg.setAttribute("height", "28");
  svg.setAttribute("aria-hidden", "true");
  // An account with its rule line: a rounded vault square, a ruled floor, a tick.
  svg.innerHTML = `<rect x="1" y="1" width="26" height="26" rx="7" fill="currentColor"/>
    <path d="M8.5 14.2l3.6 3.6 7.4-8.1" fill="none" stroke="#05070d" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M7.5 21.5h13" stroke="#05070d" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>`;
  return svg;
};

const walletSlot = h("div", { class: "wallet-slot" });
const nav = h("nav", { class: "nav", "aria-label": "Main" },
  h("a", { href: "#/" }, "Grants"),
  h("a", { href: "#/open" }, "Open a grant"));

function drawWallet() {
  const me = connected();
  if (me) {
    clear(walletSlot).append(h("div", { class: "wallet-chip" },
      h("span", {}, "Connected ", h("strong", {}, short(me.address, 10, 6))),
      h("button", { class: "wallet-btn", type: "button", onclick: () => disconnect() }, "Disconnect")));
    return;
  }
  const wallets = installed();
  const btn = h("button", { class: "wallet-btn", type: "button", "aria-haspopup": "true" }, "Connect wallet");
  const menu = h("div", { class: "wallet-menu", hidden: true, role: "menu" });
  const msg = h("p", { class: "wallet-msg", role: "alert" });
  if (!wallets.length) {
    menu.append(h("p", { class: "small" }, "No Cardano wallet found in this browser. Install one (Lace, Eternl, Nami) on the preprod network. You can audit and try the published grant without one."));
  }
  for (const w of wallets) {
    menu.append(h("button", { type: "button", role: "menuitem", onclick: async () => {
      msg.textContent = "";
      try {
        await connect(w.id);
      } catch (e) {
        msg.textContent = String((e as Error).message ?? e);
        menu.append(msg);
      }
    } }, h("img", { src: w.icon, alt: "", width: 20, height: 20 }), w.name));
  }
  btn.addEventListener("click", () => {
    menu.hidden = !menu.hidden;
  });
  clear(walletSlot).append(h("div", { class: "wallet-wrap" }, btn, menu));
}

const main = h("main", { id: "main" });
async function route() {
  const hash = location.hash.replace(/^#\/?/, "");
  const parts = hash.split("/");
  for (const a of nav.querySelectorAll("a")) a.removeAttribute("aria-current");
  window.scrollTo(0, 0);
  if (parts[0] === "g" && parts[1]) {
    if (parts[2] === "pay") return payView(main, parts[1]);
    if (parts[2] === "manage") return manageView(main, parts[1]);
    return auditView(main, parts[1]);
  }
  if (parts[0] === "open") {
    nav.querySelector('a[href="#/open"]')?.setAttribute("aria-current", "page");
    return openView(main);
  }
  nav.querySelector('a[href="#/"]')?.setAttribute("aria-current", "page");
  return homeView(main);
}

document.body.append(
  h("a", { class: "skip", href: "#main" }, "Skip to content"),
  h("div", { class: "backdrop", "aria-hidden": "true" },
    h("div", { class: "grid" }), h("div", { class: "glow a" }), h("div", { class: "glow b" }), h("div", { class: "grain" })),
  h("div", { class: "band" },
    h("div", { class: "band-inner" },
      h("a", { class: "brand", href: "#/" }, mark(), "Grant Accounts"),
      h("span", { class: "netbadge", title: `Network: ${NETWORK}` }, h("i", { "aria-hidden": "true" }), h("b", {}, NETWORK[0]!.toUpperCase() + NETWORK.slice(1))),
      nav,
      h("span", { class: "spacer" }),
      walletSlot)),
  main,
  h("footer", { class: "page" },
    `Reads the chain through ${backend}. Open source: `,
    h("a", { href: "https://github.com/iamrobertmoore/grant-budget-accounts" }, "grant-budget-accounts"),
    ". Test network only."),
);
// Panels catch a soft light where the pointer is.
document.addEventListener("pointermove", (ev) => {
  const el = (ev.target as Element | null)?.closest?.(".sheet, .console, .attack");
  if (!(el instanceof HTMLElement)) return;
  const r = el.getBoundingClientRect();
  el.style.setProperty("--mx", `${ev.clientX - r.left}px`);
  el.style.setProperty("--my", `${ev.clientY - r.top}px`);
}, { passive: true });
drawWallet();
onWallet(() => {
  drawWallet();
  void route();
});
window.addEventListener("hashchange", () => void route());
void route();
void restore();
