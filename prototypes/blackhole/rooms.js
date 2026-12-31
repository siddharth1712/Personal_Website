// The objects in the rooms, as points of light. Each make(n) returns about n
// points of 9 floats: x y z random, normal x y z tone, tag.
// Units: the object fits in a sphere of radius 1; y is up, z faces the viewer.
// Tone: 0 ember, 1 pale gold, 2 blue. Tag drives the motion in tesseract.js.
const { sin, cos, PI, sqrt, random, abs, min, max, hypot, floor } = Math;

function cloud() {
  const parts = [];
  const c = {
    // Every part is a sampler with a weight; points are shared out by weight.
    part(weight, fn) { parts.push([weight, fn]); return c; },
    line(w, a, b, tone = 1, tag = 0, thick = 0.006) {
      return c.part(w, (t = random()) => ({ p: [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t + (random() - 0.5) * thick), tone, tag: typeof tag === 'function' ? tag(t) : tag }));
    },
    curve(w, f, tone = 1, tag = 0, thick = 0.008) {
      return c.part(w, () => { const t = random(); return { p: f(t).map((v) => v + (random() - 0.5) * thick), tone, tag: typeof tag === 'function' ? tag(t) : tag }; });
    },
    // Box surface plus brighter edges.
    box(w, [x, y, z], [a, b, d], tone = 0.4, tag = 0, edge = 0.5) {
      const A = [b * d, a * d, a * b], T = A[0] + A[1] + A[2];
      c.part(w * (1 - edge), () => {
        let k = random() * T, i = 0; while (i < 2 && k > A[i]) k -= A[i++];
        const s = random() < 0.5 ? -1 : 1, h = [a, b, d], p = h.map((v) => (random() * 2 - 1) * v), n = [0, 0, 0];
        p[i] = s * h[i]; n[i] = s;
        return { p: [x + p[0], y + p[1], z + p[2]], n, tone, tag };
      });
      const L = a + b + d;
      return c.part(w * edge, () => {
        let k = random() * L, i = 0; const h = [a, b, d]; while (i < 2 && k > h[i]) k -= h[i++];
        const p = h.map((v) => (random() < 0.5 ? -v : v)); p[i] = (random() * 2 - 1) * h[i];
        return { p: [x + p[0], y + p[1], z + p[2]], tone: min(1, tone + 0.45), tag };
      });
    },
    ball(w, o, r, tone = 0.6, tag = 0) {
      return c.part(w, () => { const z = random() * 2 - 1, a = random() * 2 * PI, s = sqrt(1 - z * z), n = [s * cos(a), z, s * sin(a)]; return { p: n.map((v, i) => o[i] + v * r), n, tone, tag }; });
    },
    // Surface of revolution: radius(t), height(t).
    lathe(w, rad, hei, tone = 0.4, tag = 0, ribs = 0) {
      return c.part(w, () => {
        const t = random(), e = 1e-3;
        let a = random() * 2 * PI;
        if (ribs && random() < 0.6) a = (floor(a / (2 * PI) * ribs) / ribs) * 2 * PI + (random() - 0.5) * 0.02;
        const r = rad(t), dr = (rad(t + e) - rad(t - e)), dh = (hei(t + e) - hei(t - e)), l = hypot(dr, dh) || 1;
        const s = dh < 0 ? -1 : 1;
        return { p: [r * cos(a), hei(t), r * sin(a)], n: [s * dh / l * cos(a), -s * dr / l, s * dh / l * sin(a)], tone: typeof tone === 'function' ? tone(t) : tone, tag };
      });
    },
    bake(n) {
      const W = parts.reduce((s, p) => s + p[0], 0), out = [];
      for (const [w, fn] of parts) for (let i = 0, k = Math.round((n * w) / W); i < k; i++) {
        const q = fn(); if (!q) continue;
        const nn = q.n || [0, 0, 0];
        out.push(q.p[0], q.p[1], q.p[2], random(), nn[0], nn[1], nn[2], q.tone ?? 0.6, q.tag ?? 0);
      }
      return new Float32Array(out);
    },
  };
  return c;
}

