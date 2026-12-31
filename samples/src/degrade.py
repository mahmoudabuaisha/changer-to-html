"""Turns the clean synthetic invoices into the difficult inputs the tool must handle.

The photo and the scan are simulated: perspective, shadow, blur, noise and JPEG are applied to a
clean page. Real phone photos can be harder.
"""
import pathlib
import re
import subprocess
import sys

import cv2
import numpy as np
import pikepdf
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
IMG, OUT = ROOT / 'samples/images', ROOT / 'samples/files'
rng = np.random.default_rng(7)


def photo(name, out, corners, size=(3024, 4032), quality=88):
    page = cv2.imread(str(IMG / f'{name}.png'))
    h, w = page.shape[:2]
    W, H = size
    desk = cv2.resize(rng.normal(0, 1, (H // 40, W // 6)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
    desk = np.clip(np.array([62, 88, 120], np.float32) + desk[..., None] * 9, 0, 255)
    m = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), np.float32(corners))
    warped = cv2.warpPerspective(page.astype(np.float32), m, size, flags=cv2.INTER_AREA)
    mask = cv2.GaussianBlur(cv2.warpPerspective(np.ones((h, w), np.float32), m, size), (0, 0), 1)[..., None]
    img = desk * (1 - mask) + warped * mask
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    light = .72 + .28 * (xx / W) * (1 - .35 * yy / H)
    edge = 1 / (1 + np.exp((xx * .8 + yy - 2600) / 160))  # the soft shadow of a hand or phone
    light = light * (1 - .33 * edge)
    img = img * light[..., None] * np.array([.90, .97, 1.0], np.float32)  # warm indoor light
    img = cv2.GaussianBlur(img, (0, 0), 1.1) + rng.normal(0, 4, img.shape)
    cv2.imwrite(str(out), np.clip(img, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, quality])


def faint(name, out, angle=1.7):
    page = cv2.imread(str(IMG / f'{name}.png')).astype(np.float32)
    h, w = page.shape[:2]
    page = 236 - (255 - page) * .38
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1)
    page = cv2.warpAffine(page, m, (w, h), borderValue=(236, 236, 236), flags=cv2.INTER_CUBIC)
    page = cv2.GaussianBlur(page, (0, 0), .7) + rng.normal(0, 3.5, page.shape)
    cv2.imwrite(str(out), np.clip(page, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 85])


def creased(name, out, seed, width=1240, quality=72):
    """Folded and curled paper, brightened by a phone app and sent through a chat app, which makes it small."""
    r = np.random.default_rng(seed)
    page = cv2.imread(str(IMG / f'{name}.png')).astype(np.float32)
    h, w = page.shape[:2]
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = x / w, y / h
    k = w / 210
    a = r.uniform(.6, 1, 6) * r.choice([-1, 1], 6)
    dy = k * (2.4 * a[0] * np.sin(np.pi * u) * (.4 + v) + 1.3 * a[1] * np.sin(2 * np.pi * u + a[2]) + 2 * a[3] * (u - .5) * v)
    dx = k * (2.2 * a[4] * np.sin(np.pi * v) * (.5 + u) + 1.2 * a[5] * np.sin(2 * np.pi * v + a[0]))
    page = cv2.remap(page, (x + dx).astype(np.float32), (y + dy).astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    for at, across in ((r.uniform(.25, .4), u), (r.uniform(.45, .6), v)):  # the ink flakes off along a fold
        gone = np.exp(-(((across - at) * (w if across is u else h) / k) / r.uniform(.5, .9)) ** 4)
        gone *= cv2.resize(r.uniform(.35, 1.3, (60, 1) if across is u else (1, 60)).astype(np.float32), (w, h)).clip(0, 1)
        page = page + (255 - page) * gone[..., None] * .92
    cloud = cv2.resize(r.normal(0, 1, (12, 9)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    rough = cv2.resize(r.normal(0, 1, (60, 45)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    shade = np.clip((cloud + .25 * rough - .75) * 45, 0, 38)  # what is left of the shadows after brightening
    page = page - shade[..., None] * np.array([1, 1.05, .95], np.float32)
    page = cv2.GaussianBlur(page, (0, 0), 1.6) + r.normal(0, 2, page.shape)
    small = cv2.resize(np.clip(page, 0, 255), (width, round(width * h / w)), interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(out), small.astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, quality])


creased('boxed-ar', OUT / 'creased-boxed.jpg', 3)
creased('invoice-ar', OUT / 'creased-ar.jpg', 5)
creased('checks-en', OUT / 'creased-en.jpg', 8)
if 'creased' in sys.argv:
    sys.exit()
photo('invoice-ar', OUT / 'photo-ar.jpg', [(420, 520), (2560, 400), (2760, 3560), (240, 3420)])
photo('invoice-en', OUT / 'photo-en.jpg', [(520, 380), (2700, 560), (2520, 3640), (300, 3480)])
photo('contract-ar', OUT / 'photo-contract.jpg', [(380, 460), (2640, 520), (2700, 3640), (260, 3560)])
photo('brochure-ar', OUT / 'photo-brochure.jpg', [(460, 430), (2620, 380), (2740, 3600), (330, 3500)])
faint('invoice-mixed', OUT / 'faint-mixed.jpg')
faint('invoice-en', OUT / 'faint-en.jpg', -1.2)
rng = np.random.default_rng(11)
photo('digits-ar', OUT / 'photo-digits.jpg', [(440, 480), (2600, 420), (2720, 3600), (280, 3460)])
faint('digits-ar', OUT / 'faint-digits.jpg', -.9)

# Chromium stores joined Arabic letters in the wrong order. Copying gives wrong words, but they can be repaired.
(OUT / 'raw-invoice-ar.pdf').rename(OUT / 'joined-letters-ar.pdf')
for name in ('invoice-ar', 'invoice-mixed', 'invoice-en', 'inclusive-ar'):
    src = OUT / ('joined-letters-ar.pdf' if name == 'invoice-ar' else f'raw-{name}.pdf')
    subprocess.run([sys.executable, str(ROOT / 'worker/pdf_text.py'), str(src), str(OUT / f'digital-{name.removeprefix("invoice-")}.pdf'), name], check=True)

# A PDF whose letters look right but are named wrongly inside the file. Its text layer must be refused.
def wrong_names(data):
    return re.sub(rb'<06([2-4][0-9A-Fa-f])>', lambda m: b'<06%02X>' % (0x28 + (int(m[1], 16) * 7) % 34), data)


with pikepdf.open(OUT / 'digital-ar.pdf') as pdf:
    for o in pdf.objects:
        if isinstance(o, pikepdf.Dictionary) and o.get('/Type') == '/Font' and '/ToUnicode' in o:
            o.ToUnicode.write(wrong_names(o.ToUnicode.read_bytes()))
    pdf.save(OUT / 'garbled-text-ar.pdf')

Image.open(OUT / 'faint-en.jpg').save(OUT / 'scan-page.pdf', resolution=200)
with pikepdf.new() as pdf:
    for f in ('digital-ar.pdf', 'scan-page.pdf', 'digital-en.pdf'):
        with pikepdf.open(OUT / f) as p:
            pdf.pages.extend(p.pages)
    pdf.save(OUT / 'mixed-3-pages.pdf')
with pikepdf.open(OUT / 'digital-en.pdf') as pdf:
    pdf.save(OUT / 'locked.pdf', encryption=pikepdf.Encryption(owner='fictional', user='fictional'))
for f in [*OUT.glob('raw-*.pdf'), OUT / 'scan-page.pdf']:
    f.unlink()
