import { radiusAt as storyRadius, mapScroll, whiteRadius, createStory } from './story.js?v=34';
import { createTesseract } from './tesseract.js?v=5';
import { createFeed, BODIES } from './feed.js?v=57';
import { createPlasma } from './plasma.js?v=10';
import { VS, SKY_FS, MAIN_FS, DOWN_FS, UP_FS, COMPOSITE_FS, TAA_FS, DISK_FS, SKYPASS_FS, RESOLVE_FS } from './shaders.js?v=9';

// Sagittarius A*: M = 4.3e6 solar masses.
const RS_KM = 1.27e7;
const RS_OVER_C = 42.36; // seconds

const params = {
  exposure: 1.3,
  diskTemp: 2300,
  doppler: 0.35,
  diskGain: 24,
  plasmaGain: 8,
  saturation: 1.3,
  diskSat: 2.2,
  grain: 1.0,
  wbTemp: 6500,
  hueKeep: 0.3,
  burn: 1.0,
  diskOpacity: 3.0,
  diskIn: 3.0,
  diskOut: 16.0,
  skyGain: 1.0,
  starGain: 1.0,
  bloom: 0.09,
  elevation: 7.0,
  fovStart: 32,
  fovEnd: 88,
  rStart: 50,
  rEnd: 0.02,
  timeScale: 2.0,
  maxSteps: 260,
  look: 0,
  pitch: 0,
  autoExposure: 1,
  adapt: 0.8,
  autoQuality: 1,
  scale: 1.0,
};

const canvas = document.getElementById('gl');
const errEl = document.getElementById('err');
const gl = canvas.getContext('webgl2', {
  antialias: false, alpha: false, depth: false, stencil: false,
  powerPreference: 'high-performance', preserveDrawingBuffer: false,
});
// Local previews run on a port. There, show errors and the dev panel; on the
// live site, a browser that cannot run this gets the plain page instead.
const LOCAL = location.port !== '';
function fail(msg) {
  if (LOCAL) { errEl.textContent = msg; errEl.style.display = 'block'; }
  else location.replace('/classic');
  throw new Error(msg);
}
if (!gl) fail('WebGL2 is not available in this browser.');
if (!gl.getExtension('EXT_color_buffer_float')) fail('EXT_color_buffer_float is not available.');

// --- GL helpers -------------------------------------------------------------
function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    fail('Shader error:\n' + log);
  }
  return s;
}
function program(fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) fail('Link error:\n' + gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    u[info.name] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}
function makeTarget(w, h) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fb, w, h };
}
function freeTarget(t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
function bindTarget(t, w, h) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null);
  gl.viewport(0, 0, t ? t.w : w, t ? t.h : h);
}
const vao = gl.createVertexArray();
gl.bindVertexArray(vao);
const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

function planckJS(T) {
  return [0.612, 0.549, 0.464].map((l) => 1 / (l ** 5 * (Math.exp(14388 / (l * T)) - 1)));
}
// Camera white balance: the colour temperature that renders as white. Higher
// than daylight warms everything, like daylight film under a hotter light.
let WB = null, wbFor = 0;
const whiteBalance = () => {
  if (wbFor !== params.wbTemp) { wbFor = params.wbTemp; WB = planckJS(wbFor).map((v) => 1 / v); }
  return WB;
};

// --- Programs ---------------------------------------------------------------
const skyProg = program(SKY_FS);
const mainProg = program(MAIN_FS);
const downProg = program(DOWN_FS);
const upProg = program(UP_FS);
const compProg = program(COMPOSITE_FS);
const taaProg = program(TAA_FS);
const diskProg = program(DISK_FS);
const skyPassProg = program(SKYPASS_FS);
const resolveProg = program(RESOLVE_FS);

// --- Sky cubemap (generated once on the GPU) ---------------------------------
const isMobile = matchMedia('(pointer: coarse)').matches;
const SKY_SIZE = isMobile ? 512 : 1024;
const skyTex = gl.createTexture();
{
  const levels = Math.log2(SKY_SIZE) + 1;
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, skyTex);
  gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, gl.RGBA16F, SKY_SIZE, SKY_SIZE);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.viewport(0, 0, SKY_SIZE, SKY_SIZE);
  gl.useProgram(skyProg.p);
  gl.uniform1f(skyProg.u.uSize, SKY_SIZE);
  for (let f = 0; f < 6; f++) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, skyTex, 0);
    gl.uniform1i(skyProg.u.uFace, f);
    draw();
  }
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.deleteFramebuffer(fb);
}

// --- Disk turbulence texture (baked once) ---------------------------------------------
const DISK_W = 2048, DISK_H = 512;
const diskTex = gl.createTexture();
{
  gl.bindTexture(gl.TEXTURE_2D, diskTex);
  gl.texStorage2D(gl.TEXTURE_2D, Math.log2(DISK_W) + 1, gl.RGBA8, DISK_W, DISK_H);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, diskTex, 0);
  gl.viewport(0, 0, DISK_W, DISK_H);
  gl.useProgram(diskProg.p);
  gl.uniform2f(diskProg.u.uSize, DISK_W, DISK_H);
  draw();
  gl.deleteFramebuffer(fb);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
}

// --- GPU timing (drives adaptive resolution when available) ---------------------------
const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
const pendingQ = [];
let gpuMs = -1;
function pollQueries() {
  while (pendingQ.length) {
    const q = pendingQ[0];
    if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
    const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
    const disjoint = gl.getParameter(tq.GPU_DISJOINT_EXT);
    gl.deleteQuery(q);
    pendingQ.shift();
    if (!disjoint) gpuMs = gpuMs < 0 ? ns / 1e6 : gpuMs + (ns / 1e6 - gpuMs) * 0.15;
  }
}

// Debug: per-pass GPU times (__bh.profile()). Queries can't nest, so while
// profiling the whole-frame query is off and each pass gets its own.
let prof = null; // {acc: {name: [ms...]}, open: null, pending: []}
function passMark(name) {
  if (!prof || !tq) return;
  if (prof.open) { gl.endQuery(tq.TIME_ELAPSED_EXT); prof.pending.push(prof.open); prof.open = null; }
  if (name) { const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); prof.open = { q, name }; }
}
function pollProfile() {
  if (!prof) return;
  while (prof.pending.length) {
    const { q, name } = prof.pending[0];
    if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
    const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
    gl.deleteQuery(q); prof.pending.shift();
    (prof.acc[name] ||= []).push(ns / 1e6);
  }
}

// --- Render targets ------------------------------------------------------------
// Low res (adaptive): geodesic MRT (disk + directions) and TAA history.
// Full res (device pixels, up to 2x): sky pass HDR, bloom chain, output.
function makeMRT(w, h) {
  const mk = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const tex = mk(), tex1 = mk();
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, tex1, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  return { tex, tex1, fb, w, h };
}
function freeMRT(t) { gl.deleteTexture(t.tex); gl.deleteTexture(t.tex1); gl.deleteFramebuffer(t.fb); }

