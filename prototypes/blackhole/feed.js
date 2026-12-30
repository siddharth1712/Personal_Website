// Feeding the hole. Typed words, stars, planets and pairs of colliding bodies
// fall in, are torn apart by tides and join the disk.
//
// Units: Rₛ = 1, c = 1 (so GM = 1/2). Every loose particle follows a real
// geodesic: in proper time a massive body obeys
//   x'' = -(GM / r³) (1 + 3 h² / r²) x,   h = |x × x'|,
// which gives the plunge inside 3 Rₛ that Newton's law lacks. The GPU steps the
// particles with transform feedback. Positions on screen include light bending
// (thin lens about the hole) and the falling camera's aberration, so debris
// passing behind the hole wraps round its edge like the disk does.
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const rand = (a = 1, b = 0) => b + (a - b) * Math.random();
const ballPoint = () => { const z = rand(1, -1), a = rand(6.2832), s = Math.sqrt(1 - z * z), r = Math.cbrt(Math.random()); return [r * s * Math.cos(a), r * z, r * s * Math.sin(a)]; };

// What can be thrown in. size is relative to the view, not to scale. soft: how
// far out the tides win (Rₛ). gas: colour of the debris.
export const BODIES = {
  star: { name: 'Star', kind: 0, size: 0.050, soft: 15, gas: [1.0, 0.72, 0.36], glow: [1.0, 0.70, 0.36], power: 1 },
  giant: { name: 'Red giant', kind: 0, size: 0.085, soft: 18, gas: [1.0, 0.36, 0.12], glow: [1.0, 0.34, 0.11], power: 1.2 },
  planet: { name: 'Planet', kind: 1, size: 0.038, soft: 8, gas: [0.75, 0.42, 0.25], glow: [0.5, 0.7, 1], power: 0.45 },
  gasgiant: { name: 'Gas giant', kind: 2, size: 0.055, soft: 11, gas: [0.95, 0.62, 0.38], glow: [1, 0.8, 0.6], power: 0.6 },
  comet: { name: 'Comet', kind: 4, size: 0.013, soft: 13, gas: [0.55, 0.80, 1.0], glow: [0.55, 0.8, 1], power: 0.25 },
  neutron: { name: 'Neutron star', kind: 3, size: 0.013, soft: 3.4, gas: [0.62, 0.78, 1.0], glow: [0.6, 0.78, 1], power: 1.6, compact: true },
  hole: { name: 'Black hole', kind: 5, size: 0.026, soft: 0, gas: [1, 0.6, 0.3], glow: [1, 0.6, 0.3], power: 2, compact: true },
};

const LENS = /* glsl */ `
uniform vec3 uC, uR, uU, uF;
uniform float uTan, uAsp, uAb;
// Direction in which the camera sees the point p.
vec3 seen(vec3 p) {
  float r0 = length(uC);
  vec3 h = -uC / r0, d = p - uC;
  d /= length(d);
  float c = clamp(dot(d, h), -1.0, 1.0), b = acos(c);
  vec3 e = d - c * h; e /= max(length(e), 1e-5);
  float behind = max(dot(p, h), 0.0);
  float th = 0.5 * (b + sqrt(b * b + 8.0 * behind / (r0 * (r0 + behind))));
  th = 2.0 * atan(uAb * tan(min(th, 3.0) * 0.5));
  return h * cos(th) + e * sin(th);
}
vec3 clip(vec3 p) { // xy: normalised device coordinates, z: depth along the view
  vec3 s = seen(p); float z = dot(s, uF);
  return vec3(dot(s, uR) / (z * uTan * uAsp), dot(s, uU) / (z * uTan), z);
}`;
const HASH = /* glsl */ `
float h1(float n) { return fract(sin(n * 78.233) * 43758.5453); }`;

