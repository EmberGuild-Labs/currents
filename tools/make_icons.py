#!/usr/bin/env python3
"""Generate pixel-art app icon candidates.

Each icon is authored on a small pixel grid (32-48 px) and scaled up with
nearest-neighbour so the pixels stay crisp, then masked to a macOS squircle.

Usage:  python3 tools/make_icons.py [outdir]
"""

import math
import os
import sys
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(
    os.path.dirname(__file__), '..', 'build', 'icons')
SIZE = 1024
SS = 4  # supersample factor for the corner mask


# --------------------------------------------------------------- pixel canvas
class Px:
    def __init__(self, n, bg=(0, 0, 0, 0)):
        self.n = n
        self.img = Image.new('RGBA', (n, n), bg)
        self.d = ImageDraw.Draw(self.img)

    def px(self, x, y, c):
        if 0 <= x < self.n and 0 <= y < self.n:
            self.d.point((x, y), c)

    def rect(self, x, y, w, h, c):
        if w <= 0 or h <= 0:
            return
        self.d.rectangle([x, y, x + w - 1, y + h - 1], fill=c)

    def frame(self, x, y, w, h, c):
        self.d.rectangle([x, y, x + w - 1, y + h - 1], outline=c)

    def hline(self, x, y, w, c):
        self.rect(x, y, w, 1, c)

    def vline(self, x, y, h, c):
        self.rect(x, y, 1, h, c)

    def disc(self, cx, cy, r, c):
        """Filled pixel circle (Bresenham-ish, symmetric)."""
        for y in range(int(cy - r) - 1, int(cy + r) + 2):
            for x in range(int(cx - r) - 1, int(cx + r) + 2):
                if (x - cx) ** 2 + (y - cy) ** 2 <= r * r + 0.2:
                    self.px(x, y, c)

    def line(self, x0, y0, x1, y1, c):
        n = max(abs(x1 - x0), abs(y1 - y0))
        for k in range(n + 1):
            self.px(x0 + round((x1 - x0) * k / n),
                    y0 + round((y1 - y0) * k / n), c)

    def polyline(self, pts, c):
        for i in range(len(pts) - 1):
            self.line(*pts[i], *pts[i + 1], c)

    def glow(self, cx, cy, r0, r1, c, strength=0.55, levels=3):
        """Chunky quantised radial glow — reads as light, still pixel art."""
        for y in range(self.n):
            for x in range(self.n):
                d = math.hypot(x - cx, y - cy)
                if r0 < d < r1:
                    t = 1 - (d - r0) / (r1 - r0)
                    a = (int(t * levels) / levels) * strength
                    if a > 0.02:
                        self.px(x, y, blend(self.img.getpixel((x, y)), c, a))

    def ring(self, cx, cy, r, c, thick=1.0):
        for y in range(int(cy - r) - 2, int(cy + r) + 3):
            for x in range(int(cx - r) - 2, int(cx + r) + 3):
                d = math.hypot(x - cx, y - cy)
                if r - thick <= d <= r + 0.25:
                    self.px(x, y, c)

    def vgrad(self, top, bot):
        """Banded vertical gradient — keeps the stepped, pixel-art feel."""
        for y in range(self.n):
            t = y / max(1, self.n - 1)
            c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,)
            self.hline(0, y, self.n, c)

    def vignette(self, cx, cy, r, c, alpha=40):
        for y in range(self.n):
            for x in range(self.n):
                d = math.hypot(x - cx, y - cy)
                if d < r:
                    a = int(alpha * (1 - d / r))
                    if a > 0:
                        base = self.img.getpixel((x, y))
                        self.px(x, y, blend(base, c, a / 255))


def blend(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3)) + (255,)


# ------------------------------------------------------------------- palettes
NAVY = (21, 27, 46)
NAVY_D = (12, 15, 26)
INK = (11, 16, 32)
SILVER = (184, 194, 212)
SILVER_D = (120, 132, 154)
AMBER = (255, 182, 72)
AMBER_L = (255, 226, 160)
RED = (255, 59, 48)
RED_L = (255, 150, 130)
GOLD = (224, 182, 74)


