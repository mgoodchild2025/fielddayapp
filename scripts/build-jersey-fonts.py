"""
Turns the jersey fonts into letter SHAPES (lib/jersey-fonts/*.json), so the
preview, the 3D shirt and the print shop's file all draw the same outlines and
nobody needs a font installed. Run only when the font list changes:

    python3 -m venv /tmp/jf && /tmp/jf/bin/pip install fonttools skia-pathops uharfbuzz
    /tmp/jf/bin/python scripts/build-jersey-fonts.py <folder with the .ttf files>

The .ttf files come from github.com/google/fonts (all SIL Open Font License).
Overlapping pieces are merged: a vinyl cutter would cut every line.
Each file: { upem, cap, fig, glyphs: { char: [advance, xMin, xMax, path] }, kern: { "AV": n } }, y down, baseline 0.
"""
import json, sys, pathlib
import uharfbuzz as hb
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

src, out = pathlib.Path(sys.argv[1]), pathlib.Path(__file__).parent.parent / 'lib' / 'jersey-fonts'
out.mkdir(exist_ok=True)
for key, file in FONTS.items():
    font = TTFont(src / file)
    cmap = font.getBestCmap()
    missing = [c for c in CHARS if ord(c) not in cmap]
    if missing: sys.exit(f"{file} lacks {''.join(missing)}")
    upem = font['head'].unitsPerEm
    # Shaped before the overlap pass, which leaves metrics and kerning alone.
    shaper = hb.Font(hb.Face(hb.Blob.from_file_path(str(src / file))))
    def width(s, kern):
        b = hb.Buffer(); b.add_str(s); b.guess_segment_properties()
        hb.shape(shaper, b, {'kern': kern, 'liga': False, 'calt': False})
        return sum(p.x_advance for p in b.glyph_positions)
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
    letters = AZ + "-'."
    kern = {}
    for a in letters:
        for b in letters:
            k = width(a + b, True) - width(a + b, False)
            if k: kern[a + b] = k
    data = {'upem': upem, 'cap': round(bounds('H')[3]), 'fig': round(bounds('7')[3]), 'glyphs': glyphs, 'kern': kern}
    (out / f'{key}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(key, len(glyphs), len(kern), data['cap'], data['fig'], (out / f'{key}.json').stat().st_size)
