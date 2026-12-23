# Draws the Ledger Nano S Plus / X blind-signing steps of the migration page: the device lying flat, its real 128x64
# emulator screen (screens/) upscaled pixel by pixel, and an accent-green ring on the button(s) to press.
# Run: python3 wibx-v2/tools/ledger-art/generate.py  (writes docs/guia-migracao/img/ledger-nano/blind-*.png)
import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / 'docs' / 'guia-migracao' / 'img' / 'ledger-nano'
STEPS = [  # output, input screen, mark
    ('blind-1-open', '01-home.png', 'right'),
    ('blind-2-settings', '10-settings.png', 'both'),
    ('blind-3-off', '11-settings-blind-off.png', 'both'),
    ('blind-4-on', '12-settings-blind-on.png', 'done'),
    ('blind-5-forgot', '09-claim-blind-off.png', 'none'),
]

W, H = 1000, 360  # design units; drawn at 4x, saved at 2x
SS, FINAL = 4, 2
ACCENT, INK = (0, 255, 112, 255), (4, 20, 11, 255)  # site --accent / --on-accent
OLED = {(0, 0, 0): (0, 0, 0), (221, 221, 221): (245, 245, 245)}
SCREEN = (196, 84, 6)  # top-left of the screen pixels, in design units, and the upscale factor
LEFT, RIGHT = ((105, 180), 42), ((738, 180), 52)  # button centre, radius
BODY, COVER = (30, 60, 700, 300), (608, 50, 985, 310)


def u(*v):
    return [round(x * SS) for x in v]


def mask(draw_fn):
    m = Image.new('L', (W * SS, H * SS), 0)
    draw_fn(ImageDraw.Draw(m))
    return m


def vgrad(top, bottom, y0, y1):
    """Full-canvas RGBA image, vertical gradient from y0 to y1 (design units)."""
    g = Image.new('RGBA', (1, H * SS))
    a, b = y0 * SS, y1 * SS
    for y in range(H * SS):
        t = min(1, max(0, (y - a) / (b - a)))
        g.putpixel((0, y), tuple(round(p + (q - p) * t) for p, q in zip(top, bottom)) + (255,))
    return g.resize((W * SS, H * SS))


def fill(img, m, colour_or_img):
    layer = colour_or_img if isinstance(colour_or_img, Image.Image) else Image.new('RGBA', img.size, colour_or_img)
    img.paste(layer, (0, 0), m)


def rim(m, width):
    return ImageChops.subtract(m, m.filter(ImageFilter.MinFilter(round(width * SS) * 2 + 1)))


def disc(d, centre, r, **kw):
    (cx, cy) = centre
    d.ellipse(u(cx - r, cy - r, cx + r, cy + r), **kw)


