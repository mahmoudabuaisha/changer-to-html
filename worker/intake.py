"""Splits an upload into upright page images and says what each page is.

Usage: intake.py IN OUT_DIR   ->  OUT_DIR/pages.json and OUT_DIR/pages/N/raw.png
Page kinds: digital_pdf (has a usable-looking text layer), scan (flat image), and photo, which
clean.py decides later for images. The upload itself is never changed.
"""
import json
import pathlib
import sys

import pypdfium2
import pypdfium2.raw as raw
from PIL import Image, ImageOps, UnidentifiedImageError
from pillow_heif import register_heif_opener

DPI, MAX_PAGES, MAX_EDGE = 200, 50, 5000
Image.MAX_IMAGE_PIXELS = 120_000_000
register_heif_opener()


def upright(im):
    im = ImageOps.exif_transpose(im)
    if im.mode in ('RGBA', 'LA', 'P', 'PA'):
        im = im.convert('RGBA')
        im = Image.alpha_composite(Image.new('RGBA', im.size, 'white'), im)
    im = im.convert('RGB')
    im.thumbnail((MAX_EDGE, MAX_EDGE), Image.LANCZOS)
    return im


def covered_by_image(page):
    """A scanner may put invisible text behind a full-page picture. That page is a scan, not digital."""
    w, h = page.get_size()
    for o in page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE], max_depth=5):
        l, b, r, t = (o.get_bounds if hasattr(o, 'get_bounds') else o.get_pos)()
        if (min(r, w) - max(l, 0)) * (min(t, h) - max(b, 0)) > .85 * w * h:
            return True
    return False


def fonts(page):
    names = {}
    for o in page.get_objects(filter=[raw.FPDF_PAGEOBJ_TEXT], max_depth=5):
        try:
            name = o.get_font().get_base_name().split('+')[-1]
        except (AttributeError, pypdfium2.PdfiumError):
            continue
        names[name] = names.get(name, 0) + 1
    return [n for n, _ in sorted(names.items(), key=lambda kv: -kv[1]) if n]


def pdf_pages(src):
    try:
        doc = pypdfium2.PdfDocument(src)
    except pypdfium2.PdfiumError as e:
        raise SystemExit('pdf_locked' if 'assword' in str(e) else 'unreadable_pdf')
    if len(doc) == 0:
        raise SystemExit('unreadable_pdf')
    if len(doc) > MAX_PAGES:
        raise SystemExit('too_many_pages')
    for page in doc:
        w, h = page.get_size()
        scale = min(DPI / 72, MAX_EDGE / max(w, h))
        text = page.get_textpage().get_text_range()
        digital = len(text.strip()) > 20 and not covered_by_image(page)
        info = {'kind': 'digital_pdf' if digital else 'scan', 'widthMm': round(w * 25.4 / 72, 2), 'heightMm': round(h * 25.4 / 72, 2), 'fonts': fonts(page) if digital else []}
        yield page.render(scale=scale).to_pil().convert('RGB'), info


def image_pages(src):
    with Image.open(src) as im:
        n = getattr(im, 'n_frames', 1) if im.format in ('TIFF', 'HEIF') else 1
        if n > MAX_PAGES:
            raise SystemExit('too_many_pages')
        for i in range(n):
            im.seek(i)
            yield upright(im), {'kind': 'scan', 'widthMm': None, 'heightMm': None, 'fonts': []}


def main(src, out):
    out = pathlib.Path(out)
    with open(src, 'rb') as f:
        is_pdf = b'%PDF-' in f.read(1024)
    pages = []
    try:
        for i, (im, info) in enumerate(pdf_pages(src) if is_pdf else image_pages(src), 1):
            d = out / 'pages' / str(i)
            d.mkdir(parents=True, exist_ok=True)
            im.save(d / 'raw.png', compress_level=3)
            pages.append(info)
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError, pypdfium2.PdfiumError):
        raise SystemExit('unreadable_pdf' if is_pdf else 'unreadable_image')
    (out / 'pages.json').write_text(json.dumps(pages), 'utf-8')


if __name__ == '__main__':
    main(*sys.argv[1:3])
