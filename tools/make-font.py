"""Draws the status bar loader as a font: VS Code only allows text and font icons there.
bar-00 to bar-40 are fill steps; run-00 to run-23 are one pass of a sliding piece.
Run: python3 tools/make-font.py (needs fonttools)"""
import math, os
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

W, H, MID, LINE, GAP = 5600, 520, 350, 70, 130
K = 0.5522847

def pill(pen, x0, x1, h, back=False):
    r = min(h, x1 - x0) / 2
    y0, y1 = MID - h / 2, MID + h / 2
    r = min(r, h / 2)
    steps = 10
    pts = []
    for cx, cy, a0 in ((x1 - r, y1 - r, 90), (x1 - r, y0 + r, 0), (x0 + r, y0 + r, -90), (x0 + r, y1 - r, -180)):
        pts += [(cx + r * math.cos(math.radians(a0 - 90 * i / steps)), cy + r * math.sin(math.radians(a0 - 90 * i / steps))) for i in range(steps + 1)]
    if back:
        pts.reverse()
    pen.moveTo(tuple(map(round, pts[0])))
    for p in pts[1:]:
        pen.lineTo(tuple(map(round, p)))
    pen.closePath()

def glyph(a, b):
    pen = TTGlyphPen(None)
    pill(pen, 100, W - 100, H)
    pill(pen, 100 + LINE, W - 100 - LINE, H - 2 * LINE, back=True)
    if b - a > 40:
        pill(pen, a, b, H - 2 * GAP)
    return pen.glyph()

lo, hi = 100 + GAP, W - 100 - GAP
glyphs = {".notdef": TTGlyphPen(None).glyph()}
cmap = {}
def add(name, code, a, b):
    glyphs[name] = glyph(a, b); cmap[code] = name
for i in range(41):
    add(f"bar{i:02}", 0xE000 + i, lo, lo + (hi - lo) * i / 40)
piece = (hi - lo) * 0.3
for i in range(24):
    x = lo - piece + (hi - lo + piece) * (i + 0.5) / 24
    add(f"run{i:02}", 0xE100 + i, max(lo, x), min(hi, x + piece))
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder(list(glyphs)); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics({g: (W, 0) for g in glyphs})
fb.setupHorizontalHeader(ascent=850, descent=-150); fb.setupOS2(sTypoAscender=850, sTypoDescender=-150, usWinAscent=850, usWinDescent=150)
fb.setupNameTable({"familyName": "Claude Chats Loader", "styleName": "Regular"}); fb.setupPost()
fb.font.flavor = "woff"
fb.save(os.path.join(os.path.dirname(__file__), "../media/loader.woff"))
