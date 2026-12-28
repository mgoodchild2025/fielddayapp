"""
Turns the jersey fonts into letter SHAPES (lib/jersey-fonts/*.json), so the
preview, the 3D shirt and the print shop's file all draw the same outlines and
nobody needs a font installed. Run only when the font list changes:

    python3 -m venv /tmp/jf && /tmp/jf/bin/pip install fonttools skia-pathops uharfbuzz
    /tmp/jf/bin/python scripts/build-jersey-fonts.py <folder with the .ttf files>

The .ttf files come from github.com/google/fonts (all SIL Open Font License).
Overlapping pieces are merged: a vinyl cutter would cut every line.
'varsity' is made here: letters are Graduate thickened, accents Graduate can't draw
come from Chakra Petch, and the digits are our own drawing (needs both .ttf files).
Each file: { upem, cap, fig, glyphs: { char: [advance, xMin, xMax, path] }, kern: { "AV": n } }, y down, baseline 0.
"""
import json, sys, pathlib, unicodedata
import uharfbuzz as hb
from pathops import LineCap, LineJoin, Path, PathOp, op
from fontTools.misc.transform import Transform
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps

FONTS = {
    'tall': 'Anton-Regular.ttf', 'slab': 'AlfaSlabOne-Regular.ttf', 'angular': 'ChakraPetch-Bold.ttf',
    'slanted': 'Kanit-BlackItalic.ttf', 'chunky': 'Bungee-Regular.ttf', 'stencil': 'BlackOpsOne-Regular.ttf',
}
AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
BASE = AZ + "0123456789 .'-"
ACCENTED = [chr(c) for r in ((0xC0, 0xD7), (0xD8, 0xDF), (0x100, 0x180), (0x1EA0, 0x1EFA)) for c in range(*r) if chr(c).isupper()]
CHARS = sorted(set(BASE + ''.join(ACCENTED) + 'ƠƯȘȚẞ'))


# ── Varsity ──────────────────────────────────────────────────────────────────
THICK, CAP = 92, 842  # stroke added round Graduate's 750 capitals
def poly(points, holes=()):
    path = Path(); pen = path.getPen()
    for ring in (points, *holes):
        pen.moveTo(ring[0]); [pen.lineTo(q) for q in ring[1:]]; pen.closePath()
    if not holes: return path
    solid = poly(points)
    for h in holes: solid = op(solid, poly(h), PathOp.DIFFERENCE)
    return solid
def octagon(x0, y0, x1, y1, c): return [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)]
def rect(x0, y0, x1, y1): return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
def varsity_digits():
    W, H, T, C, M = 560, CAP, 165, 125, CAP / 2
    lower, upper = octagon(T, T, W - T, M - 75, 28), octagon(T, M + 75, W - T, H - T, 28)
    waist = [(C, 0), (W - C, 0), (W, C), (W, M - 48), (W - 48, M), (W, M + 48), (W, H - C), (W - C, H), (C, H), (0, H - C), (0, M + 48), (48, M), (0, M - 48), (0, C)]
    square = lambda o: [(T, o[0][1]), *o[1:5], (T, o[4][1])]  # no corners cut on the open side
    six = poly(octagon(0, 0, W, H, C), [lower, rect(T, M + 75, W - T, H - T), rect(W - T - 1, M + 75, W + 1, M + 150), [(W + 1, M + 76), (W + 1, M - 30), (W - 105, M + 76)]])
    nine = Path(); six.draw(TransformPen(nine.getPen(), Transform(-1, 0, 0, -1, W, H)))
    return {
        '0': (W, poly(octagon(0, 0, W, H, C), [octagon(T, T, W - T, H - T, 28)])),
        '1': (430, poly([(0, 0), (430, 0), (430, 150), (308, 150), (308, H), (165, H), (0, H - 115), (0, H - 265), (130, H - 265), (130, 150), (0, 150)])),
        '2': (W, poly([(0, 0), (W, 0), (W, 270), (W - 140, 270), (W - 140, 155), (285, 155), (W, 455), (W, H - C), (W - C, H), (C, H), (0, H - C), (0, 545), (T, 545), (T, H - T), (W - T, H - T), (W - T, 545), (0, 215)])),
        '3': (W, poly(waist, [square(lower), square(upper), rect(-1, 270, T, M - 75), rect(-1, M + 75, T, H - 270), rect(-1, M - 80, 200, M + 80)])),
        '4': (600, poly([(215, 0), (580, 0), (580, 145), (500, 145), (500, 195), (600, 195), (600, 345), (500, 345), (500, H), (290, H), (0, 365), (0, 195), (330, 195), (330, 145), (215, 145)], [[(172, 345), (330, 345), (330, 610)]])),
        '5': (W, poly([(C, 0), (W - C, 0), (W, C), (W, 525 - C), (W - C, 525), (T, 525), (T, H - T), (W - 10, H - T), (W - 10, H), (0, H), (0, 355), (T, 355), (W - T - 28, 355), (W - T, 327), (W - T, T + 28), (W - T - 28, T), (T, T), (T, 265), (0, 265), (0, C)])),
        '6': (W, six), '8': (W, poly(waist, [lower, upper])), '9': (W, nine),
        '7': (W, poly([(0, H), (W, H), (W, H - 195), (388, 150), (445, 150), (445, 0), (105, 0), (105, 150), (205, 150), (372, H - T), (140, H - T), (140, H - 285), (0, H - 285)])),
    }

