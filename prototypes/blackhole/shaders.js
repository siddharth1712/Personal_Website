// Black hole renderer shaders.
//
// Units: Schwarzschild radius Rs = 1 (so M = 1/2, c = G = 1).
//
// Photon paths: in Schwarzschild spacetime the spatial path of a photon obeys
// the Binet equation u'' + u = (3/2) u^2 (u = 1/r). The same paths come out of
// the "Newtonian" equation x'' = -(3/2) h^2 x / r^5 with h = |x × x'| held
// constant, so we integrate that in ordinary 3D coordinates. The camera is a
// "raindrop" observer falling radially from rest at infinity; the mapping from
// the direction a pixel looks in to the photon's conserved impact parameter is
// exact both outside and inside the horizon (derivation in the comments of
// main()).

export const VS = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const COMMON = /* glsl */ `
const float PI = 3.14159265359;

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec4 hash43(vec3 p) {
  vec4 p4 = fract(vec4(p.xyzx) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = hash13(i);
  float b = hash13(i + vec3(1, 0, 0));
  float c = hash13(i + vec3(0, 1, 0));
  float d = hash13(i + vec3(1, 1, 0));
  float e = hash13(i + vec3(0, 0, 1));
  float f1 = hash13(i + vec3(1, 0, 1));
  float g = hash13(i + vec3(0, 1, 1));
  float h = hash13(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y),
             mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z);
}
float fbm(vec3 p, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= oct) break;
    s += a * vnoise(p);
    n += a;
    p = p * 2.03 + vec3(3.1, 1.7, 5.3);
    a *= 0.5;
  }
  return s / n;
}

// Planck spectral radiance sampled at three wavelengths (microns), relative.
const vec3 LAM = vec3(0.612, 0.549, 0.464);
vec3 planck(float T) {
  T = max(T, 250.0);
  vec3 x = 14388.0 / (LAM * T);
  vec3 l5 = LAM * LAM * LAM * LAM * LAM;
  return 1.0 / (l5 * (exp(min(x, 70.0)) - 1.0));
}
`;

// ---------------------------------------------------------------------------
// Sky cubemap: Milky Way, dust lanes, and unresolved faint stars. Rendered once.
export const SKY_FS = /* glsl */ `#version 300 es
precision highp float;
uniform int uFace;
uniform float uSize;
out vec4 o;
${COMMON}

vec3 faceDir(vec2 uv) {
  float sc = uv.x * 2.0 - 1.0;
  float tc = uv.y * 2.0 - 1.0;
  if (uFace == 0) return vec3( 1.0, -tc, -sc);
  if (uFace == 1) return vec3(-1.0, -tc,  sc);
  if (uFace == 2) return vec3( sc,  1.0,  tc);
  if (uFace == 3) return vec3( sc, -1.0, -tc);
  if (uFace == 4) return vec3( sc, -tc,  1.0);
  return vec3(-sc, -tc, -1.0);
}

void main() {
  vec3 d = normalize(faceDir(gl_FragCoord.xy / uSize));

  // Galactic frame: band passes behind the black hole, tilted to the disk.
  vec3 N = normalize(vec3(0.46, 0.87, 0.16));
  vec3 C = normalize(vec3(0.22, -0.10, -1.0));
  C = normalize(C - dot(C, N) * N);
  vec3 B = cross(N, C);
  float lat = asin(clamp(dot(d, N), -1.0, 1.0));
  float lon = atan(dot(d, B), dot(d, C));

  float core = exp(-lon * lon / 0.8);
  float width = 0.075 + 0.11 * core;
  float band = exp(-lat * lat / (2.0 * width * width));
  float halo = exp(-lat * lat / (2.0 * 0.35 * 0.35));

  float n1 = fbm(d * 5.0, 6);
  float n2 = fbm(d * 18.0 + 3.0, 5);
  float grain = 0.35 + 0.65 * smoothstep(0.35, 0.8, fbm(d * 140.0, 3));
  float clouds = band * pow(n1, 2.5) * 2.2 * (0.45 + 0.9 * n2) * grain;
  float bulge = exp(-(lon * lon) / 0.18 - (lat * lat) / 0.03);

  // Dust lanes along the mid-plane.
  float dn = fbm(d * 11.0 + 7.0, 6);
  float dw = 0.03 + 0.03 * core;
  float dust = smoothstep(0.42, 0.68, dn) * exp(-lat * lat / (2.0 * dw * dw));
  dust += 0.5 * smoothstep(0.5, 0.75, fbm(d * 26.0 + 1.0, 4)) * band;

  vec3 warm = vec3(1.0, 0.87, 0.72);
  vec3 cool = vec3(0.72, 0.82, 1.0);
  vec3 col = mix(cool, warm, clamp(core * 0.9 + bulge, 0.0, 1.0)) * (clouds * 0.7 + bulge * 2.2);
  col += halo * vec3(0.012, 0.014, 0.02);
  col *= 1.0 - 0.9 * clamp(dust, 0.0, 1.0);

  // Faint emission nebulae in the band.
  float neb = pow(fbm(d * 3.0 + 11.0, 5), 3.0) * band;
  col += neb * vec3(0.9, 0.25, 0.3) * 0.6;

  // Unresolved stars: dense, faint, more of them in the band.
  vec3 tc = floor(d * uSize * 1.7);
  float hs = hash13(tc);
  float starDens = 0.012 + 0.08 * band + 0.05 * bulge;
  if (hs < starDens) {
    float b = pow(hash13(tc + 7.0), 6.0) * 6.0 + 0.4;
    float T = mix(3200.0, 11000.0, hash13(tc + 3.0));
    vec3 pc = planck(T);
    col += b * pc / max(dot(pc, vec3(0.2126, 0.7152, 0.0722)), 1e-6) * 0.05;
  }

  o = vec4(col * 0.012, 1.0);
}`;