let geo = null;
let geoH = [null, null]; // checkerboard: half-width targets, one per board colour
let geoFull = true;      // both colours must be traced (targets are new)
// Phones trace light paths on a checkerboard: half the pixels each frame, the
// other half carried from the frame before. Same cost as half the pixels,
// twice the detail when the view is steady.
let CHECKER = isMobile;
let hist = [null, null];
let histIdx = 0;
let histValid = false;
let hdr = null;
let mips = [];
let bloomSkip = 1; // first bloom level is the output divided by 2^bloomSkip
let forceBloomSkip = 0; // debug override
let outW = 0, outH = 0;
// Light-path resolution, relative to CSS pixels. Phones start at one path per
// CSS pixel (half of them traced each frame); the controller adjusts from there.
let renderScale = isMobile ? 1.0 : 0.85;
const MAX_SCALE = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 1.25);
const MIN_SCALE_BEFORE_OUTPUT = isMobile ? 0.65 : 0.55;

// Rebuilding buffers costs a long frame or two: don't count those as slowness.
let settle = 0;
function allocGeo() {
  settle = 0.5;
  const sw = Math.max(64, Math.round(vpW * renderScale));
  const sh = Math.max(64, Math.round(vpH * renderScale));
  if (geo) freeMRT(geo);
  geoH.forEach((g) => g && freeMRT(g));
  hist.forEach((h) => h && freeTarget(h));
  // Checkerboard: geo holds the interleaved (resolved) result.
  geo = makeMRT(sw, sh);
  geoH = CHECKER ? [makeMRT((sw + 1) >> 1, sh), makeMRT((sw + 1) >> 1, sh)] : [null, null];
  geoFull = true;
  hist = [makeTarget(sw, sh), makeTarget(sw, sh)];
  histValid = false;
}
// Output density (device pixels per CSS pixel). Phones can go up to the screen's
// own density (3 on iPhones) once frames show there's room, starting at 2.
const OUT_LEVELS = isMobile ? [3, 2, 1.5, 1.25, 1] : [2, 1.5, 1.25, 1];
let outLevel = isMobile && (window.devicePixelRatio || 1) > 2 ? 1 : 0;
function allocOutput() {
  settle = 0.5;
  const dpr = Math.min(window.devicePixelRatio || 1, OUT_LEVELS[outLevel]);
  outW = Math.max(1, Math.round(vpW * dpr));
  outH = Math.max(1, Math.round(vpH * dpr));
  canvas.width = outW;
  canvas.height = outH;
  if (hdr) freeTarget(hdr);
  mips.forEach(freeTarget);
  hdr = makeTarget(outW, outH);
  mips = [];
  // The glow is soft, so on big screens it starts at quarter resolution: the
  // half-resolution level cost as much as the rest of the frame put together.
  bloomSkip = forceBloomSkip || (outW * outH > 1.2e6 ? 2 : 1);
  let w = outW >> bloomSkip, h = outH >> bloomSkip;
  while (mips.length < 8 && w >= 8 && h >= 8) {
    mips.push(makeTarget(w, h));
    w >>= 1; h >>= 1;
  }
}
function allocTargets() { allocGeo(); allocOutput(); }
// Phones resize the viewport as the address bar slides in and out. Reallocating
// every buffer each time would stutter, so render at the largest height seen for
// the current width (the canvas is sized to 100lvh) and only rebuild when the
// width changes or the height really grows.
// Render at the canvas's own CSS size. The canvas is 100lvh tall (the height
// with the address bar hidden), which stays put while the bar slides in and out,
// so buffers match what is on screen without being rebuilt as you scroll.
// (innerHeight is the shorter height with the bar showing: sizing from it
// stretched the picture vertically on phones.)
function viewSize() {
  const r = canvas.getBoundingClientRect();
  return [Math.round(r.width) || innerWidth, Math.round(r.height) || innerHeight];
}
let [vpW, vpH] = viewSize();
allocTargets();
let resizeT = 0;
addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    const [w, h] = viewSize();
    if (w === vpW && h === vpH) return;
    vpW = w; vpH = h;
    allocTargets();
  }, 120);
});

// --- Auto exposure: async readback of the smallest bloom mip ------------------------
const pbo = gl.createBuffer();
gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
gl.bufferData(gl.PIXEL_PACK_BUFFER, 64 * 64 * 16, gl.STREAM_READ);
gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
let fence = null, readN = 0, autoExp = 1, lumReads = 0, lastL = 0;
const Lref = 0.0129;
function requestLum(t) {
  if (fence) return;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.fb);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
  gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  readN = t.w * t.h;
  fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
}
function pollLum() {
  if (!fence) return null;
  const st = gl.clientWaitSync(fence, 0, 0);
  if (st === gl.TIMEOUT_EXPIRED) return null;
  gl.deleteSync(fence);
  fence = null;
  const a = new Float32Array(readN * 4);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, a);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  let logSum = 0, sum = 0;
  for (let i = 0; i < readN; i++) {
    const l = 0.2126 * a[i * 4] + 0.7152 * a[i * 4 + 1] + 0.0722 * a[i * 4 + 2];
    logSum += Math.log(Math.max(l, 1e-4));
    sum += l;
  }
  return 0.5 * Math.exp(logSum / readN) + 0.5 * (sum / readN);
}

// --- Input ---------------------------------------------------------------------
let progress = 0; // smoothed scroll
let depth = 0;    // progress through the fall itself (see mapScroll)
let mx = 0, my = 0, smx = 0, smy = 0;
addEventListener('pointermove', (e) => {
  mx = (e.clientX / innerWidth) * 2 - 1;
  my = (e.clientY / innerHeight) * 2 - 1;
});

