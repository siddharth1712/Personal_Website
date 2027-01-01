// The bodies that can be thrown in: stars, planets, comets, and the pieces a
// planet breaks into.
//
// Shape: a body near the hole is not a sphere. Its surface follows the
// equipotential of its own gravity plus the hole's tide, so it is drawn out to
// a lemon and, at the critical tide, to a cusp at each end where gas spills.
// Every pixel finds that surface with a short root search.
//
// Surface: terrain, cloud bands and convection are far too much noise to work
// out per pixel per frame, so each is baked once into a cube map, one face at a
// time while the page is idle. Drawing a body then costs a few texture reads.

export const PLATES = 72; // pieces a planet's crust breaks into
export const TIDE_MAX = 0.114; // just short of the tide at which the surface opens

// Seeds of the plates, spread evenly over the sphere: the same in the baked
// map, in the body's shader and for the loose pieces.
export const plateSeeds = (() => {
  const a = [];
  for (let i = 0; i < PLATES; i++) {
    const j = Math.sin(i * 12.9898) * 43758.5453, k = Math.sin(i * 78.233) * 12543.1234;
    const y = 1 - (2 * (i + 0.5 + 0.7 * (j - Math.floor(j) - 0.5))) / PLATES, ph = i * 2.399963 + 0.7 * (k - Math.floor(k) - 0.5), s = Math.sqrt(Math.max(0, 1 - y * y));
    a.push([s * Math.cos(ph), y, s * Math.sin(ph)]);
  }
  return a;
})();

