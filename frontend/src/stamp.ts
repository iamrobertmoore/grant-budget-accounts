// A registry stamp, drawn as an SVG impression: a double-ruled box, the word
// in condensed capitals, the checking script on the rim, the date beneath,
// slightly turned, with ink grain from a shared filter (see installInk).

export type Ink = "allowed" | "refused" | "funder";

const INKS: Record<Ink, string> = { allowed: "#4334a8", refused: "#c2321b", funder: "#1d5a44" };
const NS = "http://www.w3.org/2000/svg";

/** One hidden SVG with the ink filter every stamp refers to. */
export function installInk(): void {
  if (document.getElementById("ink-defs")) return;
  const svg = document.createElementNS(NS, "svg");
  svg.id = "ink-defs";
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.position = "absolute";
  svg.innerHTML = `
    <filter id="ink" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="7" result="grain"/>
      <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.6 1.62" result="holes"/>
      <feComposite in="SourceGraphic" in2="holes" operator="in" result="speckled"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="1" seed="3" result="warp"/>
      <feDisplacementMap in="speckled" in2="warp" scale="2.2" xChannelSelector="R" yChannelSelector="G"/>
    </filter>`;
  document.body.prepend(svg);
}

/** Deterministic small rotation from a seed (a tx hash), so stamps sit naturally. */
function turn(seed: string): number {
  let n = 0;
  for (const c of seed) n = (n * 31 + c.charCodeAt(0)) % 997;
  return ((n % 90) - 45) / 10; // -4.5 .. +4.4 degrees
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function stamp(opts: { ink: Ink; word: string; rim: string; date?: string; seed?: string; land?: boolean; label?: string }): SVGSVGElement {
  const color = INKS[opts.ink];
  const rot = turn(opts.seed ?? opts.word);
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 200 100");
  svg.setAttribute("class", `stamp${opts.land ? " land" : ""}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", opts.label ?? `${opts.word}: ${opts.rim}${opts.date ? `, ${opts.date}` : ""}`);
  svg.style.setProperty("--rot", `${rot}deg`);
  if (!opts.land) svg.style.transform = `rotate(${rot}deg)`;
  const word = esc(opts.word.toUpperCase());
  const size = word.length > 8 ? 34 : word.length > 6 ? 40 : 44;
  const rim = esc(opts.rim.toUpperCase());
  svg.innerHTML = `
    <g filter="url(#ink)" fill="${color}" stroke="${color}">
      <rect x="4" y="4" width="192" height="92" rx="6" fill="none" stroke-width="4.5"/>
      <rect x="11" y="11" width="178" height="78" rx="2" fill="none" stroke-width="1.6"/>
      <text x="100" y="29" stroke="none" text-anchor="middle" font-size="12.5" font-weight="700" letter-spacing="1.6" textLength="${Math.min(160, rim.length * 8.4)}" lengthAdjust="spacingAndGlyphs">${rim}</text>
      <line x1="22" y1="35" x2="178" y2="35" stroke-width="1.2"/>
      <text x="100" y="${opts.date ? 70 : 76}" stroke="none" text-anchor="middle" font-size="${size}" font-weight="700" letter-spacing="2.5">${word}</text>
      ${opts.date ? `<text x="100" y="84" stroke="none" text-anchor="middle" font-size="11" font-weight="700" letter-spacing="1.8">${esc(opts.date.toUpperCase())}</text>` : ""}
    </g>`;
  return svg;
}