// --- Free look ---------------------------------------------------------------
// Drag to move the camera around the hole (any side, over the poles to 80°),
// pinch or ctrl/⌘ + wheel to zoom. Scrolling still sets how far in you are.
// Phones: a sideways swipe orbits (vertical swipes keep scrolling the fall);
// two fingers tilt and pinch.
const orbit = { az: 0, el: 0, vaz: 0, vel: 0, zoom: 1, zoomT: 1, back: false };
const EL_MAX = (80 * Math.PI) / 180;
const FLING_MAX = 2.5; // rad/s: a flick spins the view, never a blur
const pts = new Map(); // active pointers: id -> {x, y}
let drag = null;       // {id, x, y, t, moved}
let pinch = null;      // {d, y, zoom}
const resetBtn = document.getElementById('reset-view');
const NO_DRAG = 'a, button, input, textarea, select, label, summary, [data-nodrag]';
// A mouse press on text should still select it; only bare space drags.
const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
function grabbable(e) {
  const t = e.target;
  if (!(t instanceof Element) || t.closest(NO_DRAG)) return false;
  return e.pointerType !== 'mouse' || (e.button === 0 && !ownText(t));
}
const spread = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
const midY = () => { const [a, b] = [...pts.values()]; return (a.y + b.y) / 2; };
addEventListener('pointerdown', (e) => {
  if (!grabbable(e)) return;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  orbit.back = false;
  if (pts.size === 1) {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, moved: 0 };
    orbit.vaz = orbit.vel = 0;
    if (e.pointerType === 'mouse') { e.preventDefault(); document.body.classList.add('grabbing'); }
  } else if (pts.size === 2) {
    drag = null;
    pinch = { d: spread(), y: midY(), zoom: orbit.zoomT };
  }
});
addEventListener('pointermove', (e) => {
  const pt = pts.get(e.pointerId);
  if (!pt) return;
  pt.x = e.clientX; pt.y = e.clientY;
  const k = Math.PI / Math.max(innerHeight, 1); // a screen height turns the view half way round
  if (drag && drag.id === e.pointerId) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    // Speed over at least a frame: coalesced or synthetic events can jump.
    const dtm = Math.max((e.timeStamp - drag.t) / 1000, 1 / 60);
    drag.x = e.clientX; drag.y = e.clientY; drag.t = e.timeStamp;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    // Grab the sky: dragging right swings the camera left round the hole.
    const daz = -dx * k;
    // Touch: vertical swipes belong to the page scroll (touch-action: pan-y).
    const del = e.pointerType === 'touch' ? 0 : dy * k;
    orbit.az += daz;
    orbit.el = Math.max(-EL_MAX, Math.min(EL_MAX, orbit.el + del));
    const cap = (v) => Math.max(-FLING_MAX, Math.min(FLING_MAX, v));
    orbit.vaz = cap(0.7 * orbit.vaz + 0.3 * (daz / dtm));
    orbit.vel = cap(0.7 * orbit.vel + 0.3 * (del / dtm));
  } else if (pinch && pts.size === 2) {
    orbit.zoomT = Math.max(0.3, Math.min(1.6, (pinch.zoom * pinch.d) / Math.max(spread(), 1)));
    const y = midY();
    orbit.el = Math.max(-EL_MAX, Math.min(EL_MAX, orbit.el + (y - pinch.y) * k));
    pinch.y = y;
  }
});
function release(e) {
  if (!pts.delete(e.pointerId)) return;
  if (drag && drag.id === e.pointerId) {
    // A pause before letting go means no fling.
    if (e.timeStamp - drag.t > 80) orbit.vaz = orbit.vel = 0;
    drag = null;
  }
  if (pts.size < 2) pinch = null;
  if (pts.size === 0) document.body.classList.remove('grabbing');
}
addEventListener('pointerup', release);
addEventListener('pointercancel', (e) => { if (drag && drag.id === e.pointerId) orbit.vaz = orbit.vel = 0; release(e); });
// Trackpad pinch arrives as ctrl + wheel; ⌘ + wheel zooms with a mouse.
addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  orbit.zoomT = Math.max(0.3, Math.min(1.6, orbit.zoomT * Math.exp(e.deltaY * 0.01)));
}, { passive: false });
function resetView() { orbit.back = true; orbit.vaz = orbit.vel = 0; }
addEventListener('dblclick', (e) => { if (e.target instanceof Element && !e.target.closest(NO_DRAG) && !ownText(e.target)) resetView(); });
resetBtn?.addEventListener('click', resetView);
addEventListener('keydown', (e) => { if (e.key === 'Escape') resetView(); });
let prevF = null, prevPos = null;

function scrollTarget() {
  const max = document.documentElement.scrollHeight - innerHeight;
  return max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
}
let forced = null; // debug hook: window.__bh.set(p)

// --- Vector helpers ----------------------------------------------------------
const norm = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function rotY(v, a) { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; }
function rotAxis(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a);
  const kv = cross(k, v), kd = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  return v.map((x, i) => x * c + kv[i] * s + k[i] * kd * (1 - c));
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// --- State derived from progress ---------------------------------------------------
function radiusAt(p) {
  return storyRadius(p);
}

// Scroll helpers for the story (depth gauge, "fall again").
const flashCover = { t: 0 };
function scrollToProgress(p, instant) {
  const max = document.documentElement.scrollHeight - innerHeight;
  if (instant) {
    // Behind the white flash: jump straight back to the start.
    window.scrollTo({ top: 0, behavior: 'instant' });
    progress = 0;
    flashCover.t = 1;
    return;
  }
  window.scrollTo({ top: p * max, behavior: 'instant' });
}
const story = createStory({ scrollTo: scrollToProgress, rsOverC: RS_OVER_C });
const plasma = createPlasma(gl);
const tess = createTesseract(gl, isMobile);
const feed = createFeed(gl, isMobile);
let show = 0, showFrom = 0; // 0..1: pulled back to watch something fall in
let out = 0;                // progress out of the white hole
// Every fall ends in another universe, with the same physics and other
// colours. Each entry says what red, green and blue light look like there;
// white stays white.
const UNIVERSES = [
  [1, 0, 0, 0, 1, 0, 0, 0, 1],
  [0.50, 0.13, 1.00, 0.30, 0.52, 0.00, 0.20, 0.35, 0],  // violet
  [0.08, 0.70, 0.62, 0.32, 0.25, 0.38, 0.60, 0.05, 0],  // teal
  [0.95, 0.16, 0.42, 0.05, 0.54, 0.28, 0, 0.30, 0.30],  // rose
  [0.12, 0.42, 0.98, 0.38, 0.48, 0.02, 0.50, 0.10, 0],  // azure
];
let universe = 0;
const palette = () => UNIVERSES[(universe + (out > 0 ? 1 : 0)) % UNIVERSES.length];
document.getElementById('again').addEventListener('click', () => {
  universe = (universe + 1) % UNIVERSES.length;
  feed.clear();
  scrollToProgress(0, true);
});
let touchLast = isMobile;
addEventListener('pointerdown', (e) => { touchLast = e.pointerType === 'touch'; });

// --- HUD ---------------------------------------------------------------------
const hud = {
  r: document.getElementById('h-r'),
  km: document.getElementById('h-km'),
  v: document.getElementById('h-v'),
  tau: document.getElementById('h-tau'),
  fps: document.getElementById('h-fps'),
};
function fmtTime(s) {
  if (s >= 3600) return (s / 3600).toFixed(2) + ' h';
  if (s >= 60) return Math.floor(s / 60) + ' min ' + Math.floor(s % 60).toString().padStart(2, '0') + ' s';
  return s.toFixed(2) + ' s';
}
function fmtKm(k) {
  if (k >= 1e6) return (k / 1e6).toFixed(2) + ' million km';
  return Math.round(k).toLocaleString() + ' km';
}

// ?stats: show the renderer's numbers on screen and report them to the local
// preview server (they appear in its request log), for tuning on real phones.
const statsEl = LOCAL && new URLSearchParams(location.search).has('stats') ? document.createElement('div') : null;
if (statsEl) {
  Object.assign(statsEl.style, { position: 'fixed', zIndex: 9, right: '8px', bottom: '8px', font: '11px/1.3 ui-monospace, monospace',
    color: '#fff', background: 'rgba(0,0,0,.6)', padding: '4px 6px', pointerEvents: 'none' });
  document.body.append(statsEl);
  setInterval(() => {
    const q = encodeURIComponent(statsEl.textContent + ' · p ' + progress.toFixed(3) + ' · ' + innerWidth + 'x' + innerHeight);
    fetch('/__stats?' + q, { cache: 'no-store' }).catch(() => {});
  }, 3000);
}

