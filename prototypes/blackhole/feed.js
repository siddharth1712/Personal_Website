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
//
// The particles are not drawn as dots. They are gathered into a small buffer
// that holds, for every point on screen, how much gas is there, how it glows
// and which part of the body it came from. A second pass shades that as gas you
// cannot see through, with its fine structure laid out in the body's own
// coordinates: as the flow stretches the body, it stretches the detail too.
import { createSettled } from './settle.js?v=9';
import { createBodies, BODY_VS, BODY_FS, ROCK_VS, ROCK_FS, plateSeeds, PLATES, TIDE_MAX } from './bodies.js?v=22';
import { createStreams, STREAM_VS, STREAM_FS } from './stream.js?v=52';
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const LAND = 13000; // how brightly what has landed shows
const mixN = (a, b, t) => a + (b - a) * t;
const rand = (a = 1, b = 0) => b + (a - b) * Math.random();
const ballPoint = () => { const z = rand(1, -1), a = rand(6.2832), s = Math.sqrt(1 - z * z), r = Math.cbrt(Math.random()); return [r * s * Math.cos(a), r * z, r * s * Math.sin(a)]; };

// What can be thrown in. size is relative to the view, not to scale. soft: how
// far out the tides win (Rₛ). gas: colour of the debris.
export const BODIES = {
  star: { name: 'Star', kind: 0, size: 0.082, soft: 17, gas: [1.0, 0.63, 0.25], glow: [1.0, 0.72, 0.40], power: 1, T: 5300, hot: 1, stream: { rt: 11, hot: 0.94, tau: 6 } },
  giant: { name: 'Red giant', kind: 6, size: 0.125, soft: 20, gas: [1.0, 0.36, 0.12], glow: [1.0, 0.40, 0.14], power: 1.2, T: 3350, hot: 0.8, stream: { rt: 14, hot: 0.72, tau: 5 } },
  planet: { name: 'Planet', kind: 1, size: 0.070, soft: 9, gas: [0.30, 0.225, 0.165], glow: [0.5, 0.7, 1], power: 0.45, rock: true, hot: 0.16, stream: { rt: 9, hot: 0.50, tau: 8, kind: 1 } },
  gasgiant: { name: 'Gas giant', kind: 2, size: 0.080, soft: 12, gas: [0.62, 0.46, 0.32], glow: [1, 0.8, 0.6], power: 0.6, hot: 0.05, stream: { rt: 10.5, hot: 0.06, tau: 5.5, kind: 2 } },
  comet: { name: 'Comet', kind: 4, size: 0.011, soft: 11, gas: [0.42, 0.52, 0.60], glow: [0.36, 0.62, 1], power: 0.25, rock: true, hot: 0, stream: { rt: 11, hot: 0.02, tau: 0.24, kind: 4 } },
  neutron: { name: 'Neutron star', kind: 3, size: 0.013, soft: 3.4, gas: [0.62, 0.78, 1.0], glow: [0.55, 0.74, 1], power: 1.6, compact: true, hot: 1.6 },
  hole: { name: 'Black hole', kind: 5, size: 0.030, soft: 0, gas: [1, 0.6, 0.3], glow: [1, 0.6, 0.3], power: 2, compact: true, hot: 1 },
};
const CORE = { ...BODIES.star, kind: 0, T: 9000, glow: [1.0, 0.86, 0.70] }; // what is inside a red giant
const REACH = { 0: 2.8, 6: 2.8, 1: 1.7, 2: 2.5, 3: 14, 4: 38 }; // how far a body's light reaches, in radii

const LENS = /* glsl */ `
uniform vec3 uC, uR, uU, uF;
uniform float uTan, uAsp, uAb;
// Direction in which the camera sees the point p. Light from behind the hole
// comes to us round both sides of it: second picks the fainter, inner image.
vec3 seenAs(vec3 p, float second) {
  float r0 = length(uC);
  vec3 h = -uC / r0, d = p - uC;
  d /= length(d);
  float c = dot(d, h); vec3 e = d - c * h; float s = length(e), b = atan(s, c); e /= max(s, 1e-5);
  // How much of its light's path is bent: all of it from far behind, half from
  // beside the hole, next to none from in front, with no step in between.
  float behind = 0.5 * (dot(p, h) + length(p));
  float q = sqrt(b * b + 8.0 * behind / (r0 * (r0 + behind))), th = 0.5 * (second > 0.5 ? q - b : b + q);
  // Nothing from behind can arrive from inside the shadow's edge.
  float rim = asin(min(2.6 * sqrt(max(1.0 - 1.0 / r0, 0.0)) / r0, 1.0)) * smoothstep(-1.0, 1.6, dot(p, h)); rim *= rim; th *= th; th = sqrt(sqrt(th * th + rim * rim));
  th = 2.0 * atan(uAb * tan(min(th, 3.0) * 0.5));
  return h * cos(th) + e * sin(th) * (second > 0.5 ? -1.0 : 1.0);
}
vec3 seen(vec3 p) { return seenAs(p, 0.0); }
vec3 image(vec3 p, float second) { // xy: normalised device coordinates, z: depth along the view
  vec3 s = seenAs(p, second); float z = dot(s, uF);
  return vec3(dot(s, uR) / (z * uTan * uAsp), dot(s, uU) / (z * uTan), z);
}
vec3 clip(vec3 p) { return image(p, 0.0); }
// How much gets past the disk, for something on its far side.
float veil(vec3 p) {
  if (uC.y * p.y >= 0.0) return 1.0;
  vec3 h = mix(uC, p, uC.y / (uC.y - p.y)); float r = length(h.xz);
  return 1.0 - 0.6 * smoothstep(2.9, 5.0, r) * smoothstep(14.0, 6.5, r) * smoothstep(0.1, 1.2, abs(p.y));
}`;
const HASH = /* glsl */ `
float h1(float n) { return fract(sin(n * 78.233) * 43758.5453); }`;

const STEP_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aP; // position, age (< 0: gone)
layout(location = 1) in vec4 aV; // velocity, state (0 held together, 1 loose, 2 thrown outward)
layout(location = 2) in vec4 aO; // place in the body, when it lets go (0..1)
layout(location = 3) in vec4 aK; // colour, random
uniform float uTorn, uDt, uReal, uSoft, uStretch;
uniform mat3 uRot; // the body's own turning
uniform int uRocks; // the first few are pieces of rock, not gas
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
    vec3 seat = uRot * aO.xyz; float al = dot(seat, h);
    // Tides: drawn out along the line to the hole, squeezed across it.
    vec3 o = h * al * uStretch + (seat - h * al) / sqrt(uStretch);
    x = uCen + o; v = uCenV;
    if (uTorn > 0.5 || rc - (gl_VertexID < uRocks ? abs(al) * 1.25 - al * 0.3 : al * 1.4) < uSoft * mix(0.36, 1.0, aO.w)) {
      st = 1.0; age = 0.0;
      // Let go: it keeps the body's speed, plus a little of its own heat.
      v += (vec3(h1(s * 3.0), h1(s * 5.0), h1(s * 7.0)) - 0.5) * (gl_VertexID < uRocks ? 0.030 : 0.022) * length(v);
      if (gl_VertexID < uRocks) v += seat / max(length(seat), 1e-3) * 0.012;
      v += h * al * 0.085 - (seat - h * al) * 0.012; // already being drawn out when it lets go
    }
  } else if (st < 1.5) {
    float dt = uDt / 6.0;
    for (int i = 0; i < 6; i++) {
      v += 0.5 * dt * acc(x, v); x += dt * v; v += 0.5 * dt * acc(x, v);
    }
    float r = length(x);
    // Gas that comes down on the disk runs into it (as in stream.js): it is
    // turned along it, dragged round with it, sinks, and is soon part of it.
    float rock = gl_VertexID < uRocks ? 1.0 : 0.0, low = exp(-x.y * x.y * 0.9) * smoothstep(16.0, 12.5, r) * smoothstep(1.2, 1.9, r) * smoothstep(0.1, 0.6, age);
    float kh = 1.0 - exp(-uDt * mix(0.42, 0.10, rock) * low * (1.0 + 2.5 * smoothstep(5.0, 2.0, r))), y2 = v.y * v.y; v.y -= (v.y + x.y * 0.10) * kh;
    v.xz *= sqrt(1.0 + 0.75 * max(y2 - v.y * v.y, 0.0) / max(dot(v.xz, v.xz), 1e-3));
    float k = mix(0.055, 0.012, rock) * (0.24 * smoothstep(1.5, 5.0, age) + 0.76 * low) * smoothstep(1.4, 3.0, r) * (0.5 + s) * smoothstep(26.0, 14.0, r);
    vec3 orb = vec3(x.z, 0.0, -x.x) / max(length(x.xz), 0.1) * sqrt(0.5 / max(r - 1.5, 0.5));
    orb -= x / r * 0.030; orb.y = -x.y * 0.05;
    v += (orb - v) * (1.0 - exp(-k * uDt));
    age += uDt * 0.24 * low * smoothstep(0.07, 0.015, abs(v.y)) * (1.0 - rock);
    if (r < 1.04) age = -1.0;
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
    beam = clamp(pow(1.0 / max(dop, 0.2), 2.2), 0.12, 5.0) * pow(clamp(1.0 - 1.0 / max(r, 1.0), 0.0, 1.0), 1.6);
    beam = mix(1.0, beam, 1.0 - held);
  }
  float life = aV.w > 1.5 ? exp(-aP.w * 0.75) : smoothstep(1.3, 3.4, r) * (1.0 - smoothstep(uLife * 0.55, uLife, aP.w));
  // A streak is longer than a dot but carries the same light.
  vC = c * uGain * b * thin * thin * beam * life * uIn * veil(x) * (0.55 + 1.5 * heat) * (0.4 + 1.2 * h1(aK.w * 23.0)) / (1.0 + vL * 0.35);
}`;
const GAS_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vC; in vec2 vQ; in float vL; out vec4 o;
void main() {
  float d = length(vec2(max(abs(vQ.x) - vL, 0.0), vQ.y));
  if (d > 1.0) discard;
  o = vec4(vC * exp(-d * d * 3.0) * (1.0 - d * d), 0.0);
}`;

