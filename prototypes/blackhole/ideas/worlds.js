// Preview of four ways to show a moment inside the tesseract.
//   0 windows: the gap between the beams opens onto the real place
//   1 wall:    a wall of rods pushes the moment out into the room
//   2 dust:    dust falls through the light and settles into it
//   3 time:    a solid thing, with every moment of it side by side
// Each draws into its own target (colour + depth) at a capped size, and is then
// laid into the lattice, behind any beam that is nearer.
import { NOISE, SHAPES_GLSL, bakeShapes } from './shapes.js';

const TRI = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
// Coordinates here are the room's own: x right, y up, z towards the viewer,
// the middle of the room at 0, its beams along the edges of a unit cube.
const HEAD = `#version 300 es
precision highp float;
uniform vec2 uSize, uShift, uMouse;
uniform vec3 uRo, uR, uU, uF;
uniform float uTan, uTime, uForm, uAge, uTurn;
uniform int uKind; // 0 onion field, 1 two voices, 2 Odo, 3 the road
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oD;
${NOISE}
vec3 ray(vec2 px) { vec2 n = (px / uSize * 2.0 - 1.0 - uShift) * vec2(uSize.x / uSize.y, 1.0) * uTan; return normalize(uF + n.x * uR + n.y * uU); }
float sat(float x) { return clamp(x, 0.0, 1.0); }
`;

