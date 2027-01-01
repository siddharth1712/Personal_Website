// Solid shapes for the preview, baked once into small 3D distance fields so
// every idea can trace them cheaply.
export const NOISE = /* glsl */ `
float h1(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
float h2(vec2 p) { p = fract(p * vec2(0.1031, 0.1030) + 0.07); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13 + p.y * 3.1); }
float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= 0.5; } return s; }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
// Loudness of someone talking: phrases, made of syllables.
float voice(float t, float s) {
  float ph = smoothstep(0.30, 0.55, n1(t * 0.42 + s * 9.7));
  return 0.05 + ph * (0.30 + 0.70 * pow(abs(sin(t * 4.6 + 3.0 * n1(t * 1.3 + s * 5.0))), 1.4)) * (0.6 + 0.4 * n1(t * 2.1 + s));
}
`;
const BAKE = `#version 300 es
precision highp float;
uniform float uZ; uniform int uShape; uniform vec2 uRes; uniform vec3 uC, uH; out vec4 o;
float cone(vec3 p, vec3 a, vec3 b, float r0, float r1) { vec3 d = b - a; float t = clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0); return length(p - a - d * t) - mix(r0, r1, t); }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float ell(vec3 p, vec3 r) { float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / k1; }
// A standing figure with its weight on one leg.
float body(vec3 p) {
  float K = 0.055, d = 1e3;
  vec3 hd = p - vec3(0.012, 0.865, 0.012);
  d = ell(hd, vec3(0.084, 0.114, 0.100));
  d = smin(d, ell(hd - vec3(0.0, -0.055, 0.022), vec3(0.055, 0.066, 0.068)), 0.04);
  d = smin(d, ell(hd - vec3(0.0, -0.018, 0.094), vec3(0.012, 0.024, 0.016)), 0.022);       // nose
  d = smin(d, cone(p, vec3(0.0, 0.76, -0.005), vec3(-0.005, 0.64, -0.015), 0.046, 0.056), 0.035);
  d = smin(d, cone(p, vec3(-0.05, 0.655, -0.015), vec3(-0.170, 0.585, -0.005), 0.047, 0.064), 0.05);
  d = smin(d, cone(p, vec3(0.05, 0.655, -0.015), vec3(0.170, 0.600, -0.005), 0.047, 0.064), 0.05);
  d = smin(d, ell(p - vec3(-0.002, 0.475, 0.0), vec3(0.158, 0.175, 0.104)), 0.06);          // chest
  d = smin(d, ell(p - vec3(-0.066, 0.520, 0.062), vec3(0.070, 0.055, 0.040)), 0.045);
  d = smin(d, ell(p - vec3(0.066, 0.524, 0.062), vec3(0.070, 0.055, 0.040)), 0.045);
  d = smin(d, ell(p - vec3(0.004, 0.275, 0.004), vec3(0.112, 0.160, 0.080)), 0.07);         // waist
  d = smin(d, ell(p - vec3(0.014, 0.085, -0.004), vec3(0.138, 0.110, 0.094)), 0.07);        // hips
  d = smin(d, ell(p - vec3(-0.050, 0.040, -0.062), vec3(0.074, 0.082, 0.060)), 0.04);
  d = smin(d, ell(p - vec3(0.076, 0.050, -0.062), vec3(0.074, 0.082, 0.060)), 0.04);
  // arms: one hangs, one rests on the hip
  float a = cone(p, vec3(-0.178, 0.575, -0.008), vec3(-0.222, 0.325, -0.030), 0.050, 0.038);
  a = smin(a, cone(p, vec3(-0.222, 0.325, -0.030), vec3(-0.215, 0.095, 0.045), 0.038, 0.025), 0.03);
  a = smin(a, cone(p, vec3(-0.215, 0.085, 0.048), vec3(-0.200, 0.005, 0.070), 0.028, 0.018), 0.025);
  d = smin(d, a, 0.030);
  a = cone(p, vec3(0.178, 0.590, -0.008), vec3(0.300, 0.385, -0.070), 0.050, 0.038);
  a = smin(a, cone(p, vec3(0.300, 0.385, -0.070), vec3(0.168, 0.185, 0.035), 0.038, 0.026), 0.03);
  a = smin(a, cone(p, vec3(0.160, 0.175, 0.045), vec3(0.125, 0.130, 0.075), 0.028, 0.022), 0.025);
  d = smin(d, a, 0.026);
  // legs
  a = cone(p, vec3(0.085, 0.010, 0.0), vec3(0.070, -0.420, 0.010), 0.090, 0.052);
  a = smin(a, cone(p, vec3(0.070, -0.420, 0.010), vec3(0.052, -0.865, -0.022), 0.050, 0.029), 0.04);
  a = smin(a, ell(p - vec3(0.066, -0.560, -0.028), vec3(0.048, 0.130, 0.050)), 0.05);
  a = smin(a, cone(p, vec3(0.052, -0.915, -0.030), vec3(0.070, -0.935, 0.110), 0.034, 0.022), 0.04);
  d = smin(d, a, 0.045);
  a = cone(p, vec3(-0.072, 0.0, 0.0), vec3(-0.125, -0.400, 0.075), 0.088, 0.051);
  a = smin(a, cone(p, vec3(-0.125, -0.400, 0.075), vec3(-0.155, -0.845, -0.010), 0.049, 0.028), 0.04);
  a = smin(a, ell(p - vec3(-0.138, -0.545, 0.022), vec3(0.046, 0.130, 0.050)), 0.05);
  a = smin(a, cone(p, vec3(-0.155, -0.905, -0.012), vec3(-0.205, -0.935, 0.110), 0.034, 0.022), 0.04);
  return smin(d, a, 0.045);
}
float poly(vec2 p, vec2 v[13]) {
  float d = dot(p - v[0], p - v[0]), s = 1.0;
  for (int i = 0, j = 12; i < 13; j = i, i++) {
    vec2 e = v[j] - v[i], w = p - v[i], b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= v[i].y, p.y < v[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  return s * sqrt(d);
}
// A saloon car, nose towards -z. Length 2, wheels on y = 0.
float car(vec3 p) {
  vec2 q = vec2(-p.z, p.y);
  vec2 v[13] = vec2[13](vec2(-0.97, 0.15), vec2(-1.0, 0.30), vec2(-0.97, 0.43), vec2(-0.72, 0.475), vec2(-0.42, 0.615), vec2(-0.10, 0.645), vec2(0.14, 0.620), vec2(0.45, 0.445), vec2(0.82, 0.385), vec2(0.97, 0.30), vec2(1.0, 0.20), vec2(0.96, 0.13), vec2(0.0, 0.115));
  float side = poly(q, v);
  // The cabin leans in and the corners are rounded in plan.
  float w = 0.405 - 0.42 * max(p.y - 0.42, 0.0) - 0.10 * pow(abs(p.z), 5.0) - 0.02 * max(0.30 - p.y, 0.0);
  vec2 e = vec2(side, abs(p.x) - w) + 0.035;
  float d = min(max(e.x, e.y), 0.0) + length(max(e, 0.0)) - 0.035;
  for (int i = 0; i < 2; i++) {
    float z = i == 0 ? -0.60 : 0.62; vec2 c = vec2(p.z - z, p.y - 0.135);
    d = max(d, -max(length(c) - 0.165, 0.24 - abs(p.x)));
    vec2 k = vec2(length(c) - 0.118, abs(abs(p.x) - 0.335) - 0.048);
    d = min(d, min(max(k.x, k.y), 0.0) + length(max(k, 0.0)) - 0.014);
  }
  return d * 0.9;
}
// An onion plant: bulb and hollow leaves.
float onion(vec3 p) {
  float y = p.y + 0.50, r = length(p.xz);
  float ribs = 0.006 * cos(atan(p.z, p.x) * 14.0);
  float d = ell(vec3(p.x, y, p.z), vec3(0.215, 0.195, 0.215)) + ribs * smoothstep(0.3, 0.0, abs(y));
  d = smin(d, cone(p, vec3(0, -0.36, 0), vec3(0, -0.14, 0), 0.085, 0.052), 0.12);
  for (int i = 0; i < 9; i++) {
    float f = float(i), a = f * 2.39996 + 0.4, k = fract(f * 0.618 + 0.2), H = 0.98 + 0.48 * k, O = mix(0.52, 0.10, k);
    vec3 dir = vec3(cos(a), 0, sin(a)), q0 = vec3(0, -0.20, 0) + dir * 0.02, q;
    for (int j = 1; j <= 5; j++) {
      float t = float(j) / 5.0;
      q = vec3(0, -0.20 + H * (t - (0.30 - 0.22 * k) * t * t * t), 0) + dir * (0.02 + O * t * t);
      d = smin(d, cone(p, q0, q, mix(0.040, 0.010, t - 0.2), mix(0.040, 0.010, t)), 0.018);
      q0 = q;
    }
  }
  return d;
}
void main() {
  vec3 p = uC + (vec3(gl_FragCoord.xy / uRes, uZ) * 2.0 - 1.0) * uH;
  o = vec4(uShape == 0 ? body(p) : uShape == 1 ? car(p) : onion(p));
}`;
export const BOXES = {
  body: { id: 0, c: [0.03, 0.0, 0.0], h: [0.42, 1.03, 0.24], n: [72, 176, 44] },
  car: { id: 1, c: [0, 0.33, 0], h: [0.50, 0.40, 1.08], n: [72, 60, 156] },
  onion: { id: 2, c: [0, 0.25, 0], h: [0.66, 1.05, 0.66], n: [112, 176, 112] },
};
const v3 = (a) => `vec3(${a.map((x) => x.toFixed(4)).join(',')})`;
export const SHAPES_GLSL = /* glsl */ `
uniform highp sampler3D uBody, uCar, uOnion;
float box3(highp sampler3D s, vec3 p, vec3 c, vec3 h) { vec3 q = (p - c) / h, k = clamp(q, -0.985, 0.985); return texture(s, k * 0.5 + 0.5).r + length((q - k) * h); }
float sdCar(vec3 p) { return box3(uCar, p, ${v3(BOXES.car.c)}, ${v3(BOXES.car.h)}); }
float sdOnion(vec3 p) { return box3(uOnion, p, ${v3(BOXES.onion.c)}, ${v3(BOXES.onion.h)}); }
// s: -1 slim .. 1 heavy. The head never changes: it is the same person.
float sdBody(vec3 p, float s) {
  float low = smoothstep(0.70, 0.50, p.y), belly = exp(-pow((p.y - 0.20) * 3.6, 2.0)), thigh = exp(-pow((p.y + 0.12) * 3.4, 2.0));
  float kx = 1.0 + s * low * (0.10 + 0.34 * belly + 0.16 * thigh), kz = 1.0 + s * low * (0.14 + 0.62 * belly + 0.14 * thigh);
  p.z -= 0.035 * belly * max(s, 0.0);
  return box3(uBody, vec3(p.x / kx, p.y, p.z / kz), ${v3(BOXES.body.c)}, ${v3(BOXES.body.h)}) * min(1.0, min(kx, kz)) * (s > 0.0 ? 0.9 : 0.85);
}
`;
export function bakeShapes(gl, link, tri, vao) {
  const P = link(tri, BAKE), fb = gl.createFramebuffer(), out = {};
  gl.useProgram(P.p); gl.bindVertexArray(vao); gl.disable(gl.BLEND);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  for (const [k, b] of Object.entries(BOXES)) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.R16F, ...b.n);
    for (const [q, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, q, v);
    gl.viewport(0, 0, b.n[0], b.n[1]);
    gl.uniform1i(P.u.uShape, b.id); gl.uniform2f(P.u.uRes, b.n[0], b.n[1]); gl.uniform3fv(P.u.uC, b.c); gl.uniform3fv(P.u.uH, b.h);
    for (let z = 0; z < b.n[2]; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, z);
      gl.uniform1f(P.u.uZ, (z + 0.5) / b.n[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    out[k] = t;
  }
  gl.deleteFramebuffer(fb); gl.bindTexture(gl.TEXTURE_3D, null);
  return out;
}