// ---------------------------------------------------------------------------
// Main ray tracer.
export const MAIN_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp samplerCube;
uniform vec2 uRes;
uniform vec2 uJitter;
uniform vec3 uCamPos;
uniform vec3 uCamR, uCamU, uCamF;
uniform float uTanHalf;
uniform float uPixAng;
uniform float uTime;
uniform samplerCube uSky;
uniform sampler2D uDiskTex;
uniform vec3 uWB;
uniform float uDiskTemp, uDoppler, uDiskIn, uDiskOut, uDiskGain, uDiskOpacity;
uniform float uDiskSat; // colour boost for the disk's glow only (stars untouched)
uniform float uGrain;   // extra clumpy, grainy structure in the gas
uniform float uSkyGain, uStarGain;
uniform int uMaxSteps;
uniform int uCheck;    // 0: full grid; c+1: half-width target holding the pixels with (x+y)%2 == c
uniform sampler2D uFedTex; uniform float uFed; // what has fallen into the disk and joined it
uniform vec4 uSpots[3]; // project hot spots: orbit radius, phase, gain
uniform float uOut;      // 1: falling in. -1: thrown out of a white hole
uniform float uCore;     // light pouring out of the horizon (white hole only)
layout(location = 0) out vec4 outDisk; // rgb: disk radiance, a: sky weight
layout(location = 1) out vec4 outDir;  // xyz: escape direction, w: sky Doppler factor
${COMMON}

const float DISK_LR0 = 1.0296; // ln 2.8
const float DISK_LR1 = 3.4657; // ln 32
float pow5(float r) { float r2 = r * r; return r2 * r2 * r; }

vec4 diskShade(vec3 hp, float r, float LyE, float invD, float lod) {
  float phi = atan(hp.z, hp.x);
  float omega = sqrt(0.5 / (r * r * r));

  // Differential (Keplerian) rotation of the baked turbulence texture. Two
  // phases cross-fade so the shear never winds the pattern up indefinitely.
  const float P = 70.0;
  float t1 = mod(uTime, P);
  float t2 = mod(uTime + 0.5 * P, P);
  float w1 = 1.0 - abs(2.0 * t1 / P - 1.0);
  float v = (log(r) - DISK_LR0) / (DISK_LR1 - DISK_LR0);
  vec2 A = textureLod(uDiskTex, vec2((phi + omega * t1) / (2.0 * PI), v), lod).rg;
  vec2 B = textureLod(uDiskTex, vec2((phi + omega * t2) / (2.0 * PI), v), lod).ba;
  vec2 m = mix(B, A, w1);
  float n = m.x;
  float st = smoothstep(0.28, 0.82, m.y);
  // Close-range detail: the same field at 5x frequency, faded in as lod drops.
  float det = textureLod(uDiskTex, vec2((phi + omega * t1) * 5.0 / (2.0 * PI), v * 4.0), lod).g;
  st *= mix(1.0, 0.55 + 0.9 * det, 1.0 - clamp(lod * 0.5, 0.0, 1.0));
  // Grain: fine clumps and dark lanes that orbit with the gas, stretched along
  // the orbit. Faded out where a pixel covers too much disk to resolve them.
  float gAmt = uGrain * (1.0 - smoothstep(1.5, 4.5, lod));
  if (gAmt > 0.0) {
    float a1 = phi + omega * t1, a2 = phi + omega * t2;
    float kt = r * 2.2, kr = r * 7.0;
    vec3 q1 = vec3(cos(a1) * kt, sin(a1) * kt, kr);
    vec3 q2 = vec3(cos(a2) * kt, sin(a2) * kt, kr + 17.0);
    float g1 = 0.65 * vnoise(q1) + 0.35 * vnoise(q1 * 2.3 + 5.1);
    float g2 = 0.65 * vnoise(q2) + 0.35 * vnoise(q2 * 2.3 + 5.1);
    float gc = smoothstep(0.28, 0.72, mix(g2, g1, w1));
    st = mix(st, st * (0.2 + 1.6 * gc), gAmt);
  }

  float inner = smoothstep(uDiskIn, uDiskIn * 1.25, r);
  float outer = 1.0 - smoothstep(uDiskOut * 0.35, uDiskOut, r);
  float dens = inner * outer * (0.06 + 2.6 * pow(n, 2.0)) * (0.3 + 1.4 * st);
  // Orbiting hot spots (flares), one per project. They move with the gas, so
  // they are lensed and Doppler-shifted like everything else.
  float spot = 0.0;
  for (int k = 0; k < 3; k++) {
    vec4 sp = uSpots[k];
    if (sp.z <= 0.0) continue;
    float om = sqrt(0.5 / (sp.x * sp.x * sp.x));
    float ph = sp.y - om * uTime;
    vec2 dxz = hp.xz - sp.x * vec2(cos(ph), sin(ph));
    spot += sp.z * exp(-dot(dxz, dxz) / (2.0 * 0.16));
  }
  if (uFed > 0.0) { float fed = textureLod(uFedTex, vec2(phi / (2.0 * PI), v), 0.0).r; spot += fed / (1.0 + 0.9 * fed) * (0.55 + 0.75 * st); }
  dens += spot * 2.0;
  float alpha = 1.0 - exp(-dens * uDiskOpacity);

  // Novikov-Thorne-like temperature profile, peaking at r = 49/36 r_in.
  float rin = uDiskIn;
  float f = (1.0 - sqrt(rin / r)) / (r * r * r);
  float fmax = (1.0 / 7.0) * pow(36.0 / (49.0 * rin), 3.0);
  float T = uDiskTemp * pow(max(f / fmax, 0.0), 0.25) * (1.0 + 0.35 * min(spot, 3.0));

  // Redshift: circular geodesic gas -> raindrop camera.
  float ut = inversesqrt(max(1.0 - 1.5 / r, 1e-3));
  float g = invD / (ut * max(1.0 - omega * LyE, 0.02));
  g = mix(1.0, g, uDoppler);

  // g^3 I(nu/g, T) = B(nu, gT): observed radiance is Planck at gT.
  vec3 em = planck(T * g) * uWB * uDiskGain;
  // Tone mapping washes colour out; push the disk's colour, not its physics.
  em = max(mix(vec3(dot(em, vec3(0.2126, 0.7152, 0.0722))), em, uDiskSat), 0.0);
  return vec4(em, alpha);
}