# ============================================================= 1. RESISTOR ===
def icon_resistor():
    p = Px(32)
    p.vgrad((28, 36, 62), (13, 17, 30))
    p.vignette(16, 13, 20, (90, 120, 200), 46)

    # leads
    for y in (15, 16):
        p.hline(0, y, 9, SILVER_D)
        p.hline(23, y, 9, SILVER_D)
    p.hline(0, 15, 9, SILVER)
    p.hline(23, 15, 9, SILVER)

    # body with rounded ends, on a dark outline for contrast
    body, body_hi, body_lo = (214, 189, 143), (243, 227, 194), (150, 125, 86)
    outline = (46, 36, 26)
    p.rect(8, 11, 16, 10, outline)
    p.rect(7, 12, 1, 8, outline)
    p.rect(24, 12, 1, 8, outline)
    p.rect(9, 12, 14, 8, body)
    p.rect(8, 13, 1, 6, body)
    p.rect(23, 13, 1, 6, body)
    p.hline(9, 12, 14, body_hi)
    p.hline(9, 19, 14, body_lo)

    # colour bands: yellow-violet-red · gold = 4.7 kΩ ±5 %
    for x, c in ((11, (255, 210, 31)), (14, (139, 92, 214)), (17, (208, 52, 44))):
        p.rect(x, 12, 2, 8, c)
        p.hline(x, 12, 2, blend(c + (255,), (255, 255, 255), .4)[:3])
    # tolerance band sits apart, with a dark gutter so it reads off the body
    p.vline(20, 12, 8, (176, 152, 110))
    p.rect(21, 12, 2, 8, (222, 176, 52))
    p.hline(21, 12, 2, (255, 226, 140))

    # a couple of drifting current sparks on the leads
    for x in (3, 27):
        p.px(x, 15, AMBER_L)
    return p


# ================================================================== 2. LED ===
def icon_led():
    p = Px(32)
    p.vgrad((18, 24, 42), (9, 12, 22))

    # chunky quantised halo
    p.glow(15.5, 12, 5.5, 15.5, RED_L, strength=0.5, levels=3)

    # emission rays
    for dx, dy in ((-1, -1), (1, -1), (-1, 1), (1, 1), (0, -1), (0, 1), (-1, 0), (1, 0)):
        for k in (9, 10, 11):
            p.px(int(15.5 + dx * k), int(13 + dy * k), AMBER_L)

    # dome
    p.disc(15.5, 12, 6.2, (196, 30, 26))
    p.disc(15.5, 12, 5.4, RED)
    p.disc(14, 10, 2.2, (255, 130, 110))
    p.disc(13.5, 9.5, 1.1, (255, 225, 215))

    # flange + flat
    p.rect(9, 17, 14, 2, (176, 26, 22))
    p.rect(10, 19, 12, 2, (150, 22, 18))
    p.rect(21, 17, 2, 2, (120, 18, 15))   # cathode flat

    # legs (anode longer)
    p.rect(12, 21, 2, 9, SILVER)
    p.rect(18, 21, 2, 7, SILVER_D)
    return p


# =========================================================== 3. BREADBOARD ===
def icon_breadboard():
    p = Px(48)
    p.vgrad((22, 28, 46), (11, 14, 26))

    board, board_d, board_hi = (226, 221, 205), (188, 182, 163), (243, 240, 230)
    p.rect(4, 7, 40, 34, board)
    p.hline(4, 7, 40, board_hi)
    p.hline(4, 40, 40, board_d)
    p.vline(43, 8, 32, board_d)

    # power rails
    for y, c in ((9, (208, 70, 62)), (38, (62, 96, 198))):
        p.hline(6, y, 36, c)

    # centre channel
    p.rect(4, 22, 40, 4, (196, 190, 172))
    p.hline(4, 22, 40, (170, 164, 146))

    # holes
    hole = (72, 70, 62)
    for row in (12, 15, 18, 28, 31, 34):
        for x in range(7, 42, 3):
            p.px(x, row, hole)
            p.px(x, row + 1, (150, 146, 132))

    # a resistor bridging the channel
    p.rect(13, 17, 2, 14, (150, 158, 176))
    p.rect(12, 20, 4, 8, (214, 189, 143))
    p.hline(12, 20, 4, (240, 222, 186))
    p.hline(12, 22, 4, (255, 210, 31))
    p.hline(12, 24, 4, (139, 92, 214))
    p.hline(12, 26, 4, (208, 52, 44))

    # an LED, lit
    for r, a in ((6, 40), (4, 90)):
        for y in range(48):
            for x in range(48):
                if abs(math.hypot(x - 31, y - 24) - r) < .6:
                    p.px(x, y, blend(p.img.getpixel((x, y)), (120, 255, 170), a / 255))
    p.rect(30, 17, 2, 6, SILVER_D)
    p.rect(30, 26, 2, 6, SILVER_D)
    p.disc(31, 24, 3.2, (36, 190, 100))
    p.disc(30.5, 23, 1.4, (170, 255, 200))

    # jumper wires
    for x in range(18, 27):
        p.px(x, 12, (208, 70, 62))
    p.vline(18, 10, 3, (208, 70, 62))
    p.vline(26, 12, 4, (208, 70, 62))
    for x in range(20, 29):
        p.px(x, 35, (240, 200, 60))
    p.vline(20, 32, 4, (240, 200, 60))
    p.vline(28, 35, 4, (240, 200, 60))
    return p