// Graduation cap.
function cap(n) {
  const c = cloud();
  c.box(9, [0, 0.28, 0], [0.86, 0.022, 0.86], 0.35, 0, 0.42);
  c.lathe(5, (t) => 0.52 - 0.05 * t, (t) => -0.32 + 0.58 * t, 0.2, 0, 26);
  c.curve(0.8, (t) => [0.53 * cos(t * 2 * PI), -0.32, 0.53 * sin(t * 2 * PI)], 0.9);
  c.ball(0.5, [0, 0.33, 0], 0.05, 1);
  // Tassel: across the board to the edge, then down.
  c.curve(0.9, (t) => [0.88 * t, 0.325 + 0.02 * sin(t * PI), 0.5 * t], 1, 0, 0.022);
  c.curve(0.7, (t) => [0.88, 0.32 - 0.42 * t, 0.5], 1, (t) => t * 0.7, 0.022);
  c.part(1.8, () => { const t = random(), a = random() * 2 * PI, r = 0.03 + 0.055 * t; return { p: [0.88 + r * cos(a), -0.1 - 0.36 * t, 0.5 + r * sin(a)], tone: 0.8 + 0.2 * random(), tag: 0.7 + 0.5 * t }; });
  return c.bake(n);
}

// Microchip with its die and traces showing.
function chip(n) {
  const c = cloud();
  c.box(7, [0, 0, 0], [0.62, 0.07, 0.62], 0.15, 0, 0.35);
  c.box(2.4, [0, 0.085, 0], [0.24, 0.018, 0.24], 0.7, 0, 0.55);
  for (let i = 0; i < 9; i++) c.line(0.14, [-0.22 + i * 0.055, 0.106, -0.22], [-0.22 + i * 0.055, 0.106, 0.22], 1, (t) => t + i * 0.13 + 0.001);
  for (let s = 0; s < 4; s++) {
    const R = (x, y, z) => (s === 0 ? [x, y, z] : s === 1 ? [z, y, -x] : s === 2 ? [-x, y, -z] : [-z, y, x]);
    for (let i = 0; i < 9; i++) {
      const o = -0.5 + i * 0.125, d = -0.19 + i * 0.0475;
      // Pin: out, down, out.
      const pin = [[o, 0, 0.62], [o, 0, 0.74], [o, -0.14, 0.8], [o, -0.14, 0.94]];
      for (let k = 0; k < 3; k++) c.line(k === 2 ? 0.17 : 0.13, R(...pin[k]), R(...pin[k + 1]), 0.75, 0, 0.034);
      // Trace: from the die to the pin.
      const ph = random();
      c.line(0.16, R(d, 0.076, 0.25), R(o, 0.076, 0.45), 1, (t) => ph + t * 0.6 + 0.001);
      c.line(0.12, R(o, 0.076, 0.45), R(o, 0.076, 0.61), 1, (t) => ph + 0.6 + t * 0.4);
    }
  }
  return c.bake(n);
}