const TRI = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// A small repeating block of noise. r: soft clouds, g: fine grain, b: cells, a: more clouds.
const NOISE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform float uZ; out vec4 o;
float h(vec3 p, float s) { p = fract(p * vec3(0.1031, 0.1030, 0.0973) + s * 0.071); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float vn(vec3 p, float per, float s) {
  vec3 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float r = 0.0;
  for (int k = 0; k < 8; k++) {
    vec3 c = vec3(k & 1, (k >> 1) & 1, k >> 2), w = mix(1.0 - f, f, c);
    r += w.x * w.y * w.z * h(mod(i + c, per), s);
  }
  return r;
}
float cells(vec3 p, float per) {
  vec3 i = floor(p), f = fract(p); float d = 9.0;
  for (int k = 0; k < 27; k++) {
    vec3 c = vec3(k % 3, (k / 3) % 3, k / 9) - 1.0, q = mod(i + c, per);
    vec3 e = c + vec3(h(q, 3.0), h(q, 5.0), h(q, 8.0)) - f;
    d = min(d, dot(e, e));
  }
  return sqrt(d);
}
void main() {
  vec3 p = vec3(gl_FragCoord.xy, uZ + 0.5) / 64.0;
  float a = vn(p * 5.0, 5.0, 1.0) * 0.52 + vn(p * 10.0, 10.0, 2.0) * 0.28 + vn(p * 20.0, 20.0, 3.0) * 0.20;
  float b = vn(p * 5.0, 5.0, 11.0) * 0.52 + vn(p * 10.0, 10.0, 12.0) * 0.28 + vn(p * 20.0, 20.0, 13.0) * 0.20;
  float g = vn(p * 16.0, 16.0, 21.0) * 0.6 + vn(p * 32.0, 32.0, 22.0) * 0.4;
  o = vec4(clamp((a - 0.5) * 1.7 + 0.5, 0.0, 1.0), g, min(cells(p * 6.0, 6.0), 1.0), clamp((b - 0.5) * 1.7 + 0.5, 0.0, 1.0));
}`;

const NOISE = /* glsl */ `
float h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 h33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float vn(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
const mat3 TURN = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float fbm(vec3 p, int n) { float s = 0.0, a = 0.5, t = 0.0; for (int i = 0; i < 9; i++) { if (i >= n) break; s += a * vn(p); t += a; p = TURN * p * 2.03 + 3.1; a *= 0.5; } return s / t; }
float ridge(vec3 p, int n) { float s = 0.0, a = 0.5, t = 0.0, w = 1.0; for (int i = 0; i < 9; i++) { if (i >= n) break; float r = 1.0 - abs(2.0 * vn(p) - 1.0); r *= r; s += a * r * w; w = clamp(r * 1.6, 0.0, 1.0); t += a; p = TURN * p * 2.1 + 1.7; a *= 0.5; } return s / t; }
vec3 warp3(vec3 p, int n) { return vec3(fbm(p + 1.7, n), fbm(p + 9.2, n), fbm(p + 17.4, n)) - 0.5; }
vec2 cellsAt(vec3 p) { // nearest and second nearest distance
  vec3 i = floor(p), f = fract(p); vec2 d = vec2(9.0);
  for (int k = 0; k < 27; k++) {
    vec3 c = vec3(k % 3, (k / 3) % 3, k / 9) - 1.0, e = c + h33(i + c) - f; float q = dot(e, e);
    if (q < d.x) d = vec2(q, d.x); else d.y = min(d.y, q);
  }
  return sqrt(d);
}`;

// Baking: two colour outputs, one cube face at a time.
const BAKE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform int uFace, uKind; uniform float uSize, uSeed; uniform vec3 uPlate[${PLATES}];
layout(location = 0) out vec4 oA; layout(location = 1) out vec4 oB; layout(location = 2) out vec4 oC;
${NOISE}
vec3 faceDir(vec2 uv) {
  float s = uv.x * 2.0 - 1.0, t = uv.y * 2.0 - 1.0;
  if (uFace == 0) return vec3(1.0, -t, -s); if (uFace == 1) return vec3(-1.0, -t, s);
  if (uFace == 2) return vec3(s, 1.0, t);   if (uFace == 3) return vec3(s, -1.0, -t);
  if (uFace == 4) return vec3(s, -t, 1.0);  return vec3(-s, -t, -1.0);
}
// Turn the surface round a centre c: a storm.
vec3 swirl(vec3 d, vec3 c, float r, float a) { float q = length(d - c) / r; a *= exp(-q * q * 2.0); float s = sin(a), k = cos(a); return d * k + cross(c, d) * s + c * dot(c, d) * (1.0 - k); }
void main() {
  vec3 d = normalize(faceDir(gl_FragCoord.xy / uSize)), S = vec3(uSeed * 17.0, uSeed * 5.0, uSeed * 11.0);
  oA = vec4(0.0); oB = vec4(0.0); oC = vec4(0.0);
  if (uKind == 1) {
    // Rock and water. Continents, worn by rivers, with ranges along their edges.
    vec3 w = d + 0.42 * warp3(d * 1.6 + S, 5);
    float c = fbm(w * 1.75 + S + 11.0, 8), land = c - 0.515;
    float rg = ridge(d * 4.2 + 0.5 * w + S, 8), belt = smoothstep(0.0, 0.05, land) * smoothstep(0.35, 0.6, fbm(d * 2.4 + S + 5.0, 4));
    float h = land * 1.6 + belt * rg * 0.22 + 0.03 * (fbm(d * 40.0 + S, 5) - 0.5) * step(0.0, land);
    float lat = abs(d.y + 0.10 * (fbm(d * 4.0 + S, 5) - 0.5)), wet = fbm(w * 3.1 + S + 31.0, 6);
    vec3 forest = vec3(0.030, 0.062, 0.022), grass = vec3(0.115, 0.115, 0.045), sand = vec3(0.42, 0.29, 0.165), rock = vec3(0.15, 0.125, 0.105), snow = vec3(0.78, 0.82, 0.86);
    float dry = smoothstep(0.42, 0.60, wet + 0.55 * smoothstep(0.10, 0.36, lat) * smoothstep(0.58, 0.34, lat) - 0.10);
    vec3 col = mix(forest, grass, smoothstep(0.38, 0.58, wet)); col = mix(col, sand, dry);
    col = mix(col, rock, smoothstep(0.10, 0.24, h) * 0.85);
    col *= 0.65 + 0.7 * fbm(d * 26.0 + S + 3.0, 6);
    col = mix(col, vec3(0.20, 0.20, 0.17), smoothstep(0.62, 0.78, lat) * 0.7);
    float ice = max(smoothstep(0.80, 0.86, lat), smoothstep(0.26, 0.36, h + 0.35 * (lat - 0.5)));
    float deep = smoothstep(-0.16, 0.0, land);
    vec3 sea = mix(vec3(0.0035, 0.012, 0.040), vec3(0.006, 0.040, 0.075), deep); sea = mix(sea, vec3(0.03, 0.15, 0.16), smoothstep(-0.018, 0.0, land) * 0.7);
    float water = smoothstep(0.003, -0.003, land);
    col = mix(col, sea, water); col = mix(col, snow * (0.85 + 0.2 * fbm(d * 18.0, 5)), ice); water *= 1.0 - ice;
    oA = vec4(sqrt(col), water);
    // Weather: sheets drawn out along the winds, storms wound up, broken cumulus.
    vec3 e = d;
    for (int i = 0; i < 7; i++) { vec3 k = normalize(h33(vec3(float(i) * 3.7 + uSeed * 9.0, 1.0, 5.0)) * 2.0 - 1.0); k.y *= 0.65; k = normalize(k); e = swirl(e, k, 0.20 + 0.16 * h3(vec3(float(i), 2.0, 9.0)), (k.y > 0.0 ? 1.0 : -1.0) * (3.2 + 2.2 * h3(vec3(float(i), 7.0, 1.0)))); }
    e += 0.30 * warp3(e * vec3(2.0, 3.4, 2.0) + S, 5);
    float sheet = fbm(e * vec3(2.3, 4.6, 2.3) + S + 21.0, 8), puffs = fbm(e * 11.0 + S, 7);
    float itcz = exp(-pow(d.y * 7.0, 2.0)) * 0.05, cl = smoothstep(0.50, 0.70, sheet + itcz + 0.16 * (puffs - 0.5));
    cl = max(cl, 0.75 * smoothstep(0.55, 0.72, puffs) * smoothstep(0.42, 0.54, sheet));
    // Plates, their edges made ragged.
    vec3 q = normalize(d + 0.16 * warp3(d * 4.0, 5) + 0.05 * warp3(d * 15.0, 4)); float a = 9.0, b = 9.0; int id = 0;
    for (int i = 0; i < ${PLATES}; i++) { float t = distance(q, uPlate[i]); if (t < a) { b = a; a = t; id = i; } else b = min(b, t); }
    vec2 fine = cellsAt(d * 9.0 + 0.6 * warp3(d * 8.0, 4));
    oB = vec4(clamp(h * 1.3 + 0.35, 0.0, 1.0) * (1.0 - 0.0) , cl, clamp((b - a) * 5.0, 0.0, 1.0), clamp((fine.y - fine.x) * 1.6, 0.0, 1.0));
    oC = vec4((float(id) + 0.5) / 255.0, 0.0, 0.0, 1.0);
  } else if (uKind == 2) {
    // Bands of cloud blown past each other, folded where they meet, and storms.
    vec3 e = d; float red = 0.0, pale = 0.0;
    vec3 gs = normalize(vec3(0.75, -0.36, 0.55));
    { vec3 k = d - gs; k.y *= 1.7; float q = length(k) / 0.20; red = smoothstep(1.05, 0.55, q + 0.10 * (fbm(d * 12.0, 4) - 0.5)); e = swirl(e, gs, 0.26, 4.0); }
    for (int i = 0; i < 9; i++) { float y = i < 5 ? -0.56 : 0.44; float a = float(i) * 1.31 + 0.6 * h3(vec3(float(i), uSeed, 3.0)); vec3 k = normalize(vec3(cos(a), y + 0.05 * h3(vec3(float(i), 4.0, 1.0)), sin(a))); float r = 0.045 + 0.035 * h3(vec3(float(i), 8.0, 2.0)); vec3 v = d - k; v.y *= 1.35; pale = max(pale, smoothstep(1.0, 0.45, length(v) / r)); e = swirl(e, k, r * 1.5, 3.4); }
    float y = e.y, jet = sin(y * 21.0 + 0.7) * 0.6 + sin(y * 37.0 + 2.0) * 0.4;
    // Each pass shears the pattern along the winds and curls its edges.
    vec3 q = e;
    for (int i = 0; i < 4; i++) { float f = float(i); vec3 w = warp3(q * vec3(3.0, 9.0, 3.0) * (1.0 + f * 0.8) + S + f * 7.0, 4); float t = (0.30 * jet + 0.5 * w.x) / (1.0 + f * 0.6); q.xz = mat2(cos(t), sin(t), -sin(t), cos(t)) * q.xz; q.y += 0.050 * w.y / (1.0 + f * 0.7); }
    float n = fbm(q * vec3(3.2, 26.0, 3.2) + S, 8), n2 = fbm(q * vec3(9.0, 60.0, 9.0) + S + 5.0, 7), curl = ridge(q * vec3(7.0, 18.0, 7.0) + S + 2.0, 7);
    float b = q.y * 9.5, zone = 0.5 + 0.5 * sin(b * 1.55 + 0.4) * (0.72 + 0.28 * sin(b * 0.61 + 1.0)); zone = clamp(zone + 0.9 * (n - 0.5) + 0.35 * (n2 - 0.5), 0.0, 1.0);
    vec3 belt = mix(vec3(0.20, 0.085, 0.040), vec3(0.42, 0.215, 0.105), n2), cream = mix(vec3(0.66, 0.53, 0.38), vec3(0.84, 0.77, 0.66), n);
    vec3 col = mix(belt, cream, smoothstep(0.28, 0.72, zone));
    col = mix(col, vec3(0.47, 0.36, 0.27) * (0.7 + 0.6 * n), 0.35 * smoothstep(0.42, 0.62, curl));
    col = mix(col, vec3(0.24, 0.245, 0.27) * (0.6 + 0.8 * n), smoothstep(0.66, 0.92, abs(d.y)) * 0.75);
    col = mix(col, vec3(0.50, 0.150, 0.060) * (0.75 + 0.55 * fbm(e * 16.0, 5)), red * 0.9);
    col = mix(col, vec3(0.86, 0.81, 0.73), pale * 0.85);
    oA = vec4(sqrt(clamp(col, 0.0, 1.0)), 1.0);
    oB = vec4(clamp(0.5 + 0.8 * (n - 0.5) + 0.7 * (curl - 0.4) + 0.3 * pale, 0.0, 1.0), 0.0, 1.0, 1.0);
  } else if (uKind == 4) {
    // Dark, pitted ice and dust.
    float h = fbm(d * 2.0 + S, 7); vec2 c = cellsAt(d * 3.2 + S), c2 = cellsAt(d * 7.5 + S);
    h += -0.35 * smoothstep(0.42, 0.10, c.x) - 0.16 * smoothstep(0.42, 0.12, c2.x);
    oA = vec4(sqrt(mix(vec3(0.025), vec3(0.085, 0.078, 0.070), fbm(d * 9.0 + S, 6))), 0.0); oB = vec4(clamp(h, 0.0, 1.0), 0.0, 1.0, 1.0);
  } else {
    // A star's surface: rising cells, the net between them, active regions,
    // and dark threads of cooler gas held up by magnetism. Two sets of cells
    // (oA.r, oA.g) are faded into one another so they seem to boil.
    float big = uKind == 6 ? 1.0 : 0.0;
    vec3 w = d + 0.10 * warp3(d * 5.0 + S, 4);
    vec2 a = cellsAt(w * mix(17.0, 4.2, big) + S), b = cellsAt(w * mix(17.0, 4.2, big) + S + 50.0), f1 = cellsAt(w * mix(40.0, 11.0, big) + S + 9.0), f2 = cellsAt(w * mix(40.0, 11.0, big) + S + 70.0);
    float ga = smoothstep(0.0, 0.42, a.y - a.x) * 0.6 + smoothstep(0.0, 0.42, f1.y - f1.x) * 0.4, gb = smoothstep(0.0, 0.42, b.y - b.x) * 0.6 + smoothstep(0.0, 0.42, f2.y - f2.x) * 0.4;
    ga = ga * 0.75 + 0.25 * fbm(d * 60.0 + S, 4); gb = gb * 0.75 + 0.25 * fbm(d * 60.0 + S + 33.0, 4);
    float belts = exp(-pow((abs(d.y) - 0.32) * 4.2, 2.0)), act = smoothstep(0.52, 0.76, fbm(d * 2.6 + S + 4.0, 6) + 0.16 * belts - 0.03);
    float loops = ridge(d * 7.0 + 0.9 * warp3(d * 4.0 + S, 4) + S, 7), plage = act * (0.35 + 1.1 * loops * loops);
    float sp = 0.0;
    for (int i = 0; i < 9; i++) { vec3 k = h33(vec3(float(i) * 5.1 + uSeed * 31.0, 3.0, 8.0)) * 2.0 - 1.0; k.y = sign(k.y) * (0.16 + 0.36 * abs(k.y)); k = normalize(vec3(normalize(k.xz + 1e-3), k.y).xzy); float r = mix(0.030, 0.10, pow(h3(vec3(float(i), 6.0, uSeed)), 2.0)); float q = length(d - k) / r + 0.5 * (fbm(d * 30.0 + S, 5) - 0.5) + 0.12 * (vn(vec3(atan(dot(d, vec3(k.z, 0, -k.x)), d.y - k.y) * 9.0, float(i), 1.0)) - 0.5); sp = max(sp, 0.55 * smoothstep(1.25, 0.95, q) + 0.45 * smoothstep(0.62, 0.45, q)); }
    float fil = smoothstep(0.60, 0.78, ridge(d * 2.3 + 0.7 * warp3(d * 3.0 + S + 8.0, 5) + S + 40.0, 6)) * smoothstep(0.45, 0.62, fbm(d * 3.1 + S + 60.0, 5));
    oA = vec4(ga, gb, clamp(plage, 0.0, 1.0), clamp(sp * (1.0 - 0.8 * big), 0.0, 1.0));
    oB = vec4(fbm(d * 3.4 + 0.8 * warp3(d * 2.0 + S, 4) + S, 7), fil * (1.0 - 0.6 * big), loops, 1.0);
  }
}`;

// Shared by the body and its pieces.
const LIGHT = /* glsl */ `
vec3 planck(float T) { const vec3 L = vec3(0.612, 0.549, 0.464); vec3 l5 = L * L * L * L * L; return 1.0 / (l5 * (exp(min(14388.0 / (L * max(T, 500.0)), 70.0)) - 1.0)); }
// Light of a body at T kelvin; 1 is as bright as one at T0. Colours are pushed
// a little, as the disk's are, so both sit in the same picture.
vec3 glowAt(float T, float T0, float sat) {
  vec3 w = planck(6500.0), c = planck(T) / w; float y0 = dot(planck(T0) / w, vec3(0.2126, 0.7152, 0.0722)), y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(y), c, sat), 0.0) / y0;
}
// Molten rock: 0 is cold, 1 about 1500 K. Dull red long before it is orange, and
// never yellow: next to the disk it is a faint light.
vec3 lava(float x) { x = clamp(x, 0.0, 1.3); float a = x * x; return vec3(0.86, 0.175, 0.024) * a + vec3(1.10, 0.44, 0.105) * a * a; }`;

// What each body looks like at a place on it. Used for the whole body and again
// for the stream it becomes: every patch of the surface stays with the gas it
// lies on, so there is no moment when one is swapped for the other.
// p: the place, on a unit sphere before anything was pulled; m: the same in the
// body's own turning frame; su: towards the light, in that frame too.
export const SKINS = /* glsl */ `
uniform samplerCube uA, uB, uId; uniform sampler3D uN;
uniform vec3 uGlow, uSunC, uDownC; // its own light, the light on it, and the light of the disk below it
uniform vec4 uGone[${PLATES}]; // a planet's plates: 1 in w when it has come away
uniform float uTime, uSpin, uT;
${LIGHT}
const vec3 fill = vec3(0.012, 0.014, 0.021);
float n3(vec3 p) { return texture(uN, p).r; }
vec3 spin(vec3 n) { float t = 0.38, c = cos(t), s = sin(t); n.xy = mat2(c, s, -s, c) * n.xy; c = cos(uSpin); s = sin(uSpin); n.xz = mat2(c, s, -s, c) * n.xz; return n; }
// loose: 0 for a star in one piece; 1 once it is a bar of gas, where the
// boiling has stopped and what shows is how deep into it you see: white in the
// middle, red and faint at the edges.
vec3 starSkin(vec3 p, vec3 m, float mu, float tg, float big, float loose, float drawn) {
    float ph = uTime * 0.16, t = fract(ph), k = abs(2.0 * t - 1.0);
    vec3 dr = (vec3(texture(uN, m * 0.9 + uTime * 0.010).ra, texture(uN, m * 1.1 + 0.4 - uTime * 0.008).r) - 0.5);
    vec4 A = texture(uA, m + dr * (0.035 + 0.02 * t)), A2 = texture(uA, m + dr * (0.055 - 0.02 * t)), B = texture(uB, m + dr * 0.03);
    float gr = mix(A.r, A2.g, smoothstep(0.1, 0.9, 1.0 - k));
    float shim = texture(uN, m * 6.0 + vec3(0.0, uTime * 0.05, 0.0)).g;
    float whole = 1.0 - loose, plage = A.b * whole, spot = A.a * whole, fil = B.g * (1.0 - 0.8 * loose);
    gr = mix(gr, 0.5 + 0.9 * (0.6 * n3(p * 1.6 + 0.3) + 0.4 * texture(uN, p * 4.1).r - 0.5), 0.9 * loose);
    // Temperature. Cooler at the limb, where you see less deep, and where the
    // tide has weakened gravity: there the surface is further from the core.
    float lb = mix(0.40 + 0.60 * pow(mu, 0.6), 0.66 + 0.34 * mu, loose);
    float T = uT * (0.86 + mix(0.20, 0.27, big) * gr + 0.20 * (B.r - 0.5) * (1.0 + 0.6 * big)) * mix(mix(0.80, 1.0, mu), (0.66 + 0.40 * mu * mu * (1.5 - 0.5 * mu)) * pow(max(drawn, 1.0), -0.09), loose) * tg;
    T = max(T, uT * mix(0.74, 0.58, loose)); T *= 1.0 - 0.30 * spot; T *= 1.0 - 0.11 * fil;
    vec3 c = glowAt(T, uT, mix(1.9, 1.55, big)) * lb * mix(vec3(1.10, 0.90, 0.80), vec3(1.0), big) * mix(vec3(1.0), mix(vec3(1.0, 0.66, 0.36), vec3(1.14, 1.0, 0.86), mu * mu), loose);
    c *= 1.0 + 1.9 * plage * (0.6 + 0.8 * shim) * (1.3 - mu * 0.6);
    c += uGlow * vec3(1.0, 0.62, 0.35) * 0.55 * whole * pow(1.0 - mu, 4.0) * (0.5 + 0.9 * n3(m * 5.0 + uTime * 0.02));
  return c * mix(vec3(0.93), vec3(0.66, 0.31, 0.14), big);
}
vec3 bandSkin(vec3 m, vec3 su, float day, float ndl, float mu, float shade, float loose, float below) {
    float jet = 0.010 * uTime * sin(m.y * 21.0 + 0.7); vec3 mj = m; mj.xz = mat2(cos(jet), sin(jet), -sin(jet), cos(jet)) * mj.xz;
    vec3 wob = (texture(uN, mj * vec3(1.2, 4.0, 1.2) + uTime * 0.006).rga - 0.5) * vec3(0.03, 0.010, 0.03);
    vec4 A = texture(uA, mj + wob); float h = texture(uB, mj + wob).r; vec3 alb = A.rgb * A.rgb;
    float hs = texture(uB, mj + wob + su * 0.022).r, rel = clamp(1.0 + (h - hs) * 2.2, 0.5, 1.5);
    vec3 c = alb * uSunC * mix(1.05, 0.66, loose) * mix(day, 0.10 + 0.90 * day, loose) * rel * (0.42 + 0.58 * pow(mu, 0.45)) * (1.0 - shade) + alb * (fill + uDownC * below);
    return c + vec3(0.95, 0.66, 0.42) * uSunC * 0.10 * pow(1.0 - mu, 3.0) * smoothstep(-0.2, 0.5, ndl);
}
// dir: towards us; melt_: how far the crust has failed; drawn: how far it has
// been pulled out. Plates do not stretch: they part, over what is molten.
// Its outline: once it fails it is a heap of broken ground, not a smooth ball.
// How far the edge stands out or falls in here, in radii.
float crustLump(vec3 m, float melt_) { return (0.76 * texture(uN, m * 0.62 + 0.35).r + 0.17 * texture(uN, m * 1.9).g + 0.07 * texture(uN, m * 6.0).r - 0.5) * 0.80 * smoothstep(0.44, 0.95, melt_); }
float crustEdge(vec3 m, float mu, float drawn) {
  float rough = 0.6 * texture(uN, m * 3.1 + 0.35).r + 0.4 * texture(uN, m * 9.3).g - 0.5;
  return mix(1.0, smoothstep(-0.10, 0.20, mu + 0.7 * rough), smoothstep(1.0, 1.65, drawn));
}
vec3 crustSkin(vec3 p, vec3 m, vec3 dir, vec3 su, float day, float ndl, float mu, float ends, float melt_, float drawn, float below) {
    vec4 A = texture(uA, m), B = texture(uB, m); int id = int(textureLod(uId, m, 0.0).r * 255.0); bool gone = uGone[id].w > 0.5;
    // Under stress the crust splits along its plates, first at the two ends the
    // tide pulls hardest. The side towards the disk is scorched first.
    float coarse = n3(m * 0.9 + 0.35), mid = texture(uN, m * 2.6 + 0.15).r;
    float open = clamp(melt_ * 1.55 - coarse * 0.70 - 0.42 * (1.0 - ends * ends), 0.0, 1.0);
    float burnt = smoothstep(0.0, 0.62, melt_ * 1.55 + 0.36 * (0.5 + 0.5 * ndl) - 0.52 - 0.5 * (mid - 0.5)), soot = 0.40 * texture(uN, m * 3.1 + 0.2).r + 0.36 * texture(uN, m * 9.7).g + 0.24 * texture(uN, m * 27.0 + 0.4).b;
    // Relief: the slope of the height map, from two more reads.
    vec3 tu = normalize(cross(vec3(0.02, 1.0, 0.01), m)), tv = cross(m, tu); const float E = 0.006;
    float hu = texture(uB, m + tu * E).r - B.r, hv = texture(uB, m + tv * E).r - B.r, dry = 1.0 - A.a;
    float rubble = burnt * 0.35; // broken ground is rough
    vec3 nm = normalize(m - (tu * hu + tv * hv) * 6.0 * dry - (tu * (texture(uN, m * 7.0).r - 0.5) + tv * (texture(uN, m * 7.0 + 0.5).g - 0.5)) * rubble * 2.0);
    vec3 alb = mix(A.rgb * A.rgb, mix(vec3(0.060, 0.048, 0.040), vec3(0.250, 0.196, 0.152), smoothstep(0.30, 0.70, soot)) * (0.72 + 0.7 * smoothstep(0.02, 0.30, dot(A.rgb * A.rgb, vec3(0.33)))) * (1.0 - 0.25 * A.a), burnt); float wet = A.a * (1.0 - burnt);
    float nl = dot(nm, su) - dot(m, su) + ndl, d2 = smoothstep(-0.16, 0.95, nl) * 0.55 + 0.45 * max(nl, 0.0); d2 = mix(d2, day, 0.15) * smoothstep(-0.25, 0.05, ndl);
    // Clouds ride above and drop a shadow away from the light.
    float cs = uTime * 0.006, sky_ = 1.0 - smoothstep(0.05, 0.75, burnt + 0.5 * melt_); vec3 mc = m; mc.xz = mat2(cos(cs), sin(cs), -sin(cs), cos(cs)) * mc.xz;
    float cl = texture(uB, mc).g * sky_, sh = texture(uB, mc + su * 0.018).g * sky_, thick = texture(uB, mc + su * 0.012).g;
    vec3 c = alb * uSunC * d2 * (1.0 - 0.72 * sh * (1.0 - cl));
    vec3 hv2 = normalize(su + spin(normalize(dir))); float nh = max(dot(m, hv2), 0.0), rough = 0.6 + 0.8 * texture(uN, m * 9.0).g;
    c += uSunC * wet * (0.55 * pow(nh, 220.0) + 0.16 * pow(nh, 28.0) * rough + 0.03 * pow(1.0 - mu, 4.0)) * smoothstep(-0.05, 0.2, ndl) * (1.0 - sh);
    vec3 cc = uSunC * (0.62 * day + 0.08 * smoothstep(-0.3, 0.3, ndl)) * (1.0 - 0.42 * thick * (1.0 - 0.4 * day)); // lit from the side, clouds shade themselves
    c = mix(c, cc, cl * 0.94);
    c += (alb * (1.0 - cl) + 0.5 * cl) * (fill + uDownC * below);
    // Air: blue where the light is high, red through the long path at dusk.
    float path = pow(1.0 - mu, 3.2), dusk = exp(-pow((ndl + 0.02) * 5.5, 2.0)), thin = 1.0 - smoothstep(0.15, 0.8, melt_);
    vec3 sky = mix(vec3(0.12, 0.30, 0.85), vec3(1.0, 0.36, 0.10), dusk * 0.75);
    c = mix(c, c * vec3(0.80, 0.88, 1.0), 0.6 * path * thin) + sky * uSunC * (0.035 + 0.62 * path) * smoothstep(-0.22, 0.45, ndl) * thin;
    // It is hot all the way in. First it shows along the seams between plates;
    // where the crust has slid off or been pulled thin, the mantle lies bare, a
    // skin of cooler rock afloat on it.
    float vary = texture(uN, m * 2.7).a, cooled = 1.0 / (1.0 + 0.30 * max(drawn - 1.2, 0.0)), wide = 0.004 + 0.085 * open * open * (0.2 + 1.6 * vary * vary);
    float seam = (1.0 - smoothstep(0.1, 1.0, min(B.b, 0.26 + B.a) / wide)) * smoothstep(0.0, 0.2, open);
    float churn = 0.6 * n3(m * 2.0 + uTime * 0.012) + 0.4 * texture(uN, m * 5.3 - uTime * 0.012).r, raft = smoothstep(0.40, 0.66, 0.65 * texture(uN, m * 4.3 + vec3(0.0, uTime * 0.008, 0.0)).b + 0.35 * soot);
    float bare = smoothstep(0.30, 0.86, open * 1.20 + (gone ? 0.42 * smoothstep(0.0, 0.14, B.b) : 0.0) - 0.75 * (0.6 * n3(m * 1.5 + 0.7) + 0.4 * mid) + 0.22);
    bare *= smoothstep(0.12, 0.5, open + (gone ? 0.3 : 0.0));
    float slab = smoothstep(0.44, 0.60, 0.7 * n3(m * 1.15 + 0.2) + 0.3 * texture(uN, m * 3.4 + 0.8).g); bare *= 1.0 - 0.86 * slab; // great rafts of crust that have not gone under
    float hot = max(0.62 * seam * (0.6 + 0.8 * churn), bare * (0.20 + 0.74 * churn) * (1.0 - 0.60 * raft)) * mix(0.60, 1.0, cooled) * (0.52 + 0.42 * mu);
    c = c * (1.0 - 0.70 * smoothstep(0.1, 0.7, hot)) + lava(hot);
    c += lava(0.36) * open * (0.26 + 1.7 * alb.r) * (0.4 + 0.9 * churn) * cooled; // and it lights the ground beside it
    return c;
}`;

export const BODY_VS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uAt; uniform float uRad, uPad, uAsp; uniform vec2 uAxis, uLong;
out vec2 vQ;
void main() {
  vec2 q = (vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0) * uPad, n = vec2(-uAxis.y, uAxis.x);
  vQ = uAxis * q.x * uLong.x + n * q.y * uLong.y;
  gl_Position = vec4((uAt + vQ * uRad) / vec2(uAsp, 1.0), 0.0, 1.0);
}`;

export const BODY_FS = /* glsl */ `#version 300 es
precision highp float; precision highp samplerCube; precision highp sampler3D;
in vec2 vQ; out vec4 o;
uniform int uKind; // 0 star, 1 planet, 2 gas giant, 3 neutron star, 4 comet, 6 red giant
uniform mat3 uFrame;        // from the world to where each part of the body was before it was drawn out
uniform vec3 uR, uU, uF;    // axes across, up and away, for the line of sight to this body
uniform vec3 uHole;         // towards the hole
uniform vec3 uSun;          // the light on it
uniform float uTide, uPull, uSoft, uErode, uMelt, uSeed, uAlpha, uDim, uPx, uRing;
uniform vec2 uTail; uniform vec3 uDown; uniform vec4 uBit; uniform float uBend; // uBit: gas, dust, how wide and how long its tails are
${SKINS}
float win(float r) { return 1.0 - smoothstep(1.45, 2.1, r); }
// Gravity's potential: over 0 is inside.
float pot(vec3 p) { float r = max(length(p), 0.05), a = dot(p, uHole); return 1.0 / r - 1.0 + uTide * win(r) * 0.5 * (3.0 * a * a - r * r) * (1.0 + 0.18 * a); }
vec3 grav(vec3 p) { float r = max(length(p), 0.05), a = dot(p, uHole); return -p / (r * r * r) + uTide * (3.0 * a * uHole - p) * (1.0 + 0.18 * a); }
vec3 back(vec3 p) { // undo the stretching of a body that has come apart
  float a = dot(p, uHole); return (p - a * uHole) * pow(uPull, 0.42) + uHole * a / uPull;
}
void main() {
  vec3 q = uR * vQ.x + uU * vQ.y;
  vec3 O = back(q), D = back(-uF);
  // Highest potential along the line of sight, then the surface in front of it.
  float zb = 0.0, best = -9.0, span = 1.6 / length(D);
  float z0 = -dot(O, D) / dot(D, D);
  for (int i = -3; i <= 3; i++) { float z = z0 + span * float(i) / 3.0 * 0.62, f = pot(O + D * z); if (f > best) { best = f; zb = z; } }
  { float e = span * 0.13, a = pot(O + D * (zb - e)), b = pot(O + D * (zb + e)), k = a + b - 2.0 * best; if (k < -1e-5) { float z = zb + clamp(0.5 * e * (a - b) / k, -e, e), f = pot(O + D * z); if (f > best) { best = f; zb = z; } } }
  if (uKind == 1 && uMelt > 0.44) best += crustLump(spin(uFrame * normalize(O + D * zb)), uMelt);
  float rho = 1.0 / max(1.0 + best, 0.02); // as if a sphere: 1 at the limb
  float w = max(uPx, fwidth(rho)), disc = 1.0 - smoothstep(1.0 - w, 1.0 + w * 0.5, rho);
  float z = zb;
  if (best > 0.0) { float a = zb, b = zb + span * 1.05; for (int i = 0; i < 9; i++) { float m = 0.5 * (a + b); if (pot(O + D * m) > 0.0) a = m; else b = m; } z = 0.5 * (a + b); }
  vec3 P = O + D * z, g = grav(P), nb = -normalize(g), n; // back to real space
  { float a = dot(nb, uHole); n = normalize((nb - a * uHole) * pow(uPull, 0.42) + uHole * a / uPull); }
  vec3 Pm = uFrame * normalize(P), m = spin(Pm), su = spin(uFrame * uSun); float ends = abs(dot(normalize(P), uHole));
  float mu = clamp(dot(n, -uF), 0.0, 1.0), ndl = dot(n, uSun);
  vec3 col = vec3(0.0); float al = disc, out1 = max(rho - 1.0, 0.0);
  vec3 lm = normalize(q + 1e-5);           // direction to the limb nearest this pixel
  vec3 ls = spin(uFrame * lm);
  // Light from the disk: a wide source, so night falls gently.
  float day = smoothstep(-0.16, 0.95, ndl) * 0.55 + 0.45 * max(ndl, 0.0), below = 0.5 + 0.5 * dot(n, uDown); below *= below;

  if (uKind == 0 || uKind == 6) {
    float big = uKind == 6 ? 1.0 : 0.0, loose = smoothstep(1.2, 2.6, uPull), soft_ = disc * mix(1.0, smoothstep(0.0, 0.62, mu) * (1.0 - 0.5 * smoothstep(0.6, 1.0, ends)), loose);
    col = starSkin(Pm, m, mu, pow(clamp(length(g), 0.35, 1.2), 0.16) * (1.05 - 0.20 * loose * ends * ends), big, loose, uPull) * soft_; al = soft_;
    // Above the limb: a thin red layer of jets, arches of gas, and the corona.
    float nl = n3(ls * 5.5 + vec3(0.0, uTime * 0.015, out1 * 2.0)), n2 = texture(uN, ls * 15.0 + vec3(uTime * 0.03, 0.0, -out1 * 4.0)).r;
    float hgt = mix(0.022, 0.045, big) * (0.4 + 1.6 * n2), out2 = out1 / max(length(vec2(1.0, 0.4)), 1.0);
    float held = 1.0 - smoothstep(1.02, 1.42, uPull); // the corona goes first: it is hardly held at all
    vec3 cr = uGlow * vec3(1.0, 0.45, 0.22) * 0.75 * exp(-out2 / max(hgt, 1e-3));
    float arch = smoothstep(0.60, 0.74, n3(ls * 2.1 + 3.0)) , lace = n3(vec3(ls.xz * 6.0, out1 * 9.0 - uTime * 0.03) + ls.y * 5.0);
    cr += uGlow * vec3(1.0, 0.40, 0.17) * 2.2 * arch * smoothstep(0.50, 0.72, lace) * exp(-out1 * 11.0) * smoothstep(0.0, 0.02, out1);
    float stream = 0.6 + 0.8 * n3(ls * 1.3 + vec3(0.0, uTime * 0.01, out1 * 0.12)) * n3(ls * 0.7 + 8.0);
    cr += mix(uGlow * uGlow, uGlow, exp(-out1 * 3.0)) * (0.34 * exp(-out1 * 8.0) + 0.10 * exp(-out1 * 2.4) * stream) * smoothstep(2.7, 1.2, rho);
    cr = mix(mix(uGlow * uGlow * vec3(1.0, 0.62, 0.40), vec3(0.95, 0.27, 0.055) * 0.55, big) * (0.26 * exp(-out1 * 8.0) + 0.11 * exp(-out1 * 2.6)), cr, held);
    col += cr * (1.0 - mix(disc, soft_, loose));
  } else if (uKind == 3) {
    // A neutron star: a city-sized ember at a million kelvin, with hot poles.
    float w2 = uTime * 5.0; vec2 ax = normalize(vec2(cos(w2) * 0.5, 1.0)); vec3 pole = normalize(uR * ax.x + uU * ax.y - uF * sin(w2) * 0.5);
    float hot = pow(abs(dot(n, pole)), 24.0);
    col = (uGlow * (1.5 + 0.7 * n3(m * 3.0)) + uGlow * 4.2 * hot) * (0.55 + 0.45 * mu) * 2.0 * disc;
    float u = dot(vQ, ax), v = abs(dot(vQ, vec2(-ax.y, ax.x))), wd = 0.10 + 0.085 * abs(u);
    float wisp = 0.45 + 1.1 * n3(vec3(v / wd * 0.25, u * 0.10 - uTime * 1.3 * sign(u), 0.3)), face = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(w2) * sign(u), 2.0);
    float fade = smoothstep(14.0, 5.0, length(vQ));
    col += uGlow * (1.0 - disc) * (0.9 * exp(-pow(v / wd, 2.0)) * exp(-abs(u) * 0.24) * wisp * face + 0.55 / (0.35 + out1 * out1 * 1.6) * 0.35) * fade;
    // Gas held along the field: faint loops from pole to pole.
    float R2 = dot(vQ, vQ), L = R2 * sqrt(R2) / max(v * v, 1e-3), lp = fract(L * 0.42);
    col += uGlow * 0.11 * (1.0 - disc) * exp(-pow((lp - 0.5) * 4.0, 2.0)) * smoothstep(6.5, 1.5, L) * fade * (0.2 + 1.3 * n3(vec3(vQ * 0.12, uTime * 0.06)));
  } else if (uKind == 1) {
    vec3 c = crustSkin(Pm, m, uFrame * D, su, day, ndl, mu, ends, uMelt, uPull, below);
    float thin = 1.0 - smoothstep(0.15, 0.8, uMelt), soft_ = disc * crustEdge(m, mu, uPull);
    col = c * soft_; al = soft_;
    float air = exp(-out1 * 34.0) * smoothstep(1.35, 1.0, rho) * thin, ld = dot(lm, uSun);
    col += mix(vec3(0.14, 0.34, 0.95), vec3(1.0, 0.42, 0.14), exp(-pow((ld + 0.05) * 3.2, 2.0)) * 0.7) * uSunC * 0.50 * air * smoothstep(-0.4, 0.5, ld) * (1.0 - disc) * thin;
    // Dust and ash, thrown up and drawn off towards the hole and away from it.
    if (uMelt > 0.03) {
      float sm = smoothstep(0.08, 0.95, uMelt), tr = 1.0; vec3 dc = vec3(0.0);
      for (int i = 0; i < 5; i++) { // front to back
        float zz = zb + span * (1.30 - 0.52 * (float(i) + 0.35 * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453)));
        if (best > 0.0 && zz < z) break;
        vec3 p = O + D * zz; float ax = dot(p, uHole), aa = abs(ax), side = length(p - uHole * ax), h = max(length(p) - 1.0, 0.0);
        // It leaves from the two ends, where the ground weighs least, and narrows as it goes.
        float wd = mix(0.78, 0.20, smoothstep(0.75, 2.1, aa)); wd *= 0.75 + 0.5 * texture(uN, vec3(ax * 0.25 - sign(ax) * uTime * 0.02, uSeed, 0.4)).g;
        float plume = exp(-side * side / (wd * wd) * 1.7) * smoothstep(0.72, 1.05, aa) * exp(-max(aa - 1.0, 0.0) * 2.3) * smoothstep(2.4, 1.7, length(vQ)), crumb = smoothstep(0.25, 0.8, uMelt), veil = mix(0.30 * exp(-h * 16.0), 0.42 * exp(-h * 3.6), crumb);
        vec3 pn = vec3(p - uHole * ax) * 1.25 + uHole * (ax * 0.42 - sign(ax) * uTime * 0.05); float bl = 0.55 * n3(pn * 0.75 + uSeed) + 0.45 * texture(uN, pn * 2.3 + uSeed).r;
        float d = sm * (plume + veil) * smoothstep(0.34, 0.74, bl), a = 1.0 - exp(-d * 1.15);
        float lit = smoothstep(-0.9, 1.1, dot(p, uSun)); // the side towards the disk; the rest is in its own shade
        dc += tr * a * (vec3(0.170, 0.128, 0.098) * (0.4 + 1.2 * bl) * (uSunC * (0.05 + lit * lit) + uDownC * 0.5) + vec3(0.86, 0.19, 0.030) * 0.045 * sm * exp(-h * 9.0)); tr *= 1.0 - a;
      }
      col = col * tr + dc; al = 1.0 - (1.0 - al) * tr;
    }
  } else if (uKind == 2) {
    // Winds carry the bands along at different speeds.
    vec3 rn = normalize(vec3(-0.34, 0.86, 0.38)); rn = uR * rn.x + uU * rn.y - uF * rn.z; vec3 Pw = q - uF * z;
    // The ring's shadow falls across the clouds.
    float ts = -dot(Pw, rn) / (dot(uSun, rn) + 1e-4), rs = length(Pw + uSun * ts), ringSh = ts > 0.0 && rs > 1.32 && rs < 2.36 ? 0.55 * smoothstep(0.15, 0.55, texture(uN, vec3(rs * 0.55, 0.3, 0.7)).r) * (1.0 - uErode) : 0.0;
    float loose = smoothstep(1.2, 2.6, uPull), soft_ = disc * mix(1.0, smoothstep(0.0, 0.62, mu), smoothstep(1.05, 1.9, uPull));
    col = bandSkin(m, su, day, ndl, mu, ringSh, loose, below);
    col += lava(uMelt * (0.45 + 0.75 * n3(m * vec3(2.0, 5.0, 2.0)))) * uMelt * 0.9;
    col *= soft_; al = soft_;
    // The ring: thousands of ringlets of ice, lit from one side, seen through.
    float t = -dot(q, rn) / dot(-uF, rn); vec3 rp = q - uF * t; float rr = length(rp);
    if (rr > 1.30 && rr < 2.38 && !(t < z && disc > 0.5)) {
      float aa = clamp(fwidth(rr) * 14.0, 0.0, 1.0);
      float fine = mix(texture(uN, vec3(rr * 3.1, 0.2, 0.4)).r, 0.5, aa), d = 0.62 * texture(uN, vec3(rr * 0.55, 0.3, 0.7)).r + 0.38 * fine;
      float dens = smoothstep(0.26, 0.62, d) * smoothstep(1.30, 1.44, rr) * smoothstep(2.38, 2.26, rr) * mix(0.35, 1.0, smoothstep(1.50, 1.62, rr)) * (1.0 - 0.93 * smoothstep(0.045, 0.030, abs(rr - 2.02)));
      // It is the first thing the tide takes: it frays from the outside in.
      dens *= min(1.0, uRing * 6.0); // a collision blows it away for good
      // It is held more loosely than the planet, so the tide has it first, from the outside in.
      float worn = 1.0 - uRing;
      dens *= smoothstep(worn * 2.9 - 0.9, worn * 2.9 + 0.05, (2.4 - rr) * 0.9 + 0.45 * n3(rp * 0.8) + 0.55 * texture(uN, vec3(rr * 1.9, rp.xz * 0.5)).g) * (1.0 - smoothstep(0.55, 1.0, worn));
      vec3 away = rp - uSun * dot(rp, uSun); float sh = dot(rp, uSun) < 0.0 ? smoothstep(0.94, 1.05, length(away)) : 1.0;
      float fwd = pow(max(dot(uF, uSun), 0.0), 3.0), a = 1.0 - exp(-dens * 1.5 / max(abs(dot(uF, rn)), 0.2));
      vec3 rc = mix(vec3(0.60, 0.50, 0.40), vec3(0.78, 0.72, 0.64), fine) * uSunC * (0.31 + 1.2 * fwd) * (0.03 + 0.97 * sh);
      col = mix(col, rc, a); al = max(al, a);
    }
  } else {
    // A comet. The lump itself is black as coal; the light is in what boils off.
    vec4 A = texture(uA, m); vec3 tu = normalize(cross(vec3(0.02, 1.0, 0.01), m)), tv = cross(m, tu); float h0 = texture(uB, m).r;
    vec3 nm = normalize(m - (tu * (texture(uB, m + tu * 0.02).r - h0) + tv * (texture(uB, m + tv * 0.02).r - h0)) * 9.0);
    col = A.rgb * A.rgb * uSunC * 3.0 * max(dot(nm, su), 0.0) * disc;
    float u = dot(vQ, uTail), v = dot(vQ, vec2(-uTail.y, uTail.x)), R = length(vQ), ft = smoothstep(38.0, 14.0, R);
    // Coma: gas thinning as 1/r, with jets from the sunlit side.
    float an = mix(0.5, n3(vec3(vQ * 0.10, uTime * 0.05 - R * 0.05)), 0.7), coma = 1.0 / (0.7 + R * R * 0.46);
    col += mix(vec3(0.62, 0.50, 0.38) * uSunC, uGlow * 0.5 + vec3(0.55, 0.62, 0.50) * 0.5, min(uBit.x, 1.0)) * coma * (0.55 + 0.9 * an) * 1.15 * (0.35 + 0.65 * uBit.x) * smoothstep(11.0, 3.0, R);
    if (u > -1.0) {
      float s = max(u, 0.0) / uBit.w, start = smoothstep(-1.0, 3.0, u);
      // Ion tail: straight, blue, combed into rays by the wind.
      float wi = 0.8 + s * 0.055, ry = n3(vec3(v / wi * 0.42, s * 0.012 - uTime * 0.10, 0.15)), ry2 = texture(uN, vec3(v / wi * 1.3, s * 0.02 - uTime * 0.16, 0.6)).r;
      col += uGlow * 0.50 * uBit.x * exp(-pow(v / wi, 2.0)) * exp(-s * 0.055) * (0.15 + 1.5 * ry * ry + 0.7 * ry2 * ry2) * start * ft;
      // Dust tail: broad and curved, left behind along the path, with faint bands.
      float vd = v - uBend * (s * s * 0.016 + s * 0.10) * uBit.w, wd = (0.9 + s * 0.20) * uBit.z, st = n3(vec3(vd / wd * 0.3, s * 0.05 + vd * 0.03, 0.8)), sy = n3(vec3(s * 0.11 + vd / wd * 0.5, 0.2, 0.4));
      col += vec3(1.0, 0.80, 0.56) * 0.30 * uBit.y * exp(-pow(vd / wd, 2.0) * (1.7 - 0.7 * uBend * sign(vd))) * exp(-s * 0.075) * (0.75 + 0.35 * st + 0.25 * sy) * start * ft * uSunC;
    }
  }
  // Coming apart: the surface turns to cloud, thin at its edges and full of holes.
  float whole = 1.0;
  if (uSoft > 0.0 && uKind != 4) {
    vec3 mm = back(q) * 0.55 + uSeed; float cl = n3(mm) * 0.6 + n3(mm * 2.7 + uTime * 0.02) * 0.4, thick = max(best, 0.0);
    float a = 1.0 - exp(-thick * mix(40.0, 3.4, uSoft) * smoothstep(uErode - 0.30, uErode + 0.25, cl + 0.35 * min(thick, 1.0)));
    whole = mix(1.0, a, smoothstep(0.0, 0.35, uSoft));
  }
  if (uKind != 4) { col *= mix(1.0 - smoothstep(0.0, 0.45, uSoft), whole, disc); al *= whole; }
  o = vec4(max(col, 0.0) * uDim, al) * uAlpha;
}`;

// Loose pieces of crust: tumbling, broken rock. Each is a solid with ten flat
// faces, cut at random, so it has edges and catches the light a face at a time.
// It is lit from the hole's side only, and pieces deep in the cloud or behind
// the body are in shade. The faces that were torn open glow, and soon cool.
export const ROCK_VS = (LENS, HASH) => /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aP; layout(location = 1) in vec4 aV; layout(location = 2) in vec4 aO; layout(location = 3) in vec4 aK;
uniform float uH, uTime, uIn, uPart; uniform vec3 uKey; uniform vec4 uFrom; // uFrom: the body they come from, and its radius
out vec2 vQ; flat out vec4 vS; flat out vec3 vR, vU, vF, vL, vC; // vS: seed, radius in pixels, heat, dim
${LENS}
${HASH}
void main() {
  vec2 q = (vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0) * 1.15;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = q; vS = vec4(0.0); vR = vU = vF = vL = vC = vec3(0.0);
  if (aP.w < 0.0 || aV.w < 0.5 || aV.w > 1.5) return;
  vec3 x = aP.xyz, d = x - uFrom.xyz; float D = distance(uC, x), r = length(x);
  if ((uFrom.w > 0.0 ? dot(d, x - uC) > 0.0 : fract(aK.w * 7.3) < 0.55) != (uPart < 1.5)) return; // the far ones first
  vec3 s = clip(x);
  if (s.z < 0.06 || D < 0.4 || r < 1.06) return;
  float R = aK.r * (0.40 + 0.60 * exp(-aP.w * 0.22)) * smoothstep(1.0, 3.0, r) * // they go on breaking as they fall
     uAb / (D * uTan), px = R * uH * 0.5; if (px < 0.12) return;
  float grow = max(1.0, 0.8 / px);
  gl_Position = vec4(s.xy + q * R * grow / vec2(uAsp, 1.0), 0.0, 1.0);
  vF = normalize(x - uC); vR = normalize(cross(vF, uU)); vU = cross(vR, vF);
  // Tumbling, each about its own axis.
  float sd = aK.w; vec3 ax = normalize(vec3(h1(sd * 3.1), h1(sd * 5.3), h1(sd * 7.7)) - 0.5);
  float a = uTime * (0.4 + 1.5 * h1(sd * 9.1)) * smoothstep(0.0, 1.5, aP.w) + sd * 6.0;
  vS = vec4(sd, px * grow, aK.g * 0.66 * exp(-aP.w * 0.42) + 0.60 * smoothstep(5.0, 1.8, r), pow(clamp(1.0 - 1.0 / r, 0.0, 1.0), 0.7) * uIn / (grow * grow) * smoothstep(0.0, 0.12, aP.w));
  vL = -x / r; vC = uKey;
  if (uFrom.w > 0.0) { float l = dot(d, vL) / uFrom.w, o = length(d - vL * dot(d, vL)) / uFrom.w; vC *= mix(1.0, 0.16 + 0.84 * smoothstep(-0.7, 1.0, l), smoothstep(1.7, 0.7, o)); }
  vR = vR * cos(a) + cross(ax, vR) * sin(a) + ax * dot(ax, vR) * (1.0 - cos(a));
  vU = vU * cos(a) + cross(ax, vU) * sin(a) + ax * dot(ax, vU) * (1.0 - cos(a));
  vF = vF * cos(a) + cross(ax, vF) * sin(a) + ax * dot(ax, vF) * (1.0 - cos(a));
  vL = vL * cos(a) + cross(ax, vL) * sin(a) + ax * dot(ax, vL) * (1.0 - cos(a)); // work in the rock's own frame
}`;
export const ROCK_FS = /* glsl */ `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 vQ; flat in vec4 vS; flat in vec3 vR, vU, vF, vL, vC; out vec4 o;
uniform sampler3D uN;
${LIGHT}
float h(float n) { return fract(sin(n * 78.233) * 43758.5453); }
void main() {
  if (dot(vQ, vQ) > 1.3) discard;
  // Where the line of sight enters and leaves a solid bounded by flat faces.
  vec3 q = vR * vQ.x + vU * vQ.y, n = -vF; float in_ = -9.0, out_ = 9.0, face = 0.0, next = -9.0;
  for (int i = 0; i < 10; i++) {
    float f = float(i), y = 0.9 - f * 0.2, w = sqrt(1.0 - y * y), ph = f * 2.39996 + vS.x * 40.0, s = vS.x * 91.0 + f * 3.7;
    vec3 k = normalize(vec3(w * cos(ph), y, w * sin(ph)) + (vec3(h(s), h(s + 1.3), h(s + 2.9)) - 0.5) * 1.2);
    float a = dot(k, vF), b = mix(0.36, 0.86, h(s + 5.1)) - dot(k, q), t = b / (abs(a) < 1e-4 ? 1e-4 : a);
    if (a > 0.0) out_ = min(out_, t); else if (t > in_) { next = in_; in_ = t; n = k; face = f; } else next = max(next, t);
  }
  float px = 1.15 / max(vS.y, 1.0), cov = smoothstep(-px * 0.5, px * 2.0, out_ - in_); if (cov <= 0.0) discard;
  vec3 p = q + vF * in_; float lod = log2(max(px * 26.0, 1.0)), g = textureLod(uN, p * 0.42 + vS.x * 3.0, lod).r, g2 = textureLod(uN, p * 1.1 + vS.x * 5.0, lod + 1.0).g;
  n = normalize(n + (vec3(g, g2, textureLod(uN, p * 0.6 + vS.x, lod).a) - 0.5) * 0.9); // rough
  float worn = 1.0 - smoothstep(0.0, 0.10, in_ - next); // chipped along the edges
  float l = smoothstep(-0.30, 1.0, dot(n, vL)); l = l * 0.92 + 0.03 + 0.10 * worn * smoothstep(-0.2, 0.6, dot(n, vL));
  vec3 alb = mix(vec3(0.060, 0.048, 0.040), vec3(0.240, 0.188, 0.146), smoothstep(0.25, 0.8, 0.6 * g + 0.4 * g2)) * (0.7 + 0.6 * h(vS.x * 17.0));
  float torn = step(h(vS.x * 53.0 + face), 0.34), seam = 1.0 - smoothstep(0.0, 0.09, abs(textureLod(uN, p * 0.30 + vS.x, lod).a - 0.5));
  float hot = vS.z * (0.42 + torn * (0.25 + 0.7 * g) + 0.40 * seam) * (0.7 + 0.5 * g2);
  // The disk is all round one side of it, so no face is ever quite black.
  o = vec4((alb * (vC * l + vec3(0.55, 0.20, 0.060) * (0.75 + 0.25 * n.y)) + lava(hot)) * vS.w, min(1.0, vS.w * 1.4)) * cov;
}`;

