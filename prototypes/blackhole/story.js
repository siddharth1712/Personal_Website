// The story: how scroll maps to depth, which section shows at which depth,
// the depth gauge, project hot spots and the ending.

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

export function createStory({ scrollTo }) {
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
  document.querySelectorAll('#projects [data-spot]').forEach((row) => {
    const i = +row.dataset.spot;
    const on = () => { hoverTarget[i] = 1; };
    const off = () => { hoverTarget[i] = 0; };
    row.addEventListener('pointerenter', on);
    row.addEventListener('pointerleave', off);
    row.addEventListener('focusin', on);
    row.addEventListener('focusout', off);
  });

  // Touch screens have no hover: light each flare in turn while the projects
  // are on screen, and mark the matching row.
  const rows = [...document.querySelectorAll('#projects [data-spot]')];
  const touch = matchMedia('(hover: none)').matches;
  let cycleT = 0, cycleI = 0;

  document.getElementById('again').addEventListener('click', () => scrollTo(0, true));

  const state = {
    flash: 0,
    spots: new Float32Array(SPOTS.length * 4),
    scrim: new Float32Array(4),
  };

  const SIDE = new Set(['about', 'projects', 'timeline', 'papers', 'contact']);
  state.update = (p, r, dt) => {
    let side = 0, centre = 0, sideEl = null;
    for (const s of els) {
      const o = smooth(s.s0 - FADE, s.s0, p) * (1 - smooth(s.s1, s.s1 + FADE, p));
      if (SIDE.has(s.id) && o > side) { side = o; sideEl = s.el; }
      if (s.id === 'horizon') centre = o;
      s.el.style.opacity = o.toFixed(3);
      s.el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
      s.el.classList.toggle('live', o > 0.6);
      // Drift through the frame as you fall past it.
      const mid = (Math.max(s.s0, 0) + Math.min(s.s1, 1)) / 2;
      s.el.style.setProperty('--drift', Math.round((mid - p) * 120) + 'px');
    }
    needle.style.top = (p * 100) + '%';
    for (const { b, s } of navItems) b.classList.toggle('here', p > s.s0 - FADE && p < s.s1 + FADE);

    // Accent follows the Doppler shift: disk gold outside, blue inside the horizon.
    const blue = smooth(1.15, 0.8, r);
    const c = [mix(232, 169, blue), mix(196, 193, blue), mix(138, 255, blue)].map(Math.round);
    root.style.setProperty('--accent', `rgb(${c.join(',')})`);

    // Hot spots: faint always, bright around the projects stage, brighter on hover.
    const stage = smooth(0.26, 0.31, p) * (1 - smooth(0.45, 0.5, p));
    if (touch) {
      const live = stage > 0.6;
      cycleT += dt;
      if (cycleT > 2.6) { cycleT = 0; cycleI = (cycleI + 1) % SPOTS.length; }
      for (let i = 0; i < SPOTS.length; i++) {
        const on = live && i === cycleI;
        hoverTarget[i] = on ? 1 : 0;
        rows[i]?.classList.toggle('lit', on);
      }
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
    root.style.setProperty('--chrome', chrome.toFixed(3));
    root.style.setProperty('--past-hero', smooth(0.03, 0.07, p).toFixed(3));
    state.scrim[0] = side; state.scrim[1] = centre; state.scrim[2] = chrome;
    // Phones: tell the renderer where the text block starts, so it darkens
    // exactly the area under the text.
    if (innerWidth <= 760) {
      const el = sideEl || els.find((e) => e.id === 'hero').el;
      const top = el.getBoundingClientRect().top;
      const ch = canvasEl.clientHeight || innerHeight;
      state.scrim[3] = Math.min(0.95, Math.max(0.05, 1 - top / ch));
    } else state.scrim[3] = 0;
  };
  return state;
}
