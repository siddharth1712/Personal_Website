// Inside the horizon: an endless lattice of beams, each one the world line of a
// moment, with a room for every year. This file holds the flight path, the
// lattice shader and the objects made of light that stand in the rooms.
// It draws straight into the HDR scene, so the bloom, exposure and film
// response are the same as for the black hole outside.
import { SHAPES } from './rooms.js?v=1';

export const STATIONS = SHAPES.length + 1; // an opening corridor, then the rooms
const BEAM = 0.105; // half thickness of a beam; the lattice spacing is 1
const HOP = 3;      // cells between rooms
const SIZE = 0.3;   // object radius
// Direction faced at each station, and the roll picked up on the way to it.
const DIRS = [[0, 0, -1], [1, 0, 0], [0, -1, 0], [1, 0, 0], [0, 0, -1], [0, -1, 0], [1, 0, 0], [0, 0, -1]];
const ROLLS = [0, 0, 90, 0, -90, 0, 90, 0];

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function rot(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a), kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [0, 1, 2].map((i) => v[i] * c + kv[i] * s + k[i] * kd);
}

// Stations: where you stop (J), which way you face (f), which way is up.
const stations = [];
for (let i = 0; i < STATIONS; i++) {
  if (!i) { stations.push({ J: [0.5, 0.5, 0.5], f: DIRS[0], up: [0, 1, 0] }); continue; }
  const p = stations[i - 1], f = DIRS[i];
  const up = rot(rot(p.up, cross(p.f, f), Math.PI / 2), f, (ROLLS[i] * Math.PI) / 180).map(Math.round);
  stations.push({ J: add(p.J, f, HOP), f, up });
}
for (const s of stations) s.obj = add(s.J, s.f, 1);

// Where the camera is at u (0..STATIONS): each unit is a stop, then a flight.
const STOP = 0.6;
function pathAt(u) {
  const i = Math.min(STATIONS - 1, Math.max(0, Math.floor(u))), v = u - i, s = stations[i];
  const creep = 0.12 + 0.16 * Math.min(1, v / STOP);
  const k = Math.max(0, (v - STOP) / (1 - STOP));
  if (i === STATIONS - 1) return { i, v, k, pos: add(s.J, s.f, creep), f: s.f, up: s.up, fly: 0 };
  const n = stations[i + 1];
  const turn = smooth(0, 0.6, k) * Math.PI / 2, ax = cross(s.f, n.f);
  const f = rot(s.f, ax, turn);
  let up = rot(s.up, ax, turn);
  up = rot(up, f, smooth(0.15, 0.95, k) * (ROLLS[i + 1] * Math.PI) / 180);
  let pos = add(s.J, s.f, creep * (1 - smooth(0, 0.3, k)));
  pos = add(pos, n.f, (HOP + 0.12) * smooth(0, 1, k));
  return { i, v, k, pos, f, up, fly: Math.sin(Math.PI * k) };
}

const FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uSize, uShift;
uniform vec3 uCam, uR, uU, uF;
uniform float uTan, uTime, uReveal, uFog, uPix;
uniform vec4 uL0, uL1; // the lights of the nearest two rooms: position, strength
out vec4 o;
const float W = ${BEAM.toFixed(4)};