// Gather the gas: amount, glow, and place in the body it came from.
const POUR_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aP; layout(location = 1) in vec4 aV; layout(location = 2) in vec4 aO; layout(location = 3) in vec4 aK;
uniform vec4 uCen; // the body, while it leads: gas is drawn out along the line through it
uniform float uH, uLen, uSize, uLife, uMass, uR0, uHot, uKey, uIn, uShow;
out vec2 vQ; out float vL; flat out vec4 vA, vB;
${LENS}
${HASH}
void main() {
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = q; vL = 0.0; vA = vB = vec4(0.0);
  if (aP.w < 0.0 || (aV.w < 0.5 && uShow <= 0.0)) return;
  if (aV.w > 1.5) return; float held = aV.w < 0.5 ? 1.0 : 0.0;
  vec3 x = aP.xyz, n = uC - x; float D = length(n), r = length(x), age = aP.w; n /= D;
  if (D < 0.5 || r < 1.03) return;
  vec3 cd = x - uCen.xyz; float cl = length(cd);
  vec3 ch = uCen.xyz / max(length(uCen.xyz), 0.1); float ca = dot(cd, ch);
  // A stream lies along the path its gas follows.
  vec3 run = mix(aV.xyz, aV.xyz / max(length(aV.xyz), 1e-3) * (abs(ca) * 0.16 + uSize * 0.5), uCen.w);
  vec3 a = clip(x), e = clip(x - run * uLen * (1.0 - held));
  if (a.z < 0.06 || e.z < 0.06) return;
  vec2 pa = a.xy * vec2(uAsp, 1.0), t = pa - e.xy * vec2(uAsp, 1.0); float L = length(t); t = L > 1e-6 ? t / L : vec2(1.0, 0.0); L = min(L, 0.22);
  // Gas set free spreads out.
  float ws = uSize * (0.75 + 0.6 * h1(aK.w * 19.0)) * (1.0 + 0.10 * min(age, 6.0)) * smoothstep(0.9, 2.4, r);
  float w0 = ws / (D * uTan) * uAb, m = 2.4 / uH, w = clamp(w0, m, 0.12);
  vec2 p = pa - t * L * 0.5 + t * q.x * (L * 0.5 + w) + vec2(-t.y, t.x) * q.y * w;
  gl_Position = vec4(p / vec2(uAsp, 1.0), 0.0, 1.0);
  vQ = vec2(q.x * (L * 0.5 + w) / w, q.y); vL = L * 0.5 / w;
  // Mass over the area it covers, so a splat's gas thins as it spreads.
  float ww = w * D * uTan / uAb, life = 1.0 - smoothstep(uLife * 0.5, uLife, age);
  float mass = uMass * uR0 * uR0 / (ww * ww * (1.0 + vL * 1.15)) * life * mix(smoothstep(0.0, 0.30, age), 1.0, held) * uIn;
  // Heat: what it started with, cooling as it spreads, then the disk's.
  float near = smoothstep(12.0, 2.8, r), own = uHot * exp(-age * 0.20) * (1.0 - 0.85 * near);
  vec3 v = aV.xyz; float dop = sqrt(1.0 + dot(v, v)) - dot(v, n), red = clamp(1.0 - 1.0 / r, 0.0, 1.0);
  float beam = clamp(pow(1.0 / max(dop, 0.25), 1.6), 0.25, 3.2) * pow(red, 1.7);
  vec3 dk = mix(vec3(0.95, 0.27, 0.05), vec3(1.0, 0.62, 0.30), smoothstep(0.45, 1.0, near)) * (0.10 + 1.0 * near * near) * near;
  vec3 self = aK.rgb * mix(vec3(1.0), vec3(1.0, 0.55, 0.28), smoothstep(0.0, 5.0, age) * step(0.3, uHot)) * own * (0.95 + 0.75 * exp(-age * 0.7));
  vec3 lit = aK.rgb * vec3(1.0, 0.72, 0.48) * uKey * mix(0.20, 0.34, step(0.03, uHot) * step(uHot, 0.1)) * (1.0 + 2.6 * near) * (1.0 - 0.7 * min(uHot, 1.0)); // cold gas and dust only reflect
  dk *= mix(0.30, 1.0, smoothstep(0.0, 0.3, uHot)); // dust takes longer to heat than gas
  vec3 c = (self + dk) * beam + lit * (1.0 - near * 0.8) * pow(red, 1.2);
  mass *= veil(x) * smoothstep(1.1, 3.1, r); // inside the last orbit gas falls fast, and thins out
  vA = vec4(c * mass, mass); vec3 b = aO.xyz / uR0; vB = vec4(b, dot(b, b)) * mass;
}`;
const POUR_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vQ; in float vL; flat in vec4 vA, vB;
layout(location = 0) out vec4 oA; layout(location = 1) out vec4 oB;
void main() {
  float x = max(abs(vQ.x) - vL, 0.0), d2 = x * x + vQ.y * vQ.y; if (d2 > 1.0) discard;
  float k = (1.0 - d2); k *= k;
  oA = vA * k; oB = vB * k;
}`;
const SHADE_FS = /* glsl */ `#version 300 es
precision highp float; precision highp sampler3D;
uniform sampler2D uG0, uG1; uniform sampler3D uN;
uniform vec2 uSize, uHoleAt; uniform float uAsp, uTime, uHoleR, uGrain;
out vec4 o;
// A smooth curve through the small buffer's texels, so its grid never shows.
vec4 soft(sampler2D t, vec2 uv) {
  vec2 s = vec2(textureSize(t, 0)), p = uv * s - 0.5, i = floor(p), f = p - i;
  vec2 w0 = f * (f * (3.0 - f) - 3.0) + 1.0, w1 = f * f * (3.0 * f - 6.0) + 4.0, w3 = f * f * f, w2 = 6.0 - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3, x0 = (i - 0.5 + w1 / a) / s, x1 = (i + 1.5 + w3 / b) / s;
  return ((texture(t, x0) * a.x + texture(t, vec2(x1.x, x0.y)) * b.x) * a.y + (texture(t, vec2(x0.x, x1.y)) * a.x + texture(t, x1) * b.x) * b.y) / 36.0;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize; vec4 g = soft(uG0, uv);
  if (g.a < 0.004) discard;
  vec4 b = soft(uG1, uv); vec3 c = g.rgb / g.a, at = b.xyz / g.a; float m2 = b.w / g.a;
  // Does this pixel hold gas from one part of the body, or from all over?
  float one = clamp(dot(at, at) / max(m2, 1e-3) * 1.25 - 0.2, 0.0, 1.0);
  vec2 s = (uv * 2.0 - 1.0 - uHoleAt) * vec2(uAsp, 1.0); float R = length(s);
  vec3 P = at * 0.62 + vec3(0.0, uTime * 0.006, 0.0), Q = vec3(s * vec2(0.8, 2.2), uTime * 0.03);
  vec3 W = texture(uN, P * 0.7 + 0.3).rag - 0.5; P += W * 0.16;
  float n1 = texture(uN, P).r * 0.50 + texture(uN, P * 2.3 + 0.2).a * 0.28 + texture(uN, P * 5.3 + 0.5).r * 0.22;
  float n2 = mix(0.5, texture(uN, Q).r * 0.6 + texture(uN, Q * 2.7).a * 0.4, 0.6);
  // Where the coordinates jump from pixel to pixel there is no one flow to follow.
  one *= smoothstep(0.075, 0.018, length(fwidth(at)));
  float n = mix(n2, n1, one), th = 1.0 - abs(2.0 * texture(uN, P * 1.6 + 0.7).a - 1.0); // threads
  th = mix(0.5, th * th, one);
  float gr = uGrain * mix(0.35, 1.0, smoothstep(0.08, 1.2, g.a)); // thin gas is smooth
  float dens = g.a * exp2((n - 0.5) * 5.2 * gr + (th - 0.4) * 1.3 * gr);
  dens = max(dens - 0.10 * smoothstep(1.2, 0.0, g.a) * (1.0 - n), 0.0); // frayed at the edges
  // The hole's side of a thick cloud is lit; the far side lies in its shade.
  vec2 to = -s / max(R, 1e-3) / vec2(uAsp, 1.0) * 0.5; float ahead = texture(uG0, uv + to * 0.018).a + texture(uG0, uv + to * 0.045).a;
  float shade = mix(0.42, 1.35, exp(-ahead * 0.16)), a = 1.0 - exp(-dens * 0.95);
  // Thick gas shows its surface, thin gas shows all of its light.
  float core = smoothstep(0.4, 5.0, g.a); // hot where it is thick, dull red where it thins out
  vec3 col = mix(c * c * vec3(1.0, 0.75, 0.6), c, 0.35 + 0.65 * core) * a * mix(1.0, shade, 0.6) * (0.30 + 1.10 * n + 0.75 * th * th);
  col *= 0.75 + 1.1 * core * dot(c, vec3(0.33));
  o = vec4(max(col, 0.0), a * 0.94);
}`;