// --- Frame loop ---------------------------------------------------------------
let last = performance.now();
let t0 = last;
let frameIdx = 0, lastR = 0;
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
let goodTime = 0, holdTime = 0;
let slowTicks = 0;
let probe = null; // state before the last cut, to undo it if it didn't help
let capMs = 0;    // frame-rate cap found by probing (ms per frame), 0 = none
let ceil = Infinity, ceilT = 0; // a resolution that proved too slow, not retried for a while
// qTimer starts negative: shader compiles and the sky bake make the first
// frames slow, and they say nothing about how fast the GPU really is.
let frameAvg = 16.7, minFrame = 1000, qTimer = -2, hudTimer = 0;
const cue = document.getElementById('cue');
const feedUI = document.getElementById('feed');

let simCap = 0; // debug: pretend the browser caps the frame rate (__bh.simCap(30))
let storyMs = 0;
function frame(now) {
  if (simCap && now - last < 1000 / simCap - 3) { requestAnimationFrame(frame); return; }
  const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
  const frameMs = now - last;
  last = now;

  // Smooth the scroll so the fall has inertia.
  const target = forced ?? scrollTarget();
  progress += (target - progress) * (1 - Math.exp(-dt * 3.0));
  smx += (mx - smx) * (1 - Math.exp(-dt * 2.0));
  smy += (my - smy) * (1 - Math.exp(-dt * 2.0));

  const at = mapScroll(progress);
  depth = at.p;
  if (at.w > 0.01 && out <= 0.01) feed.burst(); // everything comes back out
  if (at.w <= 0 && out > 0) feed.clear();
  out = at.w;
  const r = out > 0 ? whiteRadius(out) : radiusAt(depth);
  // While something falls in, step back to see all of it. Scrolling on ends it.
  if (feed.busy > 0 && Math.abs(target - showFrom) > 0.012) feed.busy = 0;
  show += ((feed.busy > 0 ? 1 : 0) - show) * (1 - Math.exp(-dt * 2.2));
  if (show < 0.002) show = 0;
  // Distance the camera is at: the same as r unless it has stepped back.
  const rc = show ? Math.exp(Math.log(r) + (Math.log(Math.min(48, Math.max(r, 30))) - Math.log(r)) * show) : r;
  // Free look: fling inertia, ease back on reset, smooth zoom.
  if (!drag) {
    orbit.az += orbit.vaz * dt;
    orbit.el = Math.max(-EL_MAX, Math.min(EL_MAX, orbit.el + orbit.vel * dt));
    const damp = Math.exp(-dt * 3.5);
    orbit.vaz *= damp; orbit.vel *= damp;
  }
  if (orbit.back) {
    orbit.az = Math.atan2(Math.sin(orbit.az), Math.cos(orbit.az)); // shortest way home
    const k = 1 - Math.exp(-dt * 4);
    orbit.az -= orbit.az * k; orbit.el -= orbit.el * k; orbit.zoomT = 1;
    if (Math.abs(orbit.az) + Math.abs(orbit.el) < 1e-3 && Math.abs(orbit.zoom - 1) < 1e-3) { orbit.az = orbit.el = 0; orbit.zoom = 1; orbit.back = false; }
  }
  orbit.zoom += (orbit.zoomT - orbit.zoom) * (1 - Math.exp(-dt * 8));
  const moved = Math.abs(Math.atan2(Math.sin(orbit.az), Math.cos(orbit.az))) + Math.abs(orbit.el) + Math.abs(Math.log(orbit.zoom)) > 0.02;
  resetBtn?.classList.toggle('on', moved && !orbit.back);

  const el = Math.max(-EL_MAX, Math.min(EL_MAX, (params.elevation * Math.PI) / 180 + orbit.el));
  const radial = [Math.cos(el) * Math.sin(orbit.az), Math.sin(el), Math.cos(el) * Math.cos(orbit.az)];
  const pos = radial.map((c) => c * rc);

  // Camera choreography (in log r): watch the hole on approach, turn onto the
  // bright approaching side of the disk while passing over it, then turn to
  // look back out at the universe after the horizon.
  const lr = Math.log(rc);
  const turnSide = smooth(Math.log(9), Math.log(2.6), lr);
  const turnBack = smooth(Math.log(1.5), Math.log(0.45), lr);
  // Narrow (portrait) screens: turn less, so the hole stays in view, and on
  // phones aim a little low so the hole sits above the text at the bottom.
  const aspect = vpW / vpH;
  const wide = Math.min(1, aspect / 1.6);
  const phone = vpW <= 760 ? 1 : 0;
  // Falling into the tesseract: turn from the last of the sky to face the dark
  // straight ahead, where it opens.
  const ent = at.u === null ? 0 : Math.min(1, at.u + 1), face = 1 - smooth(0.02, 0.50, ent);
  let yawDeg = (50 * turnSide + 45 * turnBack) * (0.45 + 0.55 * wide) + params.look;
  let pitchDeg = -14 * turnSide * (1 - turnBack) + params.pitch;
  let fov = params.fovStart + (params.fovEnd - params.fovStart) * smooth(Math.log(30), Math.log(3), lr) + 12 * turnBack;
  // Thrown out of the white hole: look back at it, with the text to its left.
  if (out > 0) { fov = 50 + 45 * Math.exp(-out * 7); pitchDeg = 0; }
  // The field of view is vertical; widen it on narrow screens so the disk still
  // fits across, capped before the edges distort too much.
  const farTan = Math.tan((params.fovStart * Math.PI) / 360) * Math.pow(1 / wide, 0.6); // the view from far out, where things thrown in are watched from
  let tanHalf = Math.min(Math.tan((fov * Math.PI) / 360) * Math.pow(1 / wide, 0.6), Math.tan((57.5 * Math.PI) / 180)) * orbit.zoom;
  if (ent > 0) { tanHalf += (tess.tanAt(aspect, Math.min(1.25, Math.max(0.7, orbit.zoom))) - tanHalf) * smooth(0.10, 0.62, ent); yawDeg *= face; pitchDeg *= face; }
  if (out > 0 && !phone) yawDeg = (Math.atan(0.36 * wide * tanHalf * aspect) * 180) / Math.PI * smooth(0.12, 0.5, out);
  // Phones: aim low by about a third of the half-height, so the hole sits in the
  // upper part of the screen and the text has the bottom.
  pitchDeg -= phone * face * (1 - 0.6 * show) * (Math.atan(0.32 * tanHalf) * 180) / Math.PI;
  let f = radial.map((c) => -c);
  f = rotY(f, smx * 0.05 * (1 - 2 * smooth(0.4, 1, ent)) + (yawDeg * Math.PI) / 180);
  let right = norm(cross(f, [0, 1, 0]));
  f = norm(rotAxis(f, right, -smy * (0.035 + 0.005 * ent) + (pitchDeg * Math.PI) / 180));
  right = norm(cross(f, [0, 1, 0]));
  const up = cross(right, f);


  let query = null;
  passMark('trace');
  if (tq && !prof && pendingQ.length < 4) { query = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, query); }

  // Inside the horizon: the tesseract. Once it fills the view, the black hole
  // is not traced at all.
  const down = radial.map((c) => -c), across = norm(cross(down, [0, 1, 0]));
  tess.update(at.u, { hole: { r: rc, tan: tanHalf, right, up, f, across, over: cross(across, down), down }, time: (now - t0) / 1000, mx: smx, my: smy, aspect: vpW / vpH, phone: vpW <= 760, touch: touchLast,
    az: orbit.az, el: orbit.el, zoom: Math.min(1.25, Math.max(0.7, orbit.zoom)) });
  if (tess.on && !tess.full) settle = Math.max(settle, 0.3); // both at once: not a fair speed test
  if (tess.full) { geoFull = true; histValid = false; prevF = null; lastR = 0; bindTarget(hdr); }
  else {
  // Main ray trace.
  gl.disable(gl.BLEND);
  gl.useProgram(mainProg.p);
  const u = mainProg.u;
  frameIdx++;
  const jit = (i) => [halton((i % 16) + 1, 2) - 0.5, halton((i % 16) + 1, 3) - 0.5];
  // Checkerboard: hold each jitter for two frames, so both halves of the board
  // go through the same sample positions (otherwise each half gets a biased
  // subset and the thin ring comes out dotted).
  const ji = (i) => (CHECKER ? i >> 1 : i);
  const [jx, jy] = jit(ji(frameIdx));
  const [pjx, pjy] = jit(ji(frameIdx - 1));
  // Checkerboard colour traced this frame; the other one is a frame old.
  const fresh = frameIdx & 1;
  const stale = CHECKER ? 2 - fresh : 0; // 1-based for the sky pass, 0 = none
  gl.uniform2f(u.uRes, geo.w, geo.h);
  gl.uniform2f(u.uJitter, jx, jy);
  gl.uniform3fv(u.uCamPos, pos);
  gl.uniform3fv(u.uCamR, right);
  gl.uniform3fv(u.uCamU, up);
  gl.uniform3fv(u.uCamF, f);
  gl.uniform1f(u.uTanHalf, tanHalf);
  gl.uniform1f(u.uPixAng, (2 * tanHalf) / geo.h);
  gl.uniform1f(u.uTime, ((now - t0) / 1000) * params.timeScale);
  gl.uniform3fv(u.uWB, whiteBalance());
  gl.uniform1f(u.uOut, out > 0 ? -1 : 1);
  gl.uniform1f(u.uCore, out > 0 ? 2.6 : 0);
  gl.uniform1f(u.uDiskTemp, params.diskTemp * (1 + 0.10 * feed.flare));
  gl.uniform1f(u.uDiskSat, params.diskSat);
  gl.uniform1f(u.uGrain, params.grain);
  gl.uniform1f(u.uDoppler, params.doppler);
  gl.uniform1f(u.uDiskIn, params.diskIn);
  gl.uniform1f(u.uDiskOut, params.diskOut);
  gl.uniform1f(u.uDiskGain, params.diskGain * (1 + 1.4 * feed.flare) * (out > 0 ? 9 : 1));
  gl.uniform1f(u.uDiskOpacity, params.diskOpacity * (out > 0 ? 0.22 : 1));
  gl.uniform1f(u.uSkyGain, params.skyGain);
  gl.uniform1f(u.uStarGain, params.starGain);
  gl.uniform1i(u.uMaxSteps, params.maxSteps);
  gl.uniform4fv(u['uSpots[0]'], story.spots);
  gl.activeTexture(gl.TEXTURE0 + 5); gl.bindTexture(gl.TEXTURE_2D, feed.settled || diskTex); gl.uniform1i(u.uFedTex, 5); gl.uniform1f(u.uFed, feed.settled ? 1 : 0);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, skyTex);
  gl.uniform1i(u.uSky, 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, diskTex);
  gl.uniform1i(u.uDiskTex, 1);
  gl.activeTexture(gl.TEXTURE0);
  if (CHECKER) {
    for (const c of geoFull ? [1 - fresh, fresh] : [fresh]) {
      bindTarget(geoH[c]);
      gl.uniform1i(u.uCheck, c + 1);
      draw();
    }
  } else {
    bindTarget(geo);
    gl.uniform1i(u.uCheck, 0);
    draw();
  }
  geoFull = false;

  // Temporal accumulation: converge when still, follow quickly when falling.
  // Camera motion for the temporal filters: falling in, plus turning (free look).
  let turn = 0;
  if (prevF) {
    const df = Math.hypot(f[0] - prevF[0], f[1] - prevF[1], f[2] - prevF[2]);
    const dp = Math.hypot(pos[0] - prevPos[0], pos[1] - prevPos[1], pos[2] - prevPos[2]) / rc;
    turn = (df + dp) / (tanHalf * Math.max(dt, 1e-3));
  }
  prevF = f; prevPos = pos;
  const fall = lastR > 0 ? Math.abs(Math.log(rc / lastR)) / Math.max(dt, 1e-3) : 1;
  const motion = Math.max(fall, 0.6 * turn);
  lastR = rc;

  // Checkerboard: interleave the two colours into geo, fixing up last frame's
  // texels where the view has moved.
  passMark('resolve+taa');
  const src0 = geo;
  if (CHECKER) {
    bindTarget(geo);
    gl.useProgram(resolveProg.p);
    const ru = resolveProg.u;
    [[geoH[0].tex, ru.uA0], [geoH[0].tex1, ru.uB0], [geoH[1].tex, ru.uA1], [geoH[1].tex1, ru.uB1]].forEach(([t, loc], i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, i);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(ru.uFresh, fresh);
    gl.uniform2i(ru.uFull, geo.w, geo.h);
    gl.uniform1f(ru.uFix, smooth(0.01, 0.12, motion));
    draw();
  }
  // Stays on while falling: neighbourhood clamping keeps it from ghosting.
  const blend = histValid ? 0.9 - 0.3 * smooth(0.05, 1.0, motion) : 0;
  const histOut = hist[histIdx], histIn = hist[1 - histIdx];
  bindTarget(histOut);
  gl.useProgram(taaProg.p);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, src0.tex);
  gl.uniform1i(taaProg.u.uCur, 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, histIn.tex);
  gl.uniform1i(taaProg.u.uHist, 1);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform2f(taaProg.u.uSize, histOut.w, histOut.h);
  gl.uniform1f(taaProg.u.uBlend, blend);
  gl.uniform1f(taaProg.u.uClamp, 0.15 + 0.85 * smooth(0.01, 0.15, motion));
  draw();
  histIdx = 1 - histIdx;
  histValid = true;
  const resolved = histOut;

  // Full-resolution sky pass: crisp stars and Milky Way + upsampled disk.
  passMark('sky');
  bindTarget(hdr);
  gl.useProgram(skyPassProg.p);
  const su = skyPassProg.u;
  const bindTex = (unit, target, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, tex); gl.uniform1i(loc, unit); };
  bindTex(0, gl.TEXTURE_2D, resolved.tex, su.uDisk);
  bindTex(1, gl.TEXTURE_2D, src0.tex, su.uGeoRaw);
  bindTex(2, gl.TEXTURE_2D, src0.tex1, su.uGeoDir);
  bindTex(3, gl.TEXTURE_CUBE_MAP, skyTex, su.uSky);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform2f(su.uLowRes, geo.w, geo.h);
  gl.uniform2f(su.uJitter, jx, jy);
  gl.uniform2f(su.uJitterPrev, pjx, pjy);
  gl.uniform1i(su.uStale, stale);
  gl.uniform2f(su.uSize, hdr.w, hdr.h);
  gl.uniform3fv(su.uWB, whiteBalance());
  gl.uniform1f(su.uPixAng, (2 * tanHalf) / hdr.h);
  gl.uniform1f(su.uSkyGain, params.skyGain * (out > 0 ? 3.5 : 1));
  gl.uniform1f(su.uStarGain, params.starGain * (out > 0 ? 2 : 1));
  gl.uniform3fv(su.uInvP5500, planckJS(5500).map((v) => 1 / v));
  gl.uniform3fv(su.uCamPos, pos);
  gl.uniform3fv(su.uCamR, right);
  gl.uniform3fv(su.uCamU, up);
  gl.uniform3fv(su.uCamF, f);
  gl.uniform1f(su.uTanHalf, tanHalf);
  gl.uniform1f(su.uOut, out > 0 ? -1 : 1);
  draw();
  }
  passMark('tesseract');
  tess.draw(hdr, vao);
  passMark('feed');
  if (!tess.full) {
    const beta = (out > 0 ? -1 : 1) * Math.sqrt(1 / rc);
    feed.update(dt, { pos, f, right, up, tanHalf, aspect: vpW / vpH, dpr: outH / vpH, dt, white: out > 0 ? 1 : 0,
      jet: palette() === UNIVERSES[0] ? [0.36, 0.55, 1] : [1, 0.62, 0.30], ab: Math.sqrt(Math.max(0.02, (1 - beta) / (1 + beta))), far: farTan, big: (farTan / 0.3) * Math.sqrt(Math.min(1, vpW / vpH)) }, (now - t0) / 1000);
    feed.draw(hdr, vao);
  }
  // The words' gas, lit like the disk, before bloom picks it up.
  plasma(story.plasma, { cssW: canvas.clientWidth || innerWidth, cssH: canvas.clientHeight || innerHeight, pxW: hdr.w,
    wb: whiteBalance(), diskT: params.diskTemp, doppler: params.doppler, sat: params.diskSat, gain: params.diskGain * params.plasmaGain }, vao);

  passMark('bloom');
  // Bloom: downsample chain...
  gl.useProgram(downProg.p);
  let src = hdr;
  for (let i = 0; i < mips.length; i++) {
    const dst = mips[i];
    bindTarget(dst);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(downProg.u.uSrc, 0);
    // First step from full size may shrink 4x: widen its taps to match, so
    // every bilinear tap still averages a 2x2 block and nothing aliases.
    const spread = i === 0 ? src.w / dst.w / 2 : 1;
    gl.uniform2f(downProg.u.uSrcTexel, spread / src.w, spread / src.h);
    gl.uniform2f(downProg.u.uDstSize, dst.w, dst.h);
    gl.uniform1i(downProg.u.uFirst, i === 0 ? 1 : 0);
    draw();
    src = dst;
  }
  const L = pollLum();
  // Skip the first few reads (buffers not yet filled) and anything non-finite.
  if (L !== null && lumReads++ > 8 && Number.isFinite(L) && L < 50) {
    // Reference brightness: the opening view (measured at 50 Rₛ). A constant, so
    // exposure is right even when the page opens mid-fall after a reload.
    lastL = L;
    {
      const target = Math.min(1.6, Math.max(0.025, Math.pow(Lref / Math.max(L, 1e-5), params.adapt)));
      autoExp += (target - autoExp) * (1 - Math.exp(-dt * 6));
    }
  }
  requestLum(mips[mips.length - 1]);

  // ...then upsample, accumulating additively.
  gl.useProgram(upProg.p);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  for (let i = mips.length - 1; i > 0; i--) {
    const s = mips[i], d = mips[i - 1];
    bindTarget(d);
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.uniform1i(upProg.u.uSrc, 0);
    gl.uniform2f(upProg.u.uSrcTexel, 1 / s.w, 1 / s.h);
    gl.uniform2f(upProg.u.uDstSize, d.w, d.h);
    draw();
  }
  gl.disable(gl.BLEND);

  // Composite.
  passMark('composite');
  bindTarget(null, outW, outH);
  gl.useProgram(compProg.p);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, hdr.tex);
  gl.uniform1i(compProg.u.uScene, 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, mips[0].tex);
  gl.uniform1i(compProg.u.uBloom, 1);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform2f(compProg.u.uSize, outW, outH);
  gl.uniform1f(compProg.u.uExposure, params.exposure * (params.autoExposure ? autoExp : 1));
  gl.uniform1f(compProg.u.uBloomStr, params.bloom);
  gl.uniform1f(compProg.u.uBloomNorm, 1 / mips.length);
  gl.uniform1f(compProg.u.uTime, (now - t0) / 1000);
  flashCover.t = Math.max(0, flashCover.t - dt * 0.9);
  gl.uniform1f(compProg.u.uFlash, Math.max(story.flash, flashCover.t));
  gl.uniform3fv(compProg.u.uBurst, depth > 0.94 && flashCover.t === 0 ? (out > 0 ? [0.92, 0.86, 1.1] : [1.2, 0.86, 0.56]) : [0, 0, 0]);
  gl.uniform1f(compProg.u.uSat, params.saturation);
  gl.uniform1f(compProg.u.uHueKeep, params.hueKeep);
  gl.uniform1f(compProg.u.uBurn, params.burn);
  gl.uniform4fv(compProg.u.uScrim, story.scrim);
  gl.uniformMatrix3fv(compProg.u.uPal, false, palette());
  draw();

  passMark(null);
  pollProfile();
  if (query) { gl.endQuery(tq.TIME_ELAPSED_EXT); pendingQ.push(query); }
  if (tq) pollQueries();

  // Adaptive resolution. With GPU timers: keep GPU time near 6 ms (headroom for
  // 120 Hz and slower GPUs). Without: hold the refresh rate, otherwise shed pixels.
  if (frameMs > 0 && frameMs < 200) {
    if (qTimer > -0.5 && settle <= 0) frameAvg += (Math.min(frameMs, 50) - frameAvg) * 0.08;
    // Intervals under 6 ms are rAF bursts, not the display's refresh.
    if (frameMs > 6) minFrame = Math.min(minFrame * 1.0005, frameMs);
  }
  settle -= dt;
  qTimer += dt;
  if (params.autoQuality && qTimer > 0.6) {
    qTimer = 0;
    // Frame-rate driven (GPU timer queries are unreliable on Apple/Metal).
    // Aim for the display's refresh rate but never accept below ~55 fps, unless
    // the browser caps the frame rate (iOS Low Power Mode holds pages at 30 fps).
    let next = renderScale;
    // A cap that went away (Low Power Mode turned off): forget it.
    if (capMs && frameAvg < capMs * 0.8) capMs = 0;
    const vsync = Math.max(minFrame, 6.9, capMs);
    // Slow only if it stays slow across two checks (1.2 s): one hiccup isn't the GPU.
    const slowNow = capMs ? frameAvg > capMs * 1.15 : frameAvg > Math.max(vsync * 1.35, 18.5);
    slowTicks = slowNow ? slowTicks + 1 : 0;
    const slow = slowTicks >= 2;
    // Phones: 60 fps is good enough to spend headroom on sharpness, even on
    // 120 Hz screens.
    const atVsync = frameAvg < (isMobile ? Math.max(vsync, 16.7) : vsync) * 1.12;
    goodTime = atVsync ? goodTime + 0.6 : 0;
    holdTime = Math.max(0, holdTime - 0.6);
    if ((ceilT -= 0.6) <= 0) ceil = Infinity;
    const deviceDpr = window.devicePixelRatio || 1;
    // One step down in cost: on phones extra light paths, then the full 3x density, then
    // light-path resolution, then output density. Returns false at the floor.
    const cut = () => {
      // Phones: extra light paths beyond one per point go first, then full 3x density.
      if (isMobile && renderScale > 1.01) { next = Math.max(1.0, renderScale * 0.85); return true; }
      if (isMobile && outLevel === 0 && OUT_LEVELS[0] > 2 && deviceDpr > 2) { outLevel = 1; allocOutput(); return true; }
      if (renderScale > MIN_SCALE_BEFORE_OUTPUT + 0.01) { next = Math.max(MIN_SCALE_BEFORE_OUTPUT, renderScale * 0.85); return true; }
      if (outLevel < OUT_LEVELS.length - 1 && OUT_LEVELS[outLevel + 1] < deviceDpr + 0.01) { outLevel++; allocOutput(); return true; }
      if (renderScale > 0.41) { next = Math.max(0.4, renderScale * 0.85); return true; }
      return false;
    };
    if (probe) {
      // Every cut is a test: once the frame time has settled, check it helped.
      // A browser cap (iOS Low Power Mode: 30 fps) ignores cuts. But so, for a
      // while, does a 60 Hz phone that just misses 60 fps: it shows 30 at
      // several settings. So keep cutting, up to three steps, before calling
      // it a cap; then restore the starting quality.
      probe.t -= 0.6;
      if (probe.t <= 0) {
        const fps = 1000 / frameAvg;
        const helped = frameAvg < probe.avg * 0.97;
        const at30 = fps > 27 && fps < 33;
        if (!helped && at30 && probe.depth < 3 && cut()) { probe.depth++; probe.t = 2.4; holdTime = 3; }
        else {
          if (!helped && at30) {
            capMs = frameAvg;
            next = probe.scale;
            if (outLevel !== probe.outLevel) { outLevel = probe.outLevel; allocOutput(); }
            ceil = Infinity;
            holdTime = 3;
          }
          probe = null;
        }
      }
    } else if (slow) {
      const before = { scale: renderScale, outLevel, avg: frameAvg, t: 2.4, depth: 1 };
      slowTicks = 0;
      if (cut()) {
        probe = before;
        // Remember what was too slow: no climbing back there for a while.
        ceil = renderScale; ceilT = 20;
        holdTime = 3;
      }
    } else if (goodTime >= 1.8 && holdTime === 0) {
      goodTime = 0;
      if (outLevel > 0 && renderScale >= MIN_SCALE_BEFORE_OUTPUT + 0.15 && ceil === Infinity) { outLevel--; allocOutput(); holdTime = 3; }
      else {
        const up = Math.min(MAX_SCALE, renderScale * 1.12, ceil * 0.95);
        if (up > renderScale * 1.03) next = up;
      }
    }
    if (Math.abs(next - renderScale) > 0.02) { renderScale = next; allocGeo(); }
  }

  const sT = performance.now();
  story.update(depth, r, dt, { pos, f, right, up, tanHalf, time: ((now - t0) / 1000) * params.timeScale }, { q: progress, u: at.u, w: out, screen: tess.screen, hush: show, shake: feed.shake, pal: palette() });
  storyMs += (performance.now() - sT - storyMs) * 0.1;
  // HUD + overlay text.
  hudTimer += dt;
  if (hudTimer > 0.08) {
    hudTimer = 0;
    hud.r.textContent = r.toFixed(r < 10 ? 3 : 1) + ' Rₛ';
    hud.km.textContent = fmtKm(r * RS_KM);
    const v = Math.sqrt(1 / r);
    hud.v.textContent = r > 1 ? (v.toFixed(3) + ' c') : (v.toFixed(2) + ' c, faster than light can climb');
    hud.tau.textContent = fmtTime((2 / 3) * Math.pow(r, 1.5) * RS_OVER_C);
    hud.fps.textContent = (1000 / frameAvg).toFixed(0) + ' fps · ' + (gpuMs > 0 ? gpuMs.toFixed(1) + ' ms gpu · ' : '') + geo.w + '×' + geo.h + (CHECKER ? ' ½' : '') + ' → ' + outW + '×' + outH;
    if (statsEl) statsEl.textContent = hud.fps.textContent + ' · dpr ' + (window.devicePixelRatio || 1) + (capMs ? ' · cap ' + (1000 / capMs).toFixed(0) : '') + ' · s ' + renderScale.toFixed(2) + ' · ' + (1000 / frameAvg).toFixed(1) + 'fps · vs ' + minFrame.toFixed(1) + (ceil < 9 ? ' · ceil ' + ceil.toFixed(2) : '');
  }
  cue.style.opacity = (1 - smooth(0.0, 0.03, depth)) * (1 - show);
  feedUI.classList.toggle('off', depth > 0.79 || show > 0.3);

  if (!noRaf) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