export function createBodies(gl, isMobile, { start, done, finish }) {
  const SIZE = isMobile ? 256 : 512;
  let noise = null, bake = null, baking = null, noising = null, fb = null, idCube = null;
  const cubes = {}, queue = [];
  const KIND = { star: 0, giant: 6, planet: 1, gasgiant: 2, comet: 4 };

  function makeNoise() {
    const p = finish(noising || start(TRI, NOISE_FS)), t = gl.createTexture(), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_3D, t); gl.texStorage3D(gl.TEXTURE_3D, 7, gl.RGBA8, 64, 64, 64);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, 64, 64); gl.useProgram(p.p); gl.disable(gl.BLEND);
    for (let z = 0; z < 64; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, z);
      gl.uniform1f(p.u.uZ, z); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.deleteFramebuffer(f); gl.deleteProgram(p.p);
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.REPEAT);
    noise = t;
  }
  function cube(nearest) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, nearest ? 1 : Math.log2(SIZE) + 1, gl.RGBA8, SIZE, SIZE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
    return t;
  }
  // One cube face per step. The planet's is drawn in strips: it has the most in it.
  function step(c) {
    if (!bake) bake = finish(baking || start(TRI, BAKE_FS));
    if (!c.a) { c.a = cube(); c.b = cube(); if (c.kind === 1) c.id = idCube = cube(true); }
    fb ||= gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const f = gl.TEXTURE_CUBE_MAP_POSITIVE_X + c.face;
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, f, c.a, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, f, c.b, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, f, c.id || null, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, c.id ? gl.COLOR_ATTACHMENT2 : gl.NONE]);
    gl.viewport(0, 0, SIZE, SIZE); gl.disable(gl.BLEND); gl.useProgram(bake.p);
    gl.uniform1i(bake.u.uFace, c.face); gl.uniform1i(bake.u.uKind, c.kind); gl.uniform1f(bake.u.uSize, SIZE); gl.uniform1f(bake.u.uSeed, c.seed);
    gl.uniform3fv(bake.u['uPlate[0]'], plateSeeds.flat());
    const STRIPS = 4, h = SIZE / STRIPS;
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, c.strip * h, SIZE, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    if (++c.strip === STRIPS) { c.strip = 0; c.face++; }
    if (c.face === 6) { for (const t of [c.a, c.b]) { gl.bindTexture(gl.TEXTURE_CUBE_MAP, t); gl.generateMipmap(gl.TEXTURE_CUBE_MAP); } c.ready = true; }
  }
  const S = { noise: () => { if (!noise) makeNoise(); return noise; } };
  const slot = (type) => cubes[type] ||= { kind: KIND[type], face: 0, strip: 0, seed: { star: 0.31, giant: 0.77, planet: 0.23, gasgiant: 0.5, comet: 0.6 }[type] };
  // The surface of a body, finished now if it was not already.
  S.surface = (type) => { if (!(type in KIND)) type = 'star'; const c = slot(type); while (!c.ready) step(c); return c; };
  S.ids = () => idCube || S.surface('planet').id;
  // A little more of the baking. True while there is more to do.
  S.warm = () => {
    if (!noise) { noising ||= start(TRI, NOISE_FS); if (done(noising)) makeNoise(); return true; }
    if (!bake) { baking ||= start(TRI, BAKE_FS); if (!done(baking)) return true; }
    for (const type of ['star', 'planet', 'gasgiant', 'giant', 'comet']) { const c = slot(type); if (!c.ready) { step(c); return true; } }
    return false;
  };
  return S;
}
