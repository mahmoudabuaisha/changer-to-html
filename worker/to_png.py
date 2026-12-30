"""Turns a picture chosen by the user into a plain PNG, upright and without its metadata.

Usage: to_png.py IN OUT_DIR
Prints {"asset": "sha256:...", "width": w, "height": h}. The file is named after its hash.
"""
import hashlib
import io
import json
import pathlib
import sys

import pillow_heif
from PIL import Image, ImageOps

LONGEST = 3000


def main(src, out):
    pillow_heif.register_heif_opener()
    try:
        img = ImageOps.exif_transpose(Image.open(src))
        img = img.convert('RGBA' if 'A' in img.getbands() or 'transparency' in img.info else 'RGB')
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise SystemExit('unreadable_image')
    img.thumbnail((LONGEST, LONGEST), Image.LANCZOS)
    clean = Image.new(img.mode, img.size)
    clean.paste(img)
    data = io.BytesIO()
    clean.save(data, 'PNG')
    name = hashlib.sha256(data.getvalue()).hexdigest()
    pathlib.Path(out, f'{name}.png').write_bytes(data.getvalue())
    print(json.dumps({'asset': f'sha256:{name}', 'width': img.width, 'height': img.height}))


if __name__ == '__main__':
    main(*sys.argv[1:3])
