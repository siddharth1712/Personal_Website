"""Draws the lettering of the name on the home page, and puts it in index.html.

It holds only the letters of SIDDHARTH KHANDELWAL, built the way the title of
the 2021 film Dune is: one stroke, a tenth of a letter's height, bent through
half circles in a square. To change a letter, edit G below and run:

  python3 scripts/name-font.py
"""
import base64, math, re, struct
from pathlib import Path
H, w = 700, 70; c = w / 2; R = (H - w) / 2; r = R / 2   # stroke middle, big and small radius
def stroke(x, y, head, *segs):
    """A pen path: numbers go straight, (radius, turn) bends (turn > 0 is left). One closed outline."""
    a = math.radians(head); L, Rt = [], []
    def put(on): 
        n = (-math.sin(a), math.cos(a)); L.append((x + n[0]*c, y + n[1]*c, on)); Rt.append((x - n[0]*c, y - n[1]*c, on))
    put(1)
    for s in segs:
        if isinstance(s, tuple):
            rad, turn = s; k = max(1, round(abs(turn) / 22.5)); d = math.radians(turn / k); sg = 1 if turn > 0 else -1
            cx, cy = x - sg*math.sin(a)*rad, y + sg*math.cos(a)*rad
            for _ in range(k):
                m = a + d/2; q = 1 / math.cos(d/2)
                for lst, o in ((L, rad - sg*c), (Rt, rad + sg*c)):
                    lst.append((cx + sg*math.sin(m)*o*q, cy - sg*math.cos(m)*o*q, 0))
                a += d; x, y = cx + sg*math.sin(a)*rad, cy - sg*math.cos(a)*rad; put(1)
        else:
            x += math.cos(a)*s; y += math.sin(a)*s; put(1)
    return L + Rt[::-1]
def poly(*p): return [(x, y, 1) for x, y in p]
def circle(x, y, rad, n=8):
    o = []
    for i in range(n):
        t, m = 2*math.pi*i/n, 2*math.pi*(i+.5)/n; q = rad/math.cos(math.pi/n)
        o += [(x + rad*math.cos(t), y + rad*math.sin(t), 1), (x + q*math.cos(m), y + q*math.sin(m), 0)]
    return o
def area(p): return sum(p[i][0]*p[(i+1)%len(p)][1] - p[(i+1)%len(p)][0]*p[i][1] for i in range(len(p)))/2
def solid(p): return p if area(p) < 0 else p[::-1]
def hole(p): return p if area(p) > 0 else p[::-1]
def bar(x0, x1, y): return stroke(x0, y, 0, x1 - x0)
def stem(x, y0=0, y1=H): return stroke(x, y0, 90, y1 - y0)
top, mid, bot, half = H - c, H/2, c, H/2
arch = stroke(c, 0, 90, half, (R, -180), half)
def K():
    X, a, t = 600, 44, 118
    for _ in range(20): t = w*math.hypot(X - t - a, mid)/mid
    return [stem(c), poly((X, H), (X - t, H), (a, mid), (X - t, 0), (X, 0), (a + t, mid))]
W = 208
ex, ey, eh = 400, mid, 20     # the eclipse on the E: where, and half the thickness of its line of light
G = {   # letter: (width, solid outlines, holes)
 'S': (560, [stroke(560, top, 180, 560-c-r, (r, 180), 560-2*(c+r), (r, -180), 560-c-r)], []),
 'I': (w, [stem(c)], []),
 'D': (H, [stroke(0, top, 0, half, (R, -180), half)], []),
 'H': (640, [stem(c), stem(640-c), bar(c, 640-c, mid)], []),
 'A': (H, [arch, bar(c, H-c, 225)], []),
 'R': (590, [stem(c), stroke(0, top, 0, 590-c-r, (r, -180), 590-c-r-c), stroke(590-c-225, mid, 0, (225, -90), mid-225)], []),
 'T': (640, [bar(0, 640, top), stem(320, 0, top)], []),
 'K': (600, K(), []),
 'N': (H, [arch], []),
 'E': (H, [stroke(H, top, 180, half, (R, 180), half),
           poly((ex-285, ey), (ex-46, ey+eh), (ex-46, ey-eh)), poly((ex+46, ey+eh), (ex+470, ey), (ex+46, ey-eh)), circle(ex, ey, 66)], [circle(ex, ey, 42)]),
 'L': (590, [stroke(c, H, -90, half, (R, 90), 590-half)], []),
 'W': (4*W+w, [stroke(c, H, -90, H-c-W, (W, 180), H-c-W), stroke(c+2*W, H, -90, H-c-W, (W, 180), H-c-W)], []),
}
SB, UPM, ASC, DSC = 45, 1000, 900, -200
names = ['.notdef', 'space'] + list(G); adv = [500, 400] + [round(g[0] + 2*SB) for g in G.values()]
glyphs, lsb, boxes, pts, ctr = [b'', b''], [0, 0], [], 0, 0
for wd, outs, holes in G.values():
    cs = [[(round(x + SB), round(y), on) for x, y, on in k] for k in [solid(o) for o in outs] + [hole(h) for h in holes]]
    cs = [[p for i, p in enumerate(k) if p != k[i-1]] for k in cs]
    P = [p for k in cs for p in k]; xs, ys = [p[0] for p in P], [p[1] for p in P]; bb = (min(xs), min(ys), max(xs), max(ys)); boxes.append(bb)
    ends, n = [], -1
    for k in cs: n += len(k); ends.append(n)
    b = struct.pack('>hhhhh', len(cs), *bb) + struct.pack('>%dH' % len(ends), *ends) + struct.pack('>H', 0)
    b += bytes((p[2] | (0x40 if i == 0 else 0)) for i, p in enumerate(P))   # first flag: overlapping outlines
    for ax in (0, 1):
        prev = 0
        for p in P: b += struct.pack('>h', p[ax] - prev); prev = p[ax]
    glyphs.append(b + b'\0' * (-len(b) % 4)); lsb.append(bb[0]); pts = max(pts, len(P)); ctr = max(ctr, len(cs))