// ---------------------------------------------------------------- 0 windows
const WINDOW_FS = HEAD + SHAPES_GLSL + /* glsl */ `
const vec3 SUN = normalize(vec3(0.20, 0.105, -1.0));
// --- An onion field at dawn
float soil(vec2 p) {
  float r = cos(p.x * 6.2832 / 0.62);
  return -0.455 + 0.050 * r + 0.018 * (n2(p * 9.0) - 0.5) + 0.016 * (n2(p * 27.0) - 0.5) + 0.006 * (n2(p * 80.0) - 0.5);
}
vec3 sky(vec3 rd) {
  float s = max(dot(rd, SUN), 0.0), y = max(rd.y, 0.0);
  vec3 c = mix(vec3(1.05, 0.46, 0.17), vec3(0.34, 0.30, 0.36), smoothstep(0.0, 0.16, y));
  c = mix(c, vec3(0.07, 0.12, 0.24), smoothstep(0.10, 0.50, y));
  float cl = fbm(vec2(rd.x * 3.2, rd.y * 15.0) + vec2(uTime * 0.006, 1.7));
  cl = smoothstep(0.46, 0.80, cl) * smoothstep(0.015, 0.10, y);
  c = mix(c, mix(vec3(1.5, 0.52, 0.20), vec3(0.24, 0.17, 0.24), smoothstep(0.03, 0.30, y)), cl * 0.75);
  c += vec3(1.0, 0.50, 0.18) * (0.9 * pow(s, 22.0) + 1.5 * pow(s, 200.0) + 5.0 * pow(s, 2400.0)) + vec3(14.0, 9.0, 4.5) * smoothstep(0.99980, 0.99988, s);
  // Trees along the far edge of the field.
  float tr = 0.016 + 0.022 * fbm(vec2(rd.x * 26.0, 3.0)) + 0.010 * n1(rd.x * 190.0);
  return mix(c, vec3(0.20, 0.105, 0.085) + vec3(0.9, 0.36, 0.10) * pow(s, 40.0), smoothstep(tr + 0.003, tr - 0.003, rd.y));
}
const vec2 GAP = vec2(0.62, 0.36);
const vec3 POST = vec3(0.235, -0.10, -1.62);
float plants(vec3 p, out vec3 q) {
  vec2 id = vec2(round(p.x / GAP.x), round(p.z / GAP.y));
  vec2 w = vec2(h2(id + 3.1), h2(id + 17.7));
  float s = 0.300 + 0.07 * w.x;
  vec3 c = vec3(id.x * GAP.x + (w.y - 0.5) * 0.06, -0.408 + 0.52 * s, id.y * GAP.y + (w.x - 0.5) * 0.08);
  q = (p - c) / s;
  float sway = sin(uTime * 1.3 + id.x * 2.0 + id.y * 1.1 + 3.0 * n1(uTime * 0.5 + id.y)) * 0.05 * max(q.y, 0.0);
  q.x += sway; q.z += sway * 0.5; q.xz *= rot(w.x * 6.28);
  if (id.y * GAP.y > -0.75) return 1.0; // keep clear of the window
  return sdOnion(q) * s * 0.85;
}
float sensor(vec3 p, out float m) {
  vec3 q = p - POST; m = 0.0;
  float d = max(length(q.xz) - 0.006, abs(q.y + 0.17) - 0.17);
  vec3 b = abs(q - vec3(0, 0.0, 0)) - vec3(0.034, 0.045, 0.022); float k = length(max(b, 0.0)) + min(max(b.x, max(b.y, b.z)), 0.0) - 0.004;
  if (k < d) { d = k; m = 1.0; }
  vec3 e = q - vec3(0, 0.075, 0); e.yz *= rot(-0.55); e = abs(e) - vec3(0.058, 0.003, 0.038); k = length(max(e, 0.0)) + min(max(e.x, max(e.y, e.z)), 0.0) - 0.001;
  if (k < d) { d = k; m = 2.0; }
  return d;
}
float fieldMap(vec3 p, out int id, out vec3 q, out float m) {
  float g = (p.y - soil(p.xz)) * 0.75, a = p.y < 0.16 ? plants(p, q) : max(p.y - 0.10, 0.02), s = sensor(p, m);
  id = g < a ? 0 : 1; if (s < min(g, a)) id = 2;
  return min(s, min(g, a));
}
vec3 field(vec3 ro, vec3 rd) {
  float t = 0.0, d = 1.0; int id = 0; vec3 q; float m; bool hit = false;
  for (int i = 0; i < 110; i++) {
    vec3 p = ro + rd * t; d = fieldMap(p, id, q, m);
    if (d < 0.0006 * (1.0 + t)) { hit = true; break; }
    t += d; if (t > 11.0 || p.y > 0.3) break;
  }
  vec3 far = sky(rd), c = far;
  if (hit) {
    vec3 p = ro + rd * t, n; int k; vec3 z; float mm; vec2 e = vec2(0.0012 * (1.0 + t), 0);
    n = normalize(vec3(fieldMap(p + e.xyy, k, z, mm), fieldMap(p + e.yxy, k, z, mm), fieldMap(p + e.yyx, k, z, mm)) - fieldMap(p, k, z, mm));
    float sh = 1.0, u = 0.02;
    for (int i = 0; i < 22; i++) { vec3 x = p + n * 0.004 + SUN * u; float h = fieldMap(x, k, z, mm); sh = min(sh, 9.0 * h / u); u += clamp(h, 0.012, 0.16); if (sh < 0.01 || x.y > 0.16) break; }
    sh = sat(sh);
    float ao = sat(0.25 + fieldMap(p + n * 0.05, k, z, mm) / 0.05 * 0.75), nl = max(dot(n, SUN), 0.0);
    float back = pow(max(dot(rd, SUN), 0.0), 3.0);
    vec3 key = vec3(3.6, 1.75, 0.72), amb = mix(vec3(0.10, 0.085, 0.10), vec3(0.23, 0.26, 0.38), n.y * 0.5 + 0.5) * ao;
    if (id == 0) {
      float w = n2(p.xz * 14.0); vec3 al = mix(vec3(0.115, 0.066, 0.040), vec3(0.060, 0.034, 0.022), w);
      c = al * (key * nl * sh + amb * 1.5) + key * 0.05 * back * sh * pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    } else if (id == 1) {
      float leaf = smoothstep(-0.34, -0.10, q.y); vec3 al = mix(mix(vec3(0.62, 0.38, 0.22), vec3(0.50, 0.42, 0.22), sat(q.y * 3.0 + 1.9)), vec3(0.10, 0.23, 0.075), leaf);
      al *= 0.8 + 0.4 * n1(atan(q.z, q.x) * 9.0);
      c = al * (key * nl * sh + amb * 1.7) + mix(vec3(0.30, 0.12, 0.03), vec3(0.56, 0.74, 0.10), leaf) * key * 0.42 * back * (0.25 + 0.75 * sh);
      c += key * 0.55 * pow(1.0 - max(dot(n, -rd), 0.0), 4.0) * back * (0.3 + 0.7 * sh);
    } else {
      vec3 al = m < 0.5 ? vec3(0.16, 0.11, 0.07) : m < 1.5 ? vec3(0.62, 0.60, 0.55) : vec3(0.02, 0.03, 0.06);
      c = al * (key * nl * sh + amb * 2.0) + key * 0.4 * pow(1.0 - max(dot(n, -rd), 0.0), 4.0) * back;
      if (m > 1.5) c += far * 0.10;
    }
    float s = max(dot(rd, SUN), 0.0);
    vec3 mist = mix(vec3(0.34, 0.20, 0.15), vec3(1.25, 0.56, 0.22), pow(s, 7.0));
    float low = exp(-max(p.y + 0.42, 0.0) * 5.0);
    c = mix(c, mist, (1.0 - exp(-t * (0.045 + 0.10 * low))) * 0.92);
  }
  // The sensor reports: a small blink.
  vec3 L = POST + vec3(0.016, 0.018, 0.027) - ro; float a = dot(L, rd), r2 = dot(L - rd * a, L - rd * a), on = exp(-fract(uTime * 0.45) * 7.0);
  if (!hit || t > a - 0.03) c += vec3(0.25, 0.75, 1.0) * on * (0.000030 / (r2 + 0.0000035) + 0.00035 / (r2 + 0.0012));
  return c * 0.62;
}
// --- Two voices: two lamps over still water, each one's ripples crossing the other's
const vec3 LA = vec3(-0.235, 0.085, -1.55), LB = vec3(0.275, 0.165, -1.95);
float ripple(vec2 p, vec3 L, float s, float f) {
  float d = length(p - L.xz), t = uTime - d * 1.05, v = voice(t, s);
  return v * sin(d * f - uTime * f * 0.95) * exp(-d * 0.55) / (1.0 + d * 1.4);
}
float waves(vec2 p) { return 0.0190 * (ripple(p, LA, 1.0, 46.0) + ripple(p, LB, 2.0, 62.0)) + 0.0007 * (n2(p * 7.0 + uTime * 0.25) + n2(p.yx * 15.0 - uTime * 0.3)); }
vec3 lamps(vec3 p, vec3 rd, float rough) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec3 L = i == 0 ? LA : LB, w = L - p; float a = dot(w, rd); if (a < 0.0) continue;
    float v = voice(uTime, i == 0 ? 1.0 : 2.0), r = length(w - rd * a), R = 0.060;
    vec3 tint = i == 0 ? vec3(1.0, 0.50, 0.17) : vec3(0.30, 0.56, 1.0);
    float glass = smoothstep(R + rough, R - rough, r), rim = pow(sat(r / R), 5.0) * glass;
    c += tint * (glass * (0.35 + 2.6 * v) + rim * 1.2 * (0.3 + v)) + mix(tint, vec3(1.0), 0.6) * 16.0 * v * exp(-r * r * 5200.0);
    c += tint * (0.0030 * (0.25 + 1.5 * v) / (r * r + 0.006));
    // The wire it hangs on.
    vec2 n = vec2(w.x - rd.x * (w.z / rd.z), 0.0); float yy = p.y + rd.y * (w.z / rd.z);
    if (yy > L.y + R) c += tint * 0.05 * smoothstep(0.0035, 0.001, abs(n.x)) * exp(-(yy - L.y) * 5.0);
  }
  return c;
}
vec3 night(vec3 rd) {
  float y = abs(rd.y); vec3 c = mix(vec3(0.040, 0.036, 0.040), vec3(0.006, 0.008, 0.014), smoothstep(0.0, 0.30, y));
  float hill = 0.022 + 0.045 * fbm(vec2(rd.x * 5.0 + 2.0, 0.0)); c *= mix(0.25, 1.0, smoothstep(hill - 0.004, hill + 0.004, y));
  vec2 g = rd.xy / -rd.z * 90.0, i = floor(g); float s = h2(i); c += vec3(0.9, 0.85, 0.8) * step(0.993, s) * 0.28 * exp(-dot(fract(g) - 0.5, fract(g) - 0.5) * 30.0) * step(hill, y);
  return c;
}
vec3 water(vec3 ro, vec3 rd) {
  const float Y = -0.27;
  vec3 c = night(rd) + lamps(ro, rd, 0.0025);
  if (rd.y < -0.004) {
    float t = (Y - ro.y) / rd.y; vec3 p = ro + rd * t; float e = 0.0015 + 0.0016 * t;
    float h = waves(p.xz); vec3 n = normalize(vec3(h - waves(p.xz + vec2(e, 0)), e, h - waves(p.xz + vec2(0, e))));
    vec3 r = reflect(rd, n); r.y = abs(r.y);
    float fr = 0.03 + 0.97 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
    c = vec3(0.0035, 0.0055, 0.0075);
    c += (night(r) + lamps(p, r, 0.012)) * mix(fr, 1.0, 0.24);
    for (int i = 0; i < 2; i++) { // light spread in the water
      vec3 L = (i == 0 ? LA : LB) - p; float v = voice(uTime, i == 0 ? 1.0 : 2.0);
      c += (i == 0 ? vec3(1.0, 0.46, 0.15) : vec3(0.25, 0.5, 1.0)) * 0.006 * (0.3 + v) * max(dot(n, normalize(L)), 0.0) / dot(L, L);
    }
    c = mix(c, vec3(0.040, 0.034, 0.036), 1.0 - exp(-t * 0.07));
  }
  return c * 1.25;
}
// --- Odo: a marble figure whose shape changes and who stays the same person
float shape() { return 0.20 + sin(uTime * 0.55) * 0.75; }
const vec3 ST = vec3(0.015, 0.060, -1.30); const float SS = 0.400;
float figMap(vec3 p, out int id) {
  vec3 q = (p - ST) / SS; q.xz *= rot(-0.45 + 0.10 * sin(uTime * 0.2) + uTurn);
  float d = sdBody(q, shape()) * SS, f = p.y + 0.415, w = p.z + 2.15;
  vec3 b = abs(p - vec3(ST.x, -0.370, ST.z)) - vec3(0.150, 0.048, 0.130); float k = length(max(b, 0.0)) + min(max(b.x, max(b.y, b.z)), 0.0) - 0.004;
  id = 0; if (k < d) { d = k; id = 1; } if (min(f, w) < d) { id = f < w ? 2 : 3; d = min(f, w); }
  return d;
}
vec3 gallery(vec3 ro, vec3 rd) {
  const vec3 K = vec3(-0.85, 1.05, -0.25); // the lamp
  float t = 0.0; int id = 0; bool hit = false;
  for (int i = 0; i < 90; i++) { float d = figMap(ro + rd * t, id); if (d < 0.0005) { hit = true; break; } t += d * 0.9; if (t > 7.0) break; }
  if (!hit) return vec3(0.0);
  vec3 p = ro + rd * t, n; int k; vec2 e = vec2(0.0016, 0);
  n = normalize(vec3(figMap(p + e.xyy, k), figMap(p + e.yxy, k), figMap(p + e.yyx, k)) - figMap(p, k));
  vec3 L = K - p; float D = length(L); L /= D;
  float sh = 1.0, u = 0.015; for (int i = 0; i < 40; i++) { float h = figMap(p + n * 0.003 + L * u, k); sh = min(sh, 14.0 * h / u); u += clamp(h, 0.008, 0.12); if (sh < 0.005 || u > D) break; }
  sh = sat(sh); sh = sh * sh * (3.0 - 2.0 * sh);
  float ao = 1.0, a = 0.5; for (int i = 1; i < 5; i++) { float h = 0.025 * float(i * i) * 0.6; ao -= a * max(h - figMap(p + n * h, k), 0.0) / h; a *= 0.6; } ao = sat(ao);
  vec3 aim = normalize(vec3(0.05, -0.02, -1.36) - K); float cone = smoothstep(0.86, 0.975, dot(-L, aim));
  float nl = dot(n, L); vec3 key = vec3(1.0, 0.80, 0.58) * 5.0 * cone / (D * D);
  vec3 al, c; float gloss = 0.0;
  if (id <= 1) {
    vec3 q = (p - ST) * 7.0; float v = fbm(q.xy + q.z + 2.0 * fbm(q.yz)); v = 1.0 - smoothstep(0.0, 0.055, abs(v - 0.5));
    al = mix(vec3(0.80, 0.76, 0.70), vec3(0.50, 0.47, 0.45), v * 0.35); if (id == 1) al *= 0.42; gloss = 0.5;
    c = al * key * (max(nl, 0.0) * sh + 0.06 * sat(nl * 0.5 + 0.5)); // light carries on a little way into marble
    c += al * vec3(1.0, 0.42, 0.20) * key * 0.07 * exp(-abs(nl) * 9.0) * mix(0.3, 1.0, sh);
  } else {
    al = id == 2 ? vec3(0.10, 0.075, 0.058) * (0.8 + 0.4 * n2(vec2(p.x * 3.0, p.z * 40.0))) : vec3(0.15, 0.115, 0.09) * (0.85 + 0.3 * fbm(p.xy * 5.0));
    c = al * key * max(nl, 0.0) * sh; gloss = id == 2 ? 0.35 : 0.0;
  }
  vec3 H = normalize(L - rd); c += key * gloss * sh * (pow(max(dot(n, H), 0.0), 70.0) * 0.35 + pow(max(dot(n, H), 0.0), 9.0) * 0.03);
  c += al * ao * mix(vec3(0.050, 0.030, 0.018), vec3(0.030, 0.034, 0.045), n.y * 0.5 + 0.5) * 1.5;
  c += al * ao * vec3(0.20, 0.30, 0.50) * 0.24 * pow(sat(dot(n, normalize(vec3(0.9, 0.2, -0.5)))), 1.5); // cool edge from the right
  // Dust in the beam of the lamp.
  float g = 0.0; for (int i = 0; i < 10; i++) { float x = (float(i) + h2(gl_FragCoord.xy)) / 10.0 * min(t, 3.2); vec3 w = ro + rd * x - K; float dd = dot(w, w); g += smoothstep(0.88, 0.98, dot(w / sqrt(dd), aim)) / dd; }
  return c + vec3(1.0, 0.76, 0.50) * g * 0.0024 * min(t, 3.2);
}
// --- The road at night, in the wet. First with the car ahead, then without it.
const float RY = -0.40, CYC = 13.0;
float phase() { return mod(uTime, CYC); }
float aheadZ(float t) { return -3.7 + 0.78 * t; }               // how far off the car ahead is
float here(float t) { return t < CYC * 0.5 ? 1.0 : 1.0 - smoothstep(0.5, 1.3, t - CYC * 0.5); }
float swing(float t) { return -0.86 * smoothstep(0.9, 2.5, t) * (1.0 - smoothstep(4.9, 6.3, t)); } // round it, or not
vec3 roadGlow(vec3 ro, vec3 rd, float fuzz, float seed) { // lamps, seen directly or in the road
  vec3 c = vec3(0.0); float run = uTime * 2.6; vec2 s = rd.xy / max(-rd.z, 0.02);
  for (int i = 0; i < 9; i++) for (int j = -1; j <= 1; j += 2) {
    float z = -(float(i) * 2.9 + 2.9 - mod(run, 2.9)) - 0.1; vec3 L = vec3(float(j) * 2.0, 1.02, z) - ro; if (L.z > -0.25) continue;
    vec2 l = L.xy / -L.z, d = s - l; float dist = length(L), k = exp(-dist * 0.060);
    if (fuzz > 0.0) { d.x += seed * 0.022; c += vec3(1.0, 0.56, 0.20) * k * 0.62 / (d.x * d.x * 4200.0 + 1.0) * exp(-abs(d.y) * 2.4) ; }
    else c += vec3(1.0, 0.60, 0.24) * k * (0.00030 / (dot(d, d) + 0.000008 + 0.00022 / (dist * dist)) + 0.00034 / (dot(d, d) + 0.006));
  }
  return c;
}
vec3 nightSky(vec3 rd) {
  vec3 c = mix(vec3(0.066, 0.046, 0.042), vec3(0.008, 0.012, 0.026), smoothstep(0.0, 0.26, abs(rd.y)));
  vec2 g = vec2(rd.x / -rd.z * 34.0, 0.0), i = floor(g); float a = h1(i.x + 7.0), y = 0.008 + 0.050 * h1(i.x * 3.0);
  vec2 d = vec2((fract(g.x) - 0.5) / 34.0, abs(rd.y) - y); c += mix(vec3(1.0, 0.55, 0.22), vec3(0.6, 0.75, 1.0), step(0.7, a)) * 0.35 * a * smoothstep(0.0052, 0.0036, length(d));
  return c;
}
float ahead(vec3 p, float z) { return sdCar((p - vec3(0.0, RY, z)) / 0.62) * 0.62; }
vec3 tail(vec3 ro, vec3 rd, float z, float on, float fuzz, float seed) {
  vec3 c = vec3(0.0); vec2 s = rd.xy / max(-rd.z, 0.02);
  for (int j = -1; j <= 1; j += 2) { vec3 L = vec3(float(j) * 0.185, RY + 0.232, z + 0.62) - ro; if (L.z > -0.2) continue; vec2 d = s - L.xy / -L.z; d.x = max(abs(d.x + seed * 0.016) - 0.055 / -L.z, 0.0);
    c += vec3(1.0, 0.045, 0.02) * (fuzz > 0.0 ? 0.50 / (d.x * d.x * 2600.0 + 1.0) * exp(-abs(d.y) * 4.2) : 0.00042 / (dot(d, d) + 0.0024)) * on; }
  return c;
}
vec3 road(vec3 ro, vec3 rd) {
  float ph = phase(), half_ = CYC * 0.5, lt = ph < half_ ? ph : ph - half_, z = aheadZ(lt), vis = here(ph);
  float x = ph < half_ ? swing(lt) : 0.0; ro.x += x; rd.xy *= rot((ph < half_ ? 1.0 : 0.0) * 0.0);
  float brake = ph < half_ ? 0.55 + 1.2 * smoothstep(0.3, 0.6, lt) * (1.0 - smoothstep(2.6, 3.2, lt)) : 0.55; if (z > 0.1) vis = 0.0;
  vec3 c = nightSky(rd); float tg = 1e5;
  if (rd.y < -0.002) {
    float t = (RY - ro.y) / rd.y; tg = t; vec3 p = ro + rd * t; vec2 w = vec2(p.x, p.z - uTime * 2.6);
    float px = t * 0.003, wet = smoothstep(0.35, 0.65, fbm(w * vec2(1.3, 0.5))), g = n2(w * 60.0) - 0.5, gg = (n2(w * vec2(24.0, 9.0)) - 0.5) * 2.0;
    vec3 al = vec3(0.040, 0.038, 0.038) * (0.8 + 0.7 * g * exp(-t * 0.5));
    float mark = smoothstep(0.020 + px, 0.020 - px, abs(abs(w.x) - 0.47)) * smoothstep(0.02, 0.0, abs(fract(w.y / 1.6) - 0.5) - 0.20) + smoothstep(0.022 + px, 0.022 - px, abs(abs(w.x) - 1.42));
    al = mix(al, vec3(0.50, 0.47, 0.40), mark * (0.55 + 0.35 * n2(w * 30.0)));
    vec3 E = vec3(0.03, 0.028, 0.03);
    for (int i = 0; i < 6; i++) for (int j = -1; j <= 1; j += 2) { float lz = -(float(i) * 2.9 + 2.9 - mod(uTime * 2.6, 2.9)) + 2.8; vec3 L = vec3(float(j) * 2.0, 1.02, lz) - p; float q = dot(L, L); E += vec3(1.0, 0.56, 0.22) * 1.5 * L.y / (q * sqrt(q)); }
    vec2 hl = vec2(p.x - ro.x, -p.z + 0.2); E += vec3(1.0, 0.90, 0.74) * 1.5 * exp(-pow(hl.x / (0.20 + 0.20 * hl.y), 2.0)) / (0.5 + hl.y * hl.y * 0.45); // our own headlights
    E += tail(p + vec3(0, 0.03, 0), vec3(0, 0, -1), z, 0.0, 0.0, 0.0);
    vec2 bd = vec2(p.x, max(z + 0.62 - p.z, p.z - z - 1.6)); if (vis > 0.0 && p.z > z + 0.5) E += vec3(1.0, 0.05, 0.02) * 0.9 * brake * vis * exp(-(p.z - z - 0.6) * 2.2 - p.x * p.x * 8.0);
    float sh = vis * smoothstep(0.34, 0.20, abs(p.x)) * smoothstep(0.68, 0.55, abs(p.z - z)); E *= 1.0 - 0.9 * sh;
    c = al * E;
    vec3 r = vec3(rd.x, -rd.y, rd.z); vec3 pm = vec3(ro.x, 2.0 * RY - ro.y, ro.z); // mirrored eye
    float fr = mix(0.05, 0.30, wet) + 0.55 * pow(1.0 - sat(-rd.y), 9.0); float seed = gg + g * 0.8;
    vec3 rf = roadGlow(pm, r, 1.0, seed) + nightSky(r) * 0.5;
    if (vis > 0.0) { float block = smoothstep(0.30, 0.24, abs(pm.x + r.x * ((z + 0.6 - pm.z) / r.z))) * step(p.z, z + 2.6) * step(z + 0.5, p.z); rf *= 1.0 - 0.75 * vis * block; rf += tail(pm, r, z, brake * vis, 1.0, seed) * step(z + 0.5, p.z); }
    c += rf * fr * (1.0 - 0.6 * mark);
  }
  c += roadGlow(ro, rd, 0.0, 0.0) * (tg < 1e4 ? 0.0 : 1.0);
  if (vis > 0.0 && z < 0.0) {
    // The car itself.
    float t = max((z + 0.72 - ro.z) / rd.z, 0.05), d = 1.0; bool hit = false; float near = 1.0;
    vec3 bb = ro + rd * t; if (abs(bb.x) < 0.6 && bb.y < RY + 0.8) for (int i = 0; i < 56; i++) { d = ahead(ro + rd * t, z); near = min(near, d / t); if (d < 0.0008) { hit = true; break; } t += d; if (t > -z + 3.0) break; }
    if (hit && t < tg) {
      vec3 p = ro + rd * t; vec2 e = vec2(0.002, 0); vec3 n = normalize(vec3(ahead(p + e.xyy, z), ahead(p + e.yxy, z), ahead(p + e.yyx, z)) - ahead(p, z));
      vec3 q = (p - vec3(0, RY, z)) / 0.62, r = reflect(rd, n);
      vec3 k = vec3(0.020, 0.022, 0.030) * (0.7 + n.y); float fr = 0.05 + 0.95 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
      bool glass = q.y > 0.455 && q.y < 0.600 && abs(q.x) < 0.315 - 0.42 * (q.y - 0.455); bool tyre = q.y < 0.25 && abs(q.x) > 0.28 && (abs(q.z + 0.60) < 0.135 || abs(q.z - 0.62) < 0.135);
      vec3 env = vec3(1.0, 0.56, 0.22) * (0.14 * smoothstep(0.1, 0.9, r.y) + 1.6 * pow(sat(r.y), 3.0) * smoothstep(0.35, 0.0, abs(fract((p.z - uTime * 2.6) / 2.9 + 0.5) - 0.5)) * smoothstep(0.1, 0.5, abs(r.x))) + vec3(0.03, 0.028, 0.03);
      k += env * fr * (tyre ? 0.1 : 1.0) + env * (glass ? 0.10 : 0.05);
      k += vec3(1.0, 0.9, 0.75) * 0.16 * max(n.z, 0.0) * smoothstep(0.55, 0.1, q.y) * (tyre ? 0.2 : 1.0) * smoothstep(-5.5, -1.0, z); // our headlights on it
      if (q.z > 0.90) {
        float lamp = smoothstep(0.175, 0.19, abs(q.x)) * smoothstep(0.395, 0.38, abs(q.x)) * smoothstep(0.335, 0.345, q.y) * smoothstep(0.415, 0.405, q.y);
        k = mix(k, vec3(1.7, 0.050, 0.018) * brake * 2.6 * (0.7 + 0.5 * sin(q.y * 260.0) * 0.4), lamp);
        k += vec3(1.5, 0.06, 0.02) * brake * 1.1 * smoothstep(0.17, 0.16, abs(q.x)) * smoothstep(0.006, 0.003, abs(q.y - 0.402));
        float pl = smoothstep(0.10, 0.095, abs(q.x)) * smoothstep(0.026, 0.022, abs(q.y - 0.285)); k = mix(k, vec3(0.16, 0.14, 0.10), pl);
      }
      c = mix(c, k, vis);
    }
    c += tail(ro, rd, z, brake * vis, 0.0, 0.0);
  }
  vec3 flat_ = normalize(vec3(rd.x, 0.004, rd.z)), mist = vec3(0.066, 0.046, 0.042) + roadGlow(ro, flat_, 0.0, 0.0) * 0.8; float t = min(tg, 14.0); c = mix(c, mist, (tg < 1e4 ? 1.0 - exp(-t * 0.022 - pow(t / 12.0, 4.0) * 4.0) : 0.0));
  return c * 1.35;
}
vec3 scene(vec3 ro, vec3 rd) { return uKind == 0 ? field(ro, rd) : uKind == 1 ? water(ro, rd) : uKind == 2 ? gallery(ro, rd) : road(ro, rd); }
void main() {
  vec3 rd = ray(gl_FragCoord.xy);
  o = vec4(0.0); oD = vec4(99.0);
  if (rd.z > -0.05) return;
  float t = (-0.5 - uRo.z) / rd.z; vec3 w = uRo + rd * t;
  if (abs(w.x) > 0.47 || abs(w.y) > 0.47) return;
  // It arrives as threads, like the ones in the walls: each strip of the view is
  // drawn out along its length, and comes back to rest as the place behind it.
  float id = floor((w.x + 0.5) * 120.0), k = h1(id + 3.0) * 0.55 + 0.45 * h1(floor(id / 7.0)), f = sat(uForm * 1.9 - k * 0.9);
  f = f * f * (3.0 - 2.0 * f);
  vec3 q = vec3(w.x, mix((h1(id * 1.7) - 0.5) * 0.5, w.y, f), w.z);
  vec3 c = scene(uRo, normalize(q - uRo));
  c *= mix(0.25 + 2.2 * h1(id * 2.3) * h1(id * 2.3), 1.0, f) * smoothstep(0.0, 0.25, uForm);
  o = vec4(max(c, 0.0), smoothstep(0.0, 0.2, uForm)); oD = vec4(t - 0.02);
}`;

