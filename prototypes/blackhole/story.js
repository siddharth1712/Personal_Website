// The story: how scroll maps to depth, which section shows at which depth,
// the depth gauge, project hot spots and the ending, and the text that rides on
// the scene itself: flare labels, the photon-ring timeline and live physics.
import { project, imageDir, shadowAngle, stretch, tidalG } from './lens.js?v=5';
import { createMatter } from './matter.js?v=11';

// Scroll progress -> radius (Rₛ). Each section gets a stretch where the fall
// slows down so there is time to read. Interpolated monotonically in log r.
const KEYS = [
  [0.0, 50], [0.05, 42], [0.10, 30], [0.20, 19],          // hero, about
  [0.27, 8.5], [0.31, 6.4], [0.43, 4.0],                 // projects at the last stable orbit
  [0.49, 2.5], [0.54, 2.05], [0.63, 1.62],               // timeline near the photon sphere
  [0.67, 1.38], [0.75, 1.12],                            // papers just outside the horizon
  [0.79, 1.0], [0.83, 0.88],                             // the horizon
  [0.87, 0.42], [0.945, 0.14],                           // contact
  [1.0, 0.02],
];

// Fritsch–Carlson monotone cubic on (s, ln r).
const xs = KEYS.map((k) => k[0]);
const ys = KEYS.map((k) => Math.log(k[1]));
const ms = (() => {
  const n = xs.length, d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return m;
})();
export function radiusAt(s) {
  s = Math.min(1, Math.max(0, s));
  let i = 0;
  while (i < xs.length - 2 && s > xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i], t = (s - xs[i]) / h;
  const t2 = t * t, t3 = t2 * t;
  const y = (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * ms[i] +
            (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * ms[i + 1];
  return Math.exp(y);
}
function progressAtRadius(r) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (radiusAt(mid) > r) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// Sections: fully visible between s0 and s1, fading over FADE either side.
const FADE = 0.022;
const SECTIONS = [
  { id: 'hero', s0: -1, s1: 0.025, nav: null },
  { id: 'about', s0: 0.10, s1: 0.20, nav: 'About' },
  { id: 'projects', s0: 0.31, s1: 0.43, nav: 'Projects' },
  { id: 'timeline', s0: 0.54, s1: 0.63, nav: 'Timeline' },
  { id: 'papers', s0: 0.67, s1: 0.75, nav: 'Papers' },
  { id: 'horizon', s0: 0.795, s1: 0.835, nav: null },
  { id: 'contact', s0: 0.87, s1: 0.945, nav: 'Contact' },
  { id: 'end', s0: 0.988, s1: 2, nav: null },
];
// Arrival and departure of each section, in scroll progress: words condense
// out of the disk over [in0, in1] and are pulled into the hole over [out0, out1].
// The hero arrives on a timer when the page opens.
const WIN = {
  hero: [null, null, 0.008, 0.055],
  about: [0.052, 0.10, 0.20, 0.24],
  projects: [0.262, 0.31, 0.43, 0.47],
  timeline: [0.50, 0.54, 0.63, 0.655],
  papers: [0.645, 0.67, 0.75, 0.778],
  horizon: [0.792, 0.805, 0.835, 0.858],
  contact: [0.838, 0.87, 0.952, 0.985],
};
const MARKS = [
  { r: 3, label: 'Last stable orbit' },
  { r: 1.5, label: 'Photon sphere' },
  { r: 1, label: 'Event horizon' },
];

// Project hot spots: orbit radius (Rₛ) and starting angle. One per project
// row in the HTML, in order.
const SPOTS = [
  { r: 3.5, phase: 0.6 },
  { r: 4.4, phase: 2.9 },
  { r: 5.4, phase: 4.6 },
];

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

export function createStory({ scrollTo, rsOverC }) {
  const SIDE = new Set(['about', 'projects', 'timeline', 'papers', 'contact']);
  const els = SECTIONS.map((s) => ({ ...s, el: document.getElementById(s.id) }));
  const root = document.documentElement;
  const canvasEl = document.getElementById('gl');

  // Depth gauge.
  const gauge = document.getElementById('gauge');
  const track = gauge.querySelector('.track');
  const needle = gauge.querySelector('.needle');
  const navItems = [];
  for (const m of MARKS) {
    const t = document.createElement('div');
    t.className = 'mark';
    t.style.top = (progressAtRadius(m.r) * 100) + '%';
    t.innerHTML = `<span>${m.label}<i>${m.r} Rₛ</i></span>`;
    track.append(t);
  }
  for (const s of els) {
    if (!s.nav) continue;
    const b = document.createElement('button');
    b.className = 'stop';
    const at = (s.s0 + s.s1) / 2;
    b.style.top = (at * 100) + '%';
    b.textContent = s.nav;
    b.addEventListener('click', () => scrollTo(s.s0 + 0.01));
    track.append(b);
    navItems.push({ b, s });
  }

  // Project rows <-> hot spots.
  const hover = SPOTS.map(() => 0);
  const hoverTarget = SPOTS.map(() => 0);
  // A tour: one flare at a time brightens and its project opens in the list,
  // moving on every few seconds. Pointing at a row or a flare picks it.
  const rows = [...document.querySelectorAll('#projects [data-spot]')];
  let pointed = -1, cycleT = 0, cycleI = 0;
  const pick = (i) => { pointed = i; cycleI = i; cycleT = 0; };
  const unpick = (i) => { if (pointed === i) pointed = -1; };
  rows.forEach((row, i) => {
    row.addEventListener('pointerenter', () => pick(i));
    row.addEventListener('pointerleave', () => unpick(i));
    row.addEventListener('focusin', () => pick(i));
    row.addEventListener('focusout', () => unpick(i));
    row.addEventListener('click', (e) => { if (!e.target.closest('a')) pick(i); });
  });

  document.getElementById('again').addEventListener('click', () => scrollTo(0, true));

  // --- Text on the scene ---------------------------------------------------
  const SVGNS = 'http://www.w3.org/2000/svg';
  const fmtMin = (sec) => {
    if (sec >= 3600) { const h = Math.floor(sec / 3600); return h + ' h ' + Math.round((sec % 3600) / 60) + ' min'; }
    if (sec >= 60) return Math.round(sec / 60) + ' min';
    return sec.toFixed(sec < 10 ? 1 : 0) + ' s';
  };

  // Project names pinned to their flares, where lensing actually shows them.
  const flareLayer = document.getElementById('flares');
  const flares = rows.map((row, i) => {
    const a = row.querySelector('.name');
    const el = document.createElement(a.tagName === 'A' ? 'a' : 'div');
    el.className = 'flare' + (row.classList.contains('soon') ? ' soon' : '');
    el.tabIndex = -1; // the same links are in the list, for keyboards and screen readers
    if (a.tagName === 'A') { el.href = a.href; if (a.target) { el.target = a.target; el.rel = a.rel; } }
    const period = 2 * Math.PI * Math.sqrt(SPOTS[i].r ** 3 / 0.5) * rsOverC;
    el.innerHTML = `<i class="ret"></i><i class="lead"></i><span class="lbl"><b>${a.textContent}</b><small>laps the hole every ${fmtMin(period)}</small></span>`;
    el.addEventListener('pointerenter', () => pick(i));
    el.addEventListener('pointerleave', () => unpick(i));
    flareLayer.append(el);
    return { el, lbl: el.querySelector('.lbl'), x: 0, y: 0, seen: false, w: 0 };
  });

  document.fonts?.ready.then(() => { for (const f of flares) f.w = 0; ringLoop = 0; });

  // The timeline rides the photon ring: light orbits the hole at 1.5 Rₛ, so the
  // past keeps coming back around. Written just inside the shadow's edge.
  const ring = document.getElementById('ring');
  const ringPath = document.createElementNS(SVGNS, 'path');
  ringPath.id = 'ring-path';
  const ringText = document.createElementNS(SVGNS, 'text');
  const ringTP = document.createElementNS(SVGNS, 'textPath');
  ringTP.setAttribute('href', '#ring-path');
  const entries = [...document.querySelectorAll('#timeline .years li')].map((li) => [li.querySelector('time').textContent, li.dataset.short]);
  for (let k = 0; k < 3; k++) for (const [y, t] of entries) {
    const a = document.createElementNS(SVGNS, 'tspan'); a.setAttribute('class', 'yr'); a.textContent = y + '\u2002';
    const b = document.createElementNS(SVGNS, 'tspan'); b.textContent = t + '\u2003\u2003';
    ringTP.append(a, b);
  }
  ringText.append(ringTP);
  ring.append(ringPath, ringText);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ringLoop = 0; // length of one pass through the timeline, in px

  // Live readouts: each side section opens with what its words would sound
  // like back on Earth, sent from this depth.
  const strips = [];
  for (const s of els) {
    if (!SIDE.has(s.id)) continue;
    const tx = document.createElement('p');
    tx.className = 'tx';
    tx.setAttribute('aria-hidden', 'true');
    tx.innerHTML = '<svg viewBox="0 0 96 14" preserveAspectRatio="none"><path/></svg><span></span>';
    s.el.prepend(tx);
    strips.push({ s, path: tx.querySelector('path'), text: tx.querySelector('span') });
  }
  // Words made of disk light.
  const matter = createMatter();
  const HEAD = { hero: '#hero h1', horizon: '#horizon .big' };
  for (const s of els) {
    if (!WIN[s.id]) continue;
    const h = s.el.querySelector(HEAD[s.id] || 'h2');
    s.head = h ? matter.heading(h, s.id === 'hero' ? 4200 : s.id === 'horizon' ? 2800 : 2200) : null;
    s.prose = matter.prose(s.el, 'h1, h2, .big, .tx');
  }
  let introStart = null;
  (document.fonts?.ready || Promise.resolve()).then(() => { introStart = performance.now() + 250; });
  const P_HORIZON = progressAtRadius(1);
  let shakeT = 0;

  const live = (k) => [...document.querySelectorAll(`[data-live="${k}"]`)];
  const liveEls = { tau: live('tau'), total: live('total'), stretch: live('stretch') };
  const setLive = (k, v) => { for (const e of liveEls[k]) if (e.textContent !== v) e.textContent = v; };
  const tauAt = (rr) => (2 / 3) * Math.pow(rr, 1.5) * rsOverC;
  setLive('total', fmtMin(tauAt(radiusAt(0)) - tauAt(radiusAt(1))));
  let txTimer = 0, wavePhase = 0;
  const tidalEl = document.getElementById('h-tidal');
  const sci = (x) => {
    if (x >= 0.01) return x.toFixed(x < 1 ? 2 : 1) + ' g';
    const e = Math.floor(Math.log10(x));
    const sup = String(e).replace(/[-0-9]/g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]);
    return (x / 10 ** e).toFixed(1) + ' × 10' + sup + ' g';
  };

  // Style writes go through here and are skipped when nothing changed, so
  // an idle frame touches no styles at all.
  const put = (el, k, v) => {
    const c = el.__c || (el.__c = {});
    if (c[k] === v) return;
    c[k] = v;
    if (k.charCodeAt(0) === 45) el.style.setProperty(k, v); else el.style[k] = v;
  };
  const layers = ['gl', 'ring', 'flares', 'matter'].map((id) => document.getElementById(id));
  const projEl = document.getElementById('projects'), hudEl = document.getElementById('hud');
  const nameEls = rows.map((row) => row.querySelector('.name'));
  const contactEl = els.find((e) => e.id === 'contact');
  let fixedRects = null; // the gauge and HUD: only move on resize
  addEventListener('resize', () => { fixedRects = null; });
  // All layout reads happen first in a frame, while layout is still clean from
  // the last one, so writing styles never forces a second layout.
  function readLayout() {
    if (!fixedRects) {
      fixedRects = [];
      for (const g of gauge.querySelectorAll('.stop, .mark span')) {
        const b = g.getBoundingClientRect();
        if (b.width) fixedRects.push([b.left - 10, b.top - 6, b.right + 10, b.bottom + 6]);
      }
      const hr = hudEl.getBoundingClientRect();
      fixedRects.push([hr.left - 10, hr.top - 10, hr.right + 10, hr.bottom + 10]);
    }
    const out = {
      W: canvasEl.clientWidth || innerWidth, H: canvasEl.clientHeight || innerHeight,
      proj: projEl.getBoundingClientRect(),
      names: nameEls.map((n) => n.getBoundingClientRect()),
      tops: innerWidth <= 760 ? els.map((e) => e.el.getBoundingClientRect().top) : null,
    };
    for (const fl of flares) if (!fl.w) fl.w = fl.lbl.offsetWidth;
    matter.read();
    return out;
  }

  const state = {
    flash: 0,
    spots: new Float32Array(SPOTS.length * 4),
    scrim: new Float32Array(4),
  };

  state.update = (p, r, dt, cam) => {
    const L = readLayout();
    let side = 0, centre = 0, sideI = -1;
    const now = performance.now();

    // Crossing the horizon: a shock of light, a jolt, colour fringes. Then the
    // tides build until the end.
    const eS = (p - P_HORIZON) / 0.035;
    const hit = eS > 0 && eS < 1 ? (1 - eS) ** 2 : 0;
    const tide = smooth(0.93, 0.98, p) * (1 - smooth(0.985, 1, p));
    const amp = matter.still ? 0 : 9 * hit + 4 * tide;
    shakeT += dt;
    const shx = amp ? Math.round((Math.sin(shakeT * 47) + Math.sin(shakeT * 83 + 1.3) * 0.6) * amp * 6) / 10 : 0;
    const shy = amp ? Math.round((Math.sin(shakeT * 59 + 0.7) + Math.sin(shakeT * 97 + 2.1) * 0.6) * amp * 6) / 10 : 0;
    for (const el of layers) if (el) put(el, 'translate', amp ? `${shx}px ${shy}px` : '');
    // Spaghettification: in the last moments tides win, and so they do on the page.
    const sy = 1 + 0.55 * smooth(0.925, 0.968, p);

    for (const s of els) {
      let o = smooth(s.s0 - FADE, s.s0, p) * (1 - smooth(s.s1, s.s1 + FADE, p));
      const w = WIN[s.id];
      if (w && !matter.still) {
        const IN = w[0] === null ? (introStart === null ? 0 : Math.min(1, Math.max(0, (now - introStart) / 3400))) : Math.min(1, Math.max(0, (p - w[0]) / (w[1] - w[0])));
        const OUT = Math.min(1, Math.max(0, (p - w[2]) / (w[3] - w[2])));
        s.IN = IN; s.OUT = OUT;
        o = smooth(0, 0.2, IN) * (1 - smooth(0.75, 1, OUT));
      } else if (w) { s.IN = 1; s.OUT = 0; }
      if (SIDE.has(s.id) && o > side) { side = o; sideI = els.indexOf(s); }
      if (s.id === 'horizon') centre = o;
      put(s.el, 'opacity', o.toFixed(3));
      put(s.el, 'visibility', o > 0.01 ? 'visible' : 'hidden');
      s.el.classList.toggle('live', w && !matter.still ? s.IN > 0.9 && s.OUT < 0.1 && o > 0.5 : o > 0.6);
      // Drift through the frame as you fall past it. Set as a plain transform:
      // a custom property here would restyle every word in the section.
      if (o > 0.01) {
        const mid = (Math.max(s.s0, 0) + Math.min(s.s1, 1)) / 2;
        const drift = Math.round((mid - p) * 120);
        put(s.el, 'transform', `translate(${shx}px, ${shy + drift}px)` + (s === contactEl && sy > 1.0005 ? ` scale(${(1 / Math.sqrt(sy)).toFixed(3)}, ${sy.toFixed(3)})` : ''));
      }
    }
    put(needle, 'top', (p * 100).toFixed(2) + '%');
    for (const { b, s } of navItems) b.classList.toggle('here', p > s.s0 - FADE && p < s.s1 + FADE);

    // Accent follows the Doppler shift: disk gold outside, blue inside the horizon.
    const blue = smooth(1.15, 0.8, r);
    const c0 = [mix(232, 169, blue), mix(196, 193, blue), mix(138, 255, blue)].map(Math.round);
    put(root, '--accent', `rgb(${c0.join(',')})`);
    let view = null;

    // Hot spots: faint always, bright around the projects stage, brighter on hover.
    const stage = smooth(0.26, 0.31, p) * (1 - smooth(0.45, 0.5, p));
    if (stage < 0.05) { cycleT = 0; cycleI = 0; }
    else if (pointed < 0 && (cycleT += dt) > 5) { cycleT = 0; cycleI = (cycleI + 1) % SPOTS.length; }
    for (let i = 0; i < SPOTS.length; i++) {
      const on = i === cycleI;
      hoverTarget[i] = on && stage > 0.3 ? 1 : 0;
      rows[i]?.classList.toggle('on', on);
    }
    for (let i = 0; i < SPOTS.length; i++) {
      hover[i] += (hoverTarget[i] - hover[i]) * (1 - Math.exp(-dt * 8));
      state.spots[i * 4] = SPOTS[i].r;
      state.spots[i * 4 + 1] = SPOTS[i].phase;
      state.spots[i * 4 + 2] = 0.25 + 1.0 * stage + 2.5 * hover[i];
      state.spots[i * 4 + 3] = 0;
    }

    // The end: everything goes white at the centre.
    state.flash = smooth(0.965, 0.995, p);
    const chrome = 1 - smooth(0.95, 0.975, p);
    put(root, '--chrome', chrome.toFixed(3));
    put(root, '--past-hero', smooth(0.03, 0.07, p).toFixed(3));
    state.scrim[0] = side; state.scrim[1] = centre; state.scrim[2] = chrome;
    // Phones: tell the renderer where the text block starts, so it darkens
    // exactly the area under the text.
    if (innerWidth <= 760) {
      const top = L.tops[sideI >= 0 ? sideI : 0];
      const ch = L.H;
      state.scrim[3] = Math.min(0.95, Math.max(0.05, 1 - top / ch));
    } else state.scrim[3] = 0;
    // --- Text on the scene -------------------------------------------------
    if (cam) {
      const W = L.W, H = L.H;
      const c = { ...cam, W, H };
      const r0 = Math.hypot(...cam.pos);
      const rh = cam.pos.map((v) => v / r0);
      const holeView = rh.map((v) => -v);
      const hole = project(c, holeView);

      // Where the hole and its disk are on screen, for the particles.
      let C = [W / 2, H / 2], R = H * 0.05;
      if (hole) {
        C = [hole.x, hole.y];
        R = r0 > 1.02 ? Math.min(H * 0.6, (Math.tan(Math.min(shadowAngle(r0), 1.4)) / cam.tanHalf) * H / 2) : H * 0.12;
      }
      const { f, right, up } = cam;
      let e1 = [f[2], 0, -f[0]];
      const l1 = Math.hypot(e1[0], e1[2]);
      e1 = l1 < 1e-3 ? right : e1.map((x) => x / l1);
      const e2 = [e1[2], 0, -e1[0]];
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const Ux = dot(e1, right), Uy = -dot(e1, up), Vx = dot(e2, right), Vy = -dot(e2, up);
      const Ul = Math.hypot(Ux, Uy) || 1, cr = Ux * Vy - Uy * Vx;
      view = { C, R, U: [Ux / Ul, Uy / Ul], tilt: Math.min(1, Math.max(0.12, Math.abs(cr) / Ul)), spin: cr >= 0 ? 1 : -1, accent: c0, time: cam.time };

      // Flare labels. A label goes on the side away from the hole unless that
      // covers the text panel or the depth gauge; if both sides do, only the
      // ring around the flare shows.
      const keepOut = [];
      if (stage > 0.01) {
        const pr = L.proj;
        keepOut.push([pr.left - 16, pr.top - 16, pr.right + 16, pr.bottom + 16], ...fixedRects);
      }
      const hits = (x0, y0, x1, y1) => x0 < 4 || x1 > W - 4 || y0 < 4 || keepOut.some(([a, b, c2, d]) => x0 < c2 && x1 > a && y0 < d && y1 > b);
      for (let i = 0; i < flares.length; i++) {
        const fl = flares[i];
        let vis = 0;
        if (stage > 0.01) {
          const om = Math.sqrt(0.5 / SPOTS[i].r ** 3);
          const ph = SPOTS[i].phase - om * cam.time;
          const P = [SPOTS[i].r * Math.cos(ph), 0, SPOTS[i].r * Math.sin(ph)];
          const d = imageDir(c, P, fl);
          const sp = d && project(c, d);
          if (sp && sp.x > -40 && sp.x < W + 40 && sp.y > -40 && sp.y < H + 40) {
            if (!fl.seen) { fl.x = sp.x; fl.y = sp.y; fl.seen = true; }
            const k = 1 - Math.exp(-dt * 30);
            fl.x += (sp.x - fl.x) * k; fl.y += (sp.y - fl.y) * k;
            vis = stage;
            const off = W <= 760 ? 32 : 36, top = W <= 760 ? 42 : 48;
            const R = !hits(fl.x + off, fl.y - top, fl.x + off + fl.w, fl.y - 6);
            const L = !hits(fl.x - off - fl.w, fl.y - top, fl.x - off, fl.y - 6);
            const preferLeft = hole ? fl.x < hole.x : false;
            const left = preferLeft ? (L || !R) : (!R && L);
            fl.el.classList.toggle('left', left);
            fl.el.classList.toggle('mute', !L && !R);
          } else fl.seen = false;
        } else fl.seen = false;
        put(fl.el, 'opacity', vis.toFixed(3));
        put(fl.el, 'visibility', vis > 0.01 ? 'visible' : 'hidden');
        put(fl.el, 'pointerEvents', vis > 0.6 ? 'auto' : 'none');
        if (vis > 0.01) put(fl.el, 'transform', `translate(${fl.x.toFixed(1)}px, ${fl.y.toFixed(1)}px)`);
        fl.el.classList.toggle('lit', hover[i] > 0.5);
        // The lit project in the list feeds its flare with a stream of light.
        if (vis > 0.05 && fl.seen && hover[i] > 0.02 && rows[i]) {
          const nm = L.names[i];
          matter.stream(nm.left + 7, nm.top + nm.height / 2, fl.x, fl.y, vis * hover[i]);
        }
      }

      // Photon-ring timeline.
      const tl = els.find((e) => e.id === 'timeline');
      const ringO = smooth(tl.s0 - 0.06, tl.s0, p) * (1 - smooth(tl.s1, tl.s1 + 0.04, p));
      ring.style.opacity = ringO.toFixed(3);
      ring.style.visibility = ringO > 0.01 ? 'visible' : 'hidden';
      if (ringO > 0.01 && r0 > 1.05) {
        const fs = W <= 760 ? 13 : 16;
        const th = shadowAngle(r0) - Math.atan(((fs * 0.55 + 8) / (H / 2)) * cam.tanHalf);
        const e1 = Math.abs(rh[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        let a = [e1[1] * rh[2] - e1[2] * rh[1], e1[2] * rh[0] - e1[0] * rh[2], e1[0] * rh[1] - e1[1] * rh[0]];
        const al = Math.hypot(...a); a = a.map((v) => v / al);
        const bvec = [rh[1] * a[2] - rh[2] * a[1], rh[2] * a[0] - rh[0] * a[2], rh[0] * a[1] - rh[1] * a[0]];
        const N = 160, pts = [];
        for (let k = 0; k < N; k++) {
          const ph = (k / N) * 2 * Math.PI;
          const v = holeView.map((h, j) => Math.cos(th) * h + Math.sin(th) * (Math.cos(ph) * a[j] + Math.sin(ph) * bvec[j]));
          const sp = project(c, v);
          pts.push(sp && sp.x > -W * 0.4 && sp.x < W * 1.4 && sp.y > -H * 0.4 && sp.y < H * 1.4 ? sp : null);
        }
        // Longest unbroken run of points on screen.
        let best = [], run = [];
        const start = pts.findIndex((q) => !q);
        for (let k = 0; k <= N; k++) {
          const q = start < 0 ? pts[k % N] : pts[(start + k) % N];
          if (q && !(start < 0 && k === N)) run.push(q); else { if (run.length > best.length) best = run; run = []; }
        }
        if (run.length > best.length) best = run;
        if (best.length > 3) {
          let area = 0;
          for (let k = 0; k < best.length - 1; k++) area += best[k].x * best[k + 1].y - best[k + 1].x * best[k].y;
          if (area < 0) best.reverse(); // clockwise on screen, so letters stand upright on the outside
          ringPath.setAttribute('d', 'M' + best.map((q) => q.x.toFixed(1) + ' ' + q.y.toFixed(1)).join('L'));
          ringText.style.fontSize = fs + 'px';
          if (!ringLoop) { const n = ringTP.getComputedTextLength(); if (n > 0) ringLoop = n / 3; }
          // Slow drift with time, faster with scroll: old light circling.
          const off = ringLoop ? -(((still ? 0 : cam.time * 9) + p * 5200) % ringLoop) : 0;
          ringTP.setAttribute('startOffset', off.toFixed(1));
        } else ring.style.visibility = 'hidden';
      }
    }

    // Signal strip: the waveform Earth would receive from this depth.
    const S = stretch(r);
    wavePhase += dt * (Number.isFinite(S) ? 9 / S : 0);
    for (const st of strips) {
      if (st.s.el.style.visibility === 'hidden') continue;
      let d = '';
      if (Number.isFinite(S)) {
        const lam = Math.min(10 * S, 900), amp = 5.5 * Math.min(1, 1.6 / Math.sqrt(S));
        for (let x = 0; x <= 96; x += 1.5) d += (x ? 'L' : 'M') + x + ' ' + (7 - amp * Math.sin(((x / lam) - wavePhase) * 2 * Math.PI)).toFixed(2);
      } else d = 'M0 7L96 7';
      st.path.setAttribute('d', d);
    }
    txTimer += dt;
    if (txTimer > 0.1) {
      txTimer = 0;
      let line;
      if (r > 1) {
        const oct = Math.log2(S);
        const pitch = oct < 0.15 ? 'barely lower' : `${oct.toFixed(1)} octave${oct < 0.95 ? '' : 's'} down`;
        line = `Earth hears this ${S.toFixed(S < 10 ? 1 : 0)}× slower` + (innerWidth > 760 ? `, ${pitch}` : '');
      } else line = 'No path out: nothing sent from here reaches Earth';
      for (const st of strips) if (st.s.el.style.visibility !== 'hidden' && st.text.textContent !== line) st.text.textContent = line;
      setLive('tau', fmtMin(tauAt(r)));
      setLive('stretch', S.toFixed(1) + '×');
      if (tidalEl) tidalEl.textContent = sci(tidalG(r)) + ' head to toe';
    }

    state.flash = Math.max(state.flash, eS > 0 && eS < 1 ? 0.1 * (1 - eS) ** 3 : 0);
    // Colour fringes: a custom property, but only on the text sections, and
    // only while they are on.
    const ab = matter.still ? 0 : Math.round((5 * hit + 3 * smooth(0.92, 0.97, p)) * 4) / 4;
    for (const s of els) put(s.el, '--ab', ab > 0 && s.el.__c.visibility === 'visible' ? String(ab) : '0');
    root.classList.toggle('ab', ab > 0);

    // Words made of light.
    if (view) {
      for (const s of els) {
        if (!WIN[s.id]) continue;
        if (s.head) { s.head.E = Math.min(1, s.IN / 0.7); s.head.X = Math.min(1, s.OUT / 0.75); }
        matter.setProse(s.prose, Math.max(0, (s.IN - 0.15) / 0.85), s.OUT, view.C);
      }
      if (eS > 0 && eS < 1) matter.shock(eS, view.C, view.R);
      matter.frame(view);
    }

  };
  return state;
}
