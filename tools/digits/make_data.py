"""Draws the training pictures for the number reader: written numbers in many fonts, worn like scans and photos.

Usage: make_data.py FONTS_DIR WORDS OUT.npz COUNT SEED [--only a,b | --without a,b]
FONTS_DIR is a node_modules/@fontsource folder. WORDS is a list of Arabic words, one a line.
"""
import io
import pathlib
import random
import sys

import cv2
import numpy as np
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / 'worker'))
from numerals import CHARS, HEIGHT, OTHER, normal  # noqa: E402

EAST, WEST = '٠١٢٣٤٥٦٧٨٩', '0123456789'
LATIN = 'Total Date Invoice Item VAT Phone INV PS IBAN A4 Logo V VI l I o O Q8 No. x Price USD JOD ILS RC-1 Ref: Tel: h d b'.split()
LOOKALIKE = 'ا ه و ر ع غ ى لا ل د ة . : - / | ، ( )'.split()


def latin(r):
    """Any letters will do: the reader only has to learn that these are not numbers."""
    if r.random() < .3:
        return r.choice(LATIN)
    s = ''.join(r.choice('bcdfghjklmnpqrstvwxyz') + r.choice('aeiouy') + r.choice(['', '', 'n', 'r', 't', 'l', 's']) for _ in range(r.randint(1, 4)))
    s = s[:r.randint(1, len(s))]
    return r.choice([s, s, s.title(), s.upper(), s + r.choice('.,:')])


def load(folder, only, without):
    fonts = []
    for pkg in sorted(pathlib.Path(folder).iterdir()):
        if (only and pkg.name not in only) or pkg.name in without:
            continue
        for w in (300, 400, 600, 700, 900):
            pair = [pkg / f'files/{pkg.name}-{s}-{w}-normal.woff2' for s in ('arabic', 'latin')]
            if not all(p.exists() for p in pair):
                continue
            got = []
            for p in pair:
                f = TTFont(p)
                f.flavor = None
                b = io.BytesIO()
                f.save(b)
                got.append((b.getvalue(), set(f.getBestCmap())))
            fonts.append(got)
    return fonts


def group(s, mark):
    return f'{s[:-3]}{mark}{s[-3:]}' if len(s) > 3 else s


def number(r):
    """A written number as it looks from left to right."""
    d = lambda n: ''.join(r.choice(WEST) for _ in range(n))
    kind = r.random()
    if kind < .45:
        dot, big = r.choice(['٫٬', '٫٬', '٫٬', '.٫', '٫.'])
        whole = d(r.randint(1, 6))
        s = (group(whole, big) if r.random() < .6 else whole) + dot + r.choice(['00', '50', d(2), d(2), d(3)])
    elif kind < .68:
        m = r.choice('///-.')
        s = m.join(r.choice([(d(2), d(2), '20' + d(2)), (d(1), d(1), '20' + d(2)), ('20' + d(2), d(2), d(2)), (d(2), d(2), d(2))]))
    elif kind < .78:
        n = d(r.randint(1, 2)) + (r.choice(['٫', '.']) + d(1) if r.random() < .3 else '')
        s = r.choice(['٪' + n, n + '٪', n + '%', '%' + n])
    elif kind < .85:
        s = d(3) + '-' + d(r.randint(4, 7))
    else:
        s = d(r.choice([1, 1, 1, 2, 2, 3, 4, 7, 10]))
    if r.random() < .06:
        s = '-' + s
    return s


def draw(fonts, text, size, spread):
    """Numbers need no shaping, so each character can come from the font file that holds it."""
    img = Image.new('L', (size * (len(text) + 3), size * 3), 0)
    g, x = ImageDraw.Draw(img), size
    for c in text:
        font = next((f for f, have in fonts if ord(c) in have), None)
        if font is None:
            return None
        g.text((x, size * 2), c, font=font, fill=255, anchor='ls')
        x += font.getlength(c) + spread
    return np.asarray(img)


def word(fonts, text, size):
    font = next((f for f, have in fonts if all(ord(c) in have for c in text)), None)
    if font is None:
        return None
    img = Image.new('L', (int(font.getlength(text)) + size * 2, size * 4), 0)
    ImageDraw.Draw(img).text((size, size * 2.6), text, font=font, fill=255, anchor='ls')
    return np.asarray(img)


def worn(a, r, n, size, ink=60):
    a = a.astype(np.float32)
    h, w = a.shape
    if r.random() < .5:
        m = np.float32([[1, r.uniform(-.08, .08), 0], [r.uniform(-.025, .025), r.uniform(.9, 1.1), 0]])
        a = cv2.warpAffine(a, m, (int(w * 1.1) + 9, int(h * 1.2) + 9))
    if r.random() < .3:
        k = np.ones((2, 2), np.uint8)
        a = cv2.erode(a, k) if r.random() < .5 else cv2.dilate(a, k)
    f = r.uniform(14 / size, 1)  # down to small print scanned at 100 dots per inch; less than that nobody can read
    a = cv2.resize(a, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    if r.random() < .6:
        a = cv2.GaussianBlur(a, (0, 0), r.uniform(.3, 1.1))
    ys, xs = np.where(a > ink)
    if len(xs):
        a = a[max(0, ys.min() - 2):ys.max() + 3, max(0, xs.min() - 2):xs.max() + 3]
    a = a * r.uniform(.6, 1) + n.normal(0, r.uniform(0, 12), a.shape)
    if r.random() < .3:
        ok, b = cv2.imencode('.jpg', np.clip(255 - a, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, r.randint(35, 90)])
        a = 255 - cv2.imdecode(b, 0).astype(np.float32)
    f = r.uniform(1, 3)
    return 255 - np.clip(cv2.resize(a, None, fx=f, fy=f, interpolation=cv2.INTER_CUBIC), 0, 255).astype(np.uint8)


def main(folder, words, out, count, seed, flag='', names=''):
    r, n = random.Random(int(seed)), np.random.default_rng(int(seed))
    names = set(names.split(',')) if names else set()
    fonts = load(folder, names if flag == '--only' else set(), names if flag == '--without' else set())
    words = [w for w in pathlib.Path(words).read_text('utf-8').split() if 1 < len(w) < 12]
    flat, widths, labels = [], [], []
    while len(widths) < int(count):
        size = r.randint(30, 64)
        pair = [(ImageFont.truetype(io.BytesIO(b), size), have) for b, have in r.choice(fonts)]
        kind = r.random()
        if kind < .60:
            text = number(r).translate(str.maketrans(WEST, EAST))
            img, label = draw(pair, text, size, r.uniform(-.02, .12) * size), text.replace('%', '٪')
        elif kind < .72:
            text = number(r).translate(str.maketrans('٫٬٪', '.,%'))
            img, label = draw(pair, text, size, 0), text.replace('%', '٪').replace(',', '٬')
        else:
            text = r.choice(words) if kind < .85 else r.choice(LOOKALIKE) if kind < .89 else latin(r)
            img, label = word(pair, text, size), OTHER
        if img is None:
            continue
        strip = normal(worn(img, r, n, size))
        if strip is None or strip.shape[1] > 400 or strip.shape[1] < 2 * len(label):
            continue
        flat.append(strip.ravel())
        widths.append(strip.shape[1])
        labels.append(''.join(chr(CHARS.index(c) + 1) for c in label))
    np.savez(out, flat=np.concatenate(flat), widths=np.array(widths), labels=np.array(labels), height=HEIGHT)


if __name__ == '__main__':
    main(*sys.argv[1:])
