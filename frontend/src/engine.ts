import { h } from "./dom";

/** One on-chain rule, drawn as a gate every payment must pass. */
export type Gate = { label: string; short: string; script: string };
/** One payment attempt: it passes every gate, or stops at the one that refuses it. */
export type Packet = { amount: string; refusedAt: number | null };

type Flight = { n: number; p: Packet; lane: number; x: number; state: "move" | "refused" | "arrived"; since: number; passed: number };
type Spark = { x: number; y: number; vx: number; vy: number; age: number; life: number; rgb: string };

const INK = "#eef2fb";
const INK2 = "#a3aec4";
const INK3 = "#76829a";
const BLUE = "91,132,255";
const RED = "255,90,78";
const GREEN = "61,220,151";
const UI = "Geist, system-ui, sans-serif";
const MONO = "'Geist Mono', ui-monospace, monospace";

/**
 * The rule engine: a grant account on the left, its payees on the right, and
 * between them one gate per script. Payments replay in a loop; each refused
 * one stops at the gate whose script refused it, and nothing reaches a payee.
 */
/** The engine element; `fire` sends one payment through it next. */
export type Engine = HTMLElement & { fire?: (p: Packet) => void };

export function ruleEngine(opts: { balance: string; gates: Gate[]; packets: Packet[]; label: string }): Engine {
  const canvas = h("canvas", { "aria-hidden": "true" });
  const fig: Engine = h("div", { class: "engine-canvas", role: "img", "aria-label": opts.label }, canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx || opts.packets.length === 0) return fig;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let W = 0;
  let H = 0;
  let g = geometry(0, 0, opts.gates.length);
  let clock = 0;
  let nextSpawn = 0.2;
  let spawned = 0;
  const flights: Flight[] = [];
  const queue: Packet[] = [];
  const sparks: Spark[] = [];
  const heat = opts.gates.map(() => ({ t: -9, rgb: BLUE }));
  let paidAt = -9;
  let paidLabel = "";
  let firstRefusal = -1;
  let prerolled = false;

  function burst(x: number, y: number, rgb: string, n: number, force: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.PI * (0.55 + Math.random() * 0.9) * (Math.random() < 0.5 ? 1 : -1);
      const v = force * (0.35 + Math.random() * 0.65);
      sparks.push({ x, y, vx: Math.cos(a) * v - force * 0.25, vy: Math.sin(a) * v, age: 0, life: 0.5 + Math.random() * 0.6, rgb });
    }
  }

  function step(dt: number) {
    clock += dt;
    const speed = (g.xb - g.xa) / 3.6;
    if (clock >= nextSpawn) {
      const p = queue.shift() ?? opts.packets[spawned % opts.packets.length]!;
      flights.push({ n: spawned, p, lane: [1, 0, 2][spawned % 3]!, x: g.xa + g.pillW / 2 + 6, state: "move", since: clock, passed: -1 });
      spawned++;
      nextSpawn = clock + 1.45;
    }
    for (const f of flights) {
      if (f.state !== "move") continue;
      f.x += speed * dt;
      const y = g.mid + g.lanes[f.lane]!;
      const next = f.passed + 1;
      const gx = g.gx[next];
      if (gx !== undefined) {
        if (f.p.refusedAt === next && f.x + g.pillW / 2 >= gx - 4) {
          f.x = gx - g.pillW / 2 - 4;
          f.state = "refused";
          f.since = clock;
          heat[next] = { t: clock, rgb: RED };
          burst(gx - 2, y, RED, 26, 150);
          if (firstRefusal < 0 && f.n === 0) firstRefusal = clock;
        } else if (f.p.refusedAt !== next && f.x >= gx) {
          f.passed = next;
          heat[next] = { t: clock, rgb: BLUE };
          burst(gx, y, BLUE, 5, 60);
        }
      } else if (f.x >= g.xb - g.pillW / 2 - 6) {
        f.state = "arrived";
        f.since = clock;
        paidAt = clock;
        paidLabel = `+${f.p.amount}`;
        burst(g.xb - 4, y, GREEN, 10, 70);
      }
    }
    for (let i = flights.length - 1; i >= 0; i--) {
      const f = flights[i]!;
      if ((f.state === "refused" && clock - f.since > 2.1) || (f.state === "arrived" && clock - f.since > 0.45)) flights.splice(i, 1);
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]!;
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.94;
      s.vy *= 0.94;
      if (s.age > s.life) sparks.splice(i, 1);
    }
  }

  function draw() {
    const c = ctx!;
    c.clearRect(0, 0, W, H);
    const { mid, xa, xb, gx, lanes, pillW, pillH, nodeW, nodeH, pad, gateH, narrow } = g;

    // Lanes: faint rails with a slow flow of dashes.
    for (const dy of lanes) {
      c.strokeStyle = "rgba(160,180,230,0.08)";
      c.lineWidth = 1;
      c.setLineDash([]);
      line(c, xa, mid + dy, xb, mid + dy);
      c.strokeStyle = "rgba(160,180,230,0.22)";
      c.setLineDash([2, 12]);
      c.lineDashOffset = -clock * 36;
      line(c, xa, mid + dy, xb, mid + dy);
    }
    c.setLineDash([]);

    // Gates: a curtain of light per script, flaring blue on a pass, red on a refusal.
    opts.gates.forEach((gate, i) => {
      const x = gx[i]!;
      const a = Math.exp(-(clock - heat[i]!.t) * 2.4);
      const rgb = heat[i]!.rgb;
      const top = mid - gateH / 2;
      const curtain = c.createLinearGradient(x - 18, 0, x + 18, 0);
      curtain.addColorStop(0, `rgba(${rgb},0)`);
      curtain.addColorStop(0.5, `rgba(${rgb},${0.06 + 0.28 * a})`);
      curtain.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = curtain;
      c.fillRect(x - 18, top, 36, gateH);
      c.save();
      c.shadowColor = `rgba(${rgb},${0.9 * a})`;
      c.shadowBlur = 16 * a;
      c.strokeStyle = a > 0.05 ? `rgba(${rgb},${0.5 + 0.5 * a})` : "rgba(150,172,255,0.5)";
      c.lineWidth = 1.5 + 1.5 * a;
      line(c, x, top, x, top + gateH);
      c.lineWidth = 1.5;
      line(c, x - 6, top, x + 6, top);
      line(c, x - 6, top + gateH, x + 6, top + gateH);
      c.restore();
      c.textAlign = "center";
      c.fillStyle = a > 0.2 && rgb === RED ? `rgba(${RED},1)` : INK;
      c.font = `500 ${narrow ? 11 : 13}px ${UI}`;
      c.fillText(narrow ? gate.short : gate.label, x, top - 14);
      if (!narrow) {
        c.fillStyle = INK3;
        c.font = `400 11px ${MONO}`;
        c.fillText(gate.script, x, top + gateH + 22);
      }
    });

    // The account and the payees.
    node(c, pad, mid - nodeH / 2, nodeW, nodeH, BLUE, 0.35);
    c.textAlign = "left";
    c.fillStyle = INK2;
    c.font = `500 ${narrow ? 10.5 : 12}px ${UI}`;
    c.fillText(narrow ? "Grant" : "Grant account", pad + (narrow ? 10 : 16), mid - (narrow ? 6 : 9));
    c.fillStyle = INK;
    c.font = `600 ${narrow ? 14 : 21}px ${UI}`;
    c.fillText(opts.balance, pad + (narrow ? 10 : 16), mid + (narrow ? 13 : 17));

    const pa = Math.exp(-(clock - paidAt) * 1.3);
    const dx = W - pad - nodeW;
    node(c, dx, mid - nodeH / 2, nodeW, nodeH, pa > 0.05 ? GREEN : BLUE, 0.18 + 0.6 * pa);
    c.fillStyle = INK2;
    c.font = `500 ${narrow ? 10.5 : 12}px ${UI}`;
    c.fillText("Payees", dx + (narrow ? 10 : 16), mid - (narrow ? 6 : 9));
    c.fillStyle = pa > 0.08 ? `rgba(${GREEN},${0.35 + 0.65 * pa})` : INK3;
    c.font = `600 ${narrow ? 13 : 17}px ${UI}`;
    c.fillText(pa > 0.08 ? paidLabel : narrow ? "Listed" : "Listed only", dx + (narrow ? 10 : 16), mid + (narrow ? 13 : 16));

    // Payments in flight.
    for (const f of flights) {
      const y = mid + lanes[f.lane]!;
      const age = clock - f.since;
      let x = f.x;
      let alpha = 1;
      let rgb = BLUE;
      if (f.state === "refused") {
        rgb = RED;
        x += Math.sin(age * 55) * 5 * Math.exp(-age * 7);
        alpha = age < 1.1 ? 1 : Math.max(0, 1 - (age - 1.1) / 1);
      } else if (f.state === "arrived") {
        alpha = Math.max(0, 1 - age / 0.45);
        rgb = GREEN;
      }
      if (f.state === "move") {
        const tail = c.createLinearGradient(x - pillW / 2 - 90, 0, x - pillW / 2, 0);
        tail.addColorStop(0, `rgba(${BLUE},0)`);
        tail.addColorStop(1, `rgba(${BLUE},0.6)`);
        c.strokeStyle = tail;
        c.lineWidth = 2;
        line(c, Math.max(xa, x - pillW / 2 - 90), y, x - pillW / 2, y);
      }
      c.save();
      c.globalAlpha = alpha;
      c.shadowColor = `rgba(${rgb},0.7)`;
      c.shadowBlur = 18;
      c.shadowOffsetY = 2;
      c.fillStyle = "#0a1020";
      c.strokeStyle = `rgba(${rgb},1)`;
      c.lineWidth = 1.5;
      c.beginPath();
      c.roundRect(x - pillW / 2, y - pillH / 2, pillW, pillH, pillH / 2);
      c.fill();
      c.shadowBlur = 0;
      c.shadowOffsetY = 0;
      c.stroke();
      c.fillStyle = INK;
      c.textAlign = "center";
      c.font = `600 ${narrow ? 10.5 : 12}px ${UI}`;
      c.fillText(f.p.amount, x, y + (narrow ? 3.5 : 4));
      if (f.state === "refused" && !narrow) {
        c.fillStyle = `rgba(${RED},1)`;
        c.font = `600 11.5px ${UI}`;
        c.textAlign = "right";
        c.fillText("Refused. Nothing moved.", x + pillW / 2, y - pillH / 2 - 9);
      }
      c.restore();
    }

    for (const s of sparks) {
      const k = 1 - s.age / s.life;
      c.fillStyle = `rgba(${s.rgb},${k})`;
      c.beginPath();
      c.arc(s.x, s.y, 1.2 + k, 0, Math.PI * 2);
      c.fill();
    }
  }

  function resize() {
    const w = fig.clientWidth;
    if (!w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = w;
    H = w < 640 ? 196 : 228;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.height = `${H}px`;
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    g = geometry(W, H, opts.gates.length);
    if (!prerolled) {
      prerolled = true;
      preroll();
    }
    draw();
  }

  // Start a moment after the first refusal, so the opening frame already
  // shows a payment stopped at its gate and the next one on its way.
  function preroll() {
    for (let i = 0; i < 900 && (firstRefusal < 0 || clock - firstRefusal < 0.32); i++) step(1 / 60);
  }

  let raf = 0;
  let last = 0;
  let visible = true;
  const frame = (now: number) => {
    if (!fig.isConnected) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(dt);
    draw();
    raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (reduce || raf || !visible || document.hidden || !W) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };

  new ResizeObserver(() => {
    resize();
    start();
  }).observe(fig);
  new IntersectionObserver(([e]) => {
    visible = Boolean(e?.isIntersecting);
    if (visible) start();
    else stop();
  }).observe(fig);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  fig.fire = (p: Packet) => {
    queue.push(p);
    nextSpawn = Math.min(nextSpawn, clock + 0.05);
    if (reduce) {
      for (let i = 0; i < 300; i++) step(1 / 60);
      draw();
    }
  };
  void document.fonts?.ready.then(() => draw());
  return fig;
}

