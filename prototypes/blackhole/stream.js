// What becomes of a body the hole has pulled apart: one long stream of gas.
//
// Once the tide beats a body's own gravity, every slice of it is on an orbit of
// its own. The near side is a little deeper in the hole's pull than the far
// side, so it gets ahead and the far side falls behind: the body is drawn out
// into a thread that follows the curve of its path. That is what this models.
// The body is cut into slices along the line to the hole; each slice is one
// parcel of gas on a real geodesic (see feed.js), and the picture is a tube
// drawn through all of them. Its own gravity keeps the thread thin, so a slice
// that is stretched gets narrower. Where the stream has come round and meets
// itself and the disk it is shocked: it heats, swells and settles into orbit.
//
// e: a slice's place in the body, 1 nearest the hole to -1 furthest from it.

const SUB = 4; // pieces a gap between two parcels is drawn in

export const STREAM_VS = (LENS) => /* glsl */ `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location = 0) in float aI;
uniform sampler2D uD; uniform float uCount, uH, uSecond, uGap;
out vec2 vQ; out vec4 vA, vB; out vec2 vP; out float vBehind;
${LENS}
vec4 at(float t, int row) { // a smooth curve through the parcels
  t = clamp(t, 0.0, uCount - 1.001); int i = int(t); float f = t - float(i); int n = int(uCount) - 1;
  vec4 a = texelFetch(uD, ivec2(max(i - 1, 0), row), 0), b = texelFetch(uD, ivec2(i, row), 0), c = texelFetch(uD, ivec2(min(i + 1, n), row), 0), d = texelFetch(uD, ivec2(min(i + 2, n), row), 0);
  return b + 0.5 * f * (c - a + f * (2.0 * a - 5.0 * b + 4.0 * c - d + f * (3.0 * (b - c) + d - a)));
}
void main() {
  float t = aI + float(gl_VertexID >> 1) / ${SUB}.0, side = float(gl_VertexID & 1) * 2.0 - 1.0;
  vec4 X = at(t, 0), V = at(t, 1), S = at(t, 2);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec2(0.0); vA = vB = vec4(0.0); vP = vec2(0.0); vBehind = 0.0;
  vec3 x = X.xyz, n = uC - x; float D = length(n), r = length(x); n /= D;
  float wd = clamp(0.4 * X.w / (uGap * max(V.w, 0.3)), 0.9, 40.0); // a wide band turns gently
  vec3 c = image(x, uSecond), a = image(at(t - wd, 0).xyz, uSecond), b = image(at(t + wd, 0).xyz, uSecond);
  if (c.z < 0.06 || a.z < 0.06 || b.z < 0.06 || D < 0.4) return;
  vec2 asp = vec2(uAsp, 1.0), p = c.xy * asp, g = (b.xy - a.xy) * asp; float L = length(g); g = L > 1e-7 ? g / L : vec2(1.0, 0.0);
  float w = max(X.w, 0.0) / (D * uTan) * uAb; if (uSecond > 0.5) w *= 0.13; // squeezed against the edge of the shadow
  float m = 1.5 / uH, wide = max(w, m); // never thinner than a pixel: dimmer instead
  float reach = 2.4; p += vec2(-g.y, g.x) * side * wide * reach;
  gl_Position = vec4(p / asp, 0.0, 1.0);
  vQ = vec2(side * reach, t); vP = p; vBehind = dot(x, -uC / length(uC));
  // Beaming of a source rushing towards us, and the redshift of climbing out.
  float dop = sqrt(1.0 + dot(V.xyz, V.xyz)) - dot(V.xyz, n), red = clamp(1.0 - 1.0 / max(r, 1.0), 0.0, 1.0);
  float beam = clamp(pow(1.0 / max(dop, 0.25), 2.4), 0.22, 4.0) * pow(red, 1.5);
  float in2 = uSecond > 0.5 ? smoothstep(1.0, 4.0, vBehind) : 1.0;
  vA = vec4(S.x, S.y, S.z * min(1.0, w / wide) * in2, V.w); vB = vec4(beam * veil(x), r, S.w, pow(red, 1.0) * veil(x));
}`;