// ------------------------------------------------------- 1 and 2: heights
// What the wall pushes out, and what the dust settles into: a small map of
// heights, traced from the solid shapes each frame, with each cell catching up
// in its own time.
const RELIEF_FS = HEAD + SHAPES_GLSL + /* glsl */ `
uniform sampler2D uPrev; uniform float uDt, uSpan; uniform int uIdea;
// Depth of a turned shape, seen straight on. Returns its height, or -1.
float press(vec2 p, int s, float scale, mat3 M, vec3 c, float a) {
  float z = 1.3;
  for (int i = 0; i < 44; i++) {
    vec3 q = M * vec3(p / scale, z) + c; float d = s == 0 ? sdBody(q, a) : s == 1 ? sdCar(q) : sdOnion(q);
    if (d < 0.003) return z * scale; z -= d * 0.95; if (z < -1.3) break;
  }
  return -9.0;
}
mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0, -s, 0, 1, 0, s, 0, c); }
mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1, 0, 0, 0, c, s, 0, -s, c); }
mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0, -s, c, 0, 0, 0, 1); }
float car2(float p) { return smoothstep(-0.25, 0.25, sin(p)); }
void main() {
  vec2 uv = gl_FragCoord.xy / uSize, p = (uv * 2.0 - 1.0) * uSpan; vec4 was = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0);
  float h = 0.0, tint = 0.0, rnd = h2(gl_FragCoord.xy), rate;
  if (uIdea == 1) {
    h = 0.016 * (sin(p.x * 5.0 - uTime * 0.7 + 2.0 * n2(p * 2.0 + uTime * 0.1)) * sin(p.y * 4.0 + uTime * 0.5)) + 0.014 * rnd + 0.02;
    if (uKind == 0) {
      float g = 0.5 + 0.5 * sin(uTime * 0.45 - 1.2), s = 0.31 + 0.07 * g;
      float z = press(p - vec2(-0.07, -0.11 + 0.03 * g), 2, s, ry(uTime * 0.25 + uTurn), vec3(0), 0.0); if (z > -5.0) { h = max(h, 0.15 + z * 0.62); tint = 1.0; }
      float r = length(p - vec2(0.30, -0.20)), w = exp(-pow((r - fract(uTime * 0.4) * 1.3) * 14.0, 2.0)) * exp(-r * 1.6); if (z < -5.0) { h += 0.085 * w; tint = -w; } if (r < 0.028) { h = 0.25; tint = -1.0; }
    } else if (uKind == 1) {
      // Two recordings, one running each way, where they meet.
      for (int k = 0; k < 2; k++) { float s = float(k) * 2.0 - 1.0, x = p.x * s, T = uTime * 1.5 - (x + 0.5) * 2.4, v = voice(T, 1.0 + float(k)); float col = floor(p.x * 56.0);
        float amp = (0.012 + 0.27 * v * (0.35 + 0.65 * h1(col + floor(T * 0.0) + float(k) * 50.0)) ) * exp(-p.x * p.x * 0.9), y = p.y - 0.135 * (k == 0 ? 1.0 : -1.0);
        float bar = smoothstep(amp + 0.010, amp - 0.010, abs(y)) * smoothstep(0.50, 0.34, abs(fract(p.x * 56.0) - 0.5) + 0.0) ; float up = bar * (0.085 + 0.19 * sqrt(max(1.0 - y * y / (amp * amp + 1e-4), 0.0)) * smoothstep(0.0, 0.15, amp)); if (up > h) { h = up; tint = k == 0 ? 1.0 : -1.0; } }
    } else if (uKind == 2) {
      float z = press(p - vec2(0.0, 0.0), 0, 0.375, ry(0.35 * sin(uTime * 0.35) + uTurn), vec3(0), 0.2 + 0.8 * sin(uTime * 0.7)); if (z > -5.0) { h = 0.15 + z * 1.15; tint = 1.0; }
    } else {
      float gone = car2(uTime * 0.55), S = 0.37; mat3 M = ry(0.50 + uTurn) * rx(-0.52);
      vec3 ro = M * vec3(p / S, 3.0), rd = M * vec3(0, 0, -1); vec3 g = ro + rd * (-ro.y / rd.y); float run = g.z - uTime * 1.5, on = smoothstep(0.62, 0.45, length(p));
      if (rd.y < 0.0 || ro.y > 0.0) { h += on * 0.030 * smoothstep(0.07, 0.03, abs(g.x - 0.95)) + on * 0.030 * smoothstep(0.07, 0.03, abs(g.x + 0.95)) * step(0.45, fract(run * 0.55));
        float path = -1.05 * smoothstep(1.9, 0.9, g.z) * smoothstep(-2.6, -1.2, g.z) * (1.0 - gone), tr = smoothstep(0.075, 0.035, abs(abs(g.x - path) - 0.27)); h = mix(h, 0.060 + 0.018 * sin(run * 9.0), on * tr); tint = -tr * on; }
      float z = press(p, 1, S, M, vec3(0), 0.0); if (z > -5.0) { vec3 q = M * vec3(p, z) / S; float glass = step(0.455, q.y) * step(q.y, 0.595) * (1.0 - smoothstep(0.02, 0.04, abs(q.z - 0.02) - 0.60)) * step(0.035, abs(q.z - 0.02)); float lamps = step(0.90, q.z) * step(0.19, abs(q.x)) * step(0.32, q.y) * step(q.y, 0.43); float k = 0.165 + z * 0.42 - 0.030 * glass + 0.012 * lamps; h = mix(max(h, k), h, gone); tint = mix(1.0, tint, gone); }
    }
    h = mix(0.012 + 0.014 * rnd, h, uForm); rate = mix(3.0, 11.0, rnd);
  } else {
    // Dust on the floor, seen from above: p.y runs away from the viewer.
    h = 0.006 * n2(p * 6.0) + 0.003 * n2(p * 30.0);
    if (uKind == 0) { float z = press(p, 2, 0.34, ry(0.5), vec3(0, 0.25, 0), 0.0); if (z > -5.0) h += 0.016 + 0.34 * max(z, 0.0); float r = length(p - vec2(0.27, -0.13)); h += 0.014 * (0.5 + 0.5 * cos(r * 75.0 - uTime * 1.2)) * smoothstep(0.17, 0.05, r) * step(0.0, 0.17 - r); }
    else if (uKind == 1) {
      float T = uTime * 0.16, i = floor(T), f = smoothstep(0.55, 1.0, fract(T)); vec2 q = p / 0.39 * 1.5708; float s0, s1;
      for (int k = 0; k < 2; k++) { float w = mod(i + float(k), 5.0); vec2 m = w < 0.5 ? vec2(3, 5) : w < 1.5 ? vec2(2, 7) : w < 2.5 ? vec2(4, 6) : w < 3.5 ? vec2(1, 6) : vec2(5, 8);
        float v = cos(m.x * q.x) * cos(m.y * q.y) + (mod(w, 2.0) < 0.5 ? -1.0 : 1.0) * cos(m.y * q.x) * cos(m.x * q.y); if (k == 0) s0 = v; else s1 = v; }
      float v = mix(s0, s1, f); h += 0.034 * exp(-v * v * 26.0) * smoothstep(0.40, 0.37, max(abs(p.x), abs(p.y)));
    } else if (uKind == 2) { float z = press(p, 0, 0.375, ry(0.0), vec3(0), 0.25 + 0.75 * sin(uTime * 0.6)); if (z > -5.0) h += 0.010 + 0.62 * max(z, 0.0); }
    else {
      float T = mod(uTime, 12.0), gone = step(6.0, T), lt = mod(T, 6.0), head = -0.42 + 0.19 * lt; // tracks being driven
      float path = -0.15 * exp(-pow((p.y - 0.06) * 6.0, 2.0)) * (1.0 - gone);
      float tr = 1e3; tr = abs(abs(p.x - path) - 0.045); float in_ = smoothstep(head, head - 0.02, p.y) * smoothstep(-0.42, -0.35, p.y);
      h += 0.010; h += in_ * (-0.016 * smoothstep(0.016, 0.010, tr) + 0.006 * smoothstep(0.010, 0.0, abs(tr - 0.020)) + 0.005 * smoothstep(0.014, 0.0, tr) * step(0.5, fract(p.y * 60.0)));
      float z = press((p - vec2(0.0, 0.09)), 1, 0.115, rx(1.5708), vec3(0, 0.3, 0), 0.0); if (z > -5.0) h = mix(0.02 + 0.55 * max(z + 0.03, 0.0), h, gone * smoothstep(0.0, 1.2, lt)) ;
    }
    h = mix(0.005 + 0.006 * n2(p * 6.0), h, uForm); rate = mix(0.8, 3.0, rnd);
  }
  float k = 1.0 - exp(-uDt * rate); if (was.b < 0.5) k = 1.0;
  // Dust slumps: no edge is sharper than a slope it can hold.
  float sl = 0.0, sw = 0.0; if (uIdea == 2) for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { float g = exp(-float(x * x + y * y) * 0.42); sl += g * texelFetch(uPrev, clamp(ivec2(gl_FragCoord.xy) + ivec2(x, y), ivec2(0), ivec2(uSize) - 1), 0).r; sw += g; }
  o = vec4(mix(was.r, h, k), mix(was.g, tint, k), 1.0, sw > 0.0 ? sl / sw : 0.0);
}`;

