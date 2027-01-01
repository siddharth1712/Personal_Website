"""Builds the preview page from the real one, so the real files stay as they are."""
import re
from pathlib import Path
here = Path(__file__).parent; up = here.parent
def r(s, a, b, n=1):
    assert s.count(a) >= 1, a
    return s.replace(a, b)
# main.js and story.js: the same, one folder up, with this folder's tesseract
m = (up/'main.js').read_text(); m = re.sub(r"from '\./(?!tesseract)", "from '../", m); m = re.sub(r"'\./tesseract\.js\?v=\d+'", "'./tesseract.js'", m)
(here/'main.js').write_text(m)
t = (up/'tesseract.js').read_text()
t = r(t, "from './rooms.js?v=2';", "from '../rooms.js?v=2';\nimport { createWorlds, LIGHTS } from './worlds.js';")
t = r(t, "uniform vec4 uL0, uL1;", "uniform vec4 uL0, uL1; uniform vec3 uC0, uC1;")
t = r(t, "vec3 light(vec4 L, vec3 p, vec3 n) {", "vec3 light(vec4 L, vec3 C, vec3 p, vec3 n) {")
t = r(t, "return vec3(1.0, 0.56, 0.24) * L.w", "return C * L.w")
t = r(t, "light(uL0, p, n) + light(uL1, p, n)", "light(uL0, uC0, p, n) + light(uL1, uC1, p, n)")
t = r(t, "  const S = { on: false,", """  const worlds = createWorlds(gl, link, null, { pixels: isMobile ? 420000 : 1100000, grains: isMobile ? 1500 : 3600 });
  const KIND = { 3: 0, 5: 1, 6: 2, 7: 3 }; // station: moment
  const S = { idea: 0, on: false,""")
# The camera: each idea wants to be looked at a little differently.
t = r(t, "    S.cam = { pos, f, r, up, tan, shift, u, i: c.i, fly: c.fly };", """    const here = c.k > 0.5 && c.i < STATIONS - 1 ? c.i + 1 : c.i, away = u - here;
    if (KIND[here] !== undefined && e >= 1 && x === 0) {
      const k = smooth(-0.16, 0.16, away) * (1 - smooth(0.46, 0.60, away)), [push, lift, side, nod, turn] = [[0.24, 0, 0, 0, 0], [0.16, 0, 0, 0, 0], [0.16, 0.30, 0, -0.78, 0], KIND[here] === 3 ? [0.10, 0.20, -0.16, -0.50, -0.26] : [-0.02, 0.05, -0.30, -0.06, -0.42]][S.idea];
      const s = stations[here], r0 = cross(s.f, s.up); pos = add(add(add(pos, s.f, push * k), s.up, lift * k), r0, side * k);
      f = rot(f, up, turn * k); r = cross(f, up); f = rot(f, r, nod * k); up = cross(r, f);
    }
    S.cam = { pos, f, r, up, tan, shift, u, i: c.i, fly: c.fly };""")
t = r(t, "      if (form > 0) S.draws.push({ i, form });", "      if (form > 0 && KIND[i] !== undefined) S.draws.push({ i, form });")
t = r(t, "    S.lights = lights;", """    S.lights = lights; S.tints = lights.map((L, n) => { const q = LIGHTS[S.idea][KIND[Math.max(1, c.i) + n]]; if (!q) { L[3] *= 0.35; return [1, 0.56, 0.24]; } L[3] *= q[3]; if (S.idea === 0) { const s = stations[Math.max(1, c.i) + n]; L.splice(0, 3, ...add(s.obj, s.f, 0.42)); } return q.slice(0, 3); });""")
t = r(t, "    gl.uniform4fv(lattice.u.uL1, S.lights[1]);", "    gl.uniform4fv(lattice.u.uL1, S.lights[1]); gl.uniform3fv(lattice.u.uC0, S.tints[0]); gl.uniform3fv(lattice.u.uC1, S.tints[1]);")
a = t.index("    if (S.draws.length) {\n      gl.useProgram(points.p);"); b = t.index("    gl.disable(gl.BLEND);\n  };", a)
t = t[:a] + """    const dt = Math.min(0.1, Math.max(0, e.time - (S.last ?? e.time))); S.last = e.time;
    for (const d of S.draws) {
      const st = stations[d.i], X = cross(st.f, st.up), Z = st.f.map((v) => -v), to = (v) => [dot(v, X), dot(v, st.up), dot(v, Z)];
      worlds.draw({ idea: S.idea, kind: KIND[d.i], form: d.form, time: e.time, dt, ro: to(add(c.pos, st.obj, -1)), R: to(c.r), U: to(c.up), F: to(c.f), tan: c.tan, shift: c.shift, mx: e.mx, my: e.my, turn: e.az }, target);
    }
""" + t[b:]
t = r(t, "S.warm = () => { if (warm < SHAPES.length) { object(warm++); return true; } return false; };", "S.warm = () => false;")
(here/'tesseract.js').write_text(t)
h = (up/'index.html').read_text()
h = re.sub(r'src="/main\.js\?v=\d+"', 'src="/ideas/main.js"', h)
bar = (here/'bar.html').read_text()
(here/'index.html').write_text(h.replace('</body>', bar + '\n</body>'))
