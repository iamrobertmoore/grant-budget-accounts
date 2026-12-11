import "./polyfills";
import "./styles.css";

import { backend, NETWORK } from "./chain";
import { clear, h } from "./dom";
import { short } from "./format";
import { installInk } from "./stamp";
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
  svg.innerHTML = `<rect x="2" y="2" width="24" height="24" rx="3" fill="none" stroke="currentColor" stroke-width="2.4"/>
    <rect x="6.5" y="6.5" width="15" height="15" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/>
    <path d="M9.5 14.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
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
  h("div", { class: "band" },
    h("div", { class: "band-inner" },
      h("a", { class: "brand", href: "#/" }, mark(), "Grant Accounts"),
      h("span", { class: "netbadge" }, NETWORK.toUpperCase()),
      nav,
      h("span", { class: "spacer" }),
      walletSlot)),
  main,
  h("footer", { class: "page" },
    `Reads the chain through ${backend}. Open source: `,
    h("a", { href: "https://github.com/iamrobertmoore/grant-budget-accounts" }, "grant-budget-accounts"),
    ". Test network only."),
);
installInk();
drawWallet();
onWallet(() => {
  drawWallet();
  void route();
});
window.addEventListener("hashchange", () => void route());
void route();
void restore();