def varsity(src):
    grad, chak = TTFont(src / 'Graduate-Regular.ttf'), TTFont(src / 'ChakraPetch-Bold.ttf')
    gm, cm, gs, cs, cg = grad.getBestCmap(), chak.getBestCmap(), grad.getGlyphSet(), chak.getGlyphSet(), chak['glyf']
    def shape(glyphs, name):
        p = Path(); glyphs[name].draw(p.getPen(glyphSet=glyphs)); p.simplify(fix_winding=True); return p
    def thicken(p, w):
        edge = Path(p); edge.stroke(w, LineCap.BUTT_CAP, LineJoin.MITER_JOIN, 3); return op(p, edge, PathOp.UNION)
    def close(p, r=13):
        # Fill hairline slits (between two serifs, say): a cutter would tear them.
        fat = thicken(p, r * 2); edge = Path(fat); edge.stroke(r * 2, LineCap.BUTT_CAP, LineJoin.MITER_JOIN, 3)
        return op(p, op(fat, edge, PathOp.DIFFERENCE), PathOp.UNION)
    def parts(p):
        # Accents standing clear of the letter are thickened less, so they don't fill in.
        body, marks = Path(), Path()
        for c in p.contours:
            c.draw((marks if c.bounds[1] > 755 or c.bounds[3] < -5 else body).getPen())
        body = op(thicken(body, THICK), poly(rect(-3000, -46 if p.bounds[1] > -5 or marks.bounds[1] < 0 else -400, 5000, 796 if p.bounds[3] < 755 or marks.bounds[3] > 755 else 1400)), PathOp.INTERSECTION)
        up = Path(); marks.draw(TransformPen(up.getPen(), Transform(1, 0, 0, 1, 0, 26 if marks.bounds[1] > 700 else -26)))
        return op(body, thicken(up, 44), PathOp.UNION) if len(list(marks.contours)) else body
    def viet(ch):
        # Everything after the plain letter in Chakra Petch's version, moved onto ours.
        marks, horn = Path(), unicodedata.normalize('NFD', ch)
        base = horn[0]
        def walk(name, dx=0, dy=0):
            g = cg[name]
            if g.isComposite():
                for k in g.components: walk(k.glyphName, dx + k.x, dy + k.y)
            elif name in ('Ohorn', 'Uhorn') or name == cm[ord(base)]:
                if name != cm[ord(base)]:
                    extra = op(shape(cs, name), thicken(shape(cs, cm[ord(base)]), 6), PathOp.DIFFERENCE)
                    extra.draw(TransformPen(marks.getPen(), Transform(1, 0, 0, 1, OX, 0)))
            else: shape(cs, name).draw(TransformPen(marks.getPen(), Transform(1, 0, 0, 1, dx, dy)))
        b, c = shape(gs, gm[ord(base)]).bounds, shape(cs, cm[ord(base)]).bounds
        OX = ((b[2] + THICK / 2) - c[2]) - ((b[0] + b[2]) / 2 - (c[0] + c[2]) / 2) - 18
        name = cm[ord(ch)]
        if name in ('Ohorn', 'Uhorn') or not cg[name].isComposite():
            extra = op(shape(cs, name), thicken(shape(cs, cm[ord(base)]), 6), PathOp.DIFFERENCE)
            extra.draw(TransformPen(marks.getPen(), Transform(1, 0, 0, 1, OX, 0)))
        else: walk(name)
        moved = Path()
        for k in marks.contours:
            low = k.bounds[3] < 60
            k.draw(TransformPen(moved.getPen(), Transform(1, 0, 0, 1, (b[0] + b[2]) / 2 - (c[0] + c[2]) / 2, -40 if low else 96)))
        return op(parts(shape(gs, gm[ord(base)])), moved, PathOp.UNION), gs[gm[ord(base)]].width + (60 if '\u031b' in horn else 0)
    glyphs = {}
    def add(ch, p, advance, dx=0, dy=0):
        p.simplify(fix_winding=True)
        if ch != ' ':
            crumbs = [c for c in p.contours if abs(c.area) > 60]
            clean = Path(); [c.draw(clean.getPen()) for c in crumbs]; p = clean
        pen = SVGPathPen(None, ntos=lambda v: str(round(v)))
        p.draw(TransformPen(pen, Transform(1, 0, 0, -1, dx, dy)))
        b = p.bounds if ch != ' ' else (0, 0, 0, 0)
        glyphs[ch] = [round(advance), round(b[0] + dx), round(b[2] + dx), pen.getCommands()]
    for ch in CHARS:
        if ch.isdigit(): continue
        if ch == ' ': add(ch, Path(), 300); continue
        p, w = (parts(shape(gs, gm[ord(ch)])), gs[gm[ord(ch)]].width) if ord(ch) in gm else viet(ch)
        add(ch, close(p), w + THICK * 0.55, THICK * 0.275, -46)  # up onto the baseline
    for ch, (w, p) in varsity_digits().items(): add(ch, p, w + 56, 28)
    return {'upem': 1000, 'cap': CAP, 'fig': CAP, 'glyphs': glyphs, 'kern': kerning(src / 'Graduate-Regular.ttf')}