function geometry(W: number, H: number, n: number) {
  const narrow = W < 640;
  const pad = narrow ? 2 : 4;
  const nodeW = narrow ? 64 : 160;
  const nodeH = narrow ? 50 : 76;
  const mid = H / 2 + (narrow ? 4 : 2);
  const xa = pad + nodeW;
  const xb = W - pad - nodeW;
  const gx = Array.from({ length: n }, (_, i) => xa + ((xb - xa) * (i + 1)) / (n + 1));
  return { narrow, pad, nodeW, nodeH, mid, xa, xb, gx, lanes: narrow ? [-22, 0, 22] : [-28, 0, 28], pillW: narrow ? 52 : 72, pillH: narrow ? 20 : 24, gateH: narrow ? 90 : 112 };
}

function line(c: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
}

function node(c: CanvasRenderingContext2D, x: number, y: number, w: number, hgt: number, rgb: string, glow: number) {
  c.save();
  c.shadowColor = `rgba(${rgb},${glow})`;
  c.shadowBlur = 24;
  c.shadowOffsetY = 4;
  c.fillStyle = "#0b1120";
  c.beginPath();
  c.roundRect(x, y, w, hgt, 12);
  c.fill();
  c.restore();
  c.strokeStyle = `rgba(${rgb},${0.25 + glow * 0.6})`;
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(x + 0.5, y + 0.5, w - 1, hgt - 1, 12);
  c.stroke();
}

/** The engine in its console frame: a title with a live dot, and a legend. */
export function engineConsole(opts: { title: string; balance: string; gates: Gate[]; packets: Packet[]; label: string }): Engine {
  const engine = ruleEngine(opts);
  const box: Engine = h("section", { class: "console", "aria-label": opts.title },
    h("div", { class: "console-head" },
      h("p", { class: "console-title" }, h("i", { class: "live-dot", "aria-hidden": "true" }), opts.title),
      h("p", { class: "console-legend" },
        h("span", { class: "lg allowed" }, "Passed every rule"),
        h("span", { class: "lg refused" }, "Refused by a script"))),
    engine);
  box.fire = (p) => engine.fire?.(p);
  return box;
}
