// Matter: the words are made of disk light.
// Headings are sampled into particles that stream off the accretion disk,
// spiral out and settle into their letters, then get pulled apart and spiral
// back into the hole as you fall past. Body text does the same word by word,
// in CSS. Scroll drives it all, so scrolling back runs it backwards.
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;
const STAR = [237, 232, 224], EMBER = [255, 122, 44];
const HB = 5, AB = 6; // colour bins: heat x alpha

// Split the text under root into word spans. Elements matching atom stay whole.
function wrapWords(root, cls, atom, skip) {
  const out = [];
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 1) {
        if (skip && n.matches(skip)) continue;
        if (atom && n.matches(atom)) { n.classList.add(cls); out.push(n); continue; }
        walk(n);
      } else if (n.nodeType === 3 && n.textContent.trim()) {
        const frag = document.createDocumentFragment();
        for (const part of n.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { frag.append(part); continue; }
          const s = document.createElement('span');
          s.className = cls; s.textContent = part;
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
  const cv = document.getElementById('matter');
  const ctx = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const phone = () => innerWidth <= 760;
  let dpr = 1, W = 0, H = 0;
  const fit = () => {
    const w = cv.clientWidth || innerWidth, h = cv.clientHeight || innerHeight, d = Math.min(devicePixelRatio || 1, 2);
    if (w === W && h === H && d === dpr) return;
    W = w; H = h; dpr = d;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  };

  // --- Headings as particles ----------------------------------------------
  const systems = [];
  function build(s) {
    const el = s.el;
    s.w0 = el.offsetWidth; s.h0 = el.offsetHeight;
    if (!s.w0 || !s.h0) { s.n = 0; return; }
    const cs = getComputedStyle(el);
    const c = document.createElement('canvas');
    c.width = Math.ceil(s.w0) + 8; c.height = Math.ceil(s.h0) + 8;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    if ('letterSpacing' in g) g.letterSpacing = cs.letterSpacing;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#fff';
    const m = g.measureText('Hg');
    const asc = m.fontBoundingBoxAscent ?? parseFloat(cs.fontSize) * 0.8;
    for (const w of s.words) {
      if (!w.offsetParent) continue;
      g.fillText(w.textContent, w.offsetLeft - el.offsetLeft, w.offsetTop - el.offsetTop + asc);
    }
    const img = g.getImageData(0, 0, c.width, c.height).data;
    let cover = 0;
    for (let i = 3; i < img.length; i += 4) if (img[i] > 110) cover++;
    const budget = s.budget * (phone() ? 0.45 : 1);
    const step = Math.max(1, Math.sqrt(cover / budget));
    const pts = [];
    for (let y = 0; y < c.height; y += step) {
      for (let x = 0; x < c.width; x += step) {
        const jx = x + (Math.random() - 0.5) * step * 0.8, jy = y + (Math.random() - 0.5) * step * 0.8;
        const ix = Math.min(c.width - 1, Math.max(0, Math.round(jx))), iy = Math.min(c.height - 1, Math.max(0, Math.round(jy)));
        if (img[(iy * c.width + ix) * 4 + 3] > 110) pts.push(jx, jy, Math.random(), Math.random(), Math.random());
      }
    }
    s.data = new Float32Array(pts);
    s.n = pts.length / 5;
  }
  function heading(el, budget) {
    const s = { el, budget, words: wrapWords(el, 'hw'), n: 0, data: null, w0: 0, h0: 0, E: 1, X: 0 };
    systems.push(s);
    return s;
  }

  // --- Prose: word by word, in CSS ------------------------------------------
  const proses = [];
  function prose(sec, skip) {
    const words = wrapWords(sec, 'w', '[data-live], .mail', skip);
    const p = { sec, words, phase: '', IN: -1, OUT: -1 };
    proses.push(p);
    return p;
  }
  function measure(p, C, phase) {
    const sr = p.sec.getBoundingClientRect();
    const N = p.words.length;
    let far = 1;
    const ws = p.words.map((w) => {
      if (!w.offsetParent) return null;
      const x = sr.left + w.offsetLeft + w.offsetWidth / 2, y = sr.top + w.offsetTop + w.offsetHeight / 2;
      const dx = C[0] - x, dy = C[1] - y, d = Math.hypot(dx, dy);
      far = Math.max(far, d);
      return { dx, dy, d };
    });
    ws.forEach((v, i) => {
      const st = p.words[i].style;
      if (!v) { st.setProperty('--d', '0'); st.setProperty('--d2', '0'); return; }
      st.setProperty('--wx', v.dx.toFixed(0) + 'px');
      st.setProperty('--wy', v.dy.toFixed(0) + 'px');
      st.setProperty('--wa', (Math.atan2(v.dy, v.dx) * 180 / Math.PI).toFixed(1) + 'deg');
      if (phase === 'in') st.setProperty('--d', (0.6 * (0.7 * i / Math.max(1, N - 1) + 0.3 * Math.random())).toFixed(3));
      else st.setProperty('--d2', (0.6 * (0.75 * (1 - v.d / far) + 0.25 * Math.random())).toFixed(3));
    });
  }

  let ready = false;
  const rebuild = () => { for (const s of systems) build(s); for (const p of proses) p.phase = ''; };
  document.fonts?.ready.then(() => { rebuild(); ready = true; });
  if (!document.fonts) { rebuild(); ready = true; }
  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(rebuild, 180); });

  // --- Drawing ---------------------------------------------------------------
  const bins = [];
  const colour = (h, accent) => {
    const a = h < 0.45 ? STAR : accent, b = h < 0.45 ? accent : EMBER, t = h < 0.45 ? h / 0.45 : (h - 0.45) / 0.55;
    return a.map((v, i) => Math.round(v + (b[i] - v) * t));
  };

  // Particle paths, in the disk's screen frame around the hole (no closures
  // in the hot loop). Results go to P in pixels.
  const P = [0, 0];
  let gcx = 0, gcy = 0, gux = 1, guy = 0;
  const toPx = (X1, Y1) => { P[0] = gcx + X1 * gux - Y1 * guy; P[1] = gcy + X1 * guy + Y1 * gux; };
  function inPos(uu, rs, rt, a0, dA, tilt) {
    const e = uu * uu * (3 - 2 * uu);
    const rho = rs + (rt - rs) * (1 - (1 - uu) ** 2.2);
    const th = a0 + dA * e, sq = tilt + (1 - tilt) * smooth(0.3, 1, uu);
    toPx(rho * Math.cos(th), rho * Math.sin(th) * sq);
  }
  function outPos(uu, rt, at, rEnd, turn, R, tilt, spin) {
    const rho = rt + (rEnd - rt) * uu ** 1.7;
    const th = at + spin * uu * uu * turn * Math.sqrt(rt / Math.max(rho, R * 0.5));
    const sq = 1 - (1 - tilt) * smooth(0, 0.8, uu);
    toPx(rho * Math.cos(th), rho * Math.sin(th) * sq);
  }

  function drawSystem(s, v) {
    const { E, X } = s;
    const op = (smooth(0.8, 1, E) * (1 - smooth(0, 0.08, X))).toFixed(3);
    if (s.op !== op) { s.op = op; s.el.style.opacity = op; }
    if (!s.n || E <= 0 || X >= 1 || (E >= 1 && X <= 0)) return;
    const r = s.rect || (s.rect = s.el.getBoundingClientRect());
    const kx = r.width / s.w0, ky = r.height / s.h0;
    const [cx, cy] = v.C, R = v.R, ux = v.U[0], uy = v.U[1], vx = -uy, vy = ux, tilt = v.tilt, spin = v.spin;
    gcx = cx; gcy = cy; gux = ux; guy = uy;
    const d = s.data, exiting = X > 0;
    const gIn = 1 - smooth(0.82, 1, E), gOut = smooth(0, 0.08, X);
    let far = 1;
    if (exiting) for (const [x, y] of [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]]) far = Math.max(far, Math.hypot(x - cx, y - cy));
    for (let i = 0; i < s.n; i++) {
      const o = i * 5, lx = d[o], ly = d[o + 1], r1 = d[o + 2], r2 = d[o + 3], r3 = d[o + 4];
      // Cheap rejects first: most particles are either not out yet or gone.
      let u, heat, alpha, x0, y0, x1, y1;
      const tx = r.left + lx * kx - cx, ty = r.top + ly * ky - cy;
      if (!exiting) {
        u = clamp01((E - (0.42 * (lx / s.w0) + 0.16 * r1)) / 0.42);
        if (u <= 0) continue;
        alpha = Math.min(1, u * 8) * gIn * (0.4 + 0.6 * u * u);
        if (alpha < 0.02) continue;
      }
      const rt = Math.sqrt(tx * tx + ty * ty); // the frame is a rotation: lengths are the same
      if (exiting) {
        u = clamp01((X - (0.38 * (rt / far) + 0.14 * r1)) / 0.48);
        alpha = gOut * (1 - smooth(0.8, 1, u)) * (1 - 0.4 * u);
        if (alpha < 0.02) continue;
      }
      const at = Math.atan2(tx * vx + ty * vy, tx * ux + ty * uy);
      if (!exiting) {
        heat = 0.25 + 0.75 * (1 - u) ** 0.7;
        const a0 = r2 * TAU, rs = R * (1.2 + 1.7 * r3);
        let dA = (((spin * (at - a0)) % TAU) + TAU) % TAU;
        dA = spin * (dA + (r3 < 0.5 ? 0 : TAU));
        if (u >= 1) { x0 = x1 = cx + tx; y0 = y1 = cy + ty; }
        else {
          inPos(Math.max(0, u - 0.03), rs, rt, a0, dA, tilt); x0 = P[0]; y0 = P[1];
          inPos(u, rs, rt, a0, dA, tilt); x1 = P[0]; y1 = P[1];
        }
      } else {
        heat = 0.15 + 0.85 * Math.sqrt(u);
        if (u <= 0) { x0 = x1 = cx + tx; y0 = y1 = cy + ty; }
        else {
          const rEnd = R * (0.9 + 0.25 * r2), turn = 1.6 + 2.6 * r3;
          outPos(Math.max(0, u - 0.03), rt, at, rEnd, turn, R, tilt, spin); x0 = P[0]; y0 = P[1];
          outPos(u, rt, at, rEnd, turn, R, tilt, spin); x1 = P[0]; y1 = P[1];
        }
      }
      // Streaks: capped so fast matter reads as sparks, not hair.
      const sl = Math.hypot(x1 - x0, y1 - y0), cap = exiting ? 26 : 12;
      if (sl > cap) { x0 = x1 + ((x0 - x1) * cap) / sl; y0 = y1 + ((y0 - y1) * cap) / sl; }
      if (sl < 0.6) x1 += 0.7;
      const b = Math.min(HB - 1, (heat * HB) | 0) * AB + Math.min(AB - 1, (alpha * AB) | 0);
      const path = bins[b] || (bins[b] = new Path2D());
      path.moveTo(x0, y0); path.lineTo(x1, y1);
    }
  }

  const streams = [];
  let shock = null;

  let dirty = true;
  function frame(v) {
    if (dirty) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); dirty = false; }
    if (!ready) return;
    if (still) {
      for (const s of systems) s.el.style.opacity = '';
      streams.length = 0; shock = null;
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    bins.length = 0;
    for (const s of systems) drawSystem(s, v);

    // Streams of light: a project in the list feeding its flare.
    for (const st of streams) {
      const { x0, y0, x1, y1, a } = st;
      const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1;
      const mx = (x0 + x1) / 2 - (dy / L) * L * 0.22, my = (y0 + y1) / 2 + (dx / L) * L * 0.22;
      const N = phone() ? 70 : 130;
      const B = (t, j) => {
        const w = Math.sin(t * Math.PI) * (3 + 5 * ((j * 0.618) % 1));
        const ox = Math.sin(j * 12.9898) * w, oy = Math.cos(j * 78.233) * w;
        const it = 1 - t;
        return [it * it * x0 + 2 * it * t * mx + t * t * x1 + ox, it * it * y0 + 2 * it * t * my + t * t * y1 + oy];
      };
      for (let j = 0; j < N; j++) {
        const t = (v.time * 0.16 + j / N + ((j * 0.37) % 1) * 0.04) % 1;
        const [ax, ay] = B(Math.max(0, t - 0.018), j), [bx, by] = B(t, j);
        const al = a * Math.sin(t * Math.PI) ** 0.6;
        if (al < 0.02) continue;
        const b = 2 * AB + Math.min(AB - 1, (al * AB) | 0);
        const path = bins[b] || (bins[b] = new Path2D());
        path.moveTo(ax, ay); path.lineTo(bx, by);
      }
    }
    streams.length = 0;

    ctx.lineWidth = phone() ? 1.15 : 1.3;
    for (let b = 0; b < bins.length; b++) {
      if (!bins[b]) continue;
      dirty = true;
      const h = ((b / AB) | 0) / (HB - 1), al = ((b % AB) + 0.6) / AB;
      const c = colour(h, v.accent);
      ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${al.toFixed(3)})`;
      ctx.stroke(bins[b]);
    }

    // Crossing the horizon: a shock of blue light running out from the edge.
    if (shock) {
      const { e, C, R } = shock;
      dirty = true;
      for (let k = 0; k < 3; k++) {
        const ek = clamp01(e * 1.25 - k * 0.12);
        if (ek <= 0 || ek >= 1) continue;
        const rad = R * (1 + ek * (4 + k * 2.5)) + ek * Math.max(W, H) * 0.5;
        ctx.beginPath();
        ctx.ellipse(C[0], C[1], rad, rad * (0.92 + 0.08 * ek), 0, 0, TAU);
        ctx.strokeStyle = `rgba(${k ? '190,210,255' : '235,240,255'},${((1 - ek) ** 2 * (k ? 0.35 : 0.8)).toFixed(3)})`;
        ctx.lineWidth = (k ? 1.5 : 3) * (1 - ek) + 0.5;
        ctx.stroke();
      }
      shock = null;
    }
  }

  // Layout reads, done at the start of a frame while layout is clean.
  let lastC = null;
  function read() {
    fit();
    for (const s of systems) s.rect = s.n ? s.el.getBoundingClientRect() : null;
    for (const p of proses) if (p.pending && lastC) { measure(p, lastC, p.pending); p.pending = null; }
  }

  return {
    still,
    read,
    heading,
    prose,
    frame,
    stream(x0, y0, x1, y1, a) { streams.push({ x0, y0, x1, y1, a }); },
    shock(e, C, R) { shock = { e, C, R }; },
    // in/out: 0..1 progress of a section's arrival and departure.
    setProse(p, IN, OUT, C) {
      if (still) { IN = 1; OUT = 0; }
      if (C) lastC = C;
      const phase = OUT > 0 ? 'out' : IN < 1 ? 'in' : 'hold';
      if (phase !== p.phase) {
        if (phase !== 'hold') {
          // First frame of a new phase: measure now if nothing has been laid
          // out yet, else next frame's read pass does it.
          if (!p.phase && C) measure(p, C, phase); else p.pending = phase;
        }
        p.sec.classList.toggle('calm', phase === 'hold');
        p.phase = phase;
      }
      if (Math.abs(IN - p.IN) > 1e-4) { p.sec.style.setProperty('--in', IN.toFixed(4)); p.IN = IN; }
      if (Math.abs(OUT - p.OUT) > 1e-4) { p.sec.style.setProperty('--out', OUT.toFixed(4)); p.OUT = OUT; }
    },
  };
}