def kerning(file):
    shaper = hb.Font(hb.Face(hb.Blob.from_file_path(str(file))))
    def width(s, kern):
        b = hb.Buffer(); b.add_str(s); b.guess_segment_properties()
        hb.shape(shaper, b, {'kern': kern, 'liga': False, 'calt': False})
        return sum(p.x_advance for p in b.glyph_positions)
    letters = AZ + "-'."
    return {a + b: k for a in letters for b in letters if (k := width(a + b, True) - width(a + b, False))}

def save(key, data):
    (out / f'{key}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(key, len(data['glyphs']), len(data['kern']), data['cap'], data['fig'], (out / f'{key}.json').stat().st_size)

src, out = pathlib.Path(sys.argv[1]), pathlib.Path(__file__).parent.parent / 'lib' / 'jersey-fonts'
out.mkdir(exist_ok=True)
for key, file in FONTS.items():
    font = TTFont(src / file)
    cmap = font.getBestCmap()
    missing = [c for c in CHARS if ord(c) not in cmap]
    if missing: sys.exit(f"{file} lacks {''.join(missing)}")
    upem = font['head'].unitsPerEm
    removeOverlaps(font, glyphNames=[cmap[ord(c)] for c in CHARS])
    gs = font.getGlyphSet()
    glyphs = {}
    def bounds(c):
        p = BoundsPen(gs); gs[cmap[ord(c)]].draw(p); return p.bounds
    for c in CHARS:
        pen = SVGPathPen(gs, ntos=lambda v: str(round(v)))
        gs[cmap[ord(c)]].draw(TransformPen(pen, Transform(1, 0, 0, -1, 0, 0)))
        b = bounds(c)
        glyphs[c] = [gs[cmap[ord(c)]].width, round(b[0]) if b else 0, round(b[2]) if b else 0, pen.getCommands()]
    save(key, {'upem': upem, 'cap': round(bounds('H')[3]), 'fig': round(bounds('7')[3]), 'glyphs': glyphs, 'kern': kerning(src / file)})
save('varsity', varsity(src))