const WALL_FS = HEAD + /* glsl */ `
uniform sampler2D uMap; uniform float uSpan;
const float BACK = -0.66, TOP = 0.40;
vec3 ember(float t) { return t < 0.5 ? mix(vec3(0.95, 0.17, 0.025), vec3(1.0, 0.42, 0.10), t * 2.0) : mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.74, 0.42), t * 2.0 - 1.0); }
ivec2 N; float S;
vec4 cellAt(ivec2 c) { return texelFetch(uMap, clamp(c, ivec2(0), N - 1), 0); }
float top(ivec2 c) { return BACK + cellAt(c).r; }
bool shadeRay(vec2 px, out vec3 col, out float T) {
  vec3 rd = ray(px), ro = uRo; if (rd.z > -0.05) return false;
  float t = (BACK + TOP - ro.z) / rd.z; vec3 p = ro + rd * t;
  ivec2 c = ivec2(floor((p.xy + uSpan) / S)), st = ivec2(sign(rd.xy)); vec2 inv = 1.0 / (rd.xy + vec2(equal(rd.xy, vec2(0))) * 1e-6), nx = ((vec2(c + max(st, 0))) * S - uSpan - ro.xy) * inv, dl = abs(S * inv);
  vec3 n = vec3(0, 0, 1); int ax = 2; bool hit = false; float h = 0.0;
  for (int i = 0; i < 90; i++) {
    if (any(lessThan(c, ivec2(-2))) || any(greaterThan(c, N + 1))) return false;
    h = top(c); float z = ro.z + rd.z * t;
    if (z <= h) { hit = true; if (i == 0) ax = 2; break; }
    float te = min(nx.x, nx.y), tz = (h - ro.z) / rd.z;
    if (tz <= te) { t = tz; ax = 2; hit = true; break; }
    if (nx.x < nx.y) { t = nx.x; nx.x += dl.x; c.x += st.x; ax = 0; } else { t = nx.y; nx.y += dl.y; c.y += st.y; ax = 1; }
  }
  if (!hit) return false;
  p = ro + rd * t; n = ax == 2 ? vec3(0, 0, 1) : ax == 0 ? vec3(-float(st.x), 0, 0) : vec3(0, -float(st.y), 0);
  vec4 d = cellAt(c); vec2 f = (p.xy + uSpan) / S - vec2(c) - 0.5; float id = h2(vec2(c) + 3.0), id2 = h2(vec2(c) * 1.7 + 9.0);
  // The end of each rod has a small bevel.
  vec2 b = smoothstep(vec2(0.30), vec2(0.47), abs(f)) * sign(f); if (ax == 2) n = normalize(vec3(b * 0.9, 1.0));
  vec3 L = vec3(-0.62 + uMouse.x * 0.5, 0.58 + uMouse.y * 0.3, 0.16) - p; float D2 = dot(L, L); L /= sqrt(D2);
  // Shadow: walk over the rods towards the light.
  float sh = 1.0; for (int i = 1; i < 22; i++) { float s = float(i) * S * 0.8 * (1.0 + float(i) * 0.05); vec3 q = p + n * 0.002 + L * s; if (q.z > BACK + TOP) break; sh = min(sh, sat(1.0 - (top(ivec2(floor((q.xy + uSpan) / S))) - q.z) / (0.010 + s * 0.12))); }
  float ao = 1.0; for (int i = 0; i < 8; i++) { float a = float(i) * 0.785 + 0.4; ivec2 k = c + ivec2(round(vec2(cos(a), sin(a)) * (i % 2 == 0 ? 1.0 : 3.0))); ao -= 0.115 * sat((top(k) - p.z) / (S * (i % 2 == 0 ? 2.0 : 5.0))); }
  float side = ax == 2 ? 1.0 : 0.35 + 0.65 * sat(1.0 - (h - p.z) / 0.10);
  vec3 al = mix(vec3(0.155, 0.090, 0.050), vec3(0.34, 0.215, 0.125), id * id) * (ax == 2 ? 0.75 + 0.5 * n2(p.xy * 900.0) : 0.6 + 0.6 * n2(vec2((ax == 0 ? p.y : p.x) * 700.0, p.z * 9.0)));
  al = mix(al, vec3(0.52, 0.38, 0.24), 0.55 * max(d.g, 0.0)); al = mix(al, vec3(0.16, 0.24, 0.40), 0.75 * max(-d.g, 0.0));
  float nl = max(dot(n, L), 0.0); vec3 H = normalize(L - rd), key = vec3(1.0, 0.68, 0.40) * 1.75 / (D2 + 0.16);
  col = al * key * nl * sh + key * sh * 0.16 * pow(max(dot(n, H), 0.0), 26.0) * (0.3 + id2);
  col += al * ao * side * (vec3(0.120, 0.076, 0.048) + vec3(0.10, 0.14, 0.24) * 0.55 * max(dot(n, normalize(vec3(0.8, -0.2, 0.5))), 0.0));
  // A few rods still carry light along them, like the beams do.
  float live = step(0.90, id2) * (0.25 + 0.75 * pow(0.5 + 0.5 * sin(uTime * (0.5 + id) + id * 40.0), 6.0));
  if (ax != 2) col += ember(id) * live * 0.35 * ao * smoothstep(0.35, 0.1, abs(ax == 0 ? f.y : f.x)); else col += ember(id) * live * 0.10 * smoothstep(0.30, 0.05, max(abs(f.x), abs(f.y)));
  col += (d.g < 0.0 ? vec3(0.16, 0.34, 0.85) : vec3(0.95, 0.42, 0.13)) * pow(abs(d.g), 2.0) * 0.11 * (ax == 2 ? 0.35 : 1.0) * smoothstep(0.03, 0.22, h - BACK);
  float far = length(p.xy); col *= mix(1.0, 0.16, smoothstep(0.42, 1.0, far)); T = t; return true;
}
void main() {
  N = textureSize(uMap, 0); S = 2.0 * uSpan / float(N.x); o = vec4(0.0); oD = vec4(99.0); float w = 0.0, T = 99.0;
  for (int i = 0; i < 2; i++) { vec2 j = i == 0 ? vec2(-0.25, 0.2) : vec2(0.25, -0.2); vec3 c; float t; if (shadeRay(gl_FragCoord.xy + j, c, t)) { o.rgb += c; w += 1.0; T = min(T, t); } }
  if (w < 0.5) return; float a = smoothstep(0.0, 0.35, uForm); o = vec4(o.rgb / 2.0 * a, w / 2.0 * a); oD = vec4(T);
}`;

