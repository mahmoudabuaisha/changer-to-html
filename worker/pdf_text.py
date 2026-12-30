"""Makes Arabic in a Chromium PDF copy out correctly. Usage: pdf_text.py IN OUT TITLE

Chromium marks Arabic runs as /ReversedChars, yet gives joined glyphs such as ضر or لإ in logical
order, so readers reverse them into رض. It also maps letters to presentation forms. Here every glyph
maps to plain letters, in the visual order that /ReversedChars calls for. Appearance is untouched.
"""
import re
import sys
import unicodedata

import pikepdf

BFCHAR = re.compile(r'beginbfchar(.*?)endbfchar', re.S)
BFRANGE = re.compile(r'beginbfrange(.*?)endbfrange', re.S)
RUN = re.compile(rb'BT\s+/ReversedChars BMC.*?\bET\b', re.S)
SPAN = re.compile(rb'/Span<</ActualText <FEFF[0-9A-F]*> >> BDC\s(.*?)EMC\s', re.S)
# A run of one ligature, such as the word لا, comes without the /ReversedChars mark.
LONE = re.compile(rb'BT\s+/Span<</ActualText <FEFF06[0-9A-F]*> >> BDC\s((?:(?!\bBT\b).)*?)EMC\s+ET', re.S)
HEAD = ('/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo <</Registry (Adobe) /Ordering (UCS) /Supplement 0>> def\n'
        '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n')
TAIL = 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend'


def glyphs(cmap):
    out = {}
    for block in BFCHAR.findall(cmap):
        for a, b in re.findall(r'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>', block):
            out[int(a, 16)] = bytes.fromhex(b).decode('utf-16-be', 'replace')
    for block in BFRANGE.findall(cmap):
        for a, b, c in re.findall(r'<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>', block):
            for i in range(int(a, 16), int(b, 16) + 1):
                out[i] = chr(int(c, 16) + i - int(a, 16))
    return out


def plain(text):
    if text and 'ﭐ' <= text[0] <= '\ufeff':
        text = unicodedata.normalize('NFKC', text)
        return text[::-1]
    return text


def main(src, dst, title):
    with pikepdf.open(src) as pdf:
        seen = set()
        for font in pdf.objects:
            if not isinstance(font, pikepdf.Dictionary) or font.get('/Type') != '/Font' or '/ToUnicode' not in font:
                continue
            stream = font.ToUnicode
            if stream.objgen in seen:
                continue
            seen.add(stream.objgen)
            rows = [f"<{g:04X}> <{plain(u).encode('utf-16-be').hex().upper()}>" for g, u in sorted(glyphs(stream.read_bytes().decode('latin1')).items()) if u and u not in '\0\uffff']
            body = ''.join(f'{len(rows[i:i + 100])} beginbfchar\n' + '\n'.join(rows[i:i + 100]) + '\nendbfchar\n' for i in range(0, len(rows), 100))
            stream.write((HEAD + body + TAIL).encode('latin1'))
        for page in pdf.pages:
            page.contents_coalesce()
            data = page.Contents.read_bytes()
            data = LONE.sub(rb'BT\n/ReversedChars BMC\n\1EMC\nET', data)
            page.Contents = pdf.make_stream(RUN.sub(lambda m: SPAN.sub(rb'\1', m.group(0)), data))
        with pdf.open_metadata(set_pikepdf_as_editor=False) as meta:
            meta['dc:title'] = title
        pdf.docinfo['/Title'] = title
        pdf.save(dst)


if __name__ == '__main__':
    main(*sys.argv[1:4])