// Onion plant with the field sensor standing next to it.
function onion(n) {
  const c = cloud();
  const rad = (t) => 0.40 * Math.pow(max(0, sin(PI * min(1, max(0, t)))), 0.62) * (1 - 0.35 * t) + 0.035;
  c.lathe(8, rad, (t) => -0.78 + 0.72 * t, (t) => 0.15 + 0.55 * t, 0, 30);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 2 * PI + 0.3, h = 0.85 + 0.25 * ((i * 37) % 7) / 7, out = 0.28 + 0.3 * ((i * 53) % 7) / 7;
    c.part(1.15, () => {
      const t = random(), q = random() * 2 * PI, w = 0.045 * (1 - t) + 0.006;
      const r = 0.03 + out * t * t;
      const n1 = [cos(q) * cos(a), 0.2 * cos(q), cos(q) * sin(a)], n2 = [-sin(a) * sin(q), 0, cos(a) * sin(q)];
      const nn = n1.map((v, k) => v + n2[k]);
      return { p: [r * cos(a) + nn[0] * w, -0.1 + h * (t - 0.12 * t * t * t), r * sin(a) + nn[2] * w], n: nn, tone: 0.55 + 0.4 * t, tag: 0.001 + 0.98 * t };
    });
  }
  for (let i = 0; i < 16; i++) { const a = random() * 6.28, l = 0.12 + 0.12 * random(); c.curve(0.05, (t) => [cos(a) * l * t, -0.78 - 0.16 * t * (1.3 - t), sin(a) * l * t], 0.3); }
  // Sensor on a stake, with rings of signal leaving it.
  const X = 0.78;
  c.line(0.5, [X, -0.92, 0], [X, 0.02, 0], 0.5, 0, 0.022);
  c.box(1.5, [X, 0.1, 0], [0.09, 0.085, 0.06], 0.6, 0, 0.6);
  for (let k = 1; k <= 3; k++) c.curve(0.4, (t) => { const a = PI * (0.25 + 0.5 * t); return [X + cos(a) * 0.14 * k, 0.2 + sin(a) * 0.14 * k, 0]; }, 2, 1.95 + k * 0.2, 0.01);
  // Soil line.
  c.part(1.2, () => { const a = random() * 6.28, r = sqrt(random()) * 1.0; return { p: [r * cos(a), -0.62 + 0.03 * sin(r * 14 + a * 3), r * sin(a)], tone: 0.05 }; });
  return c.bake(n);
}

// Neural network.
function net(n) {
  const c = cloud(), layers = [4, 7, 7, 3], nodes = [];
  layers.forEach((k, l) => {
    const x = -0.84 + (l / (layers.length - 1)) * 1.68;
    nodes.push(Array.from({ length: k }, (_, i) => {
      const a = (i / k) * 2 * PI + l * 0.5, r = k > 4 ? 0.62 : 0.36;
      return k > 6 && i === 0 ? [x, 0, 0] : [x, r * sin(a), r * cos(a)];
    }));
  });
  nodes.forEach((L, l) => {
    for (const p of L) c.ball(1.5, p, 0.072, 0.75, l * 0.25 + 0.001);
    if (l) for (const a of nodes[l - 1]) for (const b of L) c.line(0.28, a, b, 0.2 + 0.6 * random(), (t) => (l - 1 + t) * 0.25 + 0.001, 0.003);
  });
  return c.bake(n);
}

// Two voices crossing: sheets of sound, shaped in the shader.
function voices(n) {
  const c = cloud(), rows = 17;
  for (const who of [1, -1]) for (let i = 0; i < rows; i++) {
    const z = i / (rows - 1);
    c.part(1 - 0.55 * abs(z - 0.5), () => {
      const x = (random() + random() * 0.0) * 2 - 1;
      return { p: [x * 1.12, who * 0.27 + (random() - 0.5) * 0.004, who * -0.05 + (z - 0.5) * 0.85], tone: who > 0 ? 0.35 + 0.65 * z : 2, tag: who * (0.05 + z) };
    });
  }
  return c.bake(n);
}