export const STREAM_FS = /* glsl */ `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 vQ; in vec4 vA, vB; in vec2 vP; in float vBehind; out vec4 o;
uniform sampler3D uN;
uniform int uKind; uniform float uTime, uTau, uIn, uSeed, uSecond, uShadow; uniform vec2 uHoleAt; uniform vec3 uKey;
// Glow of gas from ember red to white hot.
vec3 glow(float t) {
  vec3 c = mix(vec3(0.62, 0.075, 0.010), vec3(1.0, 0.29, 0.050), smoothstep(0.10, 0.45, t));
  c = mix(c, vec3(1.0, 0.58, 0.24), smoothstep(0.42, 0.85, t)); c = mix(c, vec3(1.0, 0.88, 0.72), smoothstep(0.85, 1.45, t));
  return c * (0.02 + 1.35 * t * t * sqrt(max(t, 0.0)));
}
void main() {
  // Nothing behind the hole can be seen through it.
  float hole = length(vP - uHoleAt);
  float clear = mix(1.0, smoothstep(uShadow * 0.97, uShadow * 1.02, hole), smoothstep(1.2, 1.9, vBehind)); if (clear <= 0.0) discard;
  float v = vQ.x, e = vA.x, heat = vA.y, dens = vA.z, long_ = max(vA.w, 0.05), puff = vB.z;
  float da = fwidth(e) * 0.30, dv = fwidth(v) * 0.34;
  if (dens <= 0.001) discard;
  // Texture is fixed in the gas, so it is drawn out as the gas is. As it thins
  // to nothing finer detail takes over, half an octave at a time.
  float lod = log2(long_) * (long_ > 1.0 ? 0.40 : 0.9) - 0.8 * log2(1.0 + 2.2 * puff), l0 = floor(lod), lf = smoothstep(0.0, 1.0, lod - l0);
  float along = e * 0.30 + uSeed, k0 = exp2(l0), k1 = k0 * 2.0;
  float m0 = log2(max(64.0 * max(da * k0, dv), 1e-3)), m1 = log2(max(64.0 * max(da * k1, dv), 1e-3));
  vec3 col = vec3(0.0); float tr = 1.0, vv = v * v, settled = smoothstep(0.10, 0.75, puff); // shocked gas is smooth and thin, and joins the disk
  float ragged = textureLod(uN, vec3(along * k0 * 1.5, v * 0.42, 0.31), m0 + 0.6).r * (1.0 - lf) + textureLod(uN, vec3(along * k1 * 1.5, v * 0.42, 0.31), m1 + 0.6).r * lf - 0.5;
  float edge = 1.0 + 0.55 * ragged + 0.35 * puff, inside = 1.0 - vv / (edge * edge);
  if (inside > 0.0) {
    float chord = sqrt(inside), step_ = chord * 0.5;
    for (int i = 0; i < 4; i++) {
      float z = chord * (0.75 - 0.5 * float(i)), a = e * 2.6 + uTime * 0.05; vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * vec2(v, z); // threads wind round the axis
      vec3 p0 = vec3(along * k0, q * 0.34 + 0.4), p1 = vec3(along * k1, q * 0.34 + 0.4);
      vec4 n0 = textureLod(uN, p0, m0), n1 = textureLod(uN, p1, m1); vec4 n = mix(n0, n1, lf);
      vec4 f = mix(textureLod(uN, p0 * vec3(2.3, 2.9, 2.9) + 0.21, m0 + 1.4), textureLod(uN, p1 * vec3(2.3, 2.9, 2.9) + 0.21, m1 + 1.4), lf);
      float cloud = n.r * 0.6 + f.r * 0.4, thread = 1.0 - abs(2.0 * f.a - 1.0); thread *= thread; thread *= thread;
      float deep = 1.0 - (vv + z * z) / (edge * edge); // 0 at the surface, 1 on the axis
      float d = dens * smoothstep(0.0, uKind == 1 ? 0.8 : 0.42, deep) * mix(exp2((cloud - 0.5) * 5.0) * (0.35 + 1.5 * thread), 0.8 + 0.5 * (cloud - 0.5), settled) * (1.0 - settled), tau = d * uTau * step_, ab = 1.0 - exp(-tau);
      vec3 c;
      float T = heat * (0.50 + 0.34 * deep + 1.05 * (cloud - 0.5) + 0.50 * thread);
      if (uKind == 1) {
        // Boulders to dust: solid lumps with gaps between them, dark outside and
        // molten where they have only just been torn open.
        float la = textureLod(uN, p0 * vec3(6.0, 2.1, 2.1) + 0.6, m0 + 1.6).b, lb = textureLod(uN, p1 * vec3(6.0, 2.1, 2.1) + 0.6, m1 + 1.6).b, lump = 1.0 - mix(la, lb, lf); // 1 in the middle of a lump
        float grit = mix(textureLod(uN, p0 * vec3(8.0, 2.6, 2.6), m0 + 1.8).g, textureLod(uN, p1 * vec3(8.0, 2.6, 2.6), m1 + 1.8).g, lf);
        float solid = smoothstep(0.40, 0.60, lump + 0.35 * (cloud - 0.5) + 0.9 * (grit - 0.5)), split = 1.0 - abs(2.0 * n.a - 1.0); split *= split; split *= split;
        tau *= 0.10 + 2.6 * solid * grit; ab = 1.0 - exp(-tau);
        c = vec3(0.105, 0.080, 0.062) * uKey * (0.15 + 2.2 * grit * grit * (0.4 + deep)) * solid + glow(heat * (0.30 + 0.75 * split + 0.55 * (1.0 - solid) * cloud));
      } else if (uKind == 2) { // a gas giant's bands, still in their colours
        float b = 0.5 + 0.5 * sin(q.x * 6.5 + 1.2 * (n.a - 0.5) + 0.4); vec3 alb = mix(vec3(0.34, 0.15, 0.070), vec3(0.74, 0.60, 0.44), smoothstep(0.2, 0.8, b + 0.5 * (cloud - 0.5)));
        c = alb * uKey * (0.35 + 0.9 * cloud) * (1.0 - 0.6 * min(heat, 1.0)) + glow(T);
      } else if (uKind == 4) { // ice and dust
        c = mix(vec3(0.34, 0.42, 0.52), vec3(0.52, 0.45, 0.36), n.a) * uKey * (0.5 + 1.2 * cloud) + glow(T);
      } else if (uKind == 3) c = mix(glow(T), vec3(0.62, 0.80, 1.0) * T * T, 0.75);
      else c = glow(T);
      col += tr * ab * c * mix(vB.w, vB.x, clamp(heat * 1.6, 0.0, 1.0)); tr *= 1.0 - ab;
    }
  }
  // Loose gas round the stream, lit by it.
  float far = max(abs(v) - 0.55, 0.0), haze = exp(-far * 3.4) * smoothstep(2.4, 1.3, abs(v));
  col += tr * (glow(heat * 0.62) + (uKind == 2 || uKind == 4 ? vec3(0.10, 0.11, 0.12) * uKey : vec3(0.0))) * (0.20 + 0.75 * settled) * (1.0 - smoothstep(0.6, 1.3, puff)) * haze * min(dens, 1.0) * vB.x * (1.05 + 0.9 * ragged * (1.0 - settled));
  float k = uIn * clear * (uSecond > 0.5 ? 0.35 : 1.0);
  o = vec4(max(col, 0.0) * k, (1.0 - tr) * k);
}`;