const DUST_FS = HEAD + /* glsl */ `
uniform sampler2D uMap; uniform float uSpan;
const float FL = -0.405; const vec3 SUN = normalize(vec3(0.52, 0.62, -0.42));
float ht(vec2 p) { return texture(uMap, vec2(p.x, -p.y) / uSpan * 0.5 + 0.5).a; }
// Light comes in through the slats above.
float slats(vec3 p) { vec3 q = p + SUN * ((0.5 - p.y) / SUN.y); float a = n1(q.x * 15.0 + 3.0), b = n1(q.x * 47.0 + 20.0); return smoothstep(0.34, 0.58, a * 0.75 + b * 0.30) * smoothstep(0.75, 0.3, abs(q.z + 0.35)); }
void main() {
  vec3 rd = ray(gl_FragCoord.xy), ro = uRo; o = vec4(0.0); oD = vec4(99.0);
  float a = smoothstep(0.0, 0.35, uForm), t = 1e3; vec3 c = vec3(0.0); float cover = 0.0;
  if (rd.y < -0.02) {
    float t0 = (FL + 0.10 - ro.y) / rd.y, t1 = (FL - 0.022 - ro.y) / rd.y; bool hit = false; float dt = (t1 - t0) / 28.0, x = max(t0, 0.0);
    for (int i = 0; i < 30; i++) { vec3 p = ro + rd * x; if (p.y < FL + ht(p.xz)) { hit = true; break; } x += dt; }
    if (hit) for (int i = 0; i < 5; i++) { dt *= 0.5; vec3 p = ro + rd * x; x += p.y < FL + ht(p.xz) ? -dt : dt; }
    vec3 p = ro + rd * x;
    if (hit && max(abs(p.x), abs(p.z)) < 0.47) {
      t = x; cover = 1.0; float e = 0.0032; vec3 n = normalize(vec3(ht(p.xz - vec2(e, 0)) - ht(p.xz + vec2(e, 0)), 2.0 * e, ht(p.xz - vec2(0, e)) - ht(p.xz + vec2(0, e))));
      vec2 g = p.xz * 900.0; float gr = h2(floor(g)), g2 = h2(floor(p.xz * 430.0) + 9.0); n = normalize(n + 0.34 * vec3(gr - 0.5, 0, g2 - 0.5));
      vec3 K = normalize(vec3(-0.70, 0.30, -0.45)); // low side light, to show the relief
      float sh = 1.0; for (int i = 1; i < 20; i++) { float s = float(i) * 0.0075; vec3 q = p + vec3(0, 0.0015, 0) + K * s; sh = min(sh, 1.0 - sat((FL + ht(q.xz) - q.y) / (0.0025 + s * 0.08))); }
      float sun = slats(p) * max(dot(n, SUN), 0.0); vec3 al = mix(vec3(0.44, 0.31, 0.20), vec3(0.66, 0.50, 0.34), gr) * (0.8 + 0.3 * g2);
      float lap = sat((ht(p.xz + 0.012) + ht(p.xz - 0.012) + ht(p.xz + vec2(0.012, -0.012)) + ht(p.xz - vec2(0.012, -0.012))) * 0.25 - ht(p.xz));
      c = al * (vec3(1.0, 0.60, 0.30) * 0.58 * max(dot(n, K), 0.0) * sh + vec3(1.0, 0.78, 0.52) * 0.72 * sun + vec3(0.032, 0.024, 0.022) * (1.0 - 30.0 * lap * 0.5));
      float sp = pow(max(dot(reflect(rd, normalize(n + 0.9 * vec3(gr - 0.5, 0.2, g2 - 0.5))), K), 0.0), 40.0); c += vec3(1.0, 0.78, 0.5) * sp * 1.2 * sh * step(0.90, gr);
      c *= smoothstep(0.47, 0.34, max(abs(p.x), abs(p.z))) * 0.9 + 0.1;
    }
  }
  // Shafts of light, full of dust.
  float g = 0.0, end = min(t, 1.9), j = h2(gl_FragCoord.xy + fract(uTime) * 61.0);
  for (int i = 0; i < 12; i++) { vec3 p = ro + rd * ((float(i) + j) / 12.0 * end); if (max(abs(p.x), abs(p.z)) < 0.62 && abs(p.y) < 0.5) g += slats(p) * (0.6 + 0.8 * n2(p.xy * 7.0 + vec2(0.0, uTime * 0.25))); }
  float ph = 0.45 + 1.1 * pow(max(dot(rd, SUN), 0.0), 3.0); c += vec3(1.0, 0.66, 0.36) * g / 12.0 * end * 0.17 * ph;
  o = vec4(c * a, cover * a); oD = vec4(cover > 0.0 ? t : 1.9);
}`;
const GRAIN_VS = `#version 300 es
precision highp float;
uniform vec2 uSize, uShift; uniform vec3 uRo, uR, uU, uF; uniform float uTan, uTime, uForm;
${NOISE}
const vec3 SUN = normalize(vec3(0.52, 0.62, -0.42));
float slats(vec3 p) { vec3 q = p + SUN * ((0.5 - p.y) / SUN.y); float a = n1(q.x * 15.0 + 3.0), b = n1(q.x * 47.0 + 20.0); return smoothstep(0.34, 0.58, a * 0.75 + b * 0.30) * smoothstep(0.75, 0.3, abs(q.z + 0.35)); }
out vec3 vC;
void main() {
  float i = float(gl_VertexID), a = h1(i * 0.731), b = h1(i * 1.37 + 5.0), s = h1(i * 2.11 + 9.0), v = 0.05 + 0.16 * s * s; bool fall = s > 0.35;
  float life = fract(uTime * v * (fall ? 1.9 : 0.35) + a * 7.0);
  vec3 p = vec3((a - 0.5) * 0.9, 0.5 - life * 0.905, (b - 0.5) * 0.9);
  if (fall) { float k = floor(a * 6.0); p.x = (h1(k + 2.0) - 0.5) * 0.75 + (h1(i * 3.3) - 0.5) * 0.011; p.z = (h1(k + 31.0) - 0.5) * 0.7 + (h1(i * 5.3) - 0.5) * 0.011; p.y = 0.5 - life * life * 0.905; }
  else { p.x += 0.05 * sin(uTime * 0.3 + i); p.z += 0.05 * cos(uTime * 0.23 + i * 2.0); }
  vec3 d = p - uRo; float z = dot(d, uF); if (z < 0.05) { gl_Position = vec4(2); gl_PointSize = 0.0; vC = vec3(0); return; }
  gl_Position = vec4(vec2(dot(d, uR) * uSize.y / uSize.x, dot(d, uU)) / (z * uTan) + uShift, 0, 1);
  float px = (fall ? 0.0008 : 0.0006 + 0.0007 * b) / (z * uTan) * uSize.y; gl_PointSize = max(px, 1.4) * 1.6;
  vC = vec3(1.0, 0.72, 0.44) * (slats(p) * 1.1 + (fall ? 0.20 : 0.05)) * min(1.0, px * px / 1.96) * smoothstep(0.1, 0.7, uForm) * smoothstep(0.0, 0.06, life) * (fall ? 0.9 : 0.7) * smoothstep(0.35, 0.9, z);
}`;
const GRAIN_FS = `#version 300 es
precision highp float; in vec3 vC; layout(location = 0) out vec4 o; layout(location = 1) out vec4 oD;
void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard; o = vec4(vC * (1.0 - d), 0.0); oD = vec4(0.0); }`;