float h1(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
float h3(vec3 p) {
  p = fract(p * 0.1031 + 0.137);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float n = i.x + i.y * 57.0;
  return mix(mix(h1(n), h1(n + 1.0), f.x), mix(h1(n + 57.0), h1(n + 58.0), f.x), f.y);
}
vec3 ember(float t) {
  return t < 0.5 ? mix(vec3(0.95, 0.17, 0.025), vec3(1.0, 0.42, 0.10), t * 2.0)
                 : mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.74, 0.42), t * 2.0 - 1.0);
}
// Fine threads running along s, side by side in u. px is how wide a pixel is
// here: threads finer than that fade into their average, so nothing flickers.
vec3 threads(float u, float s, float seed, float freq, float px) {
  float x = u * freq + seed * 17.0, id = floor(x), f = abs(fract(x) - 0.5);
  float a = h1(id + seed * 3.7), b = h1(id * 1.7 + seed * 9.1 + 4.0);
  float wd = 0.05 + 0.20 * b * b, aa = max(freq * px, 0.02);
  float line = (1.0 - smoothstep(max(wd - aa, 0.0), wd + aa, f)) * min(1.0, wd / aa * 1.5 + 0.15);
  line = mix(line, wd * 2.0, smoothstep(0.35, 1.1, aa));
  float along = n2(vec2(s * (0.7 + 2.0 * b) + a * 40.0, id));
  along = 0.12 + 1.5 * along * along * along;
  // Pulses of light travelling down the thread: time passing.
  float q = fract(s * 0.23 + (a > 0.5 ? 1.0 : -1.0) * uTime * (0.03 + 0.07 * b) + a * 7.0);
  along += step(0.72, b) * 7.0 * exp(-pow((q - 0.5) * 24.0, 2.0));
  vec3 c = ember(clamp(a * 0.9 + 0.12 * along, 0.0, 1.0));
  if (a > 0.955) c = vec3(0.42, 0.62, 1.0);
  return c * line * along * (0.25 + 1.5 * a * a);
}
vec3 light(vec4 L, vec3 p, vec3 n) {
  vec3 d = L.xyz - p; float r2 = dot(d, d);
  return vec3(1.0, 0.56, 0.24) * L.w * max(dot(n, d) / sqrt(r2), 0.0) / (r2 + 0.06);
}
void main() {
  vec2 ndc = (gl_FragCoord.xy / uSize * 2.0 - 1.0 - uShift) * vec2(uSize.x / uSize.y, 1.0) * uTan;
  vec3 rd = normalize(uF + ndc.x * uR + ndc.y * uU);
  rd += vec3(equal(rd, vec3(0.0))) * 1e-5;
  vec3 inv = 1.0 / rd, k = W * abs(inv), sg = sign(rd);
  vec3 cell = floor(uCam + 0.5);
  vec3 col = vec3(0.0);
  float t0 = 0.0, hit = -1.0, cover = 0.0;
  for (int i = 0; i < 24; i++) {
    vec3 m = (cell - uCam) * inv;
    vec3 far = m + 0.5 * abs(inv);
    float t1 = min(far.x, min(far.y, far.z));
    vec3 a = m - k, b = m + k;
    // The three beams through this node.
    vec3 tn = vec3(max(a.y, a.z), max(a.x, a.z), max(a.x, a.y));
    vec3 tf = vec3(min(b.y, b.z), min(b.x, b.z), min(b.x, b.y));
    vec3 ok = step(tn, tf) * step(tn, vec3(t1)) * step(vec3(t0 - 1e-4), tn);
    vec3 th = mix(vec3(1e9), tn, ok);
    float tb = min(th.x, min(th.y, th.z));
    // Curtains of loose threads in the walls between beams, open in the middle.
    for (int j = 0; j < 3; j++) {
      float t = m[j];
      if (t <= max(t0, 0.02) || t >= min(t1, tb)) continue;
      vec3 p = uCam + rd * t;
      vec2 q = j == 0 ? p.yz : j == 1 ? p.zx : p.xy;
      vec2 fq = floor(q);
      float id = h3(vec3(fq, cell[j] + float(j) * 71.0));
      if (id > 0.62) continue;
      vec2 g = abs(fract(q) - 0.5);
      bool flip = id > 0.31;
      float u = flip ? q.y : q.x, s = flip ? q.x : q.y;
      float e = flip ? g.y : g.x;
      float open = smoothstep(0.20, 0.43, e);
      float fade = exp(-t * 0.21) * smoothstep(uReveal, uReveal - 2.0, t) * smoothstep(0.02, 0.35, t);
      float px = t * uPix / max(abs(rd[j]), 0.12);
      if (open > 0.0) col += threads(u, s, id * 13.0, 46.0, px) * open * fade * 0.055;
    }
    if (tb < 1e8) {
      hit = tb;
      vec3 p = uCam + rd * tb, l = p - cell, n; float s, u;
      if (tb == th.x)      { s = p.x; if (a.y > a.z) { n = vec3(0, -sg.y, 0); u = l.z; } else { n = vec3(0, 0, -sg.z); u = l.y; } }
      else if (tb == th.y) { s = p.y; if (a.x > a.z) { n = vec3(-sg.x, 0, 0); u = l.z; } else { n = vec3(0, 0, -sg.z); u = l.x; } }
      else                 { s = p.z; if (a.x > a.y) { n = vec3(-sg.x, 0, 0); u = l.y; } else { n = vec3(0, -sg.y, 0); u = l.x; } }
      float px = tb * uPix / max(abs(dot(rd, n)), 0.08);
      float seed = h3(vec3(cell - n * 3.0) * (vec3(1.0) - vec3(tb == th.x, tb == th.y, tb == th.z)) + 5.0) * 23.0;
      vec3 e = threads(u, s, seed, 150.0, px) * 0.11 + threads(u, s, seed + 3.0, 38.0, px) * 0.16;
      // Worn, stretched material between the threads, lit by the rooms.
      float grain = n2(vec2(u * 210.0, s * 3.0)) * 0.6 + n2(vec2(u * 60.0 + 9.0, s * 0.8)) * 0.7;
      float gf = smoothstep(0.02, 0.004, px);
      vec3 alb = vec3(0.30, 0.20, 0.13) * mix(0.65, grain, gf);
      e += alb * (light(uL0, p, n) + light(uL1, p, n) + vec3(0.010, 0.006, 0.004));
      // Beams darken where they meet, and catch light along their edges.
      vec3 al = abs(l);
      float corner = max(min(al.x, al.y), max(min(al.x, al.z), min(al.y, al.z)));
      float mx = max(al.x, max(al.y, al.z));
      e *= mix(0.35, 1.0, smoothstep(W, W * 2.6, mx));
      float edge = smoothstep(W - 0.004 - px * 1.5, W - px * 0.5, abs(u));
      e += ember(0.75) * edge * 0.10 * (0.3 + n1(s * 3.0 + seed)) * min(1.0, 0.006 / max(px, 1e-4) + 0.2) * smoothstep(W, W * 1.6, mx);
      float show = smoothstep(uReveal, uReveal - 1.5, tb);
      col += e * exp(-tb * 0.21) * show;
      cover = show;
      break;
    }
    if (t1 > 14.0 || t1 > uReveal) break;
    t0 = t1;
    cell += sg * step(far, vec3(t1));
  }
  float d = hit > 0.0 ? mix(14.0, hit, cover) : 14.0; // beams not there yet leave no outline in the haze
  float air = 1.0 - exp(-d * 0.12);
  // Haze: the glow of everything too far away to make out.
  col += vec3(0.034, 0.0135, 0.0042) * air * air * uFog;
  // Far down each corridor the light of the rest runs together.
  vec3 ar = abs(rd);
  float down = 1.0 - max(ar.x, max(ar.y, ar.z));
  col += (vec3(0.62, 0.30, 0.11) * exp(-down * 1500.0) + vec3(0.16, 0.065, 0.02) * exp(-down * 260.0)) * uFog * smoothstep(2.5, 11.0, d);
  float alpha = max(cover, uFog);
  o = vec4(max(col, 0.0), alpha);
}`;

const POINT_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPos;  // position, random
layout(location = 1) in vec4 aNor;  // normal (0 for lines), tone
layout(location = 2) in float aTag; // part of the object, for its motion
uniform vec3 uCam, uR, uU, uF, uObj;
uniform vec3 uOR, uOU, uOF; // the object's own axes
uniform vec2 uSize, uShift, uMouse;
uniform float uTan, uTime, uForm, uGain, uPxl;
uniform int uKind;
out vec3 vCol;
float h(float n) { return fract(sin(n * 78.233) * 43758.5453); }
vec3 tone(float t) {
  if (t > 1.5) return vec3(0.40, 0.62, 1.0);
  return t < 0.5 ? mix(vec3(1.0, 0.20, 0.03), vec3(1.0, 0.45, 0.12), t * 2.0) : mix(vec3(1.0, 0.45, 0.12), vec3(1.0, 0.80, 0.52), t * 2.0 - 1.0);
}
void main() {
  vec3 p = aPos.xyz, n = aNor.xyz;
  float r = aPos.w, b = 1.0;
  if (uKind == 0) { // cap: the tassel swings
    if (aTag > 0.0) { float s = aTag * aTag * 0.16; p.x += sin(uTime * 1.3 + aTag) * s; p.z += cos(uTime * 1.05) * s * 0.7; }
  } else if (uKind == 1) { // chip: signals run along the traces
    if (aTag > 0.0) b = 0.35 + 3.2 * exp(-pow((fract(aTag - uTime * 0.22) - 0.5) * 7.0, 2.0));
  } else if (uKind == 2) { // plant: leaves sway, the sensor transmits
    if (aTag > 1.0) b = 0.15 + 2.6 * exp(-pow((fract(aTag - uTime * 0.45) - 0.5) * 5.0, 2.0));
    else if (aTag > 0.0) { float s = aTag * aTag * 0.09; p.x += sin(uTime * 0.9 + p.z * 3.0) * s; p.z += cos(uTime * 0.7 + p.x * 3.0) * s; }
  } else if (uKind == 3) { // network: a pass of activity, layer by layer
    b = 0.35 + 2.4 * exp(-pow((fract(aTag - uTime * 0.28) - 0.5) * 6.0, 2.0));
  } else if (uKind == 4) { // two voices, talking at the same time
    float who = aTag < 0.0 ? -1.0 : 1.0, z = abs(aTag);
    float env = exp(-p.x * p.x * 1.9);
    float x = p.x * 7.0 - uTime * 1.6 * who;
    float w = sin(x + z * 2.2) * 0.5 + sin(x * 2.3 + z * 5.0 + who) * 0.32 + sin(x * 4.7 - z * 3.0) * 0.18;
    float talk = 0.45 + 0.55 * sin(uTime * (who > 0.0 ? 0.9 : 0.63) + p.x * 1.4 + who);
    p.y += w * env * (0.18 + 0.6 * talk * talk);
    b = 0.5 + 1.1 * abs(w) * env;
  } else if (uKind == 5) { // body: only the shape changes, never the face
    float s = sin(uTime * 0.7) * smoothstep(0.62, 0.42, p.y);
    float belly = exp(-pow((p.y - 0.12) * 3.2, 2.0));
    p.x *= 1.0 + s * (0.17 + 0.22 * belly); p.z *= 1.0 + s * (0.20 + 0.5 * belly);
  } else if (uKind == 6) { // road: take the car ahead away, and the future changes
    float gone = smoothstep(-0.35, 0.35, sin(uTime * 0.75));
    if (aTag > 2.5) b = 0.12 + 2.0 * gone;            // the path if it is gone
    else if (aTag > 1.5) b = 0.12 + 2.0 * (1.0 - gone); // the path if it is there
    else if (aTag > 0.5) { b = 1.0 - gone * 0.97; p += (vec3(h(r * 9.0), h(r * 7.0), h(r * 5.0)) - vec3(0.5, 0.2, 0.5)) * gone * 0.5; }
    if (aTag > 1.5) b *= 0.5 + 1.5 * exp(-pow((fract(p.z * 0.6 + uTime * 0.5) - 0.5) * 4.0, 2.0));
  }
  vec3 wp = uOR * p.x + uOU * p.y + uOF * p.z, wn = uOR * n.x + uOU * n.y + uOF * n.z;
  // Arriving, every point is pulled out of one of the beams around the room.
  float late = clamp(uForm * 1.5 - r * 0.5, 0.0, 1.0);
  late = late * late * (3.0 - 2.0 * late);
  float e1 = h(r * 31.0) > 0.5 ? 0.5 : -0.5, e2 = h(r * 57.0) > 0.5 ? 0.5 : -0.5, al = (h(r * 13.0) - 0.5) * 2.2;
  float ax = h(r * 71.0) * 3.0;
  vec3 from = ax < 1.0 ? vec3(al, e1, e2) : ax < 2.0 ? vec3(e1, al, e2) : vec3(e1, e2, al);
  vec3 obj = uObj + wp * ${SIZE.toFixed(3)};
  vec3 w = mix(uObj + from, obj, late);
  w += (vec3(h(r * 3.0), h(r * 5.0), h(r * 11.0)) - 0.5) * 0.12 * sin(3.14159 * late);
  vec3 v = w - uCam;
  float z = dot(v, uF);
  if (z < 0.03 || uForm <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = vec3(0.0); return; }
  vec2 s = vec2(dot(v, uR) * uSize.y / uSize.x, dot(v, uU)) / (z * uTan) + uShift;
  // The pointer pushes the light aside.
  vec2 dm = (s - uMouse) * vec2(uSize.x / uSize.y, 1.0);
  float near = exp(-dot(dm, dm) * 60.0) * late;
  s += normalize(dm + 1e-4) * near * 0.05 * (0.4 + r) * vec2(uSize.y / uSize.x, 1.0);
  // Surfaces glow at their rim and hide what is behind them.
  float shade = 1.0;
  if (dot(n, n) > 0.1) {
    float c = dot(normalize(wn), -normalize(v));
    shade = c < 0.0 ? 0.10 : 0.30 + 1.25 * pow(1.0 - c, 2.0) + 0.35 * max(dot(normalize(wn), normalize(uU * 0.8 - uR * 0.5)), 0.0);
  }
  shade = mix(0.7, shade, late);
  float size = (0.0032 + 0.0034 * h(r * 19.0)) / (z * uTan) * uSize.y * 0.5 * uPxl;
  float px = max(size, 1.5);
  gl_PointSize = px * 2.0;
  gl_Position = vec4(s, 0.0, 1.0);
  float tw = 0.75 + 0.5 * h(r * 23.0 + floor(uTime * 2.0 + r * 9.0) * 0.01);
  vCol = tone(aNor.w) * b * shade * tw * uGain * min(1.0, size * size / (px * px)) * (1.0 + near * 1.5) * smoothstep(0.0, 0.15, uForm);
}`;
const POINT_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vCol; out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d = dot(q, q);
  if (d > 1.0) discard;
  o = vec4(vCol * exp(-d * 3.5) * (1.0 - d), 0.0);
}`;

export function createTesseract(gl, isMobile) {
  const link = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('tesseract shader: ' + gl.getShaderInfoLog(s));
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('tesseract link: ' + gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const { name } = gl.getActiveUniform(p, i);
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  };
  const TRI = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const lattice = link(TRI, FS), points = link(POINT_VS, POINT_FS);

  // Objects are built the first time they are about to be seen.
  const built = [];
  function object(i) {
    if (built[i]) return built[i];
    const data = SHAPES[i].make(isMobile ? 9000 : 20000);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const [loc, n, off] of [[0, 4, 0], [1, 4, 16], [2, 1, 32]]) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 36, off);
    }
    gl.bindVertexArray(null);
    return (built[i] = { vao, n: data.length / 9 });
  }

  const S = { on: false, full: false, u: -1, cam: null, screen: null };
  // t: 0..1 through the interior. env: { time, mx, my, aspect, phone, az, el, zoom }
  S.update = (t, env) => {
    S.on = t > 0 && t < 1;
    S.full = false;
    if (!S.on) { S.screen = null; return; }
    const u = t * STATIONS;
    const c = pathAt(u);
    const enter = smooth(0, 0.34, u), leave = smooth(STATIONS - 0.42, STATIONS - 0.02, u);
    S.u = u;
    S.reveal = 15 * Math.min(enter, 1 - leave);
    S.fog = smooth(0, 0.16, u) * (1 - smooth(STATIONS - 0.4, STATIONS - 0.12, u));
    S.full = S.fog >= 0.999;
    const wide = Math.min(1, env.aspect / 1.6);
    const tan = Math.min(1.35, 0.66 * Math.pow(1 / wide, 0.45)) * (1 + 0.32 * c.fly) * env.zoom;
    // Looking around: the head turns a little with the pointer.
    let f = c.f, up = c.up, r = cross(f, up);
    f = rot(f, up, -env.mx * 0.05); f = rot(f, r, -env.my * 0.04);
    r = cross(f, up); const rl = Math.hypot(...r); r = r.map((x) => x / rl); up = cross(r, f);
    let pos = add(add(c.pos, r, env.mx * 0.03), up, -env.my * 0.02);
    // Desktop: rooms sit right of the text. Phones: above it.
    const shift = env.phone ? [0, 0.36] : [0.34 * Math.min(1, env.aspect / 1.5), 0.02];
    S.cam = { pos, f, r, up, tan, shift, u, i: c.i, fly: c.fly };
    // The object ahead: the one here, or the next once we have turned to it.
    S.draws = [];
    const lights = [[0, 0, 0, 0], [0, 0, 0, 0]];
    for (let i = Math.max(1, c.i); i <= Math.min(STATIONS - 1, c.i + 1); i++) {
      const x = u - i; // negative while approaching
      const form = smooth(-0.24, 0.03, x) * (1 - smooth(STOP + 0.02, STOP + 0.2, x));
      if (form > 0) S.draws.push({ i, form });
      const L = lights[i - Math.max(1, c.i)];
      L.splice(0, 4, ...stations[i].obj, 0.05 + 0.22 * smooth(-0.35, 0.03, x) * (1 - smooth(STOP, STOP + 0.3, x)));
    }
    S.lights = lights;
    // Where the room's object is on screen (CSS fractions): the words come from it.
    const at = c.k > 0.5 && c.i < STATIONS - 1 ? stations[c.i + 1] : stations[c.i];
    const v = add(at.obj, pos, -1), z = Math.max(0.2, dot(v, f));
    S.screen = { x: 0.5 + 0.5 * (dot(v, r) / (z * tan * env.aspect) + shift[0]), y: 0.5 - 0.5 * (dot(v, up) / (z * tan) + shift[1]), R: (0.5 * SIZE) / (z * tan) };
    S.env = env;
  };

  S.draw = (target, vao) => {
    if (!S.on) return;
    const c = S.cam, e = S.env;
    const common = (u) => {
      gl.uniform2f(u.uSize, target.w, target.h);
      gl.uniform2fv(u.uShift, c.shift);
      gl.uniform3fv(u.uCam, c.pos); gl.uniform3fv(u.uR, c.r); gl.uniform3fv(u.uU, c.up); gl.uniform3fv(u.uF, c.f);
      gl.uniform1f(u.uTan, c.tan); gl.uniform1f(u.uTime, e.time);
    };
    gl.useProgram(lattice.p);
    common(lattice.u);
    gl.uniform1f(lattice.u.uPix, (2 * c.tan) / target.h);
    gl.uniform1f(lattice.u.uReveal, S.reveal);
    gl.uniform1f(lattice.u.uFog, S.fog);
    gl.uniform4fv(lattice.u.uL0, S.lights[0]);
    gl.uniform4fv(lattice.u.uL1, S.lights[1]);
    if (S.full) gl.disable(gl.BLEND);
    else { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (S.draws.length) {
      gl.useProgram(points.p);
      const u = points.u;
      common(u);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform2f(u.uMouse, e.touch ? 9 : e.mx, e.touch ? 9 : -e.my);
      gl.uniform1f(u.uPxl, 1);
      for (const d of S.draws) {
        const st = stations[d.i], shape = SHAPES[d.i - 1], ob = object(d.i - 1);
        // Dragging turns the object; otherwise it sways to show its depth.
        const base = shape.yaw + (shape.sway ?? 0.35) * Math.sin(e.time * 0.35) + e.az;
        const r0 = cross(st.f, st.up), back = st.f.map((x) => -x);
        let ox = rot(r0, st.up, base), oz = rot(back, st.up, base), oy = st.up;
        const tilt = shape.pitch + e.el;
        [ox, oy, oz] = [ox, oy, oz].map((a) => rot(a, r0, tilt));
        gl.uniform3fv(u.uObj, st.obj);
        gl.uniform3fv(u.uOR, ox); gl.uniform3fv(u.uOU, oy); gl.uniform3fv(u.uOF, oz);
        gl.uniform1i(u.uKind, d.i - 1);
        gl.uniform1f(u.uForm, d.form);
        gl.uniform1f(u.uGain, (shape.gain ?? 1) * 0.55 * (isMobile ? 1.6 : 1));
        gl.bindVertexArray(ob.vao);
        gl.drawArrays(gl.POINTS, 0, ob.n);
      }
      gl.bindVertexArray(vao);
    }
    gl.disable(gl.BLEND);
  };
  // Build the objects ahead of time, one per idle slot, so none causes a hitch.
  let warm = 0;
  S.warm = () => { if (warm < SHAPES.length) { object(warm++); return true; } return false; };
  return S;
}
