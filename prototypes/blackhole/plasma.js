// Plasma: draws the gas that the words are made of (see matter.js), on the
// GPU, additively into the HDR scene before bloom. Every particle is a short
// soft streak of thermal light: its colour is a blackbody at its temperature,
// Doppler-boosted on the side of the disk that moves toward you, and it is
// hidden where the hole's shadow is in front of it. So it picks up the same
// white balance, exposure, bloom and tone mapping as the disk itself.
// All motion is in the vertex shader; the CPU only sets a few uniforms.

const VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aA;   // x, y (px, section-local), r1, r2
layout(location = 1) in vec2 aB;   // r3, weight (1 headings, less for body)
uniform int uMode;                 // 0 text, 1 stream, 2 shock
uniform vec4 uRect;                // section left, top, x scale, y scale (CSS px)
uniform vec2 uWH;                  // section size when sampled
uniform vec2 uEX;                  // arrival, departure progress
uniform vec2 uC;                   // hole centre on screen (CSS px)
uniform float uR;                  // shadow radius (CSS px)
uniform vec2 uU;                   // disk major axis on screen
uniform float uTilt, uSpin, uLos;  // disk minor/major, rotation sense, line-of-sight factor
uniform vec2 uCss;                 // viewport, CSS px
uniform float uPx;                 // device px per CSS px
uniform float uTime, uDiskT, uDoppler;
uniform vec4 uStream; uniform float uStreamA;
uniform float uShock;
uniform float uSmall;              // 1 on phone-sized screens: shorter, dimmer streaks
uniform float uStep;               // sample spacing of the section's ink (CSS px)
uniform vec2 uDEX;                 // change in arrival/departure since last frame (motion blur)
out vec2 vQ;      // along (px from tail), across (-1..1)
out float vLen, vW;
out vec3 vHeat;   // temperature, intensity, unused

const float TAU = 6.2831853;
vec2 V() { return vec2(-uU.y, uU.x); }
vec2 toPx(vec2 F) { return uC + F.x * uU + F.y * V(); }

// Paths return (x, y) in the disk's screen frame, the angle, and the radius.
// Gas leaving the disk: from a disk orbit at radius rs to the letter at (rt, at).
vec4 inPath(float u, float rs, float rt, float a0, float dA) {
  float e = u * u * (3.0 - 2.0 * u);
  float rho = rs + (rt - rs) * (1.0 - pow(1.0 - u, 2.2));
  float th = a0 + dA * e;
  float sq = uTilt + (1.0 - uTilt) * smoothstep(0.3, 1.0, u);
  return vec4(rho * cos(th), rho * sin(th) * sq, th, rho);
}
// Gas falling back: spiralling down onto the disk plane.
vec4 outPath(float u, float rt, float at, float rEnd, float turn) {
  float rho = rt + (rEnd - rt) * pow(u, 1.7);
  float th = at + uSpin * u * u * turn * sqrt(rt / max(rho, uR * 0.5));
  float sq = 1.0 - (1.0 - uTilt) * smoothstep(0.0, 0.8, u);
  return vec4(rho * cos(th), rho * sin(th) * sq, th, rho);
}
// Radius in Rₛ for a screen radius (the shadow edge is the critical impact
// parameter, about 2.6 Rₛ), and the disk's temperature there: the same
// Novikov-Thorne profile the disk shader uses, inner edge 3 Rₛ.
float rsOf(float rho) { return max(2.6 * rho / uR, 3.05); }
float diskTemp(float r) {
  float f = (1.0 - sqrt(3.0 / r)) / (r * r * r);
  float fmax = (1.0 / 7.0) * pow(36.0 / 147.0, 3.0);
  return uDiskT * pow(max(f / fmax, 0.0), 0.25);
}