// ------------------------------------------------ 3: every moment at once
const TIME_FS = HEAD + SHAPES_GLSL + /* glsl */ `
vec3 ember(float t) { return t < 0.5 ? mix(vec3(0.95, 0.17, 0.025), vec3(1.0, 0.42, 0.10), t * 2.0) : mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.74, 0.42), t * 2.0 - 1.0); }
float flow() { return uTime * 0.045 + uTurn * 0.25; }
float gone() { return smoothstep(-0.25, 0.25, sin(uTime * 0.55)); }
// The line a car takes through time (up is later).
float swerve(float x) { return -0.055 + 0.175 * exp(-pow((x - 0.02) * 4.2, 2.0)) * (1.0 - gone()); }
vec2 pathA(float y) { float t = y * 2.6; return vec2(-0.055 - 0.19 * (1.0 - gone()) * exp(-t * t * 1.6), -0.11 + 0.10 * t * 0.6); }
vec2 pathB(float y) { return vec2(0.02, 0.10 - 0.05 * y); }
float rect(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float map(vec3 p, out float id, out float late) {
  float d = 9.0; id = 0.0; late = 0.0;
  if (uKind == 2) {
    const float A = 0.082; float u = p.x / A - flow() * 6.0, i0 = round(u);
    for (float k = -1.0; k <= 1.0; k++) { float i = i0 + k, x = (i + flow() * 6.0) * A; vec3 q = vec3(p.x - x, p.y + 0.005, p.z) / 0.385; q.xz = vec2(-q.z, q.x); q.xz *= rot(0.10); float e = sdBody(q, sin(i * 0.42)) * 0.385; if (e < d) { d = e; id = i; } }
  } else if (uKind == 0) {
    const float A = 0.150; float u = p.x / A - flow() * 3.0, i0 = round(u);
    for (float k = -1.0; k <= 1.0; k++) { float i = i0 + k, x = (i + flow() * 3.0) * A, g = smoothstep(-0.95, 0.62, x), s = 0.05 + 0.30 * g; vec3 q = (p - vec3(x, -0.385 + 0.53 * s, 0.0)) / s; q.xz *= rot(i * 1.9); float e = sdOnion(q) * s * 0.9; if (e < d) { d = e; id = i; } }
    float soil = p.y + 0.385 + 0.010 * n2(p.xz * 40.0) + 0.006 * n2(p.xz * 110.0); soil = max(soil, abs(p.z) - 0.20); if (soil * 0.8 < d) { d = soil * 0.8; id = -99.0; }
  } else if (uKind == 1) {
    for (float k = 0.0; k < 2.0; k++) { float s = k * 2.0 - 1.0, T = uTime * 0.55 - p.x * 2.2, v = voice(T * 1.7, 1.0 + k), tw = p.x * 3.1 - uTime * 0.16 + k * 3.1416; vec2 c = vec2(sin(tw) * 0.125, cos(tw) * 0.10);
      float r = length(p.yz - c), R = 0.014 + 0.105 * v + 0.0035 * sin(p.x * 420.0); float e = (r - R) * 0.42; if (e < d) { d = e; id = k; } }
  } else {
    // One drive, every moment of it; and the car it had to go round.
    const float A = 0.250, S = 0.108; float f = flow() * 1.5, u = p.x / A - f, i0 = round(u), g = gone();
    for (float k = -1.0; k <= 1.0; k++) { float i = i0 + k, x = (i + f) * A, z = swerve(x), sl = (swerve(x + 0.01) - z) / 0.01; vec3 q = (p - vec3(x, -0.20, z)) / S; q.xz = vec2(q.z, -q.x); q.xz *= rot(-atan(sl)); float e = sdCar(q) * S; if (e < d) { d = e; id = i; } }
    vec3 q = (p - vec3(0.02, -0.20 - 0.14 * g, -0.055)) / S; q.xz = vec2(q.z, -q.x); float e = max(sdCar(q) * S, -0.20 - p.y - 0.002); if (e < d) { d = e; id = 100.0; }
    float fl = max(p.y + 0.20 + 0.0012 * n2(p.xz * vec2(60.0, 300.0)), max(abs(p.z + 0.01) - 0.30, -0.225 - p.y)); if (fl < d) { d = fl; id = -99.0; }
  }
  return d;
}
float mp(vec3 p) { float a, b; return map(p, a, b); }
bool trace(vec2 px, out vec3 col, out float T) {
  vec3 rd = ray(px), ro = uRo; float id, late, d; bool hit = false; col = vec3(0);
  vec3 bx = uKind == 1 ? vec3(2.2, 0.27, 0.27) : uKind == 3 ? vec3(2.2, 0.0, 0.32) : vec3(2.2, 0.42, uKind == 0 ? 0.24 : 0.16), bc = uKind == 3 ? vec3(0, -0.17, 0) : vec3(0); if (uKind == 3) bx.y = 0.075;
  vec3 iv = 1.0 / rd, m = (bc - ro) * iv, kk = abs(iv) * bx, ta = m - kk, tb = m + kk; float t = max(max(ta.x, ta.y), max(ta.z, 0.1)), te = min(tb.x, min(tb.y, min(tb.z, 3.2))); if (t > te) return false;
  for (int i = 0; i < 110; i++) { vec3 p = ro + rd * t; d = map(p, id, late); if (d < 0.0007 * t) { hit = true; break; } t += d; if (t > te) break; }
  if (!hit) return false;
  vec3 p = ro + rd * t, n; vec2 e = vec2(0.0011, 0); n = normalize(vec3(mp(p + e.xyy), mp(p + e.yxy), mp(p + e.yyx)) - mp(p));
  vec3 L = vec3(-0.35, 0.44, 0.62) - p; float D2 = dot(L, L); L /= sqrt(D2);
  float sh = 1.0, u = 0.012; for (int i = 0; i < 26; i++) { float h = mp(p + n * 0.003 + L * u); sh = min(sh, 10.0 * h / u); u += clamp(h, 0.008, 0.07); if (sh < 0.01 || u * u > D2) break; } sh = sat(sh);
  float ao = sat(0.2 + 0.8 * mp(p + n * 0.028) / 0.028) * sat(0.4 + 0.6 * mp(p + n * 0.09) / 0.09);
  // Dark bronze, drawn along the direction of time; some of its threads glow.
  float along = p.x, across = p.y + p.z * 0.7;
  float th = h1(floor(across * 420.0)), tw = h1(floor(across * 130.0) + 7.0), g = n2(vec2(across * 800.0, along * 12.0));
  vec3 al = mix(vec3(0.20, 0.115, 0.062), vec3(0.46, 0.30, 0.18), th * 0.6 + 0.3 * g); float metal = 0.75;
  if (uKind == 1) al = id < 0.5 ? mix(al, vec3(0.62, 0.34, 0.15), 0.6) : mix(vec3(0.10, 0.15, 0.24), vec3(0.30, 0.40, 0.56), th);
  if (uKind == 3) { float yq = (p.y + 0.20 + (id > 50.0 ? 0.14 * gone() : 0.0)) / 0.108; if (id > 50.0) al = mix(vec3(0.42, 0.055, 0.03), vec3(0.62, 0.12, 0.06), th);
    if (id < -50.0) { float m = smoothstep(0.006, 0.004, abs(abs(p.z - 0.032) - 0.175)) + smoothstep(0.005, 0.003, abs(p.z - 0.032)) * step(0.5, fract(p.x * 9.0)); al = mix(vec3(0.060, 0.045, 0.036) * (0.7 + 0.6 * n2(p.xz * 300.0)), vec3(0.55, 0.40, 0.25), 0.7 * min(m, 1.0)); metal = 0.12; } else if (yq > 0.46 && yq < 0.60 && n.y < 0.93) al *= 0.10; else if (yq < 0.25 && yq > 0.0 && n.y < 0.5 && abs(n.y) < 0.5 && mp(p + vec3(0, 0.012, 0)) > 0.004) al *= 0.25; }
  if (uKind == 0) { if (id < -50.0) { al = vec3(0.085, 0.050, 0.030) * (0.6 + 0.8 * n2(p.xz * 90.0)); metal = 0.0; } else { float lf = smoothstep(-0.34, -0.2, p.y); al = mix(al * 1.15, mix(vec3(0.17, 0.16, 0.065), vec3(0.36, 0.33, 0.13), th), lf); metal = 0.35; } }
  float nl = max(dot(n, L), 0.0), nv = max(dot(n, -rd), 0.0); vec3 H = normalize(L - rd), key = vec3(1.0, 0.68, 0.40) * 0.80 / (D2 + 0.14);
  col = al * key * nl * sh + mix(vec3(0.25), al * 2.2, metal) * key * sh * (0.55 * pow(max(dot(n, H), 0.0), 38.0) + 0.22 * pow(max(dot(n, H), 0.0), 8.0));
  vec3 r = reflect(rd, n); float corridor = pow(max(dot(r, vec3(0, 0, -1)), 0.0), 6.0), bars = 0.5 + 0.5 * sin(r.y * 26.0) * sin(r.x * 17.0);
  col += al * ao * (vec3(0.070, 0.042, 0.026) * (0.7 + 0.6 * n.y) + metal * vec3(0.55, 0.27, 0.11) * (0.16 * bars + 0.8 * corridor) * (0.25 + 0.75 * pow(1.0 - nv, 2.0)));
  col += vec3(1.0, 0.46, 0.16) * 0.34 * pow(1.0 - nv, 3.5) * ao * (0.5 + 0.5 * sat(-n.z + 0.4));
  float pulse = exp(-pow((fract(along * 0.55 + uTime * (0.05 + 0.07 * tw) * (tw > 0.5 ? 1.0 : -1.0) + tw * 7.0) - 0.5) * 11.0, 2.0));
  if (id > -50.0) col += (uKind == 1 && id > 0.5 ? vec3(0.35, 0.58, 1.0) : ember(tw)) * step(0.80, tw) * smoothstep(0.35, 0.0, abs(fract(across * 130.0) - 0.5)) * (0.05 + 1.1 * pulse) * 0.5 * ao;
  // Now is in the middle of the room; the rest of time fades into the dark.
  float off = abs(p.x); col *= mix(1.0, 0.05, smoothstep(0.25, 1.05, off)); T = t; return true;
}
void main() {
  o = vec4(0.0); oD = vec4(99.0); float w = 0.0, T = 99.0, front = uForm * 1.5;
  for (int i = 0; i < 2; i++) { vec3 c; float t; if (trace(gl_FragCoord.xy + (i == 0 ? vec2(-0.25, 0.2) : vec2(0.25, -0.2)), c, t)) { vec3 p = uRo + ray(gl_FragCoord.xy) * t; float e = abs(p.x), k = smoothstep(front, front - 0.25, e + 0.10 * h1(floor(p.y * 160.0))); o.rgb += c * k; w += k; T = min(T, t); } }
  o = vec4(o.rgb, w) / 2.0; if (w > 0.0) oD = vec4(T);
}`;