loca, o = [0], 0
for g in glyphs: o += len(g); loca.append(o)
cm = {32: 1}
for i, ch in enumerate(G): cm[ord(ch)] = cm[ord(ch.lower())] = i + 2
codes = sorted(cm); segs = [(k, k, (cm[k] - k) & 0xffff) for k in codes] + [(0xffff, 0xffff, 1)]
sc = len(segs); es = int(math.log2(sc)); sr = 2 * 2**es
sub = struct.pack('>HHHH', sc*2, sr, es, sc*2 - sr) + b''.join(struct.pack('>H', s[1]) for s in segs) + b'\0\0' + b''.join(struct.pack('>H', s[0]) for s in segs) + b''.join(struct.pack('>H', s[2]) for s in segs) + b'\0\0' * sc
sub = struct.pack('>HHH', 4, len(sub) + 6, 0) + sub
bb = [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]; ng = len(glyphs)
def name():
    rec, s = b'', b''
    for i, t in [(1, 'Name Title'), (2, 'Regular'), (3, 'Name Title 1'), (4, 'Name Title'), (5, 'Version 1.0'), (6, 'NameTitle')]:
        e = t.encode('utf-16-be'); rec += struct.pack('>6H', 3, 1, 0x409, i, len(e), len(s)); s += e
    return struct.pack('>3H', 0, 6, 6 + len(rec)) + rec + s
T = {
 'OS/2': struct.pack('>HhHHH11h10s4L4sHHHhhhHH2LhhHHH', 4, sum(adv)//ng, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0, bytes(10), 1, 0, 0, 0, b'NONE', 0x40, 32, 119, ASC, DSC, 0, ASC, -DSC, 1, 0, 500, H, 0, 32, 1),
 'cmap': struct.pack('>HHHHL', 0, 1, 3, 1, 12) + sub, 'glyf': b''.join(glyphs),
 'head': struct.pack('>LLLLHHqqhhhhHHhhh', 0x10000, 0x10000, 0, 0x5F0F3CF5, 3, UPM, 3850000000, 3850000000, *bb, 0, 8, 2, 1, 0),
 'hhea': struct.pack('>LhhhHhhhhhhhhhhhH', 0x10000, ASC, DSC, 0, max(adv), min(lsb), 0, bb[2], 1, 0, 0, 0, 0, 0, 0, 0, ng),
 'hmtx': b''.join(struct.pack('>Hh', a, l) for a, l in zip(adv, lsb)), 'loca': struct.pack('>%dL' % len(loca), *loca),
 'maxp': struct.pack('>LHHHHHHHHHHHHHH', 0x10000, ng, pts, ctr, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0), 'name': name(),
 'post': struct.pack('>LLhhLLLLL', 0x30000, 0, -100, 50, 0, 0, 0, 0, 0),
}
def ck(b): b += b'\0' * (-len(b) % 4); return sum(struct.unpack('>%dL' % (len(b)//4), b)) & 0xffffffff
nt = len(T); es = int(math.log2(nt)); sr = 16 * 2**es; off = 12 + 16*nt; d, body = b'', b''
for k in sorted(T): b = T[k]; d += k.encode() + struct.pack('>LLL', ck(b), off + len(body), len(b)); body += b + b'\0' * (-len(b) % 4)
f = bytearray(struct.pack('>LHHHH', 0x10000, nt, sr, es, nt*16 - sr) + d + body)
at = f.index(struct.pack('>L', 0x5F0F3CF5)) - 4; struct.pack_into('>L', f, at, (0xB1B0AFBA - ck(bytes(f))) & 0xffffffff)
page = Path(__file__).resolve().parent.parent / 'prototypes' / 'blackhole' / 'index.html'
html, n = re.subn(r'(font-family: "Name Title"; src: url\(data:font/ttf;base64,)[^)]*', lambda m: m[1] + base64.b64encode(f).decode(), page.read_text())
assert n == 1, 'no @font-face for "Name Title" in index.html'
page.write_text(html); print(len(f), 'bytes,', ng, 'glyphs')
