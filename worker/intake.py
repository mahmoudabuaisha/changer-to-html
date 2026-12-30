"""Normalises an uploaded image to PNG, upright and without transparency. Usage: intake.py IN OUT"""
import sys

from PIL import Image, ImageOps, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 120_000_000
try:
    with Image.open(sys.argv[1]) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode in ('RGBA', 'LA', 'P'):
            im = im.convert('RGBA')
            im = Image.alpha_composite(Image.new('RGBA', im.size, 'white'), im)
        im.convert('RGB').save(sys.argv[2])
except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
    raise SystemExit('unreadable_image')