def shadow(img, m, dx, dy, blur, alpha):
    s = Image.new('RGBA', img.size, (0, 0, 0, 0))
    s.putalpha(m.point(lambda v: v * alpha // 255))
    s = ImageChops.offset(s, dx * SS, dy * SS).filter(ImageFilter.GaussianBlur(blur * SS))
    img.alpha_composite(s)


def device():
    img = Image.new('RGBA', (W * SS, H * SS), (0, 0, 0, 0))
    body = mask(lambda d: d.rounded_rectangle(u(*BODY), radius=36 * SS, fill=255))
    cover = mask(lambda d: (d.ellipse(u(COVER[0], COVER[1], COVER[0] + 260, COVER[3]), fill=255),
                            d.rounded_rectangle(u(COVER[0] + 130, COVER[1], *COVER[2:]), radius=28 * SS, fill=255, corners=(False, True, True, False))))
    shadow(img, ImageChops.lighter(body, cover), 0, 16, 16, 110)
    shadow(img, ImageChops.lighter(body, cover), 0, 5, 4, 70)

    d = ImageDraw.Draw(img)
    d.rounded_rectangle(u(14, 152, 40, 208), radius=6 * SS, fill=(48, 48, 52, 255))  # USB-C stub
    d.rounded_rectangle(u(18, 170, 26, 190), radius=2 * SS, fill=(20, 20, 22, 255))
    fill(img, body, vgrad((40, 40, 44), (14, 14, 16), BODY[1], BODY[3]))
    fill(img, ImageChops.subtract(body, ImageChops.offset(body, 0, 3 * SS)), (86, 86, 92, 255))  # top edge catch-light
    fill(img, rim(body, 1), (8, 8, 9, 255))

    (cx, cy), r = LEFT  # black left button: dark bevel ring, slightly domed face
    disc(d, (cx, cy + 1), r + 1, fill=(6, 6, 7, 255))
    fill(img, mask(lambda m: disc(m, (cx, cy), r, fill=255)), vgrad((52, 52, 56), (10, 10, 12), cy - r, cy + r))
    fill(img, mask(lambda m: disc(m, (cx, cy + 1.5), r - 4, fill=255)), vgrad((30, 30, 33), (16, 16, 18), cy - r, cy + r))

    d.rounded_rectangle(u(180, 72, 596, 288), radius=12 * SS, fill=(0, 0, 0, 255), outline=(44, 44, 48, 255), width=2 * SS)

    shadow(img, cover, -6, 3, 6, 150)  # the cover sits on the body
    fill(img, cover, vgrad((226, 228, 232), (140, 142, 148), COVER[1], COVER[3]))
    rnd, lines = random.Random(7), Image.new('RGBA', img.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(lines)
    for _ in range(260):  # brushed steel
        y, x0 = rnd.uniform(COVER[1], COVER[3]), rnd.uniform(COVER[0], COVER[2] - 60)
        tone = rnd.choice([(255, 255, 255, rnd.randint(18, 46)), (60, 62, 66, rnd.randint(14, 34))])
        ld.line(u(x0, y, x0 + rnd.uniform(60, 320), y), fill=tone, width=SS)
    img.paste(Image.alpha_composite(img, lines), (0, 0), cover)
    fill(img, ImageChops.subtract(cover, ImageChops.offset(cover, 0, 3 * SS)), (250, 250, 252, 255))
    fill(img, rim(cover, 1.5), (104, 106, 112, 255))
    disc(d, (958, 180), 11, fill=(150, 152, 158, 255), outline=(98, 100, 106, 255), width=2 * SS)  # pivot rivet
    disc(d, (958, 178), 5, fill=(196, 198, 204, 255))

    (cx, cy), r = RIGHT  # steel right button: dark seam, brighter face, soft top highlight
    disc(d, (cx, cy + 1), r + 2, fill=(110, 112, 118, 255))
    fill(img, mask(lambda m: disc(m, (cx, cy), r, fill=255)), vgrad((236, 237, 240), (160, 162, 168), cy - r, cy + r))
    fill(img, mask(lambda m: disc(m, (cx, cy + 2), r - 5, fill=255)), vgrad((206, 208, 212), (184, 186, 191), cy - r, cy + r))
    return img


def ring(d, button):
    (cx, cy), r = button
    disc(d, (cx, cy), r + 20.5, outline=INK, width=13 * SS)
    disc(d, (cx, cy), r + 18.5, outline=ACCENT, width=9 * SS)
    top = BODY[1] if button is LEFT else COVER[1]  # press cue: an arrow pointing down at the button, above the device
    tip = [(cx - 15, top - 32), (cx + 15, top - 32), (cx, top - 9)]
    d.line(u(*sum(tip + tip[:2], ())), fill=INK, width=8 * SS, joint='curve')
    d.polygon(u(*sum(tip, ())), fill=ACCENT)


def badge(d):
    cx, cy, r = 610, 64, 26
    disc(d, (cx, cy), r + 2.5, fill=INK)
    disc(d, (cx, cy), r, fill=ACCENT)
    d.line(u(cx - 12, cy + 1, cx - 3, cy + 10, cx + 13, cy - 9), fill=INK, width=6 * SS, joint='curve')


def draw(screen_file, mark):
    img = device()
    d = ImageDraw.Draw(img)
    if mark in ('right', 'both'):
        ring(d, RIGHT)
    if mark == 'both':
        ring(d, LEFT)
    if mark == 'done':
        badge(d)
    img = img.resize((W * FINAL, H * FINAL), Image.LANCZOS)
    raw = Image.open(HERE / 'screens' / screen_file).convert('RGB')
    raw.putdata([OLED[p] for p in raw.getdata()])
    x, y, k = SCREEN
    img.paste(raw.resize((raw.width * k, raw.height * k), Image.NEAREST).convert('RGBA'), (x * FINAL, y * FINAL))
    return img


def screen_box():
    x, y, k = SCREEN
    return (x * FINAL, y * FINAL, x * FINAL + 128 * k, y * FINAL + 64 * k)


def palette(img):
    """256-colour PNG flattened on white (the page shows it on a white card). Median cut without dithering (Pillow only
    dithers quantize() against a given palette); the drawing is supersampled, so its gradients hold up. The screen goes
    back in as two palette entries set to the exact OLED colours."""
    flat = Image.alpha_composite(Image.new('RGBA', img.size, 'white'), img).convert('RGB')
    q = flat.quantize(256, method=Image.Quantize.MEDIANCUT)
    pal, idx = q.getpalette(), {}
    for c in OLED.values():
        i = min(range(len(pal) // 3), key=lambda i: sum((a - b) ** 2 for a, b in zip(pal[i * 3:i * 3 + 3], c)))
        pal[i * 3:i * 3 + 3], idx[c] = c, i
    assert len(set(idx.values())) == 2
    q.putpalette(pal)
    screen = flat.crop(screen_box())
    q.paste(Image.frombytes('P', screen.size, bytes(idx[c] for c in screen.getdata())), screen_box())
    return q


def screen_colours(path):
    im = Image.open(path).convert('RGB').crop(screen_box())
    return {c for _, c in im.getcolors(1 << 16)}


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for name, screen_file, mark in STEPS:
        path = OUT / f'{name}.png'
        palette(draw(screen_file, mark)).save(path, optimize=True)
        # The real screen pixels stay exactly the two OLED colours: no resampling blur, no palette drift.
        assert screen_colours(path) <= set(OLED.values()), f'{name}: screen pixels changed {screen_colours(path)}'
        print(f'{path.name}: {path.stat().st_size // 1024} KB')