const STEP_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aP; // position, age (< 0: gone)
layout(location = 1) in vec4 aV; // velocity, state (0 held together, 1 loose, 2 thrown outward)
layout(location = 2) in vec4 aO; // place in the body, when it lets go (0..1)
layout(location = 3) in vec4 aK; // colour, random
uniform float uTorn, uDt, uReal, uSoft, uStretch, uJet;
uniform vec3 uCen, uCenV;
uniform vec4 uWell; // a second mass: the remnant of a collision
out vec4 oP; out vec4 oV;
${HASH}
vec3 acc(vec3 x, vec3 v) {
  float r2 = max(dot(x, x), 0.6), r = sqrt(r2); vec3 h = cross(x, v);
  vec3 a = -0.5 / (r2 * r) * (1.0 + 3.0 * dot(h, h) / r2) * x;
  vec3 d = uWell.xyz - x; float q = dot(d, d) + 0.12;
  return a + uWell.w * d / (q * sqrt(q));
}
void main() {
  vec3 x = aP.xyz, v = aV.xyz; float age = aP.w, st = aV.w, s = aK.w;
  if (age < 0.0) { oP = aP; oV = aV; gl_Position = vec4(2.0); return; }
  age += uReal;
  if (st < 0.5) {
    float rc = length(uCen); vec3 h = uCen / max(rc, 0.01);
    float al = dot(aO.xyz, h);
    // Tides: drawn out along the line to the hole, squeezed across it.
    vec3 o = h * al * uStretch + (aO.xyz - h * al) / sqrt(uStretch);
    x = uCen + o; v = uCenV;
    if (uTorn > 0.5 || rc - al * 1.4 < uSoft * mix(0.36, 1.0, aO.w)) {
      st = 1.0;
      v += (vec3(h1(s * 3.0), h1(s * 5.0), h1(s * 7.0)) - 0.5) * 0.05 * length(v);
    }
  } else if (st < 1.5) {
    float dt = uDt / 6.0;
    for (int i = 0; i < 6; i++) {
      v += 0.5 * dt * acc(x, v); x += dt * v; v += 0.5 * dt * acc(x, v);
    }
    float r = length(x);
    // Gas that meets the disk is dragged round with it and slowly sinks.
    float k = 0.05 * exp(-x.y * x.y * 0.8) * smoothstep(15.0, 7.0, r) * smoothstep(1.4, 3.0, r) * (0.3 + s);
    vec3 orb = vec3(x.z, 0.0, -x.x) / max(length(x.xz), 0.1) * sqrt(0.5 / max(r - 1.5, 0.5));
    orb -= x / r * 0.045;
    v += (orb - v) * (1.0 - exp(-k * uDt));
    if (r < 2.7 && uJet > 0.0 && fract(s * 91.7) < uJet) { // some is flung out along the poles
      float sg = fract(s * 37.0) > 0.5 ? 1.0 : -1.0, a = s * 251.0;
      float w = h1(s * 17.0); w = w * w * w;
      x = vec3(cos(a) * (0.03 + 0.45 * w), sg * (1.05 + h1(s * 29.0) * 0.8), sin(a) * (0.03 + 0.45 * w));
      v = normalize(vec3(cos(a) * 0.16 * w, sg, sin(a) * 0.16 * w)) * (0.55 + 0.45 * h1(s * 11.0));
      st = 2.0; age = 0.0;
    } else if (r < 1.04) age = -1.0;
  } else {
    x += v * uDt * 0.8;
    float a = uDt * 0.10 / (1.0 + dot(x.xz, x.xz) * 0.3), c = cos(a), n = sin(a);
    x.xz = mat2(c, n, -n, c) * x.xz;
  }
  oP = vec4(x, age); oV = vec4(v, st);
  gl_Position = vec4(2.0);
}`;
const NULL_FS = `#version 300 es
precision mediump float; out vec4 o; void main() { o = vec4(0.0); }`;

const GAS_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aP;
layout(location = 1) in vec4 aV;
layout(location = 2) in vec4 aO;
layout(location = 3) in vec4 aK;
uniform float uGain, uShow, uH, uLen, uSize, uLife, uIn; uniform vec3 uJetC;
out vec3 vC; out vec2 vQ; out float vL;
${LENS}
${HASH}
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec3(0.0); vQ = q; vL = 0.0;
  if (aP.w < 0.0) return;
  float held = aV.w < 0.5 ? 1.0 : 0.0;
  float b = mix(1.0, uShow, held);
  if (b <= 0.0) return;
  vec3 x = aP.xyz, n = uC - x; float D = length(n); n /= D;
  float r = length(x);
  vec3 a = clip(x), e = clip(x - aV.xyz * uLen * (1.0 - held) * (aV.w > 1.5 ? 2.6 : 1.0));
  if (a.z < 0.06 || e.z < 0.06 || D < 0.4) return;
  vec2 pa = a.xy * vec2(uAsp, 1.0), pe = e.xy * vec2(uAsp, 1.0), t = pa - pe;
  float L = length(t); t = L > 1e-6 ? t / L : vec2(1.0, 0.0);
  L = min(L, 0.25);
  float w = uSize * (0.6 + 0.8 * h1(aK.w * 19.0)) / (D * uTan) * uAb, m = 1.6 / uH;
  if (aV.w > 1.5) w *= 0.55;
  float thin = min(1.0, w / m); w = clamp(w, m, 0.03);
  vec2 p = pa - t * L * 0.5 + t * q.x * (L * 0.5 + w) + vec2(-t.y, t.x) * q.y * w;
  gl_Position = vec4(p / vec2(uAsp, 1.0), 0.0, 1.0);
  vQ = vec2(q.x * (L * 0.5 + w) / w, q.y); vL = L * 0.5 / w;
  // Heat: its own colour far out, then the glow of the disk, white hot near the edge.
  float heat = smoothstep(13.0, 2.6, r) * (1.0 - held * 0.6);
  vec3 hot = mix(vec3(1.0, 0.36, 0.085), vec3(1.0, 0.74, 0.44), smoothstep(6.0, 2.2, r));
  vec3 c = mix(aK.rgb, hot, heat * 0.85);
  float beam = 1.0;
  if (aV.w > 1.5) { c = mix(uJetC, vec3(1.0, 0.92, 0.82), 0.7 * exp(-aP.w * 1.1)); }
  else {
    // Doppler beaming and the redshift of climbing out.
    vec3 v = aV.xyz; float g2 = dot(v, v);
    float dop = sqrt(1.0 + g2) - dot(v, n);
    beam = clamp(pow(1.0 / max(dop, 0.2), 2.2), 0.12, 5.0) * pow(clamp(1.0 - 1.0 / max(r, 1.0), 0.0, 1.0), 0.8);
    beam = mix(1.0, beam, 1.0 - held);
  }
  float life = aV.w > 1.5 ? exp(-aP.w * 0.75) : 1.0 - smoothstep(uLife * 0.55, uLife, aP.w);
  // A streak is longer than a dot but carries the same light.
  vC = c * uGain * b * thin * thin * beam * life * uIn * (0.55 + 1.5 * heat) * (0.4 + 1.2 * h1(aK.w * 23.0)) / (1.0 + vL * 0.35);
}`;
const GAS_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vC; in vec2 vQ; in float vL; out vec4 o;
void main() {
  float d = length(vec2(max(abs(vQ.x) - vL, 0.0), vQ.y));
  if (d > 1.0) discard;
  o = vec4(vC * exp(-d * d * 3.0) * (1.0 - d * d), 0.0);
}`;

const BODY_VS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uAt, uAxis; // centre and direction of stretch, in units of half the height
uniform float uRad, uPull, uPad, uAsp;
out vec2 vQ;
void main() {
  vec2 q = (vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0) * uPad;
  vec2 k = vec2(uPull, 1.0 / sqrt(uPull)), n = vec2(-uAxis.y, uAxis.x);
  vec2 p = uAt + (uAxis * q.x * k.x + n * q.y * k.y) * uRad;
  vQ = uAxis * q.x + n * q.y;
  gl_Position = vec4(p / vec2(uAsp, 1.0), 0.0, 1.0);
}`;
const BODY_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vQ; out vec4 o;
uniform int uKind;
uniform vec3 uGlow, uSun, uR, uU, uF; // uSun: direction of the hole's light
uniform float uTime, uSeed, uAlpha, uMelt, uSoftPx;
uniform vec2 uTail;
float h3(vec3 p) { p = fract(p * 0.1031 + uSeed); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.07 + 3.1; a *= 0.5; } return s; }
vec3 spin(vec3 n, float a) { float t = 0.35, c = cos(t), s = sin(t); n.xy = mat2(c, s, -s, c) * n.xy; c = cos(a); s = sin(a); n.xz = mat2(c, s, -s, c) * n.xz; return n; }
void main() {
  float d2 = dot(vQ, vQ), d = sqrt(d2);
  vec3 col = vec3(0.0); float al = 0.0;
  float disc = 1.0 - smoothstep(1.0 - uSoftPx, 1.0 + uSoftPx, d);
  float z = sqrt(max(1.0 - d2, 0.0));
  vec3 n = uR * vQ.x + uU * vQ.y - uF * z, m = spin(n, uTime * 0.25);
  vec3 L = vec3(1.0, 0.62, 0.34) * max(dot(n, uSun), 0.0) * 1.1 + vec3(0.02, 0.025, 0.04);
  if (uKind == 0 || uKind == 3) {
    // A star: convection cells, darker limb, corona.
    float g = fbm(m * 5.0 + uTime * 0.12), f = vn(m * 26.0 - uTime * 0.5);
    float spots = smoothstep(0.30, 0.42, fbm(m * 2.1 + 7.0));
    float cell2 = abs(fbm(m * 9.0 - uTime * 0.09) - 0.5) * 2.0;
    float s = (0.18 + 2.6 * g * g * g + 0.45 * f * g + 0.35 * cell2) * mix(0.30, 1.0, spots) * (0.35 + 0.65 * z);
    vec3 c = mix(uGlow * uGlow * uGlow, uGlow, clamp(s * 1.3, 0.0, 1.0));
    if (uKind == 3) { s = 2.2; c = uGlow; }
    col = c * s * (uKind == 3 ? 1.6 : 0.95) * disc; al = disc;
    float a = atan(vQ.y, vQ.x);
    float ray = 0.6 + 0.8 * vn(vec3(cos(a) * 3.0, sin(a) * 3.0, uTime * 0.25 + uSeed)) * vn(vec3(cos(a) * 9.0, sin(a) * 9.0, uTime * 0.4));
    float edge = max(d - 1.0, 0.0);
    col += mix(uGlow * uGlow, uGlow, exp(-edge * 4.0)) * (0.42 * exp(-edge * 7.0) * ray + 0.10 * exp(-edge * 2.2) * ray + 0.008 / (0.12 + edge * edge)) * (1.0 - disc) * smoothstep(3.0, 1.6, d) * (uKind == 3 ? 3.0 : 1.0);
    if (uKind == 3) { // beams sweeping round like a lighthouse
      float w = uTime * 7.0; vec2 ax = normalize(vec2(cos(w) * 0.55, 1.0));
      float u = dot(vQ, ax), v = abs(dot(vQ, vec2(-ax.y, ax.x)));
      col += uGlow * 1.3 * exp(-pow(v / (0.10 + 0.10 * abs(u)), 2.0)) * exp(-abs(u) * 0.33) * (0.5 + 0.5 * sin(w)) * smoothstep(9.0, 5.0, d);
    }
  } else if (uKind == 1) {
    // Oceans, land, ice, cloud, and air along the limb.
    float h = fbm(m * 2.3 + 11.0), land = smoothstep(0.50, 0.53, h);
    vec3 sea = mix(vec3(0.010, 0.045, 0.13), vec3(0.03, 0.14, 0.22), smoothstep(0.38, 0.5, h));
    vec3 soil = mix(vec3(0.10, 0.17, 0.05), vec3(0.33, 0.24, 0.13), smoothstep(0.53, 0.68, h + 0.1 * vn(m * 9.0)));
    vec3 c = mix(sea, soil, land);
    c = mix(c, vec3(0.75, 0.8, 0.85), smoothstep(0.80, 0.90, abs(m.y) + 0.1 * vn(m * 7.0)));
    float cl = smoothstep(0.50, 0.72, fbm(m * vec3(3.0, 5.5, 3.0) + vec3(uTime * 0.03, 4.0, 0.0)));
    c = mix(c, vec3(0.85), cl * 0.85);
    vec3 hv = normalize(uSun - uF);
    col = c * L * 2.1 + vec3(1.0, 0.7, 0.4) * pow(max(dot(n, hv), 0.0), 60.0) * (1.0 - land) * (1.0 - cl) * 0.9;
    float rim = pow(1.0 - z, 3.0);
    col += vec3(0.25, 0.5, 1.0) * rim * (0.08 + 0.9 * max(dot(n, uSun) + 0.25, 0.0));
    col *= disc; al = disc;
    col += vec3(0.25, 0.5, 1.0) * 0.35 * exp(-max(d - 1.0, 0.0) * 22.0) * (1.0 - disc) * max(dot(normalize(uR * vQ.x + uU * vQ.y), uSun) + 0.4, 0.0);
  } else if (uKind == 2) {
    // Banded clouds and a ring.
    float w = fbm(m * vec3(2.5, 7.0, 2.5) + vec3(uTime * 0.05, 0.0, 0.0));
    float b = m.y * 8.0 + (w - 0.5) * 2.2, k = 0.5 + 0.5 * sin(b * 1.9) * sin(b * 0.7 + 1.0);
    vec3 c = mix(vec3(0.46, 0.25, 0.13), vec3(0.86, 0.68, 0.47), k);
    c = mix(c, vec3(0.92, 0.85, 0.74), smoothstep(0.55, 0.75, w) * 0.6);
    col = c * L * 1.7 * (0.55 + 0.45 * z) * disc; al = disc;
    vec3 rn = normalize(vec3(-0.34, 0.86, 0.38)); rn = uR * rn.x + uU * rn.y - uF * rn.z;
    // Orthographic view: the ring point under this pixel.
    float t = -dot(uR * vQ.x + uU * vQ.y, rn) / dot(-uF, rn);
    vec3 rp = uR * vQ.x + uU * vQ.y - uF * t; float rr = length(rp);
    if (rr > 1.35 && rr < 2.35 && !(t < z && d < 1.0)) {
      float q = vn(vec3(rr * 26.0, 1.0, 1.0)) * 0.7 + vn(vec3(rr * 80.0, 2.0, 1.0)) * 0.3;
      float a = smoothstep(1.35, 1.42, rr) * smoothstep(2.35, 2.25, rr) * (0.2 + 0.8 * q) * (1.0 - 0.9 * smoothstep(0.03, 0.0, abs(rr - 1.95)));
      vec3 back = rp - uSun * dot(rp, uSun); // the planet's shadow
      float sh = dot(rp, uSun) < 0.0 ? smoothstep(0.92, 1.06, length(back)) : 1.0;
      vec3 c2 = vec3(1.0, 0.74, 0.5) * vec3(0.72, 0.6, 0.48) * (0.06 + 0.85 * sh);
      a *= 0.85 * (1.0 - smoothstep(0.35, 0.7, uMelt)); col = mix(col, c2, a); al = max(al, a);
    }
  } else {
    // A comet: a dark lump in a bright haze, tails blown away from the light.
    col = vec3(0.10, 0.10, 0.11) * L * 3.0 * disc; al = disc;
    float u = dot(vQ, uTail), v = dot(vQ, vec2(-uTail.y, uTail.x));
    col += uGlow * 0.55 / (0.5 + d2 * 0.9) * smoothstep(15.0, 6.0, d);
    float st = 0.6 + 0.7 * vn(vec3(v * 2.2 / (1.0 + u * 0.16), u * 0.3 - uTime * 2.0, 3.0));
    col += (u > 0.0 ? 1.0 : 0.0) * smoothstep(0.0, 1.5, u) * exp(-u * 0.17) * smoothstep(15.0, 9.0, d) *
      (uGlow * 0.55 * exp(-pow(v / (0.55 + u * 0.055), 2.0)) + vec3(1.0, 0.75, 0.5) * 0.18 * exp(-pow((v - u * u * 0.02) / (0.7 + u * 0.16), 2.0))) * st;
  }
  // Squeezed by tides or struck: the crust cracks and melts.
  if (uMelt > 0.0 && uKind != 0 && uKind != 3) {
    float c = abs(fbm(m * 4.0 + 2.0) - 0.5) * 2.0;
    float cr = smoothstep(0.02 + 0.55 * uMelt * uMelt, 0.0, c) + uMelt * uMelt * 0.35;
    col = mix(col, vec3(1.0, 0.30, 0.05) * (0.4 + 2.2 * uMelt) * cr + col * (1.0 - uMelt * 0.7), disc * min(1.0, uMelt * 2.0));
  }
  o = vec4(max(col, 0.0), al) * uAlpha;
}`;

// Screen-space light: the flash and shell of an impact.
const FLASH_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vQ; out vec4 o;
uniform float uCore, uShell, uShellA, uTime; uniform vec3 uGlow;
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + 1.0), f.x), f.y); }
void main() {
  float d = length(vQ); vec2 u = vQ / max(d, 1e-4); // noise on the circle, so nothing joins at a seam
  float fade = smoothstep(1.0, 0.45, d);
  float ray = 0.35 + 1.5 * n2(u * 4.0 + 40.0 + uTime * 0.05) * n2(u * 13.0 + 90.0 - uTime * 0.12) + 0.5 * pow(n2(u * 31.0 + uTime * 0.2), 3.0);
  vec3 c = mix(uGlow, vec3(1.0), 0.45) * uCore * (0.010 / (0.0012 + d * d) * (0.5 + 0.5 * ray) * 0.18);
  if (uShellA > 0.0) {
    // A shell of thrown-off gas: soft, thicker in places, brightest at its rim.
    float R = uShell * (0.90 + 0.20 * n2(u * 1.7 + 7.0)), s = d - R;
    vec2 g = vQ / (0.25 + uShell); g = mat2(0.8, 0.6, -0.6, 0.8) * g;
    float gas = n2(g * 7.0 + 3.0) * 0.5 + n2(g.yx * 15.0 + 9.0) * 0.28 + n2(g * 31.0 + 5.0) * 0.14 + n2(g.yx * 63.0) * 0.08;
    float w = 0.018 + 0.06 * uShell;
    c += uGlow * uShellA * (0.25 + 1.3 * gas * gas) * (s > 0.0 ? exp(-s * s / (w * w)) : exp(s * 5.5)) * (0.35 + 0.65 * n2(u * 1.3 + 21.0));
  }
  o = vec4(c * fade, 0.0);
}`;