# ================================================================= 4. LOOP ===
def icon_loop():
    """A glowing schematic loop: battery, resistor, node."""
    p = Px(32)
    p.vgrad((16, 22, 40), (8, 11, 20))
    p.vignette(16, 16, 18, (70, 100, 190), 40)

    glow, wire = (150, 96, 30), AMBER

    def trace(pts, c):
        for (x, y) in pts:
            p.px(x, y, c)

    # loop path, leaving gaps for the two symbols
    seg = []
    seg += [(x, 6) for x in range(6, 10)]          # top-left
    seg += [(x, 6) for x in range(22, 26)]         # top-right
    seg += [(25, y) for y in range(6, 26)]         # right
    seg += [(x, 25) for x in range(6, 26)]         # bottom
    seg += [(6, y) for y in range(6, 13)]          # left upper
    seg += [(6, y) for y in range(19, 26)]         # left lower

    for (x, y) in seg:                              # soft glow underneath
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                p.px(x + dx, y + dy, glow)
    trace(seg, wire)

    # resistor zig-zag across the top gap
    zig = [(9, 6), (11, 3), (14, 9), (17, 3), (20, 9), (22, 6)]
    for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        p.polyline([(x + dx, y + dy) for (x, y) in zig], glow)
    p.polyline(zig, wire)

    # battery cell on the left gap: long plate over short plate
    p.rect(3, 14, 8, 1, wire)
    p.rect(5, 17, 4, 1, wire)
    p.px(3, 13, glow); p.px(10, 13, glow)

    # junction node + a travelling charge
    p.disc(25, 6, 1.4, AMBER_L)
    p.disc(25, 25, 1.4, AMBER_L)
    for x in (14, 21):
        p.px(x, 25, AMBER_L)
    return p


# ================================================================ 5. SCOPE ===
def icon_scope():
    p = Px(40)
    p.vgrad((30, 36, 50), (14, 17, 26))

    # bezel
    p.rect(3, 4, 34, 32, (48, 55, 72))
    p.hline(3, 4, 34, (72, 82, 104))
    p.hline(3, 35, 34, (26, 31, 44))

    # screen
    p.rect(6, 7, 28, 20, (7, 20, 13))
    p.frame(6, 7, 28, 20, (18, 44, 30))

    # graticule
    for x in range(6, 34, 6):
        for y in range(8, 27, 2):
            p.px(x, y, (22, 56, 38))
    for y in range(9, 27, 5):
        for x in range(7, 34, 2):
            p.px(x, y, (22, 56, 38))

    # waveform: a damped sine, drawn with a phosphor halo
    prev = None
    pts = []
    for x in range(7, 33):
        t = (x - 7) / 25
        y = 17 - math.sin(t * math.pi * 2.4) * 7 * math.exp(-t * 0.55)
        pts.append((x, int(round(y))))
    for i, (x, y) in enumerate(pts):
        if prev is not None:
            y0 = prev
            step = 1 if y > y0 else -1
            for yy in range(y0, y + step, step):
                p.px(x, yy, (72, 240, 140))
                p.px(x, yy + 1, (24, 110, 66))
        p.px(x, y, (150, 255, 190))
        prev = y

    # knobs (solid, with a pointer) + power LED
    for cx, (ix, iy) in ((11, (0, -2)), (19, (2, -1))):
        p.disc(cx, 31, 2.7, (30, 35, 47))
        p.disc(cx, 31, 2.2, (98, 108, 130))
        p.disc(cx, 31, 1.4, (74, 82, 101))
        p.px(cx + ix, 31 + iy, (214, 224, 244))
    p.glow(30, 31, 1.5, 4.5, (255, 180, 90), strength=0.35, levels=2)
    p.disc(30, 31, 1.7, (255, 150, 60))
    p.px(30, 31, (255, 232, 180))
    return p