void main() {
  // Checkerboard: this target is half width; texel i of row j is full-grid
  // pixel 2i + ((j + c) & 1), so each frame traces one colour of the board.
  vec2 fc = gl_FragCoord.xy;
  if (uCheck > 0) fc.x = 2.0 * floor(fc.x) + float((int(fc.y) + uCheck - 1) & 1) + 0.5;
  vec2 ndc = ((fc + uJitter) * 2.0 - uRes) / uRes.y;
  vec3 view = normalize(uCamF + (uCamR * ndc.x + uCamU * ndc.y) * uTanHalf);

  // n: direction the photon travels when it reaches the camera, in the
  // raindrop observer's local frame.
  vec3 n = -view;
  float r0 = length(uCamPos);
  vec3 rh = uCamPos / r0;
  float beta = uOut * sqrt(1.0 / r0);
  float nr = dot(n, rh);
  vec3 nt = n - nr * rh;
  float ntl = length(nt);
  vec3 th = ntl > 1e-7 ? nt / ntl : normalize(cross(rh, abs(rh.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0)));

  // Raindrop 4-velocity (1/f, -beta) and radial unit (-beta/f, 1) give:
  //   E = E_loc (1 - beta n_r),  L = r E_loc n_t,  b = L/E = r n_t / D.
  float D = 1.0 - beta * nr;

  vec3 col = vec3(0.0);
  float trans = 1.0;
  vec3 escDir = view;
  float escaped = 0.0;
  float invD = 1.0 / max(D, 1e-4);

  if (D > 1e-4) {
    float u0 = 1.0 / r0;
    // Initial Euclidean angle alpha so the Binet first integral matches b:
    // cot^2 alpha = 1/(b u)^2 - 1 + u.
    float cot2 = max(D * D / max(ntl * ntl, 1e-14) - 1.0 + u0, 0.0);
    float sa = inversesqrt(1.0 + cot2);
    float ca = sqrt(cot2) * sa;
    float s = nr - beta >= 0.0 ? 1.0 : -1.0; // forward radial direction
    vec3 v = -(s * ca * rh + sa * th);        // trace backwards in time
    vec3 x = uCamPos;

    float b = r0 * ntl / D;
    float LyE = b * cross(rh, th).y;

    vec3 hv = cross(x, v);
    float h2 = dot(hv, hv);
    float rEsc = max(1.6 * r0, 120.0);
    float rExit = max(max(1.1 * uDiskOut, 20.0), 2.0 * b);
    vec3 acc = -1.5 * h2 * x / pow5(r0);
    float pathLen = 0.0;
    bool ended = false; // fell in or escaped (otherwise it ran out of steps)

    for (int i = 0; i < 600; i++) {
      if (i >= uMaxSteps) break;
      float r = length(x);
      // Fine steps where light bends hard, coarse ones far out where it barely does.
      float dt = clamp(0.05 * r * clamp(r / 7.0, 1.0, 4.0), 0.0004, 40.0) / length(v);
      v += 0.5 * dt * acc;
      vec3 xn = x + dt * v;
      pathLen += dt * length(v);
      float rn = length(xn);
      acc = -1.5 * h2 * xn / pow5(rn);
      v += 0.5 * dt * acc;

      if (x.y * xn.y < 0.0) {
        float f = x.y / (x.y - xn.y);
        vec3 hp = mix(x, xn, f);
        float rp = length(hp.xz);
        if (rp > uDiskIn && rp < uDiskOut) {
          float lod = log2(max(pathLen * uPixAng * 330.0 / rp, 1.0));
          vec4 dsk = diskShade(hp, rp, LyE, invD, lod);
          col += trans * dsk.a * dsk.rgb;
          trans *= 1.0 - dsk.a;
          if (trans < 0.004) break;
        }
      }
      x = xn;
      if (rn < 1.0 && dot(x, v) < 0.0) { // fell through the horizon
        // Run backwards in time, a horizon only lets things out: a white hole
        // shines where a black hole is dark.
        if (uCore > 0.0) {
          vec3 w = x / rn;
          float mu = abs(dot(normalize(v), w)); // 1: light leaving straight up
          float c = fbm(w * 5.0 + vec3(0.0, uTime * 0.10, uTime * 0.06), 4), k = abs(2.0 * c - 1.0);
          float s = (0.35 + 1.5 * mu * mu) * (0.85 + 0.35 * smoothstep(0.0, 0.6, 1.0 - k * 2.2));
          col += trans * uCore * s * mix(vec3(1.0, 0.50, 0.17), vec3(1.0, 0.90, 0.76), 0.25 + 0.75 * mu);
        }
        ended = true; break;
      }
      if (rn > rEsc && dot(x, v) > 0.0) { escaped = 1.0; escDir = normalize(v); ended = true; break; }
      // Heading out past the disk and well beyond closest approach: nothing left
      // to hit and the field is weak, so finish analytically instead of stepping
      // out to rEsc. In this (Binet) form all bending comes from the
      // 1.5 h^2 / r^4 term; along a straight line from here to infinity it adds
      //   (1/b) (1 - c (3 - c^2) / 2),   c = cos(angle between x and v),
      // towards the hole. Within a few arcseconds of the full trace.
      if (rn > rExit && dot(x, v) > 0.0) {
        vec3 vh = normalize(v);
        float c = dot(x, vh) / rn;
        vec3 perp = x - dot(x, vh) * vh;
        float bl = max(length(perp), 1e-4);
        escDir = normalize(vh - (1.0 - 0.5 * c * (3.0 - c * c)) / bl * (perp / bl));
        escaped = 1.0; ended = true; break;
      }
    }
    // Rays grazing the edge of the shadow circle the photon sphere many times
    // and can run out of steps. Their fate is known exactly (impact parameter
    // vs the critical 3*sqrt(3)/2): let the ones that escape escape, heading
    // where they last pointed, so the traced edge matches the exact one.
    if (!ended && trans >= 0.004 && length(x) > 1.0) {
      const float BC = 2.5980762;
      bool outward = s < 0.0;
      bool esc;
      if (r0 < 1.0) esc = b < BC;
      else if (r0 >= 1.5) esc = outward || b > BC;
      else esc = outward && b < BC;
      if (esc) { escaped = 1.0; escDir = normalize(v); }
    }
  }

  if (escaped < 0.5) escDir = view;
  float g = clamp(mix(1.0, invD, uDoppler), 0.05, 30.0);
  outDisk = vec4(col, trans * escaped);
  outDir = vec4(escDir, g);
}`;

// ---------------------------------------------------------------------------
// Bloom (physically-based "lens glow": energy-conserving mix, no threshold).
export const DOWN_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSrcTexel;
uniform vec2 uDstSize;
uniform int uFirst;
out vec4 o;
vec3 s(vec2 uv) { return texture(uSrc, uv).rgb; }
void main() {
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 t = uSrcTexel;
  vec3 a = s(uv + t * vec2(-2,  2)), b = s(uv + t * vec2(0,  2)), c = s(uv + t * vec2(2,  2));
  vec3 d = s(uv + t * vec2(-2,  0)), e = s(uv),                   f = s(uv + t * vec2(2,  0));
  vec3 g = s(uv + t * vec2(-2, -2)), h = s(uv + t * vec2(0, -2)), i = s(uv + t * vec2(2, -2));
  vec3 j = s(uv + t * vec2(-1,  1)), k = s(uv + t * vec2(1,  1));
  vec3 l = s(uv + t * vec2(-1, -1)), m = s(uv + t * vec2(1, -1));
  vec3 r = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  if (uFirst == 1) {
    // Tame single-pixel fireflies (bright stars) so the glow doesn't flicker.
    float lum = dot(r, vec3(0.2126, 0.7152, 0.0722));
    r *= 1.0 / (1.0 + lum * 0.05);
  }
  o = vec4(r, 1.0);
}`;

