import { h } from "./dom";

// The home page's backdrop: threads of payments fan in from the left, narrow
// through three rule planes and converge on one payee. Some stop at a plane,
// light it red where they hit, and scatter. The pointer parts the threads.
// It is decoration with a meaning, so it is hidden from assistive technology
// and drawn once, still, for reduced motion.

type Mote = { x: number; o: number; ph: number; v: number; push: number; stopAt: number; passed: number; dead: number; px: number; py: number };
type Spark = { x: number; y: number; vx: number; vy: number; age: number; life: number };
type Hit = { y: number; t: number };

const BLUE = "104,140,255";
const WHITE = "214,224,255";
const RED = "255,90,78";
const MONO = "'Geist Mono', ui-monospace, monospace";

export function currentField(labels: string[]): HTMLElement {
  const trail = h("canvas", {});
  const crisp = h("canvas", {});
  const wrap = h("div", { class: "current", "aria-hidden": "true" }, trail, crisp);
  const t = trail.getContext("2d");
  const c = crisp.getContext("2d");
  if (!t || !c) return wrap;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let W = 0;
  let H = 0;
  let mid = 0;
  let planes: number[] = [];
  let sink = { x: 0, y: 0 };
  let narrow = false;
  const motes: Mote[] = [];
  const sparks: Spark[] = [];
  const hits: Hit[][] = labels.map(() => []);
  const paid: number[] = [];
  let clock = 0;
  let px = -9999;
  let py = -9999;

  function size() {
    const r = wrap.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width;
    H = r.height;
    for (const [cv, cx] of [[trail, t!], [crisp, c!]] as const) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    narrow = W < 760;
    mid = H * 0.5;
    planes = (narrow ? [0.36, 0.58, 0.8] : [0.6, 0.71, 0.82]).map((f) => Math.round(W * f));
    sink = { x: narrow ? W * 0.97 : W * 0.93, y: mid };
  }

  // How far a thread sits from the centre line at x: wide on the left,
  // narrowing through the planes, meeting at the payee.
  function spread(x: number) {
    const p0 = planes[0]!;
    const p2 = planes[planes.length - 1]!;
    if (x < p0 * 0.45) return 1;
    if (x < p0) return 1 - 0.45 * ((x - p0 * 0.45) / (p0 * 0.55)) ** 1.4;
    if (x < p2) return 0.55 - 0.2 * ((x - p0) / (p2 - p0));
    return Math.max(0, 0.35 * (1 - (x - p2) / (sink.x - p2)) ** 1.3);
  }
  function yAt(m: Mote, x: number) {
    const s = spread(x);
    const wave = Math.sin(x * 0.006 + m.ph + clock * 0.35) * 18;
    return mid + (m.o * H * 0.44 + wave) * s + m.push;
  }

  const target = () => Math.round(Math.min(420, Math.max(120, W / 3.4)));
  function spawn(x?: number) {
    const stopAt = Math.random() < 0.12 ? Math.floor(Math.random() * planes.length) : -1;
    const m: Mote = { x: x ?? -10 - Math.random() * 80, o: Math.random() * 2 - 1, ph: Math.random() * 6.3, v: 70 + Math.random() * 60, push: 0, stopAt, passed: -1, dead: -1, px: 0, py: 0 };
    if (x !== undefined) {
      // Seeded mid-screen at load: count the planes already behind it.
      while (planes[m.passed + 1] !== undefined && m.x > planes[m.passed + 1]!) m.passed++;
      if (m.stopAt <= m.passed) m.stopAt = -1;
    }
    m.px = m.x;
    m.py = yAt(m, m.x);
    motes.push(m);
  }

  function step(dt: number) {
    clock += dt;
    while (motes.length < target()) spawn(clock < 0.05 ? Math.random() * sink.x : undefined);
    for (let i = motes.length - 1; i >= 0; i--) {
      const m = motes[i]!;
      if (m.dead >= 0) {
        if (clock - m.dead > 0.6) motes.splice(i, 1);
        continue;
      }
      m.px = m.x;
      m.py = yAt(m, m.x);
      const y = m.py;
      const dx = m.x - px;
      const dy = y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < 140 * 140) m.push += (dy >= 0 ? 1 : -1) * (1 - Math.sqrt(d2) / 140) * 260 * dt;
      m.push *= 1 - 1.6 * dt;
      // Threads speed up as they converge, like water through a narrowing.
      m.x += m.v * (1 + (1 - spread(m.x)) * 0.9) * dt;
      const next = m.passed + 1;
      const gx = planes[next];
      if (gx !== undefined && m.x >= gx - 1) {
        if (m.stopAt === next) {
          m.x = gx - 1;
          m.dead = clock;
          const hy = yAt(m, m.x);
          hits[next]!.push({ y: hy, t: clock });
          for (let k = 0; k < 10; k++) {
            const a = Math.PI * (0.6 + Math.random() * 0.8) * (Math.random() < 0.5 ? 1 : -1);
            const v = 40 + Math.random() * 120;
            sparks.push({ x: gx - 2, y: hy, vx: Math.cos(a) * v - 30, vy: Math.sin(a) * v, age: 0, life: 0.4 + Math.random() * 0.5 });
          }
        } else m.passed = next;
      }
      if (m.x >= sink.x) {
        paid.push(clock);
        motes.splice(i, 1);
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]!;
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 1 - 2.4 * dt;
      s.vy *= 1 - 2.4 * dt;
      if (s.age > s.life) sparks.splice(i, 1);
    }
    for (const list of hits) while (list.length && clock - list[0]!.t > 1.5) list.shift();
    while (paid.length && clock - paid[0]! > 0.6) paid.shift();
  }

  function draw() {
    const calm = narrow ? 0.6 : 1;
    // Trails: fade what is there, then add this frame's movement.
    t!.globalCompositeOperation = "destination-out";
    t!.fillStyle = "rgba(0,0,0,0.16)";
    t!.fillRect(0, 0, W, H);
    t!.globalCompositeOperation = "lighter";
    t!.lineCap = "round";
    const p0 = planes[0]!;
    for (const m of motes) {
      if (m.dead >= 0) continue;
      const reach = Math.min(1, Math.max(0, m.x / p0));
      const a = (0.05 + 0.42 * reach * reach) * calm;
      t!.strokeStyle = `rgba(${m.passed >= planes.length - 1 ? WHITE : BLUE},${a})`;
      t!.lineWidth = m.passed >= planes.length - 1 ? 1.5 : 1.1;
      t!.beginPath();
      t!.moveTo(m.px, m.py);
      t!.lineTo(m.x, yAt(m, m.x));
      t!.stroke();
    }
    for (const s of sparks) {
      t!.fillStyle = `rgba(${RED},${0.9 * (1 - s.age / s.life)})`;
      t!.fillRect(s.x - 1, s.y - 1, 2, 2);
    }

    // Crisp layer: planes, labels, hit glows and the payee, redrawn each frame.
    c!.clearRect(0, 0, W, H);
    planes.forEach((x, i) => {
      const g = c!.createLinearGradient(0, H * 0.22, 0, H * 0.86);
      g.addColorStop(0, "rgba(170,186,224,0)");
      g.addColorStop(0.5, `rgba(170,186,224,${0.3 * calm})`);
      g.addColorStop(1, "rgba(170,186,224,0)");
      c!.fillStyle = g;
      c!.fillRect(x - 0.5, H * 0.22, 1, H * 0.64);
      for (const hit of hits[i]!) {
        const a = Math.max(0, 1 - (clock - hit.t) / 1.5);
        const rg = c!.createLinearGradient(0, hit.y - 50, 0, hit.y + 50);
        rg.addColorStop(0, `rgba(${RED},0)`);
        rg.addColorStop(0.5, `rgba(${RED},${0.95 * a})`);
        rg.addColorStop(1, `rgba(${RED},0)`);
        c!.fillStyle = rg;
        c!.fillRect(x - 1, hit.y - 50, 2, 100);
        const glow = c!.createRadialGradient(x, hit.y, 0, x, hit.y, 34);
        glow.addColorStop(0, `rgba(${RED},${0.28 * a})`);
        glow.addColorStop(1, `rgba(${RED},0)`);
        c!.fillStyle = glow;
        c!.fillRect(x - 34, hit.y - 34, 68, 68);
      }
      if (!narrow && labels[i]) {
        c!.font = `500 11px ${MONO}`;
        c!.textAlign = "center";
        c!.fillStyle = "rgba(160,172,198,0.8)";
        c!.fillText(labels[i]!, x, H * 0.22 - 12);
      }
    });
    // The payee: a node that brightens with every payment that reaches it.
    const pulse = paid.reduce((s, p) => s + Math.max(0, 1 - (clock - p) / 0.6), 0);
    const r = 5 + Math.min(4, pulse * 0.6);
    const halo = c!.createRadialGradient(sink.x, sink.y, 0, sink.x, sink.y, 46);
    halo.addColorStop(0, `rgba(${WHITE},${Math.min(0.5, 0.16 + pulse * 0.05) * calm})`);
    halo.addColorStop(1, `rgba(${BLUE},0)`);
    c!.fillStyle = halo;
    c!.fillRect(sink.x - 46, sink.y - 46, 92, 92);
    c!.fillStyle = `rgba(${WHITE},${0.95 * calm})`;
    c!.beginPath();
    c!.arc(sink.x, sink.y, r, 0, Math.PI * 2);
    c!.fill();
    if (!narrow) {
      c!.font = `500 11px ${MONO}`;
      c!.textAlign = "center";
      c!.fillStyle = "rgba(160,172,198,0.8)";
      c!.fillText("payee", sink.x, sink.y + 30);
    }
  }

  let raf = 0;
  let last = 0;
  let visible = true;
  function frame(ts: number) {
    const dt = Math.min(0.05, last ? (ts - last) / 1000 : 0.016);
    last = ts;
    step(dt);
    draw();
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (raf || reduce || !visible || document.hidden) return;
    last = 0;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  const ro = new ResizeObserver(() => {
    size();
    motes.length = 0;
    clock = 0;
    // Run the field forward so the first frame is already full, not filling.
    for (let i = 0; i < 90; i++) {
      step(1 / 30);
      draw();
    }
  });
  const io = new IntersectionObserver(([e]) => {
    visible = !!e?.isIntersecting;
    if (visible) start();
    else stop();
  });
  const onVis = () => (document.hidden ? stop() : start());
  const onMove = (ev: PointerEvent) => {
    const r = wrap.getBoundingClientRect();
    px = ev.clientX - r.left;
    py = ev.clientY - r.top;
  };

  queueMicrotask(function attach() {
    if (!wrap.isConnected) return void requestAnimationFrame(attach);
    ro.observe(wrap);
    io.observe(wrap);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pointermove", onMove, { passive: true });
    const mo = new MutationObserver(() => {
      if (wrap.isConnected) return;
      stop();
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointermove", onMove);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    start();
  });
  return wrap;
}