// Build the tesseract's objects while the page is idle.
const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
const warm = () => { if (tess.warm() || feed.warm()) idle(warm); };
setTimeout(() => idle(warm), 2500);

// --- Feed the hole -------------------------------------------------------------
{
  const ui = document.getElementById('feed'), open = document.getElementById('feed-open'), form = document.getElementById('feed-form');
  const word = document.getElementById('feed-word'), A = document.getElementById('crash-a'), B = document.getElementById('crash-b');
  const toggle = (on) => { ui.classList.toggle('open', on); open.setAttribute('aria-expanded', on); if (on && !isMobile) word.focus(); };
  const go = (fn) => { showFrom = scrollTarget(); if (forced !== null) showFrom = forced; fn(); toggle(false); word.blur(); };
  open.addEventListener('click', () => toggle(!ui.classList.contains('open')));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.classList.contains('open')) { toggle(false); open.focus(); } });
  addEventListener('pointerdown', (e) => { if (e.target instanceof Element && !e.target.closest('#feed')) toggle(false); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = word.value.trim();
    if (!t) { word.focus(); return; }
    go(() => feed.word(t));
    const echo = document.getElementById('echo');
    echo.textContent = '\u201C' + t + '\u201D made it through too.'; // text only, never HTML
    echo.hidden = false;
    word.value = '';
  });
  const kinds = Object.entries(BODIES), row = document.getElementById('feed-bodies');
  for (const [id, b] of kinds) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = b.name;
    btn.addEventListener('click', () => go(() => feed.throwIn(id)));
    row.append(btn);
    A.append(new Option(b.name, id)); B.append(new Option(b.name, id));
  }
  A.value = 'planet'; B.value = 'star';
  document.getElementById('crash-go').addEventListener('click', () => go(() => feed.collide(A.value, B.value)));
  document.getElementById('crash-any').addEventListener('click', () => {
    const pick = () => kinds[(Math.random() * kinds.length) | 0][0];
    A.value = pick(); B.value = pick();
    go(() => feed.collide(A.value, B.value));
  });
}