export const UP_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSrcTexel;
uniform vec2 uDstSize;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 t = uSrcTexel;
  vec3 r = texture(uSrc, uv).rgb * 4.0;
  r += (texture(uSrc, uv + vec2(t.x, 0)).rgb + texture(uSrc, uv - vec2(t.x, 0)).rgb +
        texture(uSrc, uv + vec2(0, t.y)).rgb + texture(uSrc, uv - vec2(0, t.y)).rgb) * 2.0;
  r += texture(uSrc, uv + t).rgb + texture(uSrc, uv - t).rgb +
       texture(uSrc, uv + vec2(t.x, -t.y)).rgb + texture(uSrc, uv + vec2(-t.x, t.y)).rgb;
  o = vec4(r / 16.0, 1.0);
}`;

export const COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uSize;
uniform float uExposure;
uniform float uBloomStr;
uniform float uBloomNorm;
uniform float uTime;
uniform float uFlash;
uniform vec3 uBurst; // a flash that comes from the light ahead and fills the view: its colour, or 0 for an even one
uniform mat3 uPal; // this universe's colours
uniform float uSat;
uniform float uHueKeep; // how much bright light keeps its colour instead of burning to white
uniform float uBurn;    // film-like roll-off: the brightest light fades to warm white
// Darkening behind text: x side column, y centre, z HUD and gauge, w phones: top of the text block in uv (0 = desktop)
uniform vec4 uScrim;
out vec4 o;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 hdr = texture(uScene, uv).rgb;
  vec3 bl = texture(uBloom, uv).rgb * uBloomNorm;
  hdr = mix(hdr, bl, uBloomStr);
  float lw = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
  hdr = max(mix(vec3(lw), hdr, uSat), 0.0);
  vec2 q = uv - 0.5;
  hdr *= 1.0 - 0.35 * dot(q, q) * 1.6;
  vec3 x = hdr * uExposure;
  float lx = max(dot(x, vec3(0.2126, 0.7152, 0.0722)), 1e-6);
  vec3 hue = clamp(x * (aces(vec3(lx)).r / lx), 0.0, 1.0);
  vec3 c = mix(aces(x), hue, uHueKeep);
  float mc = max(c.r, max(c.g, c.b));
  c = mix(c, mc * vec3(1.0, 0.96, 0.9), uBurn * smoothstep(0.3, 1.8, lx));
  c = uPal * c;
  // Darken the picture where text sits, so it reads over the brightest disk.
  // On phones uScrim.w is the top edge of the text block (0 at the bottom).
  float phone = step(0.001, uScrim.w);
  float side = mix(1.0 - smoothstep(0.30, 0.62, uv.x), 1.0 - smoothstep(uScrim.w - 0.04, uScrim.w + 0.14, uv.y), phone);
  float mid = 1.0 - smoothstep(0.25, 1.0, length((uv - 0.5) * vec2(1.5, 3.2)));
  float hud = mix((1.0 - smoothstep(0.25, 1.0, length(uv * vec2(2.4, 4.6)))) + smoothstep(0.80, 0.99, uv.x) * 0.8,
                  1.0 - smoothstep(0.3, 1.0, length((uv - vec2(0.0, 1.0)) * vec2(1.9, 7.0))), phone);
  float dark = max(max(side * uScrim.x * 0.82, mid * uScrim.y * 0.75), hud * uScrim.z * mix(0.7, 0.88, phone));
  c *= 1.0 - dark;
  if (uBurst.r > 0.0) {
    float d2 = dot(q * vec2(uSize.x / uSize.y, 1.0), q * vec2(uSize.x / uSize.y, 1.0)) / (0.25 + 0.25 * pow(uSize.x / uSize.y, 2.0));
    float g = 0.016 * uFlash / pow(max(1.0 - uFlash, 1e-4), 1.8) / pow(d2 + 0.014, 1.4);
    c = 1.0 - (1.0 - c) * exp(-g * uBurst);
  } else c = mix(c, vec3(1.0), uFlash);
  c = toSRGB(c);
  // Dither to kill banding in dark gradients.
  float n = hash12(gl_FragCoord.xy + fract(uTime) * 517.0) + hash12(gl_FragCoord.yx * 1.3 + 11.0) - 1.0;
  c += n / 255.0;
  o = vec4(c, 1.0);
}`;