// A standing figure, sampled from a union of capsules.
function body(n) {
  const caps = [];
  const cp = (a, b, r0, r1, sx = 1) => caps.push({ a, b, r0, r1 });
  cp([0, 0.84, 0], [0, 0.77, 0.015], 0.115, 0.098);           // head
  cp([0, 0.68, 0], [0, 0.56, 0], 0.052, 0.062);               // neck
  cp([-0.13, 0.49, 0], [0.13, 0.49, 0], 0.088, 0.088);        // shoulders
  cp([-0.075, 0.40, 0], [-0.055, 0.14, 0], 0.128, 0.108);     // torso
  cp([0.075, 0.40, 0], [0.055, 0.14, 0], 0.128, 0.108);
  cp([-0.07, 0.03, 0], [0.07, 0.03, 0], 0.122, 0.122);        // hips
  for (const s of [-1, 1]) {
    cp([s * 0.225, 0.48, 0], [s * 0.30, 0.20, -0.01], 0.062, 0.046);
    cp([s * 0.30, 0.20, -0.01], [s * 0.335, -0.06, 0.05], 0.045, 0.032);
    cp([s * 0.337, -0.08, 0.055], [s * 0.34, -0.15, 0.07], 0.036, 0.025);
    cp([s * 0.095, -0.02, 0], [s * 0.115, -0.45, 0.01], 0.100, 0.062);
    cp([s * 0.115, -0.45, 0.01], [s * 0.125, -0.87, -0.01], 0.060, 0.036);
    cp([s * 0.125, -0.91, 0.0], [s * 0.145, -0.925, 0.13], 0.038, 0.03);
  }
  // Distance to the surface; negative inside. A smooth union, so limbs flow into
  // the trunk. Plain numbers only: this runs a few million times.
  const K = 0.035, N = caps.length;
  const C = new Float64Array(caps.flatMap(({ a, b, r0, r1 }) => { const d = b.map((v, i) => v - a[i]); return [...a, ...d, 1 / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2), r0, r1 - r0]; }));
  const field = (x, y, z) => {
    let d = 1;
    for (let i = 0, o = 0; i < N; i++, o += 9) {
      const qx = x - C[o], qy = y - C[o + 1], qz = z - C[o + 2], dx = C[o + 3], dy = C[o + 4], dz = C[o + 5];
      let t = (qx * dx + qy * dy + qz * dz) * C[o + 6]; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = qx - dx * t, ey = qy - dy * t, ez = qz - dz * t, e = sqrt(ex * ex + ey * ey + ez * ez) - (C[o + 7] + C[o + 8] * t);
      const g = d > e ? d - e : e - d, h = g < K ? (K - g) / K : 0;
      d = (d < e ? d : e) - h * h * K * 0.25;
    }
    return d;
  };
  const area = caps.map((k) => (hypot(...k.b.map((v, i) => v - k.a[i])) + k.r0 + k.r1) * (k.r0 + k.r1));
  const T = area.reduce((a, b) => a + b, 0);
  const c = cloud();
  c.part(1, () => {
    for (let tries = 0; tries < 12; tries++) {
      let q = random() * T, i = 0; while (i < caps.length - 1 && q > area[i]) q -= area[i++];
      const k = caps[i], t = random() * 1.3 - 0.15, z = random() * 2 - 1, a = random() * 2 * PI, s = sqrt(1 - z * z);
      const r = k.r0 + (k.r1 - k.r0) * min(1, max(0, t)), u = min(1, max(0, t)), dir = [s * cos(a), z, s * sin(a)];
      let p = dir.map((v, j) => k.a[j] + (k.b[j] - k.a[j]) * u + v * r);
      if (field(p[0], p[1], p[2]) < -0.012) continue; // buried in another part
      let g; // slide onto the smooth surface
      for (let m = 0; m < 2; m++) {
        const [x, y, z] = p, d = field(x, y, z), e = 0.004;
        g = [field(x + e, y, z) - d, field(x, y + e, z) - d, field(x, y, z + e) - d];
        const l = sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) || 1; g = g.map((v) => v / l);
        p = [x - g[0] * d, y - g[1] * d, z - g[2] * d];
      }
      return { p, n: g, tone: 0.25 + 0.5 * random() };
    }
    return null;
  });
  // Depth slices on the floor: the model works from depth.
  for (let k = 1; k <= 3; k++) c.curve(0.022, (t) => [cos(t * 2 * PI) * 0.22 * k, -0.97, sin(t * 2 * PI) * 0.22 * k], 0.8);
  return c.bake(n);
}