// --- Dev panel (press D) ---------------------------------------------------------
const panel = document.getElementById('panel');
const specs = [
  ['exposure', 0.1, 4, 0.01], ['diskTemp', 2000, 20000, 50], ['doppler', 0, 1, 0.01],
  ['diskGain', 0.1, 10, 0.05], ['saturation', 0, 2, 0.01], ['diskOpacity', 0.2, 10, 0.1], ['diskOut', 6, 30, 0.5],
  ['skyGain', 0, 4, 0.01], ['starGain', 0, 4, 0.01], ['bloom', 0, 0.3, 0.005],
  ['elevation', -30, 30, 0.5], ['fovStart', 10, 120, 1], ['fovEnd', 10, 140, 1],
  ['rStart', 5, 200, 1], ['timeScale', 0, 20, 0.1], ['maxSteps', 60, 600, 10],
  ['look', -180, 180, 1], ['pitch', -90, 90, 1], ['autoExposure', 0, 1, 1], ['adapt', 0, 1, 0.01], ['autoQuality', 0, 1, 1], ['scale', 0.3, 2, 0.05],
];
for (const [k, min, max, step] of specs) {
  const row = document.createElement('label');
  const val = document.createElement('span');
  const inp = document.createElement('input');
  Object.assign(inp, { type: 'range', min, max, step, value: params[k] });
  val.textContent = params[k];
  inp.addEventListener('input', () => {
    params[k] = parseFloat(inp.value);
    val.textContent = inp.value;
    if (k === 'scale') { params.autoQuality = 0; renderScale = params.scale; allocGeo(); }
  });
  row.append(k, inp, val);
  panel.append(row);
}
addEventListener('keydown', (e) => {
  if (LOCAL && !(e.target instanceof Element && e.target.closest('input, select, textarea')) && (e.key === 'd' || e.key === 'D')) { panel.classList.toggle('open'); document.body.classList.toggle('dev'); }
  if (e.target instanceof Element && e.target.closest('input, select, textarea')) return;
  if (e.key === 'h' || e.key === 'H') document.body.classList.toggle('nohud');
});