const NODES = (isMobile) => (isMobile ? 384 : 900);

export function createStreams(gl, isMobile) {
  const N = NODES(isMobile), strip = (SUB + 1) * 2, spare = [];
  function buffers() {
    if (spare.length) return spare.pop();
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, N, 3);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const vao = gl.createVertexArray(), ord = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, ord); gl.bufferData(gl.ARRAY_BUFFER, N * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return { tex, vao, ord };
  }
  // R: the body's radius. rt: where the tide wins. hot: how hot its own gas is.
  function make(R, opt) {
    const s = { R, rt: 10, hot: 1, tau: 7, kind: 0, seed: Math.random() * 9, spread: 1, keep: 0, ...opt, ...buffers(), free: 0, age: 0, pull: 1, axis: [1, 0, 0],
      x: new Float32Array(N * 3), v: new Float32Array(N * 3), e: new Float32Array(N), loose: new Uint8Array(N), t: new Float32Array(N), puff: new Float32Array(N), heat: new Float32Array(N), near: new Float32Array(N).fill(99), dead: new Uint8Array(N), data: new Float32Array(N * 12), order: new Float32Array(N - 1), far: new Float32Array(N), long: new Float32Array(N), tmp: new Float32Array(N), tmp2: new Float32Array(N) };
    for (let i = 0; i < N; i++) s.e[i] = 1 - 2 * Math.pow(i / (N - 1), 1.35); // more of them where it is stretched most
    s.mid = [0.3, -0.3].map((u) => s.e.findIndex((q) => q <= u));
    return s;
  }
  function drop(s) { if (s.tex) spare.push({ tex: s.tex, vao: s.vao, ord: s.ord }); s.tex = null; }

  // Move on by h (proper time). b: the body, whose middle leads until it lets go.
  function step(s, b, h, dt, held) {
    const { x, v, e, loose, t, puff, near, dead, R, rt } = s, c = b.x, cv = b.v, rc = Math.hypot(c[0], c[1], c[2]), hx = -c[0] / rc, hy = -c[1] / rc, hz = -c[2] / rc;
    const low = Math.min(rc, b.min), let_go = !held && (s.free || low < rt * 0.84), q = held ? 0 : Math.min(1, Math.max(0, (rt * 1.15 - low) / (rt * 0.55))), pull = 1 + 0.70 * q * q * (3 - 2 * q), sub = Math.min(6, Math.max(1, Math.ceil(h / 0.09))), k = h / sub;
    const grow = h > 0 && s.seat ? Math.max(0, pull - s.seat) / h : 0; s.seat = pull; if (s.free) s.age += dt;
    for (let i = 0; i < N; i++) {
      const j = i * 3, u = e[i];
      if (!loose[i]) {
        const a = u * R * pull; x[j] = c[0] + hx * a; x[j + 1] = c[1] + hy * a; x[j + 2] = c[2] + hz * a;
        if (!let_go) continue;
        // It lets go with the body's speed and the rate it was being drawn out at;
        // from here on, where it is decides where it goes.
        loose[i] = 1; s.free++; const w = (R * Math.min(grow, 0.05) + 0.024 * s.spread) * (u > 0 ? u : u * 0.4); v[j] = cv[0] + hx * w; v[j + 1] = cv[1] + hy * w; v[j + 2] = cv[2] + hz * w;
      }
      if (dead[i]) continue;
      let X = x[j], Y = x[j + 1], Z = x[j + 2], A = v[j], B = v[j + 1], C = v[j + 2], r = 1;
      t[i] += h;
      for (let m = 0; m < sub; m++) {
        let r2 = Math.max(X * X + Y * Y + Z * Z, 0.7), Lx = Y * C - Z * B, Ly = Z * A - X * C, Lz = X * B - Y * A, L2 = Lx * Lx + Ly * Ly + Lz * Lz; r = Math.sqrt(r2);
        let g = (-0.5 / (r2 * r)) * (1 + (3 * L2) / r2) * k * 0.5;
        A += g * X; B += g * Y; C += g * Z; X += k * A; Y += k * B; Z += k * C;
        r2 = Math.max(X * X + Y * Y + Z * Z, 0.7); r = Math.sqrt(r2); Lx = Y * C - Z * B; Ly = Z * A - X * C; Lz = X * B - Y * A; L2 = Lx * Lx + Ly * Ly + Lz * Lz;
        g = (-0.5 / (r2 * r)) * (1 + (3 * L2) / r2) * k * 0.5; A += g * X; B += g * Y; C += g * Z;
      }
      near[i] = Math.min(near[i], r);
      // Past its closest approach the stream runs into what follows it: it is
      // shocked, loses speed and settles towards the disk, turning with it.
      const ramp = (a, z, q) => { const w = Math.min(1, Math.max(0, (q - a) / (z - a))); return w * w * (3 - 2 * w); }; // all smooth, or neighbours would part
      const back = Math.max(ramp(1.02, 1.35, r / near[i]), ramp(35, 90, t[i])), shock = back * Math.max(0, Math.min(1, (16 - r) / 9));
      puff[i] += shock * h * 0.0075;
      const kd = 1 - Math.exp(-h * (0.014 + 0.032 * Math.min(1, puff[i] * 3)) * Math.max(0, Math.min(1, (24 - r) / 9)) * back);
      if (kd > 0 && r > 1.6) {
        let nx = Y * C - Z * B, ny = Z * A - X * C, nz = X * B - Y * A; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny = ny / l + 0.55; nz /= l; const m = Math.hypot(nx, ny, nz) || 1; nx /= m; ny /= m; nz /= m;
        let ox = ny * Z - nz * Y, oy = nz * X - nx * Z, oz = nx * Y - ny * X; const ol = Math.hypot(ox, oy, oz) || 1, sp = Math.sqrt(0.5 / Math.max(r - 1.5, 0.6)) * 0.94 / ol, sink = -0.42 / (r * r);
        A += (ox * sp + X * sink - A) * kd; B += (oy * sp + Y * sink - B) * kd; C += (oz * sp + Z * sink - C) * kd;
      }
      // Nothing that comes this close with so little spin gets out again.
      const out = X * A + Y * B + Z * C; if (r < 1.04 || (near[i] < 1.75 && out > 0)) dead[i] = 1;
      x[j] = X; x[j + 1] = Y; x[j + 2] = Z; v[j] = A; v[j + 1] = B; v[j + 2] = C;
    }
    let got = 0; for (let i = 0; i < N; i++) got += (dead[i] ? 1 : Math.min(1, puff[i] * 1.2)) * (e[Math.max(i - 1, 0)] - e[Math.min(i + 1, N - 1)]) * 0.25;
    s.fed = Math.max(0, got - (s.got || 0)); s.got = got;
    // The middle of the thread: which way it lies and how far it is drawn out.
    const a = s.mid[0] * 3, z = s.mid[1] * 3, dx = x[a] - x[z], dy = x[a + 1] - x[z + 1], dz = x[a + 2] - x[z + 2], l = Math.hypot(dx, dy, dz) || 1;
    s.axis = [dx / l, dy / l, dz / l]; s.pull = l / ((e[s.mid[0]] - e[s.mid[1]]) * R);
  }

  // What each parcel looks like now, packed for the shader.
  function pack(s, cam) {
    const { x, v, e, t, puff, dead, loose, R, data: D, far, order, long: lg, tmp, tmp2 } = s;
    for (let i = 0; i < N; i++) {
      const a = Math.max(i - 2, 0), b = Math.min(i + 2, N - 1), p = a * 3, q = b * 3;
      lg[i] = Math.log(Math.max(0.05, Math.hypot(x[q] - x[p], x[q + 1] - x[p + 1], x[q + 2] - x[p + 2]) / (R * (e[a] - e[b]))));
    }
    for (let i = 0; i < N; i++) tmp2[i] = Math.exp(Math.max(lg[i], lg[Math.max(i - 1, 0)], lg[Math.min(i + 1, N - 1)]));
    // Stretch is a property of a stretch of gas, not of one parcel: smooth it along the stream.
    for (let k = 0; k < 3; k++) {
      const W = 7; let sum = 0, c = 0; for (let i = 0; i < W; i++) { sum += lg[i]; c++; }
      for (let i = 0; i < N; i++) { if (i + W < N) { sum += lg[i + W]; c++; } if (i - W - 1 >= 0) { sum -= lg[i - W - 1]; c--; } tmp[i] = sum / c; }
      lg.set(tmp);
    }
    for (let i = 0; i < N; i++) {
      const j = i * 3, raw = Math.exp(lg[i]), long_ = Math.max(1, raw), pf = puff[i];
      const r = Math.hypot(x[j], x[j + 1], x[j + 2]), u = e[i], round = Math.sqrt(Math.max(1 - u * u, 0)), open = 1 + 2.2 * pf;
      // Held in by its own gravity: twice as long, about 0.6 times as wide.
      const w = R * round * Math.max(Math.pow(long_, -0.66), 0.045) * open;
      const fall = Math.min(1, Math.max(0, (11 - r) / 8.4)), warm = s.hot * Math.pow(long_, -0.22) * Math.exp(-t[i] * 0.003), heat = warm * (1 - 0.35 * fall) + (s.gain ?? 0.62) * Math.pow(fall, 1.8) + 0.25 * Math.min(1, pf * 3) * fall;
      const edge = Math.min(1, Math.max(0, (r - 1.06) / 1.1)), here = tmp2[i], thin = (1 - Math.min(1, Math.max(0, (long_ - 18) / 40))) * (1 - Math.min(1, Math.max(0, (here - 45) / 60)));
      const dens = dead[i] ? 0 : (edge * edge * thin * thin * Math.pow(long_, -0.12)) / Math.pow(open, 1.3);
      D[i * 4] = x[j]; D[i * 4 + 1] = x[j + 1]; D[i * 4 + 2] = x[j + 2]; D[i * 4 + 3] = w;
      const m = (N + i) * 4; if (loose[i]) { D[m] = v[j]; D[m + 1] = v[j + 1]; D[m + 2] = v[j + 2]; } else { D[m] = D[m + 1] = D[m + 2] = 0; } D[m + 3] = raw;
      const n = (2 * N + i) * 4; D[n] = u; D[n + 1] = heat; D[n + 2] = dens; D[n + 3] = pf;
      far[i] = Math.hypot(x[j] - cam[0], x[j + 1] - cam[1], x[j + 2] - cam[2]);
    }
    let n = 0; for (let i = 0; i < N - 1; i++) if (D[(2 * N + i) * 4 + 2] > 0 || D[(2 * N + i + 1) * 4 + 2] > 0) order[n++] = i;
    order.subarray(0, n).sort((a, b) => far[b] - far[a]); s.count = n; // furthest first
    gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 3, gl.RGBA, gl.FLOAT, D);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.ord); gl.bufferSubData(gl.ARRAY_BUFFER, 0, order, 0, n); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  function draw(s) { if (s.count) { gl.bindVertexArray(s.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, strip, s.count); } }
  // Where the parcel that began at u is now, and whether it is still falling.
  function find(s, u) { const i = s.e.findIndex((q) => q <= u), j = i * 3; return { x: [s.x[j], s.x[j + 1], s.x[j + 2]], dead: s.dead[i], r: Math.hypot(s.x[j], s.x[j + 1], s.x[j + 2]), puff: s.puff[i] }; }
  return { N, find, make, drop, step, pack, draw };
}