// A plain square, for light drawn round a point.
const SPOT_VS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uAt; uniform float uRad, uAsp; out vec2 vQ;
void main() { vQ = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0; gl_Position = vec4((uAt + vQ * uRad) / vec2(uAsp, 1.0), 0.0, 1.0); }`;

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
  float ray = 0.7 + 0.8 * n2(u * 4.0 + 40.0 + uTime * 0.05) * n2(u * 13.0 + 90.0 - uTime * 0.12) + 0.5 * pow(n2(u * 31.0 + uTime * 0.2), 3.0);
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
  float lit = 1.0; vec3 add = vec3(0.0); vec3 over = vec3(0.0); float cover = 0.0;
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
    // The thin ring of light that has circled it, and its own small disk. Light
    // bends on its way to us: to first order a ray that passes at b crosses
    // the disk at 1/r = sin a / b + (1 - cos a)^2 / 2b^2, a being the angle there.
    add += vec3(1.0, 0.62, 0.32) * h.w * 0.30 * exp(-pow((r - h.z * 1.03) / (h.z * 0.022 + 1.2 / uSize.y), 2.0));
    float b = r / h.z * 2.6; vec2 e2 = d / r; const vec3 N = vec3(0.30, 0.93, 0.21);
    float a = atan(N.z, -dot(e2, N.xy)), ca = 1.0 - cos(a), rd = 1.0 / max(sin(a) / b + ca * ca / (2.0 * b * b), 1e-3);
    if (rd > 2.4 && rd < 9.0 && (b > 2.6 || a < 1.5708)) {
      vec2 ma = normalize(vec2(N.y, -N.x)); float sd = dot(e2, ma) * min(1.0, r / h.z), dop = pow(1.0 / (1.0 + 0.42 * sd), 3.0);
      float bands = 0.70 + 0.20 * sin(rd * 5.0 + sin(rd * 2.3) * 2.0 + sd) + 0.10 * sin(rd * 13.0), f = smoothstep(2.5, 3.4, rd) * pow(smoothstep(8.5, 3.2, rd), 1.7);
      over = mix(vec3(0.95, 0.27, 0.05), vec3(1.0, 0.66, 0.34), smoothstep(5.0, 2.8, rd)) * 0.42 * f * bands * dop * h.w; cover = f * 0.8 * h.w;
    }
    q -= d / r * (e * e / r) * smoothstep(h.z * 14.0, h.z * 5.0, r);
  }
  o = vec4((texture(uSrc, (q / vec2(uAsp, 1.0)) * 0.5 + 0.5).rgb * lit + add) * (1.0 - cover) + over, 1.0);
}`;