// Lays a room's target into the picture, behind any beam that is nearer.
const LAY_FS = `#version 300 es
precision highp float;
uniform vec2 uSize, uShift; uniform vec3 uRo, uR, uU, uF; uniform float uTan, uW; uniform sampler2D uC; uniform sampler2D uD; out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize; vec4 c = texture(uC, uv); if (c.a + c.r + c.b <= 0.0) { o = vec4(0.0); return; }
  float far = texture(uD, uv).r; vec2 n = (uv * 2.0 - 1.0 - uShift) * vec2(uSize.x / uSize.y, 1.0) * uTan; vec3 rd = normalize(uF + n.x * uR + n.y * uU);
  rd += vec3(lessThan(abs(rd), vec3(1e-5))) * 2e-5; vec3 ro = uRo + 0.5, inv = 1.0 / rd, ai = abs(inv), sg = sign(rd), cell = floor(ro + 0.5); float t0 = 0.0, hit = 1e9;
  for (int i = 0; i < 9; i++) {
    vec3 m = (cell - ro) * inv, fr = m + 0.5 * ai; float t1 = min(fr.x, min(fr.y, fr.z));
    vec3 tn = vec3(max(m.y - uW * ai.y, m.z - uW * ai.z), max(m.x - uW * ai.x, m.z - uW * ai.z), max(m.x - uW * ai.x, m.y - uW * ai.y));
    vec3 tf = vec3(min(m.y + uW * ai.y, m.z + uW * ai.z), min(m.x + uW * ai.x, m.z + uW * ai.z), min(m.x + uW * ai.x, m.y + uW * ai.y));
    vec3 ok = step(tn, tf) * step(tn, vec3(t1)) * step(vec3(t0 - 1e-4), tn), th = mix(vec3(1e9), tn, ok); hit = min(th.x, min(th.y, th.z));
    if (hit < 1e8 || t1 > far) break; t0 = t1; cell += sg * step(fr, vec3(t1));
  }
  o = hit < far ? vec4(0.0) : c;
}`;