void main() {
  int corner = gl_VertexID % 6;
  vec2 q = vec2(corner == 1 || corner == 2 || corner == 4 ? 1.0 : 0.0,
                corner == 2 || corner == 4 || corner == 5 ? 1.0 : -1.0);
  vec2 head, tail;
  float T, I = 0.0, onDisk = 0.0, th = 0.0, rS = 30.0, soft = 0.0;
  float r1 = aA.z, r2 = aA.w, r3 = aB.x;

  if (uMode == 0) {
    vec2 tgt = uRect.xy + aA.xy * uRect.zw;
    vec2 t = tgt - uC;
    float rt = length(t);
    float at = atan(dot(t, V()), dot(t, uU));
    // In the letters the gas has cooled to a dull ember; on the way it has
    // the temperature of the disk at its radius, so it matches the disk.
    // Cool gas is far dimmer (Planck), so the embers are lifted to read.
    const float EMBER = 4.0;
    float Tember = uDiskT * 1.05;
    float u, du, landed, fade;
    // Smooth across the page (a few words wide), so nearby grains move together.
    vec2 cp = aA.xy / 140.0;
    vec2 coh = 0.5 + 0.5 * vec2(sin(cp.x * 1.7 + cp.y * 2.3 + sin(cp.y * 1.1)), sin(cp.x * 1.3 - cp.y * 1.9 + 2.0));
    vec4 h, b;
    if (uEX.y <= 0.0) {
      // Arriving, in reading order.
      float order = 0.7 * (aA.y / uWH.y) + 0.3 * (aA.x / uWH.x);
      u = clamp((uEX.x - 0.5 * order - 0.05 * r1) / 0.42, 0.0, 1.0);
      if (u <= 0.0) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); return; }
      du = clamp(uDEX.x / 0.42, -0.03, 0.03);
      // Neighbouring grains come off the same stretch of disk, so the gas
      // arrives as ribbons, not a scatter.
      float a0 = at - uSpin * (1.4 + 1.6 * coh.x + 0.25 * r2);
      float rs = uR * (1.15 + 1.4 * coh.y + 0.15 * r3);
      float dA = at - a0;
      h = inPath(u, rs, rt, a0, dA);
      b = inPath(clamp(u - du, 0.0, 1.0), rs, rt, a0, dA);
      landed = smoothstep(0.55, 1.0, u);
      onDisk = 1.0 - smoothstep(0.0, 0.5, u);
      fade = (1.0 - smoothstep(0.86, 1.0, uEX.x)) * smoothstep(0.0, 0.06, u);
    } else {
      // Leaving: nearest the hole first, as one front.
      float far = length(uCss) * 0.8;
      u = clamp((uEX.y - 0.3 * clamp(rt / far, 0.0, 1.0) - 0.04 * r1) / 0.6, 0.0, 1.0);
      du = clamp(uDEX.y / 0.6, -0.03, 0.03);
      // Neighbouring grains share a path, so the text unwinds as ribbons.
      float rEnd = uR * (1.12 + 1.4 * coh.y + 0.12 * r2), turn = 1.5 + 1.2 * coh.x + 0.2 * r3;
      h = outPath(u, rt, at, rEnd, turn);
      b = outPath(clamp(u - du, 0.0, 1.0), rt, at, rEnd, turn);
      landed = 1.0 - smoothstep(0.0, 0.45, u);
      onDisk = smoothstep(0.35, 1.0, u);
      // Merges into the disk's own light as it settles there.
      fade = 1.0 - smoothstep(0.7, 1.0, u);
    }
    // A little turbulence while it is in flight.
    vec2 turb = vec2(sin(uTime * 1.3 + r1 * 40.0), cos(uTime * 1.1 + r2 * 40.0)) * 2.5 * (1.0 - landed);
    head = toPx(h.xy) + turb; tail = toPx(b.xy) + turb;
    th = h.z;
    rS = rsOf(h.w);
    // Torn-off gas stays ember-hot while it is between the letters and the
    // disk, and takes on the disk's own temperature as it reaches it.
    float ember = max(landed, 0.6 * (1.0 - onDisk));
    soft = landed * landed;
    T = mix(diskTemp(rS), Tember, ember);
    I = mix(1.0, EMBER, ember) * fade * aB.y;
  } else if (uMode == 1) {
    // A stream of gas from a project's name to its flare.
    vec2 p0 = uStream.xy, p1 = uStream.zw, d = p1 - p0;
    float L = max(length(d), 1.0);
    vec2 m = (p0 + p1) * 0.5 + vec2(-d.y, d.x) * 0.22;
    float tt = fract(uTime * 0.16 + r1 + r2 * 0.04);
    float wob = sin(tt * 3.14159) * (3.0 + 5.0 * r3);
    vec2 off = vec2(sin(r1 * 91.0), cos(r2 * 77.0)) * wob;
    float tb = max(0.0, tt - 0.018);
    head = mix(mix(p0, m, tt), mix(m, p1, tt), tt) + off;
    tail = mix(mix(p0, m, tb), mix(m, p1, tb), tb) + off;
    T = uDiskT * 1.15;
    I = uStreamA * pow(sin(tt * 3.14159), 0.6) * 2.0;
  } else {
    // The horizon shock: rings of hot gas running out past the screen.
    // Grains run along the ring, so it reads as one thin front of light.
    float k = r2 < 0.7 ? 0.0 : 1.0;
    float ek = clamp(uShock * 1.2 - k * 0.15, 0.0, 1.0);
    if (ek <= 0.0 || ek >= 1.0) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); return; }
    float big = max(uCss.x, uCss.y);
    float rad = uR * (1.0 + ek * (4.0 + k * 3.0)) + ek * big * 0.6 + (r3 - 0.5) * (4.0 + 26.0 * ek);
    float a = r1 * TAU, da = 14.0 / max(rad, 1.0);
    head = uC + vec2(cos(a), sin(a)) * rad;
    tail = uC + vec2(cos(a - da), sin(a - da)) * rad;
    T = 8000.0 + 5000.0 * r3;
    I = pow(1.0 - ek, 2.5) * (k == 0.0 ? 0.55 : 0.25);
  }

  // Relativistic beaming at the local orbital speed: gas on the side coming
  // toward you is bluer and brighter, as in the disk itself.
  float v = sqrt(0.5 / rS) * onDisk;
  float vlos = v * cos(th) * uLos;
  float g = mix(1.0, sqrt(1.0 - v * v) / max(1.0 - vlos, 0.3), uDoppler);
  T *= g; I *= g * g * g;

  // The shadow hides gas behind the hole (its front half passes in front).
  vec2 hp = head - uC;
  float near = uLos * uSpin * sin(th);
  if (uMode != 2 && length(hp) < uR && near <= 0.0 && onDisk > 0.0) I *= smoothstep(uR * 0.96, uR, length(hp));

  // A soft streak from tail to head, about two device pixels wide.
  vec2 d = head - tail;
  float len = length(d);
  vec2 dir = len > 1e-3 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  // Motion blur: the streak is where the grain went during this frame, and
  // its light is spread along it, so fast gas is longer and fainter.
  // Settled grains are wider so the letters glow as one smooth surface.
  // Settled grains swell to the ink spacing so the letters read as solid,
  // glowing strokes, with their light spread so brightness stays the same.
  float w0 = 0.8 / uPx + 0.3;
  float w = mix(w0, max(w0, uStep * uRect.z * 0.62), soft);
  I *= (w0 * w0) / (w * w);
  float cap = 60.0;
  I *= mix(1.0, 0.7, uSmall);
  if (len > cap) { tail = head - dir * cap; len = cap; }
  I *= (1.5 * w) / (len + 1.5 * w);
  vec2 base = tail - dir * w;
  float span = len + 2.0 * w;
  vec2 pos = base + dir * (q.x * span) + nrm * (q.y * w);
  vQ = vec2(q.x * span - w, q.y);
  vLen = len; vW = w;
  vHeat = vec3(T, I, 0.0);
  vec2 ndc = vec2(pos.x / uCss.x * 2.0 - 1.0, 1.0 - pos.y / uCss.y * 2.0);
  gl_Position = I > 0.002 ? vec4(ndc, 0.0, 1.0) : vec4(2.0, 2.0, 0.0, 1.0);
}`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vQ;
in float vLen, vW;
in vec3 vHeat;
uniform vec3 uWB;
uniform float uGain, uSat;
out vec4 o;
const vec3 LAM = vec3(0.612, 0.549, 0.464);
vec3 planck(float T) {
  T = max(T, 250.0);
  vec3 x = 14388.0 / (LAM * T);
  vec3 l5 = LAM * LAM * LAM * LAM * LAM;
  return 1.0 / (l5 * (exp(min(x, 70.0)) - 1.0));
}
void main() {
  float across = exp(-vQ.y * vQ.y * 3.2);
  float s = vQ.x;
  // Bright head, fading tail, soft round ends.
  float along = smoothstep(-vW, vLen * 0.85 + 0.01, s) * (1.0 - smoothstep(vLen, vLen + vW, s));
  float a = across * along;
  if (a < 0.003) discard;
  vec3 em = planck(vHeat.x) * uWB * uGain * vHeat.y;
  em = max(mix(vec3(dot(em, vec3(0.2126, 0.7152, 0.0722))), em, uSat), 0.0);
  o = vec4(em * a, 0.0);
}`;