// Temporal accumulation with neighbourhood clamping (anti-aliases the photon
// ring and the sub-pixel stars when the camera is still).
export const TAA_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uCur;
uniform sampler2D uHist;
uniform vec2 uSize;
uniform float uBlend;
uniform float uClamp;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 t = 1.0 / uSize;
  vec4 c = texture(uCur, uv);
  vec4 mn = c, mx = c;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec4 s = texture(uCur, uv + vec2(i, j) * t);
    mn = min(mn, s); mx = max(mx, s);
  }
  // Thin features (the photon ring) are sub-pixel: when nearly still, let
  // history accumulate freely; clamp only when moving, to avoid ghosts.
  vec4 h0 = texture(uHist, uv);
  vec4 h = mix(h0, clamp(h0, mn, mx), uClamp);
  o = mix(c, h, uBlend);
}`;

// Checkerboard resolve: interleave the two half-width targets. Half the texels are a frame old; while the view moves,
// pull each of those into the range of its four freshly traced neighbours so
// moving edges don't comb. When still, the old texels are exact and kept.
export const RESOLVE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uA0, uB0, uA1, uB1; // half-width targets for each board colour
uniform int uFresh;                   // colour traced this frame
uniform float uFix;
uniform ivec2 uFull;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oB;
void fetch2(ivec2 q, out vec4 a, out vec4 b) {
  ivec2 t = ivec2(q.x >> 1, q.y);
  if (((q.x + q.y) & 1) == 0) { a = texelFetch(uA0, t, 0); b = texelFetch(uB0, t, 0); }
  else { a = texelFetch(uA1, t, 0); b = texelFetch(uB1, t, 0); }
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a, b;
  fetch2(p, a, b);
  if (uFix > 0.0 && ((p.x + p.y) & 1) != uFresh) {
    ivec2 m = uFull - 1;
    vec4 mnA = vec4(1e9), mxA = vec4(-1e9), mnB = vec4(1e9), mxB = vec4(-1e9);
    for (int k = 0; k < 4; k++) {
      ivec2 o = k == 0 ? ivec2(1, 0) : k == 1 ? ivec2(-1, 0) : k == 2 ? ivec2(0, 1) : ivec2(0, -1);
      vec4 sa, sb;
      fetch2(clamp(p + o, ivec2(0), m), sa, sb);
      mnA = min(mnA, sa); mxA = max(mxA, sa); mnB = min(mnB, sb); mxB = max(mxB, sb);
    }
    a = mix(a, clamp(a, mnA, mxA), uFix);
    b = mix(b, clamp(b, mnB, mxB), uFix);
    b.xyz = normalize(b.xyz + 1e-7);
  }
  oA = a; oB = b;
}`;