// A road, a car, the car ahead, and the two futures.
function road(n) {
  const c = cloud();
  const car = (x, z, s, tone, tag, w) => {
    // Side profile extruded across the car's width.
    const prof = [[-0.5, 0.05], [-0.5, 0.17], [-0.43, 0.22], [-0.29, 0.24], [-0.17, 0.375], [0.13, 0.385], [0.30, 0.25], [0.46, 0.21], [0.5, 0.13], [0.5, 0.05], [-0.5, 0.05]];
    const len = prof.slice(1).map((p, i) => hypot(p[0] - prof[i][0], p[1] - prof[i][1])), L = len.reduce((a, b) => a + b, 0);
    const at = (d) => { let i = 0; while (i < len.length - 1 && d > len[i]) d -= len[i++]; const a = prof[i], b = prof[i + 1], t = d / len[i]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[1] - a[1]) / len[i], -(b[0] - a[0]) / len[i]]; };
    const H = 0.205, inset = (y) => (y > 0.24 ? (y - 0.24) * 0.32 : 0);
    const put = (l, y, a) => [x + a * s, -0.5 + y * s, z - l * s];
    c.part(w * 0.5, () => { const [l, y, nx, ny] = at(random() * L), h = H - inset(y); return { p: put(l, y, (random() * 2 - 1) * h), n: [0, -ny, nx], tone, tag }; });
    c.part(w * 0.32, () => { const [l, y] = at(random() * L), h = H - inset(y), sd = random() < 0.5 ? -1 : 1; return { p: put(l, y, sd * h), tone: min(1, tone + 0.45), tag }; });
    c.part(w * 0.16, () => { const l = random() - 0.5, y = 0.05 + random() * 0.17, sd = random() < 0.5 ? -1 : 1; return { p: put(l, y, sd * H), n: [sd, 0, 0], tone, tag }; });
    for (const l of [-0.31, 0.31]) for (const sd of [-1, 1]) c.part(w * 0.045, () => { const a = random() * 2 * PI, r = 0.085 * (random() < 0.75 ? 1 : 0.5); return { p: put(l + cos(a) * r, 0.06 + sin(a) * r, sd * (H + 0.004)), tone: 1, tag }; });
    // Tail lamps face the viewer.
    for (const sd of [-1, 1]) c.line(w * 0.05, put(-0.505, 0.17, sd * 0.19), put(-0.505, 0.17, sd * 0.09), 0, tag, 0.014);
  };
  car(0, 0.52, 0.86, 0.45, 0, 7);
  car(0, -0.62, 0.86, 0.6, 1, 5.5);
  for (const x of [-0.72, 0.72]) c.line(1.3, [x, -0.5, 1.1], [x, -0.5, -1.9], 0.5);
  for (let i = 0; i < 7; i++) c.line(0.14, [-0.27, -0.5, 1.0 - i * 0.42], [-0.27, -0.5, 0.8 - i * 0.42], 0.9, 0, 0.012);
  c.part(1.6, () => ({ p: [(random() * 2 - 1) * 0.72, -0.503, 1.1 - 3 * random()], tone: 0.03 }));
  // With the car there: swing round it. Without it: straight on.
  c.curve(1.5, (t) => [-0.47 * (sin(PI * min(1, t * 1.05)) ** 1.3 || 0), -0.485, 0.05 - 1.9 * t], 0.9, 2, 0.03);
  c.curve(1.5, (t) => [0, -0.485, 0.05 - 1.9 * t], 2, 3, 0.03);
  return c.bake(n);
}

export const SHAPES = [
  { make: cap, yaw: -0.5, pitch: 0.42 },
  { make: chip, yaw: 0.6, pitch: 0.78 },
  { make: onion, yaw: 0.1, pitch: 0.1 },
  { make: net, yaw: 0.55, pitch: 0.18, gain: 0.9 },
  { make: voices, yaw: -0.35, pitch: 0.3, sway: 0.25, gain: 0.8 },
  { make: body, yaw: 0.3, pitch: 0.06, sway: 0.6 },
  { make: road, yaw: 0.5, pitch: 0.42, sway: 0.18 },
];