export function createPlasma(gl) {
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('plasma shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('plasma link: ' + gl.getProgramInfoLog(p));
  const u = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    u[info.name] = gl.getUniformLocation(p, info.name);
  }

  const makeVao = (data) => {
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    return { vao, buf };
  };
  const randoms = (n) => {
    const a = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) a.set([0, 0, Math.random(), Math.random(), Math.random(), 1], i * 6);
    return a;
  };
  const STREAM_N = 160, SHOCK_N = 2600;
  const streamVao = makeVao(randoms(STREAM_N));
  const shockVao = makeVao(randoms(SHOCK_N));
  const cache = new Map(); // system -> { vao, buf, version }

  // fd: matter.frameData. env: { cssW, cssH, pxW, wb, diskT, doppler, sat, gain, time }
  return function draw(fd, env, restoreVao) {
    const v = fd.view;
    if (!v || (!fd.list.length && !fd.stream && fd.shock == null)) return;
    gl.useProgram(p);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform2f(u.uC, v.C[0], v.C[1]);
    gl.uniform1f(u.uR, v.R);
    gl.uniform2f(u.uU, v.U[0], v.U[1]);
    gl.uniform1f(u.uTilt, v.tilt);
    gl.uniform1f(u.uSpin, v.spin);
    gl.uniform1f(u.uLos, v.los);
    gl.uniform2f(u.uCss, env.cssW, env.cssH);
    gl.uniform1f(u.uPx, env.pxW / env.cssW);
    gl.uniform1f(u.uTime, v.time);
    gl.uniform1f(u.uDiskT, env.diskT);
    gl.uniform1f(u.uDoppler, env.doppler);
    gl.uniform3fv(u.uWB, env.wb);
    gl.uniform1f(u.uGain, env.gain);
    gl.uniform1f(u.uSat, env.sat);
    gl.uniform1f(u.uSmall, env.cssW <= 760 ? 1 : 0);

    gl.uniform1i(u.uMode, 0);
    for (const s of fd.list) {
      let c = cache.get(s);
      if (!c || c.version !== s.version) {
        if (c) { gl.deleteBuffer(c.buf); gl.deleteVertexArray(c.vao); }
        c = { ...makeVao(s.data), version: s.version };
        cache.set(s, c);
      }
      const r = s.rect;
      // Section transforms (drift, shake, scale) map layout px to screen px.
      gl.uniform4f(u.uRect, r.left, r.top, r.width / (s.w1 || s.w0), r.height / (s.h1 || s.h0));
      gl.uniform1f(u.uStep, s.step || 2);
      gl.uniform2f(u.uWH, s.w0, s.h0);
      gl.uniform2f(u.uEX, s.E, s.X);
      gl.uniform2f(u.uDEX, s.dE || 0, s.dX || 0);
      gl.bindVertexArray(c.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, s.n);
    }
    if (fd.stream) {
      const st = fd.stream;
      gl.uniform1i(u.uMode, 1);
      gl.uniform4f(u.uStream, st.x0, st.y0, st.x1, st.y1);
      gl.uniform1f(u.uStreamA, st.a);
      gl.bindVertexArray(streamVao.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, STREAM_N);
    }
    if (fd.shock != null) {
      gl.uniform1i(u.uMode, 2);
      gl.uniform1f(u.uShock, fd.shock);
      gl.bindVertexArray(shockVao.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, SHOCK_N);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(restoreVao);
  };
}
