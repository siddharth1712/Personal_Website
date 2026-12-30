// Matter: each section's words are made of disk gas.
// The text of a section is sampled into particles once. As the section
// arrives, the gas peels off the accretion disk, spirals out and settles into
// the letters, cooling as it lands; then the crisp text fades in over it. As
// you fall past, the text turns back into gas and spirals into the hole.
// This file does the layout side (sampling, positions, timing). plasma.js
// draws the gas on the GPU, inside the HDR scene, so it is lit, bloomed and
// tone mapped exactly like the disk.
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Split the text under root into word spans. Elements matching atom stay whole.
function wrapWords(root, atom, skip) {
  const out = [];
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 1) {
        if (skip && n.matches(skip)) continue;
        if (atom && n.matches(atom)) { n.classList.add('w'); out.push(n); continue; }
        walk(n);
      } else if (n.nodeType === 3 && n.textContent.trim()) {
        const frag = document.createDocumentFragment();
        for (const part of n.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { frag.append(part); continue; }
          const s = document.createElement('span');
          s.className = 'w'; s.textContent = part;
          frag.append(s); out.push(s);
        }
        n.replaceWith(frag);
      }
    }
  };
  walk(root);
  return out;
}

export function createMatter() {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const phone = () => innerWidth <= 760;
  const systems = [];

  // Rasterise the section's words where the page lays them out, then sample
  // the ink. Per particle: x, y (px, section-local), three randoms, weight.
  function build(s) {
    const el = s.el;
    s.w0 = el.offsetWidth; s.h0 = el.offsetHeight;
    s.version++;
    if (!s.w0 || !s.h0) { s.data = new Float32Array(0); s.n = 0; return; }
    const c = document.createElement('canvas');
    c.width = Math.ceil(s.w0) + 8; c.height = Math.ceil(s.h0) + 8;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#fff';
    const fonts = new Map();
    const heads = [];
    // Measure words against the section itself (offsetTop is relative to the
    // nearest positioned ancestor, which is not always the section), undoing
    // any transform the section has right now.
    const sr = el.getBoundingClientRect();
    const kx = sr.width / s.w0 || 1, ky = sr.height / s.h0 || 1;
    for (const w of s.words) {
      if (!w.offsetParent) continue;
      const wr = w.getBoundingClientRect();
      const wx = (wr.left - sr.left) / kx, wy = (wr.top - sr.top) / ky, ww = wr.width / kx, wh = wr.height / ky;
      const cs = getComputedStyle(w);
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      let f = fonts.get(font);
      if (!f) {
        g.font = font;
        f = { font, asc: g.measureText('Hg').fontBoundingBoxAscent ?? parseFloat(cs.fontSize) * 0.8, size: parseFloat(cs.fontSize) };
        fonts.set(font, f);
      }
      g.font = f.font;
      // Canvas ignores 'normal' and would keep the previous word's spacing.
      if ('letterSpacing' in g) g.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
      // The span's box is the line box of its font, so the baseline sits at
      // its top plus the font's ascent.
      g.fillText(cs.textTransform === 'uppercase' ? w.textContent.toUpperCase() : w.textContent, wx, wy + f.asc);
      if (f.size >= 26) heads.push([wx, wy, wx + ww, wy + wh]);
    }
    const img = g.getImageData(0, 0, c.width, c.height).data;
    let cover = 0;
    for (let i = 3; i < img.length; i += 4) if (img[i] > 100) cover++;
    const step = Math.max(1, Math.sqrt(cover / (s.budget * (phone() ? 0.45 : 1))));
    s.step = step;
    const pts = [];
    for (let y = 0; y < c.height; y += step) {
      for (let x = 0; x < c.width; x += step) {
        const jx = x + (Math.random() - 0.5) * step * 0.9, jy = y + (Math.random() - 0.5) * step * 0.9;
        const ix = Math.min(c.width - 1, Math.max(0, Math.floor(jx))), iy = Math.min(c.height - 1, Math.max(0, Math.floor(jy)));
        if (img[(iy * c.width + ix) * 4 + 3] <= 100) continue;
        const head = heads.some(([x0, y0, x1, y1]) => jx >= x0 && jx <= x1 && jy >= y0 && jy <= y1);
        pts.push(jx, jy, Math.random(), Math.random(), Math.random(), head ? 1 : 0.62);
      }
    }
    s.data = new Float32Array(pts);
    s.n = pts.length / 6;
  }

  function section(el, budget) {
    const s = { el, budget, words: wrapWords(el, '[data-live], .mail', '.tx'), n: 0, data: null, w0: 0, h0: 0, version: 0, E: 1, X: 0, rect: null, tx: 0, ty: 0, rx: 0, ry: 0 };
    systems.push(s);
    return s;
  }

  let ready = false;
  const rebuild = () => { for (const s of systems) build(s); };
  (document.fonts?.ready || Promise.resolve()).then(() => { rebuild(); ready = true; });
  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(rebuild, 180); });

  // What plasma.js draws next frame.
  const frameData = { view: null, list: [], stream: null, shock: null };
  let stream = null, shock = null;

  return {
    still,
    section,
    frameData,
    // Layout reads, at the start of a frame while layout is clean.
    // If the section's layout changed since it was sampled (a project opening,
    // a line rewrapping), sample it again so the gas lands on the real text.
    read() {
      for (const s of systems) {
        if (!s.n) { s.rect = null; continue; }
        const r = s.el.getBoundingClientRect();
        s.rect = { left: r.left, top: r.top, width: r.width, height: r.height };
        s.rx = s.tx; s.ry = s.ty; // the shift this rect was measured with
        s.w1 = s.el.offsetWidth; s.h1 = s.el.offsetHeight;
        if (ready && (Math.abs(s.w1 - s.w0) > 1 || Math.abs(s.h1 - s.h0) > 1) && !s.pending) {
          s.pending = setTimeout(() => { s.pending = 0; build(s); }, 60);
        }
      }
    },
    stream(x0, y0, x1, y1, a) { stream = { x0, y0, x1, y1, a }; },
    shock(e) { shock = e; },
    frame(view) {
      frameData.view = view;
      frameData.list.length = 0;
      for (const s of systems) {
        s.dE = s.pE === undefined ? 0 : s.E - s.pE; s.pE = s.E;
        s.dX = s.pX === undefined ? 0 : s.X - s.pX; s.pX = s.X;
      }
      if (ready && !still) {
        for (const s of systems) {
          if (!s.n || !s.rect || s.E <= 0 || s.X >= 1 || (s.E >= 1 && s.X <= 0)) continue;
          // The section may have moved since read(): draw the gas where the text
          // is in this frame, not where it was in the last one.
          s.rect.left += s.tx - s.rx; s.rect.top += s.ty - s.ry;
          s.rx = s.tx; s.ry = s.ty;
          frameData.list.push(s);
        }
      }
      frameData.stream = still ? null : stream;
      frameData.shock = still ? null : shock;
      stream = null; shock = null;
    },
    // The section's own text: invisible while it is gas, fading in as it lands.
    textOpacity: (E, X) => smooth(0.84, 0.97, E) * (1 - smooth(0, 0.06, X)),
  };
}