// Debug: drive n frames via a message loop (not throttled like a hidden tab's rAF).
function pump(n) {
  return new Promise((done, bad) => {
    const ch = new MessageChannel();
    let i = 0;
    const ms = [];
    ch.port1.onmessage = () => {
      const t = performance.now();
      noRaf = true;
      try { frame(t); } catch (e) { noRaf = false; bad(e); return; }
      noRaf = false;
      // Wait for the GPU: readPixels blocks until this frame's work is done.
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
      ms.push(performance.now() - t);
      if (++i < n) ch.port2.postMessage(0);
      else { ms.sort((x, y) => x - y); done(+ms[ms.length >> 1].toFixed(2)); }
    };
    ch.port2.postMessage(0);
  });
}
let noRaf = false;
const px1 = new Uint8Array(4);
window.__bh = {
  params,
  // Real GPU cost of the ray-trace pass at the current resolution (ms/frame).
  bench(n = 20) {
    const run = () => {
      bindTarget(CHECKER ? geoH[0] : geo);
      gl.useProgram(mainProg.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, skyTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, diskTex);
      gl.activeTexture(gl.TEXTURE0);
      draw();
    };
    const px = new Float32Array(4);
    const sync = () => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, geo.fb); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); };
    run(); sync();
    const t = performance.now();
    for (let i = 0; i < n; i++) run();
    sync();
    return { ms: +((performance.now() - t) / n).toFixed(2), w: geo.w, h: geo.h };
  },
  simCap(fps) { simCap = fps; },
  get storyMs() { return +storyMs.toFixed(3); },
  get quality() { return { renderScale, outLevel, capMs, frameAvg, probe }; },
  setChecker(on) { CHECKER = !!on; params.autoQuality = 0; allocGeo(); },
  setScale(sc) { params.autoQuality = 0; renderScale = sc; allocGeo(); },
  set(p) { forced = p; progress = p; },
  tess, feed,
  // Draw one frame at clock time ms, in this call: for filming a sequence step by step.
  step(ms) { noRaf = true; try { frame(ms); } finally { noRaf = false; } },
  get clock() { return last; },
  go(fn) { showFrom = forced ?? scrollTarget(); fn(feed); },
  white(w) { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const k = (lo + hi) / 2; if (mapScroll(k).w < w) lo = k; else hi = k; } this.set(hi); },
  // Jump to stop u (0..8) of the tesseract; -1..0 is the way in, 8..9 the way out.
  room(u) { this.set(this.roomAt(u)); },
  roomAt(u) { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2, x = mapScroll(m); if ((x.u ?? (x.w > 0 ? 99 : -99)) < u) lo = m; else hi = m; } return hi; },
  get orbit() { return { ...orbit }; },
  setBloomSkip(k) { forceBloomSkip = k; allocOutput(); },
  // Median wall time per frame, GPU included (works in hidden tabs).
  frameMs(n = 40) { return pump(n); },
  // Per-pass GPU ms (median over ~n frames), and each pass's share of the frame.
  // Runs frames off the display clock, so profiling also works in a hidden tab.
  async profile(n = 60) {
    prof = { acc: {}, open: null, pending: [] };
    await pump(n);
    const acc = prof.acc; prof = null;
    const med = (v) => { const a = [...v].sort((x, y) => x - y); return a[a.length >> 1]; };
    const out = {}; let tot = 0;
    for (const k in acc) { out[k] = +med(acc[k]).toFixed(2); tot += out[k]; }
    for (const k in out) out[k] = out[k] + ' ms (' + Math.round((100 * out[k]) / tot) + '%)';
    return { ...out, total: +tot.toFixed(2), traceSize: geo.w + 'x' + geo.h, output: outW + 'x' + outH };
  },
  look(az, el, zoom = 1) { orbit.az = az; orbit.el = el; orbit.zoom = orbit.zoomT = zoom; orbit.vaz = orbit.vel = 0; orbit.back = false; },
  release() { forced = null; },
  get exposure() { return { autoExp, Lref, lumReads, lastL }; },
};
