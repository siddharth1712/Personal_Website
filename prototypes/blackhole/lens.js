// Light paths in JS, with the same physics and conventions as the shader
// (Schwarzschild, lengths in Rₛ, camera falling from rest at infinity). Used to
// put text exactly where things appear on screen once lensing has moved them.

const BC = 2.598076211; // critical impact parameter, 3√3/2 Rₛ

// The camera looks along `th` radians away from the direction of the hole,
// tilted toward the side the target is on. Trace that ray backwards in its
// orbital plane until it has swept `dphi` radians around the hole and return
// its radius there. 0: it fell in first. Infinity: it escaped first.
function sweepRadius(r0, th, dphi) {
  const beta = Math.sqrt(1 / r0);
  const nr = Math.cos(th), ntl = Math.sin(th);
  const D = 1 - beta * nr;
  if (D <= 1e-6) return 0;
  const cot2 = Math.max((D * D) / Math.max(ntl * ntl, 1e-14) - 1 + 1 / r0, 0);
  const sa = 1 / Math.sqrt(1 + cot2), ca = Math.sqrt(cot2) * sa;
  const s = nr - beta >= 0 ? 1 : -1;
  // Plane coordinates: x toward the camera's radial, y toward the target side.
  let x = r0, y = 0, vx = -s * ca, vy = sa;
  const h = x * vy - y * vx;
  const h2 = h * h;
  if (h2 < 1e-12) return 0;
  const rOut = Math.max(4 * r0, 60);
  let r = r0, ang = 0;
  let ax = (-1.5 * h2 * x) / r ** 5, ay = (-1.5 * h2 * y) / r ** 5;
  for (let i = 0; i < 1500; i++) {
    const vl = Math.hypot(vx, vy);
    const dt = Math.min(Math.max(0.05 * r * Math.min(Math.max(r / 7, 1), 4), 4e-4), 40) / vl;
    vx += 0.5 * dt * ax; vy += 0.5 * dt * ay;
    const xn = x + dt * vx, yn = y + dt * vy;
    const rn = Math.hypot(xn, yn);
    ax = (-1.5 * h2 * xn) / rn ** 5; ay = (-1.5 * h2 * yn) / rn ** 5;
    vx += 0.5 * dt * ax; vy += 0.5 * dt * ay;
    const dA = Math.atan2(x * yn - y * xn, x * xn + y * yn);
    if (ang + dA >= dphi) return r + ((rn - r) * (dphi - ang)) / Math.max(dA, 1e-9);
    ang += dA; x = xn; y = yn; r = rn;
    const out = x * vx + y * vy > 0;
    if (r < 1 && !out) return 0;
    if (r > rOut && out) return Infinity;
  }
  return Infinity;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

// Screen position (CSS pixels) of a view direction, or null if behind the camera.
export function project(cam, view) {
  const z = dot(view, cam.f);
  if (z < 0.05) return null;
  const nx = dot(view, cam.right) / z / cam.tanHalf;
  const ny = dot(view, cam.up) / z / cam.tanHalf;
  return { x: cam.W / 2 + (nx * cam.H) / 2, y: cam.H / 2 - (ny * cam.H) / 2 };
}

// Where the camera sees a point P (direct image, the one that bends least).
// hint (optional): an object that keeps the last answer, so a target that
// moves a little between frames is found again in a few steps.
export function imageDir(cam, P, hint) {
  const r0 = Math.hypot(...cam.pos), rh = cam.pos.map((c) => c / r0);
  const rP = Math.hypot(...P), Ph = P.map((c) => c / rP);
  const cd = Math.min(1, Math.max(-1, dot(rh, Ph)));
  const dphi = Math.acos(cd);
  if (dphi < 1e-3 || dphi > Math.PI - 1e-3) return null;
  const t = unit([Ph[0] - cd * rh[0], Ph[1] - cd * rh[1], Ph[2] - cd * rh[2]]);
  let lo = 0, hi = Math.PI, n = 26;
  if (hint && hint.th !== undefined) {
    const a = Math.max(0, hint.th - 0.05), b = Math.min(Math.PI, hint.th + 0.05);
    if (sweepRadius(r0, a, dphi) < rP && !(sweepRadius(r0, b, dphi) < rP)) { lo = a; hi = b; n = 13; }
  }
  for (let i = 0; i < n; i++) {
    const mid = (lo + hi) / 2;
    if (sweepRadius(r0, mid, dphi) < rP) lo = mid; else hi = mid;
  }
  const th = (lo + hi) / 2;
  if (hint) hint.th = th;
  return [-Math.cos(th) * rh[0] + Math.sin(th) * t[0], -Math.cos(th) * rh[1] + Math.sin(th) * t[1], -Math.cos(th) * rh[2] + Math.sin(th) * t[2]];
}

// Same test as critQ in the shader: > 0 where a view direction, `th` from the
// hole, sees the sky; < 0 where it ends in the hole.
function q(r0, th) {
  const beta = Math.sqrt(1 / r0);
  const nr = Math.cos(th);
  const b = (r0 * Math.sin(th)) / Math.max(1 - beta * nr, 1e-4);
  const outward = nr - beta < 0;
  if (r0 < 1) return BC - b;
  const bmax = r0 / Math.sqrt(Math.max(1 - 1 / r0, 1e-6));
  if (r0 >= 1.5) return outward ? 2 * bmax - b - BC : b - BC;
  return outward ? BC - b : b - 2 * bmax + BC;
}

// Angular radius of the shadow (radians from the hole direction), outside the horizon.
export function shadowAngle(r0) {
  let lo = 0, hi = Math.PI;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (q(r0, m) < 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// Signals sent straight up by a faller at r reach a distant listener stretched
// by this factor (slower, longer waves). Infinite at the horizon.
export const stretch = (r) => (r > 1 ? 1 / (1 - Math.sqrt(1 / r)) : Infinity);

// Tidal stretch across a body of length L metres, in g, near Sagittarius A*.
// Δa = 2GM L / d³ = c² Rₛ L / d³ with d = r Rₛ.
const RS_M = 1.27e10, C2 = 8.98755e16;
export const tidalG = (r, L = 1.8) => (C2 * L) / (RS_M * RS_M * r * r * r) / 9.81;

export { BC };
