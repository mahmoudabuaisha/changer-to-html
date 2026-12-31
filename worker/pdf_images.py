"""Draws the pages of an exported PDF as images. Usage: pdf_images.py IN OUT png|jpg DPI

One page becomes one image; several become a zip file with one image per page. The resolution is
written into each image, so other programs place it at its true size.
"""
import io
import sys
import zipfile

import pypdfium2 as pdfium

source, out, kind, dpi = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
pdf = pdfium.PdfDocument(source)


def image(page):
    data = io.BytesIO()
    picture = page.render(scale=dpi / 72).to_pil().convert('RGB')
    if kind == 'png':
        picture.save(data, 'PNG', dpi=(dpi, dpi), compress_level=3)
    else:
        picture.save(data, 'JPEG', dpi=(dpi, dpi), quality=93, subsampling=0)
    return data.getvalue()


if len(pdf) == 1:
    with open(out, 'wb') as f:
        f.write(image(pdf[0]))
else:
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_STORED) as z:
        for i in range(len(pdf)):
            z.writestr(f'{i + 1:02d}.{kind}', image(pdf[i]))