export function createFeed(gl, isMobile) {
  // Compiling is slow, and asking how it went waits for it. So a program is
  // started, left to the browser's own threads, and only picked up once done
  // (or when it is needed).
  const par = gl.getExtension('KHR_parallel_shader_compile');
  const start = (vs, fs, varyings) => {
    const p = gl.createProgram(), sh = [];
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); sh.push(s);
    }
    if (varyings) gl.transformFeedbackVaryings(p, varyings, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    return { p, sh };
  };
  const done = (h) => !par || gl.getProgramParameter(h.p, par.COMPLETION_STATUS_KHR);
  const finish = ({ p, sh }) => {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('feed shader: ' + (sh.map((s) => gl.getShaderInfoLog(s)).join('') || gl.getProgramInfoLog(p)));
    for (const s of sh) gl.deleteShader(s);
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const { name } = gl.getActiveUniform(p, i);
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  };
  // Compiled the first time something is thrown in, or while the page is idle.
  const SRC = {
    step: [STEP_VS, NULL_FS, ['oP', 'oV']], gas: [GAS_VS, GAS_FS], body: [BODY_VS, BODY_FS], rock: [ROCK_VS(LENS, HASH), ROCK_FS],
    pour: [POUR_VS, POUR_FS], shade: [TRI_VS, SHADE_FS], flash: [SPOT_VS, FLASH_FS], stream: [STREAM_VS(LENS), STREAM_FS], warp: [TRI_VS, WARP_FS],
  };
  const P = {}, order = Object.keys(SRC), bodies = createBodies(gl, isMobile, { start, done, finish }), streams = createStreams(gl, isMobile);
  const H = {};
  const programs = () => { for (const k of order) H[k] ||= start(...SRC[k]); for (const k of order) P[k] ||= finish(H[k]); bodies.noise(); };

  const MAX = isMobile ? 9000 : 26000;   // loose gas, at most (typed words use all of it)
  const GAS = isMobile ? 4200 : 11000;   // for a body
  const ROCKS = isMobile ? 480 : 1500;    // pieces of rock: the first slots of a pool
  const SPARKS = isMobile ? 900 : 2600;  // of the gas, how many also show as bright threads
  function makePool() {
    const st = [gl.createBuffer(), gl.createBuffer()], fixed = gl.createBuffer(), N = MAX + ROCKS;
    for (const b of st) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, N * 32, gl.DYNAMIC_COPY); }
    gl.bindBuffer(gl.ARRAY_BUFFER, fixed); gl.bufferData(gl.ARRAY_BUFFER, N * 32, gl.DYNAMIC_DRAW);
    const vao = (b, div, from = 0) => {
      const v = gl.createVertexArray(); gl.bindVertexArray(v);
      [[b, 0, 0], [b, 1, 16], [fixed, 2, 0], [fixed, 3, 16]].forEach(([buf, loc, off]) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 32, off + from * 32); gl.vertexAttribDivisor(loc, div);
      });
      gl.bindVertexArray(null); return v;
    };
    const pool = { st, fixed, step: st.map((b) => vao(b, 0)), show: st.map((b) => vao(b, 1, ROCKS)), rock: st.map((b) => vao(b, 1)), i: 0, n: 0, body: null, t: 0, life: 14 };
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return pool;
  }
  let pools = null, next = 0;
  const empty = (p) => { p.n = 0; p.body = null; if (p.stream) { streams.drop(p.stream); p.stream = null; } };
  // make(i) -> { x, v, st, o, rel, c }. rocks: the same, with a radius R and heat.
  function fill(n, make, body, opt, rocks = []) {
    pools ||= [makePool(), makePool(), makePool()];
    const pool = pools[next]; next = (next + 1) % pools.length; empty(pool);
    n = Math.min(MAX, n);
    const N = n + ROCKS, a = new Float32Array(N * 8), b = new Float32Array(N * 8), O = [0, 0, 0];
    for (let i = 0; i < N; i++) {
      const rock = i < ROCKS, q = rock ? rocks[i] : make(i - ROCKS);
      if (!q) { a[i * 8 + 3] = -1; continue; }
      const x = q.x || O, v = q.v || O, o = q.o || O, c = rock ? [q.R, q.heat ?? 0.6, 0] : q.c;
      a.set([x[0], x[1], x[2], 0, v[0], v[1], v[2], q.st || 0], i * 8);
      b.set([o[0], o[1], o[2], q.rel ?? 0, c[0], c[1], c[2], Math.random()], i * 8);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, pool.st[0]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, a);
    gl.bindBuffer(gl.ARRAY_BUFFER, pool.fixed); gl.bufferSubData(gl.ARRAY_BUFFER, 0, b);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    Object.assign(pool, { i: 0, n, rocks: Math.min(ROCKS, rocks.length), body, t: 0, life: 16, size: 0.05, gain: 1, len: 0.5, visible: 0, well: null, soft: 0,
      pour: 0, R: 1, hot: 0, key: 1, mass: 1, sparks: n, sparkSize: 0, torn: undefined, gone: 0, tide: 0, pull: 1 }, opt);
    return pool;
  }

  const S = { flare: 0, busy: 0, shake: 0, eaten: [], last: '' };
  let clash = null, wave = null, flashes = [], rate = 8, cam = null, time = 0;

  // The angle at which the hole's shadow ends.
  const edge = () => { const r0 = len(cam.pos); return Math.asin(Math.min(1, (2.6 * Math.sqrt(Math.max(1 - 1 / r0, 0))) / r0)); };
  // Where the camera sees a point: same maths as in the shader above.
  function see(x) {
    const r0 = len(cam.pos), h = mul(cam.pos, -1 / r0), d = norm(add(x, cam.pos, -1));
    const c = Math.min(1, Math.max(-1, dot(d, h))), b = Math.acos(c), e = norm(add(d, h, -c));
    const behind = 0.5 * (dot(x, h) + len(x));
    let th = 0.5 * (b + Math.sqrt(b * b + (8 * behind) / (r0 * (r0 + behind))));
    th = (th ** 4 + (edge() * smooth(-1, 1.6, dot(x, h))) ** 4) ** 0.25;
    th = 2 * Math.atan(cam.ab * Math.tan(Math.min(th, 3) / 2));
    const s = add(mul(h, Math.cos(th)), e, Math.sin(th)), z = dot(s, cam.f);
    return { x: dot(s, cam.right) / (z * cam.tanHalf), y: dot(s, cam.up) / (z * cam.tanHalf), z, D: len(add(x, cam.pos, -1)) };
  }
  // Close in, the camera steps back to watch and faces the hole (see main.js).
  // Things are placed by where it will be then, not by where it is now.
  const stand = () => mul(cam.pos, Math.max(1, 30 / len(cam.pos)));
  const facing = () => { const f = norm(mul(cam.pos, -1)), right = norm(cross(f, [0, 1, 0])); return { f, right, up: cross(right, f) }; };
  // A point fw of the way to the hole's distance; x, y: from the hole, in half-frames.
  const spot = (fw, x, y) => { const v = facing(), at = stand(), D = len(at); fw = Math.min(fw, 1 - 12 / D); const h = D * fw * cam.far; return add(add(mul(at, 1 - fw), v.right, x * h * cam.aspect), v.up, y * h); };

  // A course for whatever is thrown in: it falls from far away,
  // swings round close in, and the plane it does so in is turned towards us as
  // far as its start allows, so the stream it leaves can be seen going round.
  // h: angular momentum per mass; under 2 it goes straight in.
  function swing(x, h, flat = 1.25) {
    const r = len(x), rh = mul(x, 1 / r); let n = norm(add(mul(cam.pos, 1 / len(cam.pos)), [0, 1, 0], flat)); // with the disk's turning, and not far out of its plane
    n = norm(add(n, rh, -dot(n, rh)));
    const vt = h / r;
    return add(mul(rh, -Math.sqrt(Math.max(1 / r - vt * vt * (1 - 1 / r) - 0.020, 0.002))), cross(n, rh), vt);
  }
  // Proper time per second. Near the hole everything happens a thousand times
  // faster than far out, so the clock slows as the body closes in: the long
  // approach, the shredding and the last orbits each get time to be seen.
  const pace = (r) => Math.min(34, Math.max(3.4, 0.60 * r ** 1.15));
  const sweep = (r) => Math.min(24, 6 + 0.155 * r ** 1.5); // for a stream: fast enough to see it whip round

  // A body turns: from its own frame to the world's (the inverse of spin() in
  // the shader), as the columns of a matrix.
  const LEAN = 0.38;
  function unspin(v, a) {
    const c = Math.cos(a), s = Math.sin(a), k = Math.cos(LEAN), n = Math.sin(LEAN), x = c * v[0] + s * v[2], z = -s * v[0] + c * v[2];
    return [k * x + n * v[1], -n * x + k * v[1], z];
  }
  const turning = (a) => [...unspin([1, 0, 0], a), ...unspin([0, 1, 0], a), ...unspin([0, 0, 1], a)];
  const SPIN = { 0: 0.10, 6: 0.035, 1: 0.13, 2: 0.17, 3: 0, 4: 0.35, 5: 0 };

  // Colour of the gas at a place in the body: a gas giant's is laid out in
  // bands, a planet is dust above and molten rock below.
  function gasOf(B, o) {
    const q = Math.hypot(...o), t = rand(1.12, 0.86);
    if (B.kind === 2) { const b = 0.5 + 0.5 * Math.sin(o[1] * 14.7 + 0.4); return mul([0.40 + 0.40 * b, 0.21 + 0.47 * b, 0.11 + 0.44 * b], t); }
    if (B.kind === 1 && q < 0.80 && Math.random() < 0.30) return mul([2.7, 0.75, 0.13], t * (1.2 - 0.5 * q));
    if (B.kind === 0 || B.kind === 6) return [B.gas[0] * t, B.gas[1] * t * rand(1.08, 0.86), B.gas[2] * t * rand(1.15, 0.7)];
    return mul(B.gas, t);
  }
  // The pieces of a rocky body: its plates, and the rubble between them.
  function piecesOf(B, R, rel) {
    if (!B.rock) return [];
    const out = [];
    if (B.kind === 1) plateSeeds.forEach((d, i) => out.push({ o: mul(d, R * 0.93), rel: rel[i], R: R * (0.022 + 0.110 * Math.random() ** 3.4), heat: rand(1.0, 0.35) }));
    const n = B.kind === 1 ? ROCKS : ROCKS >> 3;
    while (out.length < n) {
      const i = (Math.random() * PLATES) | 0, deep = Math.random() < 0.35, d = norm(add(plateSeeds[i], ballPoint(), 0.22)), t = Math.random();
      out.push({ o: mul(d, R * (deep ? rand(0.85, 0.3) : rand(0.99, 0.88))), rel: Math.min(1, Math.max(0, deep ? rand(0.35) : rel[i] + rand(0.04, -0.06))),
        R: R * (B.kind === 1 ? 0.0045 + 0.060 * t ** 7 : 0.05 + 0.25 * t ** 3), heat: Math.random() < (deep ? 0.6 : 0.2) ? rand(1.2, 0.7) : rand(0.4) * (B.kind === 1 ? 1 : 0) });
    }
    return out;
  }

  function launch(type, x, opt = {}) {
    const B = BODIES[type], D = len(add(x, stand(), -1)), R = B.size * D * (opt.scale || 1) * cam.big;
    // Made now: making one halfway through a frame would spoil that frame.
    if (type !== 'hole') bodies.surface(type);
    if (type === 'giant') bodies.surface('star'); // its core
    const rel = plateSeeds.map(() => 0.18 + 0.80 * Math.random());
    const body = { type, B, x, v: swing(x, B.compact ? 1.93 : 2.34), quick: !B.stream, R, age: 0, seed: Math.random(), melt: opt.melt || 0, min: 99, done: false, spin: rand(6.28), rel, gone: new Float32Array(PLATES * 4) };
    const n = 0;
    const pool = fill(n, () => {
      const o = ballPoint(), q = Math.hypot(...o);
      return { x, o: mul(o, R), rel: Math.min(1, 0.12 + 0.80 * q ** 3 * rand(1, 0.8) + rand(0.08)), c: opt.gas || gasOf(B, o) };
    }, body, { size: R * (isMobile ? 0.34 : 0.29) * (B.kind === 4 ? 3.2 : 1), gain: 0.040 * (isMobile ? 1.7 : 1) * (B.compact ? 1.5 : 1) * (B.hot > 0.3 ? 1 : 0.35), len: 1.0, soft: B.kind === 4 ? 0.01 : B.soft,
      pour: 1, R: R * (B.kind === 4 ? 3 : 1), hot: B.hot, mass: (B.kind === 1 ? 20 : B.kind === 4 ? 4 : 13) / Math.max(n, 1), sparks: B.kind === 1 || B.kind === 4 ? SPARKS >> 2 : SPARKS, sparkSize: 0.013 * Math.sqrt(R / 1.2) * (isMobile ? 1.5 : 1) }, B.kind === 1 ? piecesOf(B, R, rel) : []);
    if (B.stream) body.str = pool.stream = streams.make(R, { ...B.stream, rt: Math.min(B.stream.rt, 0.72 * len(x)) });
    S.busy = Math.max(S.busy, 18); return pool;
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
    const big = cam.aspect > 0.9, x = big ? spot(0.66, 0.42, 0.24) : spot(0.72, 0.08, -0.66), D = len(add(x, stand(), -1)), half = D * cam.far;
    // Fit the width: long lines get smaller letters.
    const wide = Math.min(half * cam.aspect * (big ? 0.85 : 1.25), (half * 0.30 * L.w) / 120), k = wide / L.w;
    const view = facing(), body = { type: 'word', x, v: swing(x, 2.36, 0.9), quick: true, R: wide / 2, age: 0, seed: 0, melt: 0, min: 99, done: false };
    const c0 = [1.0, 0.80, 0.56];
    fill(MAX, () => {
      const i = L.ink[(Math.random() * L.ink.length) | 0], px = (i % L.w) + Math.random() - L.w / 2, py = L.h / 2 - ((i / L.w) | 0) - Math.random();
      const r = L.d[i * 4] / 255, gg = L.d[i * 4 + 1] / 255, b = L.d[i * 4 + 2] / 255, white = r > 0.97 && gg > 0.97 && b > 0.97;
      const o = add(add(mul(view.right, px * k), view.up, py * k), view.f, rand(1, -1) * 2.5 * k);
      return { x, o, rel: rand(1, 0.38), c: white ? mul(c0, rand(1.15, 0.8)) : [r * r, gg * gg, b * b] };
    }, body, { sparkSize: 1.5 * k * (isMobile ? 1.6 : 1), gain: 0.13 * (isMobile ? 1.8 : 1), len: 0.8, visible: 1, soft: 12.5,
      pour: 1, size: 4.2 * k, R: 40 * k, hot: 0.9, mass: (3 * 2.8 * L.ink.length) / (Math.min(MAX, GAS * 1.4) * 1600) });
    body.trace = Array.from({ length: TRACE }, () => {
      const i = L.ink[(Math.random() * L.ink.length) | 0], q = rand(1, 0.38);
      return { o: add(mul(view.right, ((i % L.w) - L.w / 2) * k), view.up, (L.h / 2 - ((i / L.w) | 0)) * k), rel: q, x: null, v: null, age: 0, in: 0 };
    });
    S.last = text; S.eaten.push(text);
    S.busy = Math.max(S.busy, 15);
  };
  S.throwIn = (type) => {
    if (!cam) return;
    programs();
    const wide = cam.aspect > 0.9; // on a tall screen the room is below
    launch(type, wide ? spot(0.72, 0.62, 0.20) : spot(0.78, 0.42, -0.71), { scale: 0.60 });
    S.eaten.push(BODIES[type].name);
  };
  S.collide = (a, b) => {
    if (!cam) return;
    programs();
    const A = BODIES[a], B = BODIES[b], wide = cam.aspect > 0.9, x = wide ? spot(0.74, 0.48, 0.25) : spot(0.76, 0.30, -0.66), D = len(add(x, stand(), -1)), k = 0.80 * D * cam.big;
    const Ra = A.size * k, Rb = B.size * k, ma = Ra ** (A.compact ? 1 : 2) * (A.compact ? 30 : 1), mb = Rb ** (B.compact ? 1 : 2) * (B.compact ? 30 : 1);
    // Two compact bodies spiral together, faster and faster, as they lose
    // energy to gravitational waves: separation ∝ (time left)^¼.
    const spiral = A.compact && B.compact;
    clash = { a, b, A, B, Ra, Rb, x, D, t: 0, T: spiral ? 5.2 : 2.9, spiral, fa: Math.min(0.75, Math.max(0.25, mb / (ma + mb))), ph: rand(6.28), s0: D * Math.min(0.3, cam.far * cam.aspect * 0.62), seeds: [Math.random(), Math.random()], touch: spiral ? (Ra + Rb) * 0.75 : (Ra + Rb) * 0.86,
      e1: norm(add(facing().right, facing().f, 0.25)), e2: norm(add(facing().up, facing().f, spiral ? 1.3 : 0.5)) };
    S.eaten.push(A.name + ' + ' + B.name);
    S.busy = Math.max(S.busy, clash.T + 15);
    for (const t of [a, b]) if (t !== 'hole') bodies.surface(t);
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
      const spray = (o, r, p) => {
        const dir = norm(add(o, ax, rand(0.5, -0.5)));
        // Most sprays out sideways from the contact, some swirls round what is left.
        const ring = Math.random() < 0.45, out = Math.pow(Math.random(), 1.6) * speed * (ring ? 0.5 : 1.7);
        let v = mul(dir, out); const ac = dot(v, ax); v = add(v, ax, -0.55 * ac);
        const pt = add(p, o, r);
        v = add(v, norm(cross(cam.f, add(pt, x, -1))), (ring ? 0.12 : 0.04) * (0.5 + power));
        return { x: pt, v: kilo ? mul(v, 1.8) : v, st: 1 };
      };
      const rocks = [];
      for (const [q, p, r] of src) if (q.rock && !A.T && !B.T) for (const c of piecesOf(q, r, plateSeeds.map(() => 0))) if (rocks.length < ROCKS) rocks.push({ ...c, ...spray(mul(c.o, 1 / r), r, p), o: c.o, heat: c.heat + 0.5 });
      // A neutron star brings next to no gas: nearly all of it is the other's.
      const few = src.length > 1 && A.compact !== B.compact ? src.findIndex(([q]) => q.compact) : -1;
      const n = Math.round(GAS * 1.4), hot = Math.max(...src.map(([q]) => q.hot), 0.5);
      fill(n, (i) => {
        const [q, p, r] = src[few >= 0 ? (i % 12 ? 1 - few : few) : i % src.length], o = ballPoint(), t = Math.random(), blue = kilo && t < 0.4, g = gasOf(q, o);
        // Struck, even cold gas glows, in the same oranges as the disk.
        const c = blue ? [0.45, 0.65, 1] : kilo ? [1, 0.3, 0.12] : q.hot > 0.3 ? g : [0.80 + 0.2 * g[0], rand(0.50, 0.35) + 0.08 * g[1], rand(0.20, 0.11) + 0.04 * g[2]];
        return { ...spray(o, r, p), o: mul(o, r), c };
      }, null, { size: R * (isMobile ? 0.30 : 0.23), sparkSize: 0.013 * Math.sqrt(R / 1.2 + 0.2) * (isMobile ? 1.5 : 1), gain: 0.22 * (isMobile ? 1.7 : 1), len: 0.8, life: 8.5, well: { m: 0.02 + 0.05 * R },
        pour: 1, R, hot, mass: 22 / n, sparks: SPARKS }, rocks);
      flashes.push({ x, t: 0, power, glow: kilo ? [0.55, 0.7, 1] : !A.T && !B.T && !A.compact && !B.compact ? [1, 0.66, 0.34] : A.power > B.power ? A.glow : B.glow, size: D * (0.5 + 0.25 * power), solid: !A.compact && !B.compact });
    }
    if (c.spiral || both) { wave = { x, t: 0, amp: both ? 0.075 : 0.045 }; S.shake = 1; } else S.shake = 0.45 * power;
    launch(kept, x, { melt: kept === 'hole' ? 0 : 1, scale: kept === 'hole' ? 1.0 : 0.72 });
    // Hang for a moment before falling.
    const body = pools[(next + pools.length - 1) % pools.length].body;
    body.hold = 1.4;
  }

  // What it leaves in the disk, by how bright and how big it was.
  const settled = createSettled(gl);
  const landing = (b) => (x, z, w) => settled.add(x, z, w * LAND * (b.B.kind === 4 ? 0.09 : 0.30 + 0.70 * b.B.power));
  const TRACE = isMobile ? 60 : 120, ramp = (a, b, q) => { const w = Math.min(1, Math.max(0, (q - a) / (b - a))); return w * w * (3 - 2 * w); };
  // Follows a few grains the way STEP_VS does all of them, and lands their share.
  function trace(b, soft, h, dt) {
    for (const q of b.trace) {
      if (q.in >= 1) continue;
      if (!q.v) {
        const rc = len(b.x), al = dot(q.o, b.x) / Math.max(rc, 0.01); q.x = add(b.x, q.o);
        if (!(b.done || b.min < soft * 0.34 || rc - al * 1.4 < soft * (0.36 + 0.64 * q.rel))) continue;
        q.v = b.v.slice();
      }
      q.age += dt;
      for (let i = 0; i < 4; i++) {
        const acc = () => { const r2 = Math.max(dot(q.x, q.x), 0.6), L = cross(q.x, q.v); return mul(q.x, (-0.5 / (r2 * Math.sqrt(r2))) * (1 + (3 * dot(L, L)) / r2)); }, s = h / 4;
        q.v = add(q.v, acc(), s / 2); q.x = add(q.x, q.v, s); q.v = add(q.v, acc(), s / 2);
      }
      const r = len(q.x), y = q.x[1]; if (r < 1.1) { q.in = 1; continue; }
      const low = Math.exp(-y * y * 0.9) * ramp(16, 12.5, r) * ramp(1.2, 1.9, r) * ramp(0.1, 0.6, q.age), y2 = q.v[1] ** 2; q.v[1] -= (q.v[1] + y * 0.10) * (1 - Math.exp(-h * 0.42 * low * (1 + 2.5 * ramp(5, 2, r))));
      const f = Math.sqrt(1 + (0.75 * Math.max(y2 - q.v[1] ** 2, 0)) / Math.max(q.v[0] ** 2 + q.v[2] ** 2, 1e-3)); q.v[0] *= f; q.v[2] *= f;
      const k = 1 - Math.exp(-h * 0.055 * (0.24 * ramp(1.5, 5, q.age) + 0.76 * low) * ramp(1.4, 3, r) * ramp(26, 14, r)), sp = Math.sqrt(0.5 / Math.max(r - 1.5, 0.5)) / Math.max(Math.hypot(q.x[0], q.x[2]), 0.1);
      const orb = [q.x[2] * sp - (q.x[0] / r) * 0.03, -y * 0.05, -q.x[0] * sp - (q.x[2] / r) * 0.03]; q.v = add(q.v, add(orb, q.v, -1), k);
      const was = q.in; q.in = Math.min(1, q.in + h * 0.024 * low * ramp(0.07, 0.015, Math.abs(q.v[1])));
      if (q.in > was && r > 2.6) { settled.add(q.x[0], q.x[2], ((q.in - was) * LAND * 0.55) / TRACE); S.flare = Math.min(1.6, S.flare + ((q.in - was) * 1.1) / TRACE); }
    }
  }
  let whirl = 8; // how fast the disk's clock runs for what has landed
  Object.defineProperty(S, 'settled', { get: () => settled.tex });
  S.landed = () => settled.most;
  S.pools = () => pools;
  S.probe = () => { const p = (pools || []).find((q) => q.stream); if (!p) return ''; const s = p.stream; return `r ${len(p.body.x).toFixed(1)} rate ${rate.toFixed(1)} fed ${(s.got || 0).toFixed(2)} flare ${S.flare.toFixed(2)}`; };
  S.update = (dt, c, t) => {
    cam = c; time = t;
    S.busy = Math.max(0, S.busy - dt); S.shake = Math.max(0, S.shake - dt * 1.1);
    S.flare *= Math.exp(-dt * 0.55);
    whirl += ((S.busy > 2 ? rate : 4) - whirl) * (1 - Math.exp(-dt * 0.8)); settled.step(dt, whirl);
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
    { // The clock follows the newest body; once it is gone, the disk's own pace.
      const lead = (pools || []).map((p) => p.body).filter((b) => b).sort((a, b) => a.age - b.age)[0];
      if (lead && !cam.white) { const q = lead.str, want = lead.quick ? Math.min(13, sweep(len(lead.x))) : q ? (q.free ? Math.min(Math.max(sweep(len(lead.x)), Math.min(13, 8 + q.age * 0.8)), 13 - 4.5 * (q.got || 0)) : sweep(len(lead.x))) : lead.done ? 5 : pace(len(lead.x)); rate = lead.age < 0.05 ? want : rate + (want - rate) * (1 - Math.exp(-dt * 2.5)); }
    }
    for (const p of pools || []) {
      if (!p.n && !p.body) continue;
      p.t += dt;
      if (p.t > p.life + 3) { empty(p); continue; }
      S.active = true;
      const b = p.body;
      p.sim = dt * rate; if (p.torn >= 0) p.torn += dt;
      if (!b) continue;
      b.age += dt; if (!b.str?.free) b.spin += dt * (SPIN[b.B?.kind] ?? 0); // once torn, each part keeps its place in the stream
      if (b.trace && p.sim > 0) trace(b, p.soft, p.sim, dt);
      if (b.hold > 0) { b.hold -= dt; p.sim = 0; if (p.stream) streams.step(p.stream, b, 0, dt, true); continue; }
      if (b.done) { p.gone = (p.gone || 0) + dt; if (p.stream) { streams.step(p.stream, b, p.sim, dt, false, landing(b)); S.flare = Math.min(1.6, S.flare + p.stream.fed * 2.5 * b.B.power); } continue; }
      // The body's own path, in small steps.
      const N = 12, h = p.sim / N;
      for (let i = 0; i < N; i++) {
        const acc = () => { const r2 = dot(b.x, b.x), L = cross(b.x, b.v); return mul(b.x, (-0.5 / (r2 * Math.sqrt(r2))) * (1 + (3 * dot(L, L)) / r2)); };
        b.v = add(b.v, acc(), h / 2); b.x = add(b.x, b.v, h); b.v = add(b.v, acc(), h / 2);
        if (dot(b.x, b.x) < 1.21) { b.done = true; break; }
      }
      const r = len(b.x); b.min = Math.min(b.min, r);
      if (p.stream) { streams.step(p.stream, b, p.sim, dt, false, landing(b)); S.flare = Math.min(1.6, S.flare + p.stream.fed * 2.5 * b.B.power); }
      const pw = !b.B ? 0.35 : b.B.kind === 3 ? 0.3 : b.B.power; // a neutron star goes in whole: next to nothing is left to glow
      if (b.min < 4 && !b.fed && !p.stream) { b.fed = 1; }
      if (b.fed && b.fed < 2) { S.flare = Math.min(1.6, S.flare + dt * 1.3 * pw); b.fed += dt; }
      if (b.done && b.type === 'hole') { wave = { x: [0, 0, 0], t: 0, amp: 0.06 }; S.shake = 1; S.flare = 1.3; }
    }
  };

  const camera = (u) => {
    gl.uniform3fv(u.uC, cam.pos); gl.uniform3fv(u.uR, cam.right); gl.uniform3fv(u.uU, cam.up); gl.uniform3fv(u.uF, cam.f);
    gl.uniform1f(u.uTan, cam.tanHalf); gl.uniform1f(u.uAsp, cam.aspect); gl.uniform1f(u.uAb, cam.ab);
  };
  let copy = null, pot = null;
  const holes = [];
  function bind(loc, unit, kind, tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, tex); gl.uniform1i(loc, unit); }
  // The disk is what lights a body, so its colour is warm and it is brighter
  // close in. Straight from behind would leave us only a thin crescent: far out
  // the light is swung round a little to show the face.
  function lightOn(x) {
    const r = len(x), k = smooth(5, 24, r), s = see(x), o = see([0, 0, 0]);
    let d = add(add(mul(x, -1 / r), cam.f, -1.05 * k), cam.right, (o.x < s.x ? -0.35 : 0.35) * k);
    d = norm(add(d, cam.up, 0.30 * k));
    const n = smooth(17, 5.5, r); // the closer, the more of the sky the disk fills: brighter, and its own orange
    return { d, c: mul([1.0, 0.80 - 0.23 * n, 0.60 - 0.31 * n], 1.25 + 0.65 * n) };
  }
  function drawBody(type, B, x, R, o) {
    const s = see(x); if (s.z < 0.08) return;
    const D = s.D, rad = (R / (D * cam.tanHalf)) * cam.ab;
    if (B.kind === 5) { holes.push([s.x, s.y, rad * o.alpha, Math.min(1, o.alpha)]); return; }
    const u = P.body.u, hole = see([0, 0, 0]), r = len(x), toHole = o.toward || mul(x, -1 / r);
    // Axes for the line of sight to this body, so it is seen from where we are.
    const F = norm(add(x, cam.pos, -1)), Rt = norm(cross(F, cam.up)), U = cross(Rt, F);
    let ax = [dot(toHole, Rt), dot(toHole, U)]; const across = Math.hypot(...ax); ax = across > 1e-3 ? mul([...ax, 0], 1 / across).slice(0, 2) : [1, 0];
    const L = o.light || lightOn(x), pull = o.pull || 1, reach = REACH[B.kind] * (B.kind === 1 ? 1 + 0.48 * smooth(0, 0.2, o.melt || 0) : 1);
    gl.uniform2f(u.uAt, s.x, s.y); gl.uniform2fv(u.uAxis, ax);
    gl.uniform2f(u.uLong, 1 + (pull * (1 + (0.3 * (o.tide || 0)) / TIDE_MAX) - 1) * across, 1);
    gl.uniform1f(u.uRad, rad); gl.uniform1f(u.uPad, reach); gl.uniform1f(u.uAsp, cam.aspect); gl.uniform1i(u.uKind, B.kind);
    gl.uniform3fv(u.uR, Rt); gl.uniform3fv(u.uU, U); gl.uniform3fv(u.uF, F); gl.uniform3fv(u.uHole, toHole);
    gl.uniform3fv(u.uSun, L.d); gl.uniformMatrix3fv(u.uFrame, false, o.frame || STILL);
    gl.uniform1f(u.uTide, o.tide || 0); gl.uniform1f(u.uPull, pull); gl.uniform1f(u.uSoft, o.soft || 0); gl.uniform1f(u.uErode, o.erode || 0);
    gl.uniform1f(u.uSeed, o.seed); gl.uniform1f(u.uRing, o.ring ?? 1);
    gl.uniform1f(u.uAlpha, o.alpha); gl.uniform1f(u.uDim, (o.dim ?? 1) * hidden(x)); gl.uniform1f(u.uPx, Math.min(0.2, 1.2 / Math.max(rad * cam.h * 0.5, 1)));
    if (B.kind === 4) {
      // Its tails lie straight away from the light in space, so from some places
      // they are seen short; the dust lags behind the way it is going.
      const f = see(add(x, mul(x, 1 / r), R * 9)), away = [f.x - s.x, f.y - s.y], al = Math.hypot(...away) || 1e-6, T = mul([...away, 0], 1 / al), short = Math.min(1.1, Math.max(0.22, al / (rad * 9)));
      const g = o.v ? see(add(x, norm(o.v), R * 4)) : s, go = [g.x - s.x, g.y - s.y], gl_ = Math.hypot(...go) || 1e-6, [ion, dust, wide, long] = o.bit || [1, 1, 1, 1];
      gl.uniform2f(u.uTail, T[0], T[1]); gl.uniform1f(u.uBend, (go[0] * T[1] - go[1] * T[0]) / Math.max(gl_, rad * 1.5)); gl.uniform4f(u.uBit, ion, dust, wide, long * short);
    }
    under(u, x);
    skin(u, type, B, { ...o, light: L.c });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // The disk also lights things from below, or from above if they are under it.
  function under(u, x) {
    const r = len(x), k = 0.50 * smooth(17, 4.5, r) / (1 + (x[1] / 5) ** 2);
    gl.uniform3f(u.uDown, 0, -Math.tanh(x[1] / 0.6), 0); gl.uniform3f(u.uDownC, k, 0.40 * k, 0.13 * k);
  }
  const NONE = new Float32Array(PLATES * 4);
  // The least turn that takes direction a to b, as the columns of a matrix.
  function turn(a, b) {
    const [x, y, z] = cross(a, b), c = dot(a, b), q = 1 / Math.max(1 + c, 0.02);
    return [1 - (y * y + z * z) * q, z + x * y * q, -y + x * z * q, -z + x * y * q, 1 - (x * x + z * z) * q, x + y * z * q, y + x * z * q, -x + y * z * q, 1 - (x * x + y * y) * q];
  }
  const STILL = [1, 0, 0, 0, 1, 0, 0, 0, 1], SKIN = new Set([0, 1, 2, 6]);
  function skin(u, type, B, o) { // what the shared surfaces need
    const c = bodies.surface(type);
    bind(u.uA, 2, gl.TEXTURE_CUBE_MAP, c.a); bind(u.uB, 3, gl.TEXTURE_CUBE_MAP, c.b); bind(u.uId, 4, gl.TEXTURE_CUBE_MAP, c.id || c.a); bind(u.uN, 1, gl.TEXTURE_3D, bodies.noise());
    gl.uniform3fv(u.uGlow, B.glow); gl.uniform3fv(u.uSunC, o.light); gl.uniform1f(u.uT, B.T || 5000); gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uSpin, o.spin || 0); gl.uniform1f(u.uMelt, o.melt || 0); gl.uniform4fv(u['uGone[0]'], o.gone || NONE);
  }
  // How much of something on the far side of the disk shows through it.
  function hidden(p) {
    const y = cam.pos[1]; if (y * p[1] >= 0) return 1;
    const t = y / (y - p[1]), r = Math.hypot(cam.pos[0] + (p[0] - cam.pos[0]) * t, cam.pos[2] + (p[2] - cam.pos[2]) * t);
    return 1 - 0.6 * smooth(2.9, 5, r) * (1 - smooth(6.5, 14, r)) * smooth(0.1, 1.2, Math.abs(p[1]));
  }
  // The small buffer the gas is gathered in: half the page's own pixels across.
  function vessel(target) {
    const k = 1 / (2 * (cam.dpr || 1)), w = Math.max(64, Math.round(target.w * k)), h = Math.max(64, Math.round(target.h * k));
    if (pot && pot.w === w && pot.h === h) return pot;
    if (pot) { pot.t.forEach((t) => gl.deleteTexture(t)); gl.deleteFramebuffer(pot.fb); }
    const t = [0, 1].map(() => {
      const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
      for (const [a, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, v);
      return x;
    }), fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    t.forEach((x, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, x, 0));
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return (pot = { t, fb, w, h });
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
      if (!p.n && !p.rocks) continue;
      const b = p.body, r = b ? len(b.x) : 99, soft = p.soft;
      // Tides grow as 1/r³. Past the point where the surface opens, what is
      // still in one piece is drawn out along the line to the hole.
      const low = b ? Math.min(r, b.min) : 99, held = b?.hold > 0;
      p.tide = b && b.B && soft && !held ? TIDE_MAX * Math.min(1, (soft / low) ** 3) : 0;
      p.pull = b && !held ? 1 + 0.9 * smooth(soft * 1.0, soft * 0.42, low) : 1;
      if (b && !held && low < soft && !(p.torn >= 0)) p.torn = 0;
      gl.uniform1f(u.uDt, p.sim || 0); gl.uniform1f(u.uReal, cam.dt); gl.uniform1i(u.uRocks, ROCKS);
      gl.uniform1f(u.uSoft, b?.done ? 1e3 : held ? 0 : soft); gl.uniform1f(u.uStretch, p.pull * (1 + (0.25 * p.tide) / TIDE_MAX));
      gl.uniform1f(u.uTorn, b && (b.done || b.min < soft * 0.34 || p.stream?.free) && !held ? 1 : 0);
      gl.uniformMatrix3fv(u.uRot, false, b?.B ? turning(b.spin) : [1, 0, 0, 0, 1, 0, 0, 0, 1]);
      gl.uniform3fv(u.uCen, b ? b.x : [0, 0, 0]); gl.uniform3fv(u.uCenV, b ? b.v : [0, 0, 0]);
      const w = p.well ? live.find((q) => q.body && !q.body.done && q !== p)?.body : null;
      gl.uniform4f(u.uWell, ...(w ? [...w.x, p.well.m] : [0, 0, 0, 0]));
      gl.bindVertexArray(p.step[p.i]);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, p.st[1 - p.i]);
      gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, p.n + ROCKS); gl.endTransformFeedback();
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      p.i = 1 - p.i;
    }
    gl.disable(gl.RASTERIZER_DISCARD);

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); gl.viewport(0, 0, target.w, target.h);
    gl.enable(gl.BLEND);
    // Streams of torn gas, behind the bodies they come from.
    const flows = live.filter((p) => p.stream?.free);
    if (flows.length) {
      gl.useProgram(P.stream.p); u = P.stream.u; camera(u); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const h = see([0, 0, 0]);
      gl.uniform1f(u.uH, target.h); gl.uniform1f(u.uCount, streams.N); gl.uniform2f(u.uHoleAt, h.x * cam.aspect, h.y); gl.uniform1f(u.uShadow, Math.tan(2 * Math.atan(cam.ab * Math.tan(edge() / 2))) / cam.tanHalf);
      
      for (const p of flows) {
        const s = p.stream; streams.pack(s, cam.pos); bind(u.uD, 0, gl.TEXTURE_2D, s.tex);
        gl.uniform1i(u.uKind, s.kind); gl.uniform3fv(u.uKey, s.kind === 4 ? [1.5, 1.12, 0.80] : s.kind === 1 ? [1.62, 1.08, 0.68] : [1.75, 1.02, 0.54]); gl.uniform1f(u.uTau, s.tau); gl.uniform1f(u.uSeed, s.seed); gl.uniform1f(u.uGap, (2 * s.R) / streams.N); gl.uniform1f(u.uIn, 1 - smooth(p.life - 1, p.life + 2.5, p.t));
        // For a while the gas still carries the surface it had.
        const b = p.body, on = SKIN.has(b.B.kind) && s.pull < 9; b.from ||= s.axis;
        gl.uniform1i(u.uSkin, on ? 1 : 0); gl.uniform3fv(u.uAxis0, b.from);
        skin(u, b.type, b.B, { light: lightOn(b.x).c, spin: b.spin, melt: b.melting, gone: b.gone });
        under(u, b.x);
        for (const second of [1, 0]) { gl.uniform1f(u.uSecond, second); streams.draw(s); }
      }
    }
    // Whole bodies.
    gl.useProgram(P.body.p); gl.bindVertexArray(vao); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (clash?.pa) {
      const near = 1 - smooth(clash.touch, clash.touch * 1.9, len(add(clash.pa, clash.pb, -1))), a = smooth(0, 0.5, clash.t);
      const pair = [[clash.a, clash.A, clash.pa, clash.Ra, clash.seeds[0]], [clash.b, clash.B, clash.pb, clash.Rb, clash.seeds[1]]];
      pair.sort((p, q) => len(add(q[2], cam.pos, -1)) - len(add(p[2], cam.pos, -1)));
      const gap = len(add(clash.pa, clash.pb, -1));
      for (const [t, B, x, R, seed] of pair) {
        // They pull each other out of shape, and a star lights whatever is near it.
        const mate = x === clash.pa ? [clash.B, clash.pb] : [clash.A, clash.pa], to = norm(add(mate[1], x, -1)), L = lightOn(x), star = mate[0].T || mate[0].kind === 3;
        if (star) { const k = 0.75; L.d = norm(add(mul(L.d, 1 - k), to, k)); L.c = add(mul(L.c, 0.4), mate[0].glow, 1.3 * Math.min(1.6, (clash.touch * 2) / gap)); }
        drawBody(t, B, x, R, { alpha: a, seed, spin: seed * 6 + clash.t * (SPIN[B.kind] ?? 0), toward: to, light: L, tide: TIDE_MAX * Math.min(0.9, (clash.touch / gap) ** 3), melt: clash.A.compact || clash.B.compact ? near * 0.9 : near * 0.45 });
      }
    }
    for (const p of live) {
      const b = p.body; if (!b || !b.B || (b.done && b.type !== 'hole' && !(b.B.kind === 3 && p.gone < 1.5))) continue;
      const st = p.stream, r = Math.min(len(b.x), b.min), soft = st ? st.rt * 0.8 : b.B.soft, rock = b.B.kind === 1, held = b.hold > 0;
      const skinned = st && SKIN.has(b.B.kind), melting = b.type === 'hole' ? 0 : Math.max(b.melt * Math.exp(-b.age * 0.2), (rock ? 1 : 0.6) * smooth(soft * 1.9, soft * 0.75, r)); b.melting = melting;
      const a = skinned ? (held || !st.free ? 1 : 1 - smooth(0.0, 0.5, st.age)) : b.B.kind === 3 ? Math.exp(-(p.gone || 0) * 4) : st ? (held ? 1 : smooth(st.rt * 0.58, st.rt * 0.80, b.min) * (st.free ? 1 - smooth(7, 15, st.age) : 1)) : b.type === 'hole' ? (b.done ? 0 : 1) : held ? 1 : b.B.kind === 4 ? smooth(2.2, 7, b.min) : smooth(soft * (rock ? 0.42 : 0.35), soft * (rock ? 0.60 : 0.52), b.min);
      if (rock && !held) {
        // Which plates have come away: the same test the pieces themselves use.
        const rc = len(b.x), h = mul(b.x, 1 / rc);
        b.rel.forEach((rel, i) => { const al = dot(unspin(plateSeeds[i], b.spin), h) * b.R * 0.93; if (b.min < soft * 0.34 || rc - (Math.abs(al) * 1.25 - al * 0.3) < soft * (0.36 + 0.64 * rel)) b.gone[i * 4 + 3] = 1; });
      }
      // Seen from out here nothing crosses the horizon: a neutron star seems to
      // stop just above it, reddens as its light climbs out, and goes dark.
      const red = b.B.kind === 3 ? smooth(2.7, 1.15, r) : 0, look = red ? { ...b.B, glow: [0.55 + 0.45 * red, 0.74 - 0.46 * red, 1 - 0.94 * red] } : b.B;
      if (a > 0.01) drawBody(b.type, look, b.x, b.R * (b.type === 'hole' ? smooth(1.1, 2.2, r) * 0.999 + 0.001 : 1), {
        alpha: a * (b.melt || held ? 1 : smooth(0, 0.9, b.age)), v: b.v, seed: b.seed, spin: b.spin, gone: b.gone, frame: b.from ? turn(st.axis, b.from) : undefined, pull: st ? Math.min(st.pull, 3.4) : b.B.compact ? 1 : p.pull || 1, tide: st ? TIDE_MAX * Math.min(1, (st.rt * 1.08 / r) ** 3) * smooth(st.rt * 0.8, st.rt * 1.05, r) * (held ? 0 : 1) : p.tide, toward: st && !held ? st.axis : undefined, dim: Math.pow(Math.max(0, 1 - 1 / Math.max(r, 1)), b.B.kind === 3 ? 1.1 : 0.8),
        soft: held || st || b.B.compact ? 0 : rock ? smooth(soft * 0.80, soft * 0.45, r) : smooth(soft * 1.0, soft * 0.70, r), erode: held || st || b.B.compact ? 0 : smooth(soft * 0.98, soft * 0.40, r) * 0.9,
        ring: b.melt ? 0 : smooth(soft * 0.52, soft * 1.30, b.min), melt: melting });
    }
    for (const p of live) {
      const st = p.stream, b = p.body; if (!st?.free || !b || b.hold > 0) continue;
      if (b.B.kind === 6) {
        // The giant's envelope is gone; its core, small and dense, is not torn.
        // It rides along in the middle of the gas that was round it.
        const n = streams.find(st, 0), a = smooth(2.2, 4.5, st.pull) * (n.dead ? 0 : 1) * smooth(1.1, 2.5, n.r) * (1 - smooth(0.18, 0.5, n.puff)) * (1 - smooth(p.life - 3, p.life, p.t));
        if (a > 0.01) drawBody('star', CORE, n.x, b.R * 0.045, { alpha: a, seed: b.seed, spin: b.spin, dim: 0.95 });
      } else if (b.B.kind === 4) {
        // A comet is only rubble held together by its own weak pull. It comes apart
        // into a string of pieces along its path, each with a head and tails.
        // No two are alike: a few big ones, many small, some crumbling to dust.
        b.bits ||= Array.from({ length: isMobile ? 9 : 19 }, (_, i, c) => {
          const n = isMobile ? 9 : 19, at = (i + 0.5 + rand(0.85, -0.85)) / n, big = Math.random() ** 2.6 * (1 - 0.5 * Math.abs(2 * at - 1));
          return { u: Math.max(-0.95, Math.min(0.95, 0.94 - 1.88 * at)), size: 0.20 + 0.62 * big, seed: Math.random(), off: [rand(1, -1), rand(1, -1), rand(1, -1)], long: rand(1.5, 0.75), wide: rand(2.3, 1.3), dust: rand(0.85, 0.22), last: rand(1, 0) };
        });
        const inn = smooth(0, 1.1, st.age), apart = smooth(0, 6, st.age);
        for (const q of b.bits) {
          const n = streams.find(st, q.u); if (n.dead) continue;
          const gone = Math.max(smooth(2.2, 7.5, st.age - 3.2 * q.size - 2.2 * q.last), smooth(0.22, 0.80, n.puff)), a = inn * smooth(1.6, 4.2, n.r) * (1 - gone); // the ice boils away
          if (a > 0.01) drawBody('comet', b.B, add(n.x, q.off, b.R * 2.6 * apart), b.R * q.size * (1 + 0.5 * gone), { alpha: a, seed: q.seed, spin: b.spin + q.seed * 6, v: n.v, dim: 0.62 * Math.pow(Math.max(0, 1 - 1 / Math.max(n.r, 1)), 0.8),
            bit: [mixN(1, 0.12 + 0.55 * q.size, inn), q.dust, mixN(1, q.wide, inn), q.long / Math.sqrt(Math.max(q.size, 0.3))] });
        }
      }
    }
    // Pieces of rock.
    const pieces = (part) => { gl.useProgram(P.rock.p); u = P.rock.u; gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const p of live) {
      if (!p.rocks) continue;
      gl.uniform1f(u.uPart, part);
      camera(u); gl.uniform1f(u.uH, target.h); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uIn, 1); gl.uniform3fv(u.uKey, p.body?.B ? mul(lightOn(p.body.x).c, 1.15) : [1.9, 1.2, 0.72]);
      gl.uniform4f(u.uFrom, ...(p.body?.B ? [...p.body.x, p.body.R] : [0, 0, 0, 0]));
      bind(u.uN, 0, gl.TEXTURE_3D, bodies.noise());
      gl.bindVertexArray(p.rock[p.i]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.rocks);
    } };
    pieces(1);
    // The gas: gathered small, then shaded at full size.
    const wet = live.filter((p) => p.n && p.pour);
    if (wet.length) {
      const g = vessel(target);
      gl.bindFramebuffer(gl.FRAMEBUFFER, g.fb); gl.viewport(0, 0, g.w, g.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(P.pour.p); u = P.pour.u; camera(u); gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1f(u.uH, g.h);
      for (const p of wet) {
        const lead = p.body && !p.visible ? 1 - smooth(0, 1.5, p.gone || 0) : 0;
        gl.uniform4f(u.uCen, ...(p.body ? p.body.x : [0, 0, 0]), lead);
        gl.uniform1f(u.uLen, lead > 0 ? 1 : 0.6); gl.uniform1f(u.uSize, p.size); gl.uniform1f(u.uLife, p.life); gl.uniform1f(u.uMass, p.mass); gl.uniform1f(u.uR0, p.R); gl.uniform1f(u.uHot, p.hot); gl.uniform1f(u.uKey, p.key);
        gl.uniform1f(u.uIn, p.visible ? smooth(0, 0.7, p.t) : 1); gl.uniform1f(u.uShow, p.visible);
        gl.bindVertexArray(p.show[p.i]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.min(p.n, GAS * 1.4 | 0));
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); gl.viewport(0, 0, target.w, target.h);
      gl.useProgram(P.shade.p); u = P.shade.u; gl.bindVertexArray(vao); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      bind(u.uG0, 0, gl.TEXTURE_2D, g.t[0]); bind(u.uG1, 1, gl.TEXTURE_2D, g.t[1]); bind(u.uN, 2, gl.TEXTURE_3D, bodies.noise()); gl.activeTexture(gl.TEXTURE0);
      const h = see([0, 0, 0]);
      gl.uniform2f(u.uSize, target.w, target.h); gl.uniform2f(u.uHoleAt, h.x / cam.aspect, h.y); gl.uniform1f(u.uAsp, cam.aspect); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uGrain, wet.some((p) => p.rocks) ? 1.45 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      pieces(2); // some of the pieces are on this side of the cloud
    }
    gl.activeTexture(gl.TEXTURE0);
    // Its brightest threads.
    gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(P.gas.p); u = P.gas.u; camera(u);
    gl.uniform1f(u.uH, target.h);
    for (const p of live) {
      if (!p.n) continue;
      gl.uniform1f(u.uGain, p.gain); gl.uniform1f(u.uShow, p.visible); gl.uniform1f(u.uLen, p.len); gl.uniform1f(u.uSize, p.sparkSize || p.size);
      gl.uniform1f(u.uLife, p.life); gl.uniform3fv(u.uJetC, cam.jet); gl.uniform1f(u.uIn, p.visible ? smooth(0, 0.7, p.t) : 1);
      gl.bindVertexArray(p.show[p.i]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.min(p.n, p.sparks));
    }
    if (flashes.length || cam.white) {
      gl.useProgram(P.flash.p); u = P.flash.u; gl.bindVertexArray(vao);
      // The white hole: light streaming out in every direction.
      if (cam.white) {
        const s = see([0, 0, 0]), D = len(cam.pos);
        if (s.z > 0.08) {
          gl.uniform2f(u.uAt, s.x, s.y); gl.uniform1f(u.uAsp, cam.aspect);
          gl.uniform1f(u.uRad, Math.max(2.2, (40 / (D * cam.tanHalf)) * cam.ab));
          gl.uniform1f(u.uCore, 1.5 * cam.white); gl.uniform1f(u.uShell, 0.2); gl.uniform1f(u.uShellA, 0); gl.uniform3f(u.uGlow, 1, 0.52, 0.2);
          gl.uniform1f(u.uTime, time);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
      for (const q of flashes) {
        const s = see(q.x); if (s.z < 0.08) continue;
        gl.uniform2f(u.uAt, s.x, s.y);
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
    for (const p of pools || []) empty(p);
    fill(MAX, () => {
      const jet = Math.random() < 0.07, a = rand(6.2832), y = jet ? (Math.random() < 0.5 ? 1 : -1) : rand(0.5, -0.5) * rand(1), s = jet ? 0.5 * Math.random() : 1;
      const d = norm([Math.cos(a) * s, y, Math.sin(a) * s]);
      return { x: mul(d, 1.05), v: mul(d, 0.12 + 1.0 * Math.random() ** 1.5), st: 2, c: [1, 0.8, 0.6] };
    }, null, { sparkSize: 0.030 * (isMobile ? 1.5 : 1), gain: 1.5 * (isMobile ? 1.7 : 1), life: 9, len: 0.6 });
  };
  // Compile and bake a little at a time while the page is idle, so throwing
  // something in never stalls. True while there is more to do.
  S.warm = () => {
    const k = order.find((q) => !P[q]);
    if (k) {
      if (!H[k]) H[k] = start(...SRC[k]);
      else if (done(H[k])) P[k] = finish(H[k]);
      return true;
    }
    return bodies.warm();
  };
  S.clear = () => { for (const p of pools || []) empty(p); clash = null; wave = null; flashes = []; S.busy = 0; S.flare = 0; settled.clear(); };
  return S;
}
