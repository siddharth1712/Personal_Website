// temporary: contact sheets of the rooms
window.sheet = async (us, { cols = 3, w = 426, crop = [0, 0, 1, 1], lead = 40, label = (u) => 'u ' + u.toFixed(2), text = false } = {}) => {
  const src = document.querySelector('canvas'), A = innerWidth * crop[2], B = innerHeight * crop[3], h = Math.round(w * B / A);
  let out = document.getElementById('_sheet'); out?.remove();
  out = document.createElement('canvas'); out.id = '_sheet'; out.width = cols * w; out.height = Math.ceil(us.length / cols) * h;
  const g = out.getContext('2d'); let c = __bh.clock;
  for (let i = 0; i < us.length; i++) {
    const s = us[i]; const u = Array.isArray(s) ? s[0] : s, extra = Array.isArray(s) ? s[1] : 0; if (Array.isArray(s) && s[2] !== undefined) __bh.tess.idea = s[2];
    __bh.room(u); for (let k = 0; k < lead + extra * 30; k++) { c += 33.3; if (k > lead + extra * 30 - 4 || k % 6 === 0) __bh.step(c); }
    __bh.step(c += 16);
    const x = (i % cols) * w, y = Math.floor(i / cols) * h;
    g.drawImage(src, crop[0] * src.width, crop[1] * src.height, crop[2] * src.width, crop[3] * src.height, x, y, w, h);
    g.fillStyle = '#fff'; g.font = '12px sans-serif'; g.fillText(label(u) + (extra ? ' +' + extra + 's' : ''), x + 6, y + 14);
    await new Promise((r) => setTimeout(r, 0));
  }
  out.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#000;max-width:100vw;max-height:100vh';
  document.body.append(out); return out.width + 'x' + out.height;
};
window.cost = (u, idea, n = 40) => { // ms per frame, GPU included
  const gl = document.querySelector('canvas').getContext('webgl2'), px = new Uint8Array(4); let c = __bh.clock; __bh.tess.idea = idea; __bh.room(u);
  for (let i = 0; i < 12; i++) __bh.step(c += 33); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const t = performance.now(); for (let i = 0; i < n; i++) { __bh.step(c += 16.7); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
  return +((performance.now() - t) / n).toFixed(1);
};