# ================================================================== 6. PCB ===
def icon_pcb():
    p = Px(48)
    p.vgrad((16, 74, 52), (9, 48, 34))
    # solder-mask speckle
    for y in range(48):
        for x in range(48):
            if (x * 7 + y * 13) % 23 == 0:
                p.px(x, y, blend(p.img.getpixel((x, y)), (255, 255, 255), .05))

    trace_c, trace_hi = GOLD, (255, 224, 150)

    def run(pts, c=trace_c, w=2):
        """Route an orthogonal/45° polyline in pixel steps."""
        for i in range(len(pts) - 1):
            x0, y0 = pts[i]
            x1, y1 = pts[i + 1]
            n = max(abs(x1 - x0), abs(y1 - y0))
            for k in range(n + 1):
                x = x0 + round((x1 - x0) * k / n)
                y = y0 + round((y1 - y0) * k / n)
                for dx in range(w):
                    for dy in range(w):
                        p.px(x + dx, y + dy, c)

    def pad(cx, cy, r=3.2):
        p.disc(cx, cy, r, trace_c)
        p.disc(cx, cy, r - 1.6, (12, 40, 30))
        p.disc(cx, cy, r, trace_c) if False else None
        p.ring(cx, cy, r, trace_hi, 1.0)

    run([(6, 10), (16, 10), (22, 16), (22, 30), (30, 38), (41, 38)])
    run([(6, 24), (12, 24), (18, 30), (30, 30), (36, 24), (41, 24)])
    run([(10, 41), (10, 34), (16, 28), (16, 20), (22, 14), (41, 14)])
    run([(30, 6), (30, 12), (36, 18), (36, 22)], w=2)

    for (cx, cy) in ((6, 10), (41, 38), (6, 24), (41, 24), (10, 41), (41, 14), (30, 6)):
        pad(cx, cy)

    # a couple of SMD pads and vias
    for (x, y) in ((24, 20), (24, 24)):
        p.rect(x, y, 5, 3, trace_c)
        p.hline(x, y, 5, trace_hi)
    p.rect(23, 19, 1, 9, (30, 34, 42))
    p.rect(29, 19, 1, 9, (30, 34, 42))
    for (cx, cy) in ((34, 34), (14, 16)):
        p.disc(cx, cy, 2.0, trace_c)
        p.disc(cx, cy, 0.9, (10, 32, 24))
    return p


# ------------------------------------------------- 3b. BREADBOARD (small) ===
def icon_breadboard_small():
    """16x16 variant for Dock/Finder sizes.

    The full-detail board dissolves into grey below ~128 px: the hole grid
    aliases and nothing survives. This drops the holes, goes full-bleed, and
    keeps only what carries the identity — cream board, red/blue power rails,
    the centre channel, a banded resistor bridging it, and a lit LED.
    """
    p = Px(16)
    board, board_hi, board_lo = (226, 221, 205), (243, 240, 230), (188, 182, 163)
    p.rect(0, 0, 16, 16, board)
    p.hline(0, 0, 16, board_hi)
    p.hline(0, 15, 16, board_lo)

    p.hline(1, 2, 14, (208, 70, 62))          # + rail
    p.hline(1, 13, 14, (62, 96, 198))         # − rail

    p.rect(0, 7, 16, 2, (196, 190, 172))      # centre channel
    p.hline(0, 7, 16, (170, 164, 146))

    # resistor bridging the channel, outlined so it reads off the cream board
    p.rect(3, 3, 3, 1, (150, 158, 176))
    p.rect(3, 12, 3, 1, (150, 158, 176))
    p.rect(6, 5, 1, 8, (198, 192, 174))          # drop shadow on the board
    p.rect(3, 4, 3, 8, (206, 176, 122))
    p.hline(3, 4, 3, (238, 218, 178))
    p.hline(3, 5, 3, (255, 210, 31))
    p.hline(3, 8, 3, (139, 92, 214))
    p.hline(3, 10, 3, (208, 52, 44))

    # lit LED, legs meeting the dome
    p.glow(11, 7, 2.0, 5.0, (140, 255, 180), strength=0.5, levels=2)
    p.rect(10, 9, 1, 3, (150, 158, 176))
    p.rect(12, 9, 1, 3, (150, 158, 176))
    p.disc(11, 7, 2.4, (28, 160, 86))
    p.disc(11, 7, 1.6, (46, 205, 110))
    p.px(10, 6, (190, 255, 215))
    return p


