// Matter that has joined the disk.
//
// Debris that has given up its own tilt and speed is part of the disk: from then
// on it must be bent, shifted and lit exactly as the disk is. So it is handed
// over to it. This keeps a map of how much has arrived where, laid out as the
// disk's own texture is (angle across, log of the radius up), and the disk's
// shader reads it (see diskShade in shaders.js). Every ring turns at its own
// orbital speed, which shears a clump into an arc and an arc into a spiral, and
// all of it drifts slowly inwards until it crosses the last stable orbit.

const A = 256, M = 84, LR0 = Math.log(2.8), LR1 = Math.log(32), DLR = (LR1 - LR0) / M;

export function createSettled(gl) {
  const amount = new Float32Array(A * M), out = new Float32Array(A * M), turn = new Float64Array(M);
  const rad = Float64Array.from({ length: M }, (_, j) => Math.exp(LR0 + (j + 0.5) * DLR)), omega = rad.map((r) => Math.sqrt(0.5 / r ** 3));
  let tex = null, live = false, idle = 0, sent = false; // sent: what is in tex is up to date
  const wrap = (k) => ((k % A) + A) % A;

  // Put w of it down at x, z. Kept in each ring's own turning frame, so turning
  // never blurs it.
  function add(x, z, w) {
    const r = Math.hypot(x, z), v = (Math.log(Math.max(r, 2.8)) - LR0) / DLR - 0.5, j0 = Math.floor(v), f = v - j0, ph = (Math.atan2(z, x) / (2 * Math.PI)) * A;
    for (let q = 0; q < 2; q++) {
      const j = j0 + q, wj = (q ? f : 1 - f) * (w / rad[Math.min(M - 1, Math.max(j, 0))]); if (j < 0 || j >= M || wj <= 0) continue;
      full[j] = 1; const a = ph + turn[j], k = Math.floor(a), g = a - k;
      amount[j * A + wrap(k - 1)] += wj * 0.25 * (1 - g); amount[j * A + wrap(k)] += wj * (0.5 - 0.25 * g);
      amount[j * A + wrap(k + 1)] += wj * (0.25 + 0.25 * g); amount[j * A + wrap(k + 2)] += wj * 0.25 * g;
    }
    live = true; idle = 0;
  }

  // dt: seconds; rate: how fast its clock runs (see pace in feed.js). Rings with
  // nothing in them are skipped.
  const full = new Uint8Array(M), B = A - 1;
  let due = 0, lo = 0, hi = M - 1; // rings sent last time
  function step(dt, rate) {
    if (!live) return;
    due += dt; if (due < 0.024) return; // thirty times a second is plenty
    dt = Math.min(due, 0.1); due = 0;
    const keep = Math.exp(-dt / 24), nu = Math.min(0.24, 1.9 * dt); let most = 0;
    for (let j = 0; j < M; j++) turn[j] = (turn[j] + (omega[j] * rate * dt * A) / (2 * Math.PI)) % A;
    for (let j = 0; j < M; j++) {
      if (!full[j]) continue;
      const f = Math.min(0.5, (0.085 * Math.sqrt(6 / rad[j]) * dt) / DLR), stay = (1 - f) * keep, row = j * A;
      const down = j ? row - A : -1, s = j ? turn[j - 1] - turn[j] + A : 0, si = Math.floor(s), sf = s - si, p1 = j ? f * (rad[j] / rad[j - 1]) * keep * (1 - sf) : 0, p2 = j ? f * (rad[j] / rad[j - 1]) * keep * sf : 0;
      // Rings slide past each other; a little mixing keeps the edges they leave soft.
      const first = amount[row]; let left = amount[row + B], own = first, big = 0;
      for (let k = 0; k < A; k++) {
        const right = k < B ? amount[row + k + 1] : first, m = own + nu * (left + right - 2 * own); left = own; own = right;
        if (down >= 0) { amount[down + ((k + si) & B)] += m * p1; amount[down + ((k + si + 1) & B)] += m * p2; }
        amount[row + k] = m * stay; if (m > big) big = m;
      }
      if (j && big > 1e-5) full[j - 1] = 1;
      if (big < 1e-5) { full[j] = 0; amount.fill(0, row, row + A); }
    }
    for (let j = 0; j < M; j++) {
      const row = j * A; if (!full[j]) { out.fill(0, row, row + A); continue; }
      const t = Math.floor(turn[j]), g = turn[j] - t, g1 = 1 - g; let a = amount[row + (t & B)];
      for (let k = 0; k < A; k++) { const b = amount[row + ((k + t + 1) & B)], m = a * g1 + b * g; a = b; out[row + k] = m; if (m > most) most = m; }
    }
    idle += dt; if (most < 0.004 && idle > 2) { live = false; amount.fill(0); out.fill(0); full.fill(0); sent = false; lo = 0; hi = M - 1; return; }
    gl.activeTexture(gl.TEXTURE0 + 5);
    if (!tex) {
      tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, A, M);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    } else gl.bindTexture(gl.TEXTURE_2D, tex);
    let a = M, b = -1; for (let j = 0; j < M; j++) if (full[j]) { if (j < a) a = j; b = j; }
    const from = Math.min(a, lo), to = Math.max(b, hi); lo = a; hi = b;
    if (to >= from) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, A, to - from + 1, gl.RED, gl.FLOAT, out, from * A);
    sent = true;
    gl.activeTexture(gl.TEXTURE0);
  }
  return { add, step, clear() { amount.fill(0); out.fill(0); full.fill(0); live = sent = false; lo = 0; hi = M - 1; }, get tex() { return live && sent ? tex : null; }, get most() { let q = 0, s = 0; for (const m of out) { if (m > q) q = m; s += m; } return [q, s]; } };
}