// Disk turbulence, baked once in the co-rotating frame: x = angle, y = log r.
// R,G: clumps and fine streaks (phase A); B,A: the same for phase B.
export const DISK_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uSize;
out vec4 o;
${COMMON}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float a = uv.x * 2.0 * PI;
  float lr = mix(1.0296, 3.4657, uv.y);
  vec2 cs = vec2(cos(a), sin(a));
  float n1 = fbm(vec3(cs * 1.5, lr * 6.0), 5);
  float s1 = fbm(vec3(cs * 2.2, lr * 48.0), 4);
  float n2 = fbm(vec3(cs * 1.5 + 7.3, lr * 6.0 + 11.0), 5);
  float s2 = fbm(vec3(cs * 2.2 + 3.1, lr * 48.0 + 5.0), 4);
  o = vec4(n1, s1, n2, s2);
}`;

// Full-resolution sky pass. The expensive geodesics were traced at lower
// resolution and stored as "where did this pixel's light come from"; this pass
// reconstructs that direction per screen pixel (weighted bilinear, ignoring
// pixels with no sky behind them) and draws the stars and Milky Way crisply.
export const SKYPASS_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp samplerCube;
uniform sampler2D uDisk;     // temporally resolved disk (rgb) + sky weight (a)
uniform sampler2D uGeoRaw;   // this frame's raw disk target (weights)
uniform sampler2D uGeoDir;   // this frame's directions + Doppler
uniform vec2 uLowRes;
uniform vec2 uJitter;        // jitter used for this frame's geodesic pass (low-res px)
uniform vec2 uJitterPrev;    // last frame's jitter: checkerboard texels not traced this frame
uniform int uStale;          // 0: none; 1/2: texels of parity 0/1 are from last frame
uniform vec2 uSize;
uniform samplerCube uSky;
uniform vec3 uWB;
uniform float uPixAng;
uniform float uSkyGain, uStarGain;
uniform vec3 uInvP5500;
uniform vec3 uCamPos, uCamR, uCamU, uCamF; // same camera as the geodesic pass
uniform float uTanHalf;
uniform float uOut; // 1: falling in. -1: thrown out of a white hole
out vec4 o;

// Which side of the black hole's edge a ray is on, computed exactly. In
// Schwarzschild, whether light escapes depends only on its impact parameter b
// against the critical value b_c = 3*sqrt(3)/2 R_s (and which way it heads), so
// the edge of the shadow is the curve q = 0 with q > 0 where light escapes.
// Cheap enough to evaluate per screen pixel: that is what keeps the edge crisp
// though the light paths themselves are traced at lower resolution.
// pos: position in light-path (low-res) pixels.
float critQ(vec2 pos) {
  vec2 ndc = (pos * 2.0 - uLowRes) / uLowRes.y;
  vec3 n = -normalize(uCamF + (uCamR * ndc.x + uCamU * ndc.y) * uTanHalf);
  float r0 = length(uCamPos);
  vec3 rh = uCamPos / r0;
  float beta = uOut * sqrt(1.0 / r0);
  float nr = dot(n, rh);
  float b = r0 * length(n - nr * rh) / max(1.0 - beta * nr, 1e-4);
  const float BC = 2.5980762;
  bool outward = nr - beta < 0.0; // traced backwards, the ray climbs outwards
  if (r0 < 1.0) return BC - b;
  // Largest b at this radius (ray launched sideways). Used to keep q continuous
  // where rays switch between heading in and heading out.
  float bmax = r0 * inversesqrt(max(1.0 - 1.0 / r0, 1e-6));
  if (r0 >= 1.5) return outward ? 2.0 * bmax - b - BC : b - BC;
  return outward ? BC - b : b - 2.0 * bmax + BC;
}
${COMMON}
// Stars on a per-cube-face 2D grid: 2x2 cells per layer, each with at most one
// star. Energy-conserving footprint so stars stay one pixel sharp and fade
// smoothly where lensing compresses the sky.
vec3 starLayer(vec3 d, float fp, float g, float N, float dens, float seed) {
  vec3 a = abs(d);
  float face; vec2 uv; vec3 fu, fv, fn;
  if (a.x >= a.y && a.x >= a.z) { face = d.x > 0.0 ? 0.0 : 1.0; fn = vec3(sign(d.x), 0, 0); fu = vec3(0, 0, 1); fv = vec3(0, 1, 0); uv = d.zy / a.x; }
  else if (a.y >= a.z)          { face = d.y > 0.0 ? 2.0 : 3.0; fn = vec3(0, sign(d.y), 0); fu = vec3(1, 0, 0); fv = vec3(0, 0, 1); uv = d.xz / a.y; }
  else                          { face = d.z > 0.0 ? 4.0 : 5.0; fn = vec3(0, 0, sign(d.z)); fu = vec3(1, 0, 0); fv = vec3(0, 1, 0); uv = d.xy / a.z; }
  vec2 p = (uv * 0.5 + 0.5) * N;
  vec2 c = floor(p);
  vec2 o = step(0.5, p - c) - 1.0;
  float sig2 = 0.25 * fp * fp + 1e-10;
  float norm = uPixAng * uPixAng / (2.0 * PI * sig2);
  float lim = 18.0 * sig2;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 cell = c + o + vec2(float(i & 1), float(i >> 1));
    vec4 h = hash43(vec3(cell, face + seed));
    if (h.w > dens) continue;
    vec2 suv = (cell + h.xy) / N * 2.0 - 1.0;
    vec3 sp = normalize(fn + fu * suv.x + fv * suv.y);
    vec3 dd = d - sp;
    float a2 = dot(dd, dd);
    if (a2 > lim) continue;
    float F = 0.013 * min(pow(max(h.z, 1e-5), -1.35), 9000.0);
    float T = mix(2900.0, 15000.0, pow(fract(h.w * 91.7 + h.x * 13.1), 2.0));
    vec3 pc = planck(T) * uWB;
    vec3 col = planck(T * g) * uWB / max(dot(pc, vec3(0.2126, 0.7152, 0.0722)), 1e-8);
    acc += F * norm * exp(-a2 / (2.0 * sig2)) * col;
  }
  return acc;
}

// Catmull-Rom upsampling (9 bilinear taps), clamped to the 2x2 neighbourhood so
// sharp edges like the photon ring don't ring. Much crisper than bilinear when
// the light-path buffer is a fraction of the screen resolution (phones).
vec4 sampleSharp(sampler2D t, vec2 uv, vec2 size) {
  vec2 p = uv * size;
  vec2 tc = floor(p - 0.5) + 0.5;
  vec2 f = p - tc;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (tc - 1.0) / size, t3 = (tc + 2.0) / size, t12 = (tc + w2 / w12) / size;
  vec4 r = texture(t, vec2(t0.x, t0.y)) * (w0.x * w0.y)
         + texture(t, vec2(t12.x, t0.y)) * (w12.x * w0.y)
         + texture(t, vec2(t3.x, t0.y)) * (w3.x * w0.y)
         + texture(t, vec2(t0.x, t12.y)) * (w0.x * w12.y)
         + texture(t, vec2(t12.x, t12.y)) * (w12.x * w12.y)
         + texture(t, vec2(t3.x, t12.y)) * (w3.x * w12.y)
         + texture(t, vec2(t0.x, t3.y)) * (w0.x * w3.y)
         + texture(t, vec2(t12.x, t3.y)) * (w12.x * w3.y)
         + texture(t, vec2(t3.x, t3.y)) * (w3.x * w3.y);
  ivec2 i = ivec2(tc), m = ivec2(size) - 1;
  vec4 a = texelFetch(t, clamp(i, ivec2(0), m), 0);
  vec4 b = texelFetch(t, clamp(i + ivec2(1, 0), ivec2(0), m), 0);
  vec4 c = texelFetch(t, clamp(i + ivec2(0, 1), ivec2(0), m), 0);
  vec4 d = texelFetch(t, clamp(i + ivec2(1, 1), ivec2(0), m), 0);
  return clamp(r, min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  // Low-res texel i holds the direction at (i + 0.5 + jitter); undo the jitter.
  vec2 p = uv * uLowRes - 0.5 - uJitter;
  vec2 i0 = floor(p);
  vec2 f = p - i0;
  ivec2 mx = ivec2(uLowRes) - 1;
  vec2 q = uv * uLowRes - 0.5;

  // This pixel's side of the edge, and how much of the pixel is on the
  // escaping side (anti-aliased over one screen pixel).
  float qp = critQ(uv * uLowRes);
  float cov = clamp(0.5 + qp / max(fwidth(qp), 1e-7), 0.0, 1.0);
  bool escSide = qp >= 0.0;

  // Directions: weighted bilinear over the 4 nearest light paths, using only
  // the paths on this pixel's side of the edge (all of them if none are).
  vec3 dS = vec3(0.0), dA = vec3(0.0);
  float gS = 0.0, wS = 0.0, gA = 0.0, wA = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o2 = ivec2(k & 1, k >> 1);
    ivec2 ip = clamp(ivec2(i0) + o2, ivec2(0), mx);
    // Tent weight from where this texel's ray actually went (its own jitter).
    bool stale = uStale > 0 && ((ip.x + ip.y) & 1) == uStale - 1;
    vec2 sp = vec2(ip) + (stale ? uJitterPrev : uJitter);
    vec2 d = abs(q - sp);
    float bw = max(1.0 - d.x, 0.0) * max(1.0 - d.y, 0.0) + 1e-4;
    float w = bw * (texelFetch(uGeoRaw, ip, 0).a + 1e-3);
    vec4 dg = texelFetch(uGeoDir, ip, 0);
    dA += w * dg.xyz; gA += w * dg.w; wA += w;
    if ((critQ(sp + 0.5) >= 0.0) == escSide) { dS += w * dg.xyz; gS += w * dg.w; wS += w; }
  }
  bool useS = wS > 1e-6;
  vec3 dir = normalize(useS ? dS : dA);
  float g = useS ? gS / wS : gA / wA;

  // Disk light and sky visibility. Away from the edge: sharp (Catmull-Rom)
  // upsampling. Near it, the photon ring hugs the edge and is thinner than a
  // light path, so nearest-neighbour style interpolation turns it into beads.
  // Its brightness depends on distance from the edge (q), not on where along
  // the edge you are: so rebuild each pixel from the paths at the same q, from
  // each side separately, blended by this pixel's exact coverage.
  vec4 disk;
  // How fast q changes per light-path pixel.
  float gq = max(fwidth(qp) * uSize.y / uLowRes.y, 1e-7);
  if (abs(qp) < 4.0 * gq) {
    vec2 c0 = floor(q);
    vec4 sumE = vec4(0.0), sumC = vec4(0.0);
    float wE = 0.0, wC = 0.0;
    float inv = 1.0 / (0.6 * gq);
    for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) {
      ivec2 ip = clamp(ivec2(c0) + ivec2(i, j), ivec2(0), mx);
      vec2 d = abs(q - vec2(ip));
      float sw = max(1.0 - d.x * 0.5, 0.0) * max(1.0 - d.y * 0.5, 0.0);
      float qt = critQ(vec2(ip) + 0.5);
      float dq = (qt - qp) * inv;
      float w = sw * exp(-dq * dq) + 1e-6 * sw;
      vec4 t = texelFetch(uDisk, ip, 0);
      if (qt >= 0.0) { sumE += w * t; wE += w; } else { sumC += w * t; wC += w; }
    }
    vec4 e = wE > 1e-9 ? sumE / wE : sumC / max(wC, 1e-9);
    vec4 c = wC > 1e-9 ? sumC / wC : e;
    disk = mix(c, e, cov);
  } else {
    disk = sampleSharp(uDisk, uv, uLowRes);
  }
  vec3 ddx = dFdx(dir), ddy = dFdy(dir);
  float fp = clamp(max(length(ddx), length(ddy)), uPixAng * 0.5, 0.2);

  vec3 col = disk.rgb;
  if (disk.a > 0.002) {
    vec3 shift = planck(5500.0 * g) * uInvP5500;
    vec3 sky = textureGrad(uSky, dir, ddx, ddy).rgb * shift * uSkyGain;
    if (uStarGain > 0.0)
      sky += starLayer(dir, fp, g, 300.0, 0.3, 0.0) * uStarGain;
    col += disk.a * sky;
  }
  o = vec4(col, 1.0);
}`;