SMALL_VARIANTS = {'03-breadboard': icon_breadboard_small}

ICONS = [
    ('01-resistor', 'Resistor', icon_resistor),
    ('02-led', 'Lit LED', icon_led),
    ('03-breadboard', 'Breadboard', icon_breadboard),
    ('04-loop', 'Closed Loop', icon_loop),
    ('05-scope', 'Oscilloscope', icon_scope),
    ('06-pcb', 'PCB Traces', icon_pcb),
]


# ------------------------------------------------------------------- output
def squircle_mask(size, radius_ratio=0.225):
    m = Image.new('L', (size * SS, size * SS), 0)
    d = ImageDraw.Draw(m)
    r = int(size * SS * radius_ratio)
    d.rounded_rectangle([0, 0, size * SS - 1, size * SS - 1], radius=r, fill=255)
    return m.resize((size, size), Image.LANCZOS)


def build_iconset(key, dest):
    """Write a full .iconset directory, using the small-size artwork where the
    detailed art would alias into mush."""
    entry = next((e for e in ICONS if e[0] == key), None)
    if entry is None:
        raise SystemExit(f'unknown icon {key!r}; choose from '
                         + ', '.join(e[0] for e in ICONS))
    art = entry[2]().img
    big = art.resize((SIZE, SIZE), Image.NEAREST)
    big.putalpha(squircle_mask(SIZE))

    small_fn = SMALL_VARIANTS.get(key)
    small = small_fn().img if small_fn else None

    def render(px):
        # below 128 px use the simplified art, scaled by an integer factor so
        # it stays perfectly crisp
        if small is not None and px < 128:
            f = max(1, px // small.width)
            img = small.resize((small.width * f, small.width * f), Image.NEAREST)
            if img.width != px:
                img = img.resize((px, px), Image.LANCZOS)
            img = img.convert('RGBA')
            img.putalpha(squircle_mask(px))
            return img
        return big.resize((px, px), Image.LANCZOS)

    os.makedirs(dest, exist_ok=True)
    for name, px in [('icon_16x16', 16), ('icon_16x16@2x', 32),
                     ('icon_32x32', 32), ('icon_32x32@2x', 64),
                     ('icon_128x128', 128), ('icon_128x128@2x', 256),
                     ('icon_256x256', 256), ('icon_256x256@2x', 512),
                     ('icon_512x512', 512), ('icon_512x512@2x', 1024)]:
        render(px).save(os.path.join(dest, name + '.png'))
    print(f'wrote iconset for {key} -> {dest}'
          + (' (with small-size variant)' if small is not None else ''))


def main():
    if len(sys.argv) > 2 and sys.argv[1] == '--iconset':
        build_iconset(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else 'build/icon.iconset')
        return

    os.makedirs(OUT, exist_ok=True)
    mask = squircle_mask(SIZE)
    sheets = []

    for key, label, fn in ICONS:
        art = fn().img
        big = art.resize((SIZE, SIZE), Image.NEAREST)
        big.putalpha(mask)
        path = os.path.join(OUT, key + '.png')
        big.save(path)
        sheets.append((label, big))
        # a small preview for the contact sheet / artifact
        big.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, key + '-256.png'))
        print('wrote', path)

    # contact sheet: 3 x 2, labelled
    cw, pad_x, top, lab = 300, 34, 34, 44
    W = pad_x + 3 * (cw + pad_x)
    H = top + 2 * (cw + lab + top)
    sheet = Image.new('RGB', (W, H), (14, 16, 24))
    d = ImageDraw.Draw(sheet)
    for i, (label, img) in enumerate(sheets):
        cx = pad_x + (i % 3) * (cw + pad_x)
        cy = top + (i // 3) * (cw + lab + top)
        thumb = img.resize((cw, cw), Image.LANCZOS)
        sheet.paste(thumb, (cx, cy), thumb)
        d.text((cx + 4, cy + cw + 14), f'{i + 1}. {label}', fill=(190, 200, 220))
    sheet.save(os.path.join(OUT, 'contact-sheet.png'))
    print('wrote contact sheet')


if __name__ == '__main__':
    main()