// Small black holes bend the picture behind them; mergers ripple all of it.
const TRI_VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const WARP_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform vec2 uSize; uniform float uAsp;
uniform vec4 uHole[2];  // centre (half-heights), shadow radius, strength
uniform vec4 uWave;     // centre, radius of the front, strength
out vec4 o;
void main() {
  vec2 p = (gl_FragCoord.xy / uSize * 2.0 - 1.0) * vec2(uAsp, 1.0), q = p;
  float lit = 1.0; vec3 add = vec3(0.0);
  if (uWave.w > 0.0) {
    vec2 d = p - uWave.xy; float r = length(d), s = uWave.z - r;
    float a = 2.0 * atan(d.y, d.x);
    float w = s > 0.0 ? sin(s * 26.0 - a) * exp(-s * 2.2) * smoothstep(0.0, 0.08, s) : 0.0;
    q += d / max(r, 0.05) * w * uWave.w / (1.0 + r);
  }
  for (int i = 0; i < 2; i++) {
    vec4 h = uHole[i]; if (h.z <= 0.0) continue;
    vec2 d = q - h.xy; float r = max(length(d), 1e-4), e = h.z * 1.9;
    lit *= smoothstep(h.z * 0.98, h.z * 1.03 + 1.5 / uSize.y, r);
    add += vec3(1.0, 0.66, 0.36) * h.w * (exp(-pow((r - h.z * 1.07) / (h.z * 0.035 + 1.0 / uSize.y), 2.0)) * 0.5 + exp(-max(r - h.z, 0.0) / (h.z * 0.5)) * 0.05 * smoothstep(h.z, h.z * 1.06, r));
    q -= d / r * (e * e / r) * smoothstep(h.z * 14.0, h.z * 5.0, r);
  }
  o = vec4(texture(uSrc, (q / vec2(uAsp, 1.0)) * 0.5 + 0.5).rgb * lit + add, 1.0);
}`;

export function createFeed(gl, isMobile) {
  const link = (vs, fs, varyings) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('feed shader: ' + gl.getShaderInfoLog(s));
    }
    if (varyings) gl.transformFeedbackVaryings(p, varyings, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('feed link: ' + gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const { name } = gl.getActiveUniform(p, i);
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  };
  // Compiled the first time something is thrown in, so opening the page is no slower.
  let P = null;
  const programs = () => P || (P = {
    step: link(STEP_VS, NULL_FS, ['oP', 'oV']), gas: link(GAS_VS, GAS_FS), body: link(BODY_VS, BODY_FS),
    flash: link(BODY_VS, FLASH_FS), warp: link(TRI_VS, WARP_FS),
  });

  const MAX = isMobile ? 9000 : 26000;
  function makePool() {
    const st = [gl.createBuffer(), gl.createBuffer()], fixed = gl.createBuffer();
    for (const b of st) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, MAX * 32, gl.DYNAMIC_COPY); }
    gl.bindBuffer(gl.ARRAY_BUFFER, fixed); gl.bufferData(gl.ARRAY_BUFFER, MAX * 32, gl.DYNAMIC_DRAW);
    const vao = (b, div) => {
      const v = gl.createVertexArray(); gl.bindVertexArray(v);
      [[b, 0, 0], [b, 1, 16], [fixed, 2, 0], [fixed, 3, 16]].forEach(([buf, loc, off]) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 32, off); gl.vertexAttribDivisor(loc, div);
      });
      gl.bindVertexArray(null); return v;
    };
    const pool = { st, fixed, step: st.map((b) => vao(b, 0)), show: st.map((b) => vao(b, 1)), i: 0, n: 0, body: null, t: 0, life: 14 };
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return pool;
  }
  let pools = null, next = 0;
  // make(i) -> { x, v, st, o, rel, c }
  function fill(n, make, body, opt) {
    pools ||= [makePool(), makePool(), makePool()];
    const pool = pools[next]; next = (next + 1) % pools.length;
    n = Math.min(MAX, n);
    const a = new Float32Array(n * 8), b = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) {
      const q = make(i), x = q.x || [0, 0, 0], v = q.v || [0, 0, 0], o = q.o || [0, 0, 0], c = q.c;
      a.set([x[0], x[1], x[2], 0, v[0], v[1], v[2], q.st || 0], i * 8);
      b.set([o[0], o[1], o[2], q.rel ?? 0, c[0], c[1], c[2], Math.random()], i * 8);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, pool.st[0]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, a);
    gl.bindBuffer(gl.ARRAY_BUFFER, pool.fixed); gl.bufferSubData(gl.ARRAY_BUFFER, 0, b);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    Object.assign(pool, { i: 0, n, body, t: 0, life: 14, show: pool.show, size: 0.05, gain: 1, jet: 0, len: 0.5, visible: 0, well: null }, opt);
    return pool;
  }

  const S = { flare: 0, busy: 0, shake: 0, eaten: [], last: '' };
  let clash = null, wave = null, flashes = [], rate = 8, cam = null, time = 0;

  // Where the camera sees a point: same maths as in the shader above.
  function see(x) {
    const r0 = len(cam.pos), h = mul(cam.pos, -1 / r0), d = norm(add(x, cam.pos, -1));
    const c = Math.min(1, Math.max(-1, dot(d, h))), b = Math.acos(c), e = norm(add(d, h, -c));
    const behind = Math.max(dot(x, h), 0);
    let th = 0.5 * (b + Math.sqrt(b * b + (8 * behind) / (r0 * (r0 + behind))));
    th = 2 * Math.atan(cam.ab * Math.tan(Math.min(th, 3) / 2));
    const s = add(mul(h, Math.cos(th)), e, Math.sin(th)), z = dot(s, cam.f);
    return { x: dot(s, cam.right) / (z * cam.tanHalf), y: dot(s, cam.up) / (z * cam.tanHalf), z, D: len(add(x, cam.pos, -1)) };
  }
  // A point fw of the way to the hole's distance, at (x, y) in the frame (-1..1).
  const spot = (fw, x, y) => { const D = len(cam.pos) * fw, h = D * cam.tanHalf; return add(add(add(cam.pos, cam.f, D), cam.right, x * h * cam.aspect), cam.up, y * h); };

  // A course that starts at x, swings round the hole with the disk and ends in
  // it. h is the angular momentum per mass: under 2 it goes straight in.
  function course(x, h) {
    const r = len(x), rh = mul(x, 1 / r);
    let t = [x[2], 0, -x[0]]; t = norm(add(t, rh, -dot(t, rh))); // the way the disk turns
    const vt = h / r, vr = -Math.sqrt(Math.max(1 / r - vt * vt, 0.002));
    return add(mul(rh, vr), t, vt);
  }
  const pace = (r) => ((2 / 3) * r ** 1.5) / 4.6; // proper time per second: about five seconds down

  function launch(type, x, opt = {}) {
    const B = BODIES[type], D = len(add(x, cam.pos, -1)), R = B.size * D * (opt.scale || 1) * cam.big;
    rate = pace(len(x));
    const body = { type, B, x, v: course(x, opt.h ?? (B.kind === 5 ? 1.9 : B.compact ? 1.98 : 2.12)), R, age: 0, seed: Math.random(), melt: opt.melt || 0, min: 99, done: false };
    fill(type === 'hole' ? 0 : MAX, () => {
      const o = ballPoint(), q = Math.hypot(...o), t = rand(1.15, 0.8);
      return { x, o: mul(o, R), rel: Math.min(1, 0.25 + 0.75 * q * q * rand(1, 0.85)), c: mul(opt.gas || B.gas, t) };
    }, body, { size: 0.05 * Math.sqrt(R / 1.2) * (isMobile ? 1.5 : 1), gain: 0.20 * (isMobile ? 1.7 : 1) * (B.compact ? 1.5 : 1), jet: B.power > 0.9 ? 0.16 : 0.05, len: 0.9 });
    S.busy = Math.max(S.busy, 12.5);
  }

  // Letters, sampled from the page's own display face; emoji keep their colours.
  function letters(text) {
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const font = `400 120px Marcellus, "Palatino Linotype", serif`;
    g.font = font; const w = Math.ceil(g.measureText(text).width) + 40;
    c.width = Math.min(w, 4000); c.height = 190;
    g.font = font; g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 20, 98, c.width - 40);
    const d = g.getImageData(0, 0, c.width, c.height).data, ink = [];
    for (let i = 0; i < c.width * c.height; i++) if (d[i * 4 + 3] > 110) ink.push(i);
    return { ink, d, w: c.width, h: c.height };
  }

  S.word = (text) => {
    if (!cam) return;
    programs();
    const L = letters(text); if (!L.ink.length) return;
    const x = spot(0.36, 0, 0.42), D = len(add(x, cam.pos, -1)), half = D * cam.tanHalf;
    // Fit the width: long lines get smaller letters.
    const wide = Math.min(half * cam.aspect * 1.25, (half * 0.42 * L.w) / 120), k = wide / L.w;
    rate = pace(len(x)) * 0.9;
    const body = { type: 'word', x, v: course(x, 2.05), R: wide / 2, age: 0, seed: 0, melt: 0, min: 99, done: false };
    const c0 = [1.0, 0.80, 0.56];
    fill(MAX, () => {
      const i = L.ink[(Math.random() * L.ink.length) | 0], px = (i % L.w) + Math.random() - L.w / 2, py = L.h / 2 - ((i / L.w) | 0) - Math.random();
      const r = L.d[i * 4] / 255, gg = L.d[i * 4 + 1] / 255, b = L.d[i * 4 + 2] / 255, white = r > 0.97 && gg > 0.97 && b > 0.97;
      const o = add(add(mul(cam.right, px * k), cam.up, py * k), cam.f, rand(1, -1) * 2.5 * k);
      return { x, o, rel: rand(1), c: white ? mul(c0, rand(1.15, 0.8)) : [r * r, gg * gg, b * b] };
    }, body, { size: 1.5 * k * (isMobile ? 1.6 : 1), gain: 0.30 * (isMobile ? 1.8 : 1), jet: 0.06, len: 0.8, visible: 1, soft: 12.5 });
    S.last = text; S.eaten.push(text);
    S.busy = Math.max(S.busy, 12);
  };
  S.throwIn = (type) => {
    if (!cam) return;
    programs();
    launch(type, spot(0.40, 0.55, 0.45));
    S.eaten.push(BODIES[type].name);
  };
  S.collide = (a, b) => {
    if (!cam) return;
    programs();
    const A = BODIES[a], B = BODIES[b], x = spot(0.42, 0, 0.40), D = len(add(x, cam.pos, -1));
    const Ra = A.size * D * cam.big, Rb = B.size * D * cam.big, ma = Ra ** (A.compact ? 1 : 2) * (A.compact ? 30 : 1), mb = Rb ** (B.compact ? 1 : 2) * (B.compact ? 30 : 1);
    // Two compact bodies spiral together, faster and faster, as they lose
    // energy to gravitational waves: separation ∝ (time left)^¼.
    const spiral = A.compact && B.compact;
    clash = { a, b, A, B, Ra, Rb, x, D, t: 0, T: spiral ? 5.2 : 2.9, spiral, fa: Math.min(0.75, Math.max(0.25, mb / (ma + mb))), ph: rand(6.28), s0: D * Math.min(0.3, cam.tanHalf * cam.aspect * 0.62), seeds: [Math.random(), Math.random()], touch: spiral ? (Ra + Rb) * 0.75 : (Ra + Rb) * 0.86,
      e1: norm(add(cam.right, cam.f, 0.25)), e2: norm(add(cam.up, cam.f, spiral ? 1.3 : 0.5)) };
    S.eaten.push(A.name + ' + ' + B.name);
    S.busy = Math.max(S.busy, clash.T + 12);
  };

  function impact(c) {
    const { A, B, x, Ra, Rb, D } = c, power = Math.max(A.power, B.power), anyHole = A.kind === 5 || B.kind === 5, both = A.kind === 5 && B.kind === 5;
    const pa = c.pa, pb = c.pb, ax = norm(add(pb, pa, -1)), side = norm(cross(ax, cam.f)), R = Math.max(Ra, Rb);
    // What is left: compact pairs and holes leave a hole, the rest one molten body.
    const kept = anyHole || (A.compact && B.compact) ? 'hole' : A.compact ? c.a : B.compact ? c.b : Ra > Rb ? c.a : c.b;
    if (!both) {
      const kilo = A.compact && B.compact;
      const src = [[A, pa, Ra], [B, pb, Rb]].filter(([q]) => q.kind !== 5);
      const speed = 0.05 + 0.16 * power;
      fill(MAX, (i) => {
        const [q, p, r] = src[i % src.length], o = ballPoint(), dir = norm(add(o, ax, rand(0.5, -0.5)));
        // Most sprays out sideways from the contact, some swirls round what is left.
        const ring = Math.random() < 0.45, out = Math.pow(Math.random(), 1.6) * speed * (ring ? 0.5 : 1.7);
        let v = mul(dir, out); const ac = dot(v, ax); v = add(v, ax, -0.55 * ac);
        const rel = add(p, x, -1), pt = add(p, o, r);
        v = add(v, norm(cross(cam.f, add(pt, x, -1))), (ring ? 0.12 : 0.04) * (0.5 + power));
        if (kilo) v = mul(v, 1.8);
        const t = Math.random(), blue = kilo && t < 0.4;
        return { x: pt, v, st: 1, c: blue ? [0.45, 0.65, 1] : kilo ? [1, 0.3, 0.12] : mul([q.gas[0], q.gas[1] * rand(1, 0.6), q.gas[2] * rand(1, 0.4)], rand(1.3, 0.8)) };
      }, null, { size: 0.030 * Math.sqrt(R / 1.2 + 0.2) * (isMobile ? 1.5 : 1), gain: 0.55 * (isMobile ? 1.7 : 1), jet: 0.05, len: 0.7, life: 11, well: { m: 0.02 + 0.05 * R } });
      flashes.push({ x, t: 0, power, glow: kilo ? [0.55, 0.7, 1] : A.power > B.power ? A.glow : B.glow, size: D * (0.5 + 0.25 * power), solid: !A.compact && !B.compact });
    }
    if (c.spiral || both) { wave = { x, t: 0, amp: both ? 0.075 : 0.045 }; S.shake = 1; } else S.shake = 0.45 * power;
    launch(kept, x, { melt: kept === 'hole' ? 0 : 1, scale: kept === 'hole' ? 1.25 : 1.15, h: kept === 'hole' ? 1.9 : 2.05 });
    // Hang for a moment before falling.
    const body = pools[(next + pools.length - 1) % pools.length].body;
    body.hold = 1.4;
  }

  S.update = (dt, c, t) => {
    cam = c; time = t;
    S.busy = Math.max(0, S.busy - dt); S.shake = Math.max(0, S.shake - dt * 1.1);
    S.flare *= Math.exp(-dt * 0.55);
    S.active = false;
    if (clash) {
      S.active = true;
      const k = clash; k.t += dt;
      const f = Math.min(1, k.t / k.T);
      const s = k.touch + (k.s0 - k.touch) * (k.spiral ? Math.pow(1 - f, 0.25) : 1 - Math.pow(f, 2.2));
      k.ph += dt * (k.spiral ? 1.5 * Math.pow(k.s0 / Math.max(s, k.touch * 0.7), 1.5) : 0.35 + 0.8 * f);
      const u = add(mul(k.e1, Math.cos(k.ph)), k.e2, Math.sin(k.ph));
      k.pa = add(k.x, u, -s * k.fa); k.pb = add(k.x, u, s * (1 - k.fa));
      if (k.spiral && f > 0.3) S.shake = Math.max(S.shake, 0.25 * f * f);
      if (f >= 1) { clash = null; impact(k); }
    }
    for (const q of flashes) q.t += dt;
    flashes = flashes.filter((q) => q.t < 6);
    if (wave && (wave.t += dt) > 3.2) wave = null;
    for (const p of pools || []) {
      if (!p.n && !p.body) continue;
      p.t += dt;
      if (p.t > p.life + 3) { p.n = 0; p.body = null; continue; }
      S.active = true;
      const b = p.body;
      p.sim = dt * rate;
      if (!b) continue;
      b.age += dt;
      if (b.hold > 0) { b.hold -= dt; p.sim = 0; continue; }
      if (b.done) continue;
      // The body's own path, in small steps.
      const N = 12, h = p.sim / N;
      for (let i = 0; i < N; i++) {
        const acc = () => { const r2 = dot(b.x, b.x), L = cross(b.x, b.v); return mul(b.x, (-0.5 / (r2 * Math.sqrt(r2))) * (1 + (3 * dot(L, L)) / r2)); };
        b.v = add(b.v, acc(), h / 2); b.x = add(b.x, b.v, h); b.v = add(b.v, acc(), h / 2);
        if (dot(b.x, b.x) < 1.21) { b.done = true; break; }
      }
      const r = len(b.x); b.min = Math.min(b.min, r);
      const pw = b.B ? b.B.power : 0.35;
      if (b.min < 4 && !b.fed) { b.fed = 1; }
      if (b.fed && b.fed < 2) { S.flare = Math.min(1.6, S.flare + dt * 1.3 * pw); b.fed += dt; }
      if (b.done && b.type === 'hole') { wave = { x: [0, 0, 0], t: 0, amp: 0.06 }; S.shake = 1; S.flare = 1.3; }
    }
  };

  const camera = (u) => {
    gl.uniform3fv(u.uC, cam.pos); gl.uniform3fv(u.uR, cam.right); gl.uniform3fv(u.uU, cam.up); gl.uniform3fv(u.uF, cam.f);
    gl.uniform1f(u.uTan, cam.tanHalf); gl.uniform1f(u.uAsp, cam.aspect); gl.uniform1f(u.uAb, cam.ab);
  };
  let copy = null;
  const holes = [];
  function drawBody(type, B, x, R, o) {
    const s = see(x); if (s.z < 0.08) return;
    const D = s.D, rad = (R / (D * cam.tanHalf)) * cam.ab;
    if (B.kind === 5) { holes.push([s.x, s.y, rad * o.alpha, Math.min(1, o.alpha)]); return; }
    const u = P.body.u, hole = see([0, 0, 0]);
    let ax = [hole.x - s.x, hole.y - s.y]; const l = Math.hypot(...ax) || 1; ax = ax.map((v) => v / l);
    gl.uniform2f(u.uAt, s.x, s.y); gl.uniform2fv(u.uAxis, ax);
    gl.uniform1f(u.uRad, rad); gl.uniform1f(u.uPull, o.pull || 1); gl.uniform1f(u.uPad, [3, 1.5, 2.45, 9, 15][B.kind]);
    gl.uniform1f(u.uAsp, cam.aspect); gl.uniform1i(u.uKind, B.kind);
    gl.uniform3fv(u.uGlow, B.glow); gl.uniform3fv(u.uSun, norm(add(add(add(norm(mul(x, -1)), cam.f, -1.15), cam.right, hole.x < s.x ? -0.75 : 0.75), cam.up, 0.35)));
    gl.uniform3fv(u.uR, cam.right); gl.uniform3fv(u.uU, cam.up); gl.uniform3fv(u.uF, cam.f);
    gl.uniform1f(u.uTime, time); gl.uniform1f(u.uSeed, o.seed); gl.uniform1f(u.uAlpha, o.alpha); gl.uniform1f(u.uMelt, o.melt || 0);
    gl.uniform1f(u.uSoftPx, Math.min(0.2, 1.5 / Math.max(rad * cam.h * 0.5, 1))); gl.uniform2f(u.uTail, -ax[0], -ax[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // Draws into target (the HDR scene), before bloom.
  S.draw = (target, vao) => {
    if (!cam || (!S.active && !wave && !flashes.length && !cam.white)) return;
    programs(); cam.h = target.h; holes.length = 0;
    const live = (pools || []).filter((p) => p.n || p.body);
    // Step the particles.
    gl.useProgram(P.step.p); gl.enable(gl.RASTERIZER_DISCARD);
    let u = P.step.u;
    for (const p of live) {
      if (!p.n) continue;
      const b = p.body, r = b ? len(b.x) : 99, soft = p.soft || (b?.B ? b.B.soft : 0);
      p.pull = b ? Math.min(3.5, 1 + 1.6 * smooth(soft * 2, soft * 0.75, r)) : 1;
      gl.uniform1f(u.uDt, p.sim || 0); gl.uniform1f(u.uReal, cam.dt);
      gl.uniform1f(u.uSoft, b?.done ? 1e3 : b?.hold > 0 ? 0 : soft); gl.uniform1f(u.uStretch, p.pull); gl.uniform1f(u.uJet, p.jet);
      gl.uniform1f(u.uTorn, b && (b.done || b.min < soft * 0.34) && !(b.hold > 0) ? 1 : 0);
      gl.uniform3fv(u.uCen, b ? b.x : [0, 0, 0]); gl.uniform3fv(u.uCenV, b ? b.v : [0, 0, 0]);
      const w = p.well ? live.find((q) => q.body && !q.body.done && q !== p)?.body : null;
      gl.uniform4f(u.uWell, ...(w ? [...w.x, p.well.m] : [0, 0, 0, 0]));
      gl.bindVertexArray(p.step[p.i]);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, p.st[1 - p.i]);
      gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, p.n); gl.endTransformFeedback();
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      p.i = 1 - p.i;
    }
    gl.disable(gl.RASTERIZER_DISCARD);

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); gl.viewport(0, 0, target.w, target.h);
    gl.enable(gl.BLEND);
    // Whole bodies.
    gl.useProgram(P.body.p); gl.bindVertexArray(vao); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (clash?.pa) {
      const near = 1 - smooth(clash.touch, clash.touch * 1.9, len(add(clash.pa, clash.pb, -1))), a = smooth(0, 0.5, clash.t);
      const pair = [[clash.a, clash.A, clash.pa, clash.Ra, clash.seeds[0]], [clash.b, clash.B, clash.pb, clash.Rb, clash.seeds[1]]];
      pair.sort((p, q) => len(add(q[2], cam.pos, -1)) - len(add(p[2], cam.pos, -1)));
      for (const [t, B, x, R, seed] of pair) drawBody(t, B, x, R, { alpha: a, seed, melt: clash.A.compact || clash.B.compact ? near * 0.9 : near * 0.5 });
    }
    for (const p of live) {
      const b = p.body; if (!b || !b.B || (b.done && b.type !== 'hole')) continue;
      const r = Math.min(len(b.x), b.min), soft = b.B.soft;
      const a = b.type === 'hole' ? (b.done ? 0 : 1) : smooth(soft * 0.40, soft * 0.72, b.min);
      if (a > 0.01) drawBody(b.type, b.B, b.x, b.R * (b.type === 'hole' ? smooth(1.1, 2.2, r) * 0.999 + 0.001 : 1), { alpha: a * (b.melt || b.hold ? 1 : smooth(0, 0.6, b.age)), seed: b.seed, pull: p.pull || 1, melt: b.type === 'hole' ? 0 : Math.max(b.melt * Math.exp(-b.age * 0.2), 0.8 * smooth(soft * 1.7, soft * 0.8, r)) });
    }
    // Loose gas.
    gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(P.gas.p); u = P.gas.u; camera(u);
    gl.uniform1f(u.uH, target.h);
    for (const p of live) {
      if (!p.n) continue;
      gl.uniform1f(u.uGain, p.gain); gl.uniform1f(u.uShow, p.visible); gl.uniform1f(u.uLen, p.len); gl.uniform1f(u.uSize, p.size);
      gl.uniform1f(u.uLife, p.life); gl.uniform3fv(u.uJetC, cam.jet); gl.uniform1f(u.uIn, p.visible ? smooth(0, 0.7, p.t) : 1);
      gl.bindVertexArray(p.show[p.i]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.n);
    }
    if (flashes.length || cam.white) {
      gl.useProgram(P.flash.p); u = P.flash.u; gl.bindVertexArray(vao);
      // The white hole: light streaming out in every direction.
      if (cam.white) {
        const s = see([0, 0, 0]), D = len(cam.pos);
        if (s.z > 0.08) {
          gl.uniform2f(u.uAt, s.x, s.y); gl.uniform2f(u.uAxis, 1, 0); gl.uniform1f(u.uPull, 1); gl.uniform1f(u.uPad, 1); gl.uniform1f(u.uAsp, cam.aspect);
          gl.uniform1f(u.uRad, Math.max(2.2, (40 / (D * cam.tanHalf)) * cam.ab));
          gl.uniform1f(u.uCore, 1.5 * cam.white); gl.uniform1f(u.uShell, 0.2); gl.uniform1f(u.uShellA, 0); gl.uniform3f(u.uGlow, 1, 0.52, 0.2);
          gl.uniform1f(u.uTime, time);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
      for (const q of flashes) {
        const s = see(q.x); if (s.z < 0.08) continue;
        gl.uniform2f(u.uAt, s.x, s.y); gl.uniform2f(u.uAxis, 1, 0); gl.uniform1f(u.uPull, 1); gl.uniform1f(u.uPad, 1);
        gl.uniform1f(u.uRad, q.size / (s.D * cam.tanHalf)); gl.uniform1f(u.uAsp, cam.aspect);
        gl.uniform1f(u.uCore, q.power * 3.2 * (Math.exp(-q.t * 3.2) + 0.16 * Math.exp(-q.t * 0.9)) * smooth(0, 0.05, q.t));
        gl.uniform1f(u.uShell, 0.75 * (1 - Math.exp(-q.t * 1.1))); gl.uniform1f(u.uShellA, (q.solid ? 0.26 : 0.5) * q.power * Math.exp(-q.t * 1.5) * smooth(0, 0.12, q.t));
        gl.uniform3fv(u.uGlow, q.glow); gl.uniform1f(u.uTime, time);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    gl.disable(gl.BLEND); gl.bindVertexArray(vao);

    // Bend the finished picture round small holes, and ripple it.
    if (holes.length || wave) {
      if (!copy || copy.w !== target.w || copy.h !== target.h) {
        if (copy) { gl.deleteTexture(copy.tex); gl.deleteFramebuffer(copy.fb); }
        const tex = gl.createTexture(), fb = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, target.w, target.h);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT], [gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        copy = { tex, fb, w: target.w, h: target.h };
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.fb);
      gl.blitFramebuffer(0, 0, target.w, target.h, 0, 0, target.w, target.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.useProgram(P.warp.p); u = P.warp.u;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, copy.tex); gl.uniform1i(u.uSrc, 0);
      gl.uniform2f(u.uSize, target.w, target.h); gl.uniform1f(u.uAsp, cam.aspect);
      const H = new Float32Array(8); holes.slice(0, 2).forEach((h, i) => H.set(h, i * 4));
      gl.uniform4fv(u['uHole[0]'], H);
      if (wave) { const s = see(wave.x.some(Boolean) ? wave.x : [0.001, 0, 0]); gl.uniform4f(u.uWave, s.x, s.y, wave.t * 1.5, wave.amp * Math.exp(-wave.t * 0.9)); }
      else gl.uniform4f(u.uWave, 0, 0, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  };

  // The white hole throws everything back out.
  S.burst = () => {
    if (!cam) return;
    programs(); rate = 7; clash = null; wave = null; flashes = [];
    for (const p of pools || []) { p.n = 0; p.body = null; }
    fill(MAX, () => {
      const jet = Math.random() < 0.25, a = rand(6.2832), y = jet ? (Math.random() < 0.5 ? 1 : -1) : rand(0.5, -0.5) * rand(1), s = jet ? 0.12 * Math.random() : 1;
      const d = norm([Math.cos(a) * s, y, Math.sin(a) * s]);
      return { x: mul(d, 1.05), v: mul(d, 0.12 + 1.0 * Math.random() ** 1.5), st: 2, c: [1, 0.8, 0.6] };
    }, null, { size: 0.030 * (isMobile ? 1.5 : 1), gain: 1.5 * (isMobile ? 1.7 : 1), life: 9, len: 0.6 });
  };
  S.clear = () => { for (const p of pools || []) { p.n = 0; p.body = null; } clash = null; wave = null; flashes = []; S.busy = 0; S.flare = 0; };
  return S;
}