export const LIGHTS = [ // colour and strength of what each room throws on the beams, by idea and moment
  [[1.0, 0.56, 0.30, 1.0], [0.62, 0.52, 0.62, 0.8], [1.0, 0.76, 0.52, 0.9], [1.0, 0.52, 0.26, 0.45]],
  [[1.0, 0.56, 0.24, 0.45], [1.0, 0.56, 0.24, 0.45], [1.0, 0.56, 0.24, 0.45], [1.0, 0.56, 0.24, 0.45]],
  [[1.0, 0.64, 0.34, 0.7], [1.0, 0.64, 0.34, 0.7], [1.0, 0.64, 0.34, 0.7], [1.0, 0.64, 0.34, 0.7]],
  [[1.0, 0.56, 0.24, 0.55], [0.8, 0.56, 0.40, 0.55], [1.0, 0.56, 0.24, 0.55], [1.0, 0.50, 0.24, 0.55]],
];

export function createWorlds(gl, link, vao, W) {
  let solids = null; const prog = {}, get = (k, vs, fs) => (prog[k] ||= link(vs, fs));
  let T = null; const maps = {};
  const tex = (w, h, fmt, filter) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h); for (const [q, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, q, v); return t; };
  function room(w, h) {
    const k = Math.min(1, Math.sqrt((W.pixels * W.share) / (w * h))), a = Math.round(w * k), b = Math.round(h * k);
    if (T && T.w === a && T.h === b) return T;
    if (T) { gl.deleteTexture(T.c); gl.deleteTexture(T.d); gl.deleteFramebuffer(T.fb); }
    T = { w: a, h: b, c: tex(a, b, gl.RGBA16F, gl.LINEAR), d: tex(a, b, gl.R16F, gl.NEAREST), fb: gl.createFramebuffer() };
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, T.c, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, T.d, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); return T;
  }
  function map(idea, kind) { // heights for the wall and the dust
    const key = idea * 10 + kind; if (maps[key]) return maps[key];
    const n = idea === 1 ? 236 : 300, mk = () => { const t = tex(n, n, gl.RGBA16F, gl.LINEAR), fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return { t, fb }; };
    return (maps[key] = { n, a: mk(), b: mk(), span: idea === 1 ? 1.06 : 0.50, at: -1 });
  }
  const bind = (unit, kind, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, t); };
  // r: { idea, kind, form, time, dt, ro, R, U, F (in the room's axes), tan, shift, mx, my, turn }
  return {
    draw(r, target) {
      W.share = [1, 0.75, 0.6, 0.6][r.idea];
      solids ||= bakeShapes(gl, link, TRI, vao);
      const common = (u, w, h) => {
        gl.uniform2f(u.uSize, w, h); gl.uniform2fv(u.uShift, r.shift); gl.uniform2f(u.uMouse, r.mx, -r.my); gl.uniform3fv(u.uRo, r.ro); gl.uniform3fv(u.uR, r.R); gl.uniform3fv(u.uU, r.U); gl.uniform3fv(u.uF, r.F);
        gl.uniform1f(u.uTan, r.tan); gl.uniform1f(u.uTime, r.time); gl.uniform1f(u.uForm, r.form); gl.uniform1f(u.uTurn, r.turn); gl.uniform1i(u.uKind, r.kind);
        if (u.uBody !== undefined) { bind(8, gl.TEXTURE_3D, solids.body); gl.uniform1i(u.uBody, 8); } if (u.uCar !== undefined) { bind(9, gl.TEXTURE_3D, solids.car); gl.uniform1i(u.uCar, 9); } if (u.uOnion !== undefined) { bind(10, gl.TEXTURE_3D, solids.onion); gl.uniform1i(u.uOnion, 10); }
      };
      gl.disable(gl.BLEND); gl.bindVertexArray(vao);
      let m = null;
      if (r.idea === 1 || r.idea === 2) {
        m = map(r.idea, r.kind); const P = get('relief', TRI, RELIEF_FS); gl.useProgram(P.p); common(P.u, m.n, m.n);
        bind(11, gl.TEXTURE_2D, m.a.t); gl.uniform1i(P.u.uPrev, 11); gl.uniform1f(P.u.uDt, r.dt); gl.uniform1f(P.u.uSpan, m.span); gl.uniform1i(P.u.uIdea, r.idea);
        gl.bindFramebuffer(gl.FRAMEBUFFER, m.b.fb); gl.viewport(0, 0, m.n, m.n); gl.drawArrays(gl.TRIANGLES, 0, 3); [m.a, m.b] = [m.b, m.a];
      }
      const t = room(target.w, target.h), P = [() => get('window', TRI, WINDOW_FS), () => get('wall', TRI, WALL_FS), () => get('dust', TRI, DUST_FS), () => get('time', TRI, TIME_FS)][r.idea]();
      gl.useProgram(P.p); common(P.u, t.w, t.h); if (m) { bind(11, gl.TEXTURE_2D, m.a.t); gl.uniform1i(P.u.uMap, 11); gl.uniform1f(P.u.uSpan, m.span); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, t.w, t.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Into the picture.
      const Q = get('lay', TRI, LAY_FS); gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); gl.viewport(0, 0, target.w, target.h); gl.useProgram(Q.p); common(Q.u, target.w, target.h);
      bind(11, gl.TEXTURE_2D, t.c); gl.uniform1i(Q.u.uC, 11); bind(12, gl.TEXTURE_2D, t.d); gl.uniform1i(Q.u.uD, 12); gl.uniform1f(Q.u.uW, 0.105);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (r.idea === 2) { const G = get('grain', GRAIN_VS, GRAIN_FS); gl.useProgram(G.p); common(G.u, target.w, target.h); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArrays(gl.POINTS, 0, W.grains); }
      gl.disable(gl.BLEND); gl.activeTexture(gl.TEXTURE0);
    },
  };
}
