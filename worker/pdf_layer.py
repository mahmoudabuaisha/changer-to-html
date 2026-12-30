"""Reads the text layer of a digital PDF page, region by region, and decides whether to trust it.

PDF files often store Arabic reversed, or with joined letters in the wrong order, while looking
perfect. So a sample of regions is also read from the picture, and the layer must agree with it.
"""
import ctypes
import re
import unicodedata

import pypdfium2
import pypdfium2.raw as raw
from bidi import get_display

import ocr

BAD = re.compile('[\ufffd\ue000-\uf8ff]')
HOLDERS = [chr(c) for c in range(0x750, 0x780)]  # Arabic letters no document here uses


class Layer:
    """Works glyph by glyph: a joined لا is one glyph with two letters, and files disagree on their order."""

    def __init__(self, pdf, page, width, height):
        self.words = []  # (left, top, right, bottom, [glyph text from left to right])
        doc = pypdfium2.PdfDocument(pdf)
        pg = doc[page - 1]
        tp = pg.get_textpage()
        dx, dy = ctypes.c_int(), ctypes.c_int()

        def device(x, y):
            raw.FPDF_PageToDevice(pg, 0, 0, width * 8, height * 8, 0, x, y, dx, dy)
            return dx.value / 8, dy.value / 8

        glyphs, last, space, word = [], None, False, 0
        box = raw.FS_RECTF()
        for i in range(tp.count_chars()):
            c = chr(raw.FPDFText_GetUnicode(tp, i) or 0xFFFD)
            if c.isspace():  # its position is often wrong, but its place in the text is not
                space = True
                continue
            if raw.FPDFText_IsGenerated(tp, i) == 1 or ocr.MARKS.match(c) or unicodedata.category(c) in ('Cc', 'Cf'):
                continue
            lost = raw.FPDFText_HasUnicodeMapError(tp, i) == 1  # the file does not say which letter this is
            raw.FPDFText_GetLooseCharBox(tp, i, box)
            b = (box.left, box.top, box.right, box.bottom)
            if last == b and glyphs and not space:
                glyphs[-1][4] += c
                glyphs[-1][6] |= lost
                continue
            last = b
            m = raw.FS_MATRIX()
            raw.FPDFText_GetMatrix(tp, i, m)
            em = raw.FPDFText_GetFontSize(tp, i) * (m.c ** 2 + m.d ** 2) ** .5 * height / pg.get_height()
            word += space
            (x0, y0), (x1, y1) = device(b[0], b[1]), device(b[2], b[3])
            glyphs.append([min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1), c, word, lost, em])
            space = False
        for g in glyphs:
            g[4] = unicodedata.normalize('NFKC', g[4])
        self.glyphs = [g for g in glyphs if g[2] - g[0] < width / 3]

    def lines(self, box):
        x, y, w, h = box
        gs = [g for g in self.glyphs if x - 3 <= (g[0] + g[2]) / 2 <= x + w + 3 and y - 3 <= (g[1] + g[3]) / 2 <= y + h + 3]
        gs.sort(key=lambda g: g[0])
        if not gs:
            return []
        em = max(g[7] for g in gs)
        words, end = [[gs[0]]], gs[0][2]
        for a, b in zip(gs, gs[1:]):
            if a[5] != b[5] or b[0] - end > .21 * em:
                words.append([])
            words[-1].append(b)
            end = max(end, b[2])
        return words

    def _word(self, glyphs, flip):
        """Glyphs from left to right become letters in reading order."""
        shown, back = '', {}
        for g in glyphs:
            t = g[4]
            if len(t) > 1 and ocr.ARABIC.search(t):
                back[HOLDERS[len(back) % len(HOLDERS)]] = t[::-1] if flip else t
                t = HOLDERS[len(back) - 1]
            shown += t
        if back or ocr.ARABIC.search(shown):
            shown = get_display(shown, base_dir='R')
        for k, v in back.items():
            shown = shown.replace(k, v)
        return ocr.clean(shown)

    def _read(self, box, flip):
        if any(g[6] for w in self.lines(box) for g in w):
            return ''  # read this region from the picture instead of dropping a letter silently
        ws = [(self._word(w, flip), w[0][0]) for w in self.lines(box)]
        return ocr._words_to_logical(ws, any(ocr.ARABIC.search(w[0]) for w in ws))

    def plain(self, box):
        return self._read(box, False)

    def flipped(self, box):
        return self._read(box, True)

    def visual(self, box):
        return [self._word(w, False) for w in self.lines(box)]


def agreement(text, seen):
    """Share of words the picture confirms, and how many have the right letters in the wrong order."""
    words = [w for w in re.split(r'[\s:،,.]+', text) if len(w) > 2]
    pool = {w for t in seen for w in re.split(r'[\s:،,.]+', t) if len(w) > 2}
    sorted_pool = {''.join(sorted(w)) for w in pool}
    good = sum(w in pool for w in words)
    shuffled = sum(w not in pool and ocr.ARABIC.search(w) is not None and ''.join(sorted(w)) in sorted_pool for w in words)
    return good, shuffled, len(words)


def choose(layer, boxes, read):
    """Returns the reading method to use, or None when the layer cannot be trusted.

    boxes: pixel boxes of all regions. read(i): what OCR sees in region i, as a list of readings.
    """
    texts = [layer.plain(b) for b in boxes]
    if sum(map(bool, texts)) < .6 * len(texts):
        return None
    everything = ''.join(texts)
    if len(BAD.findall(everything)) > .01 * len(everything):
        return None
    arabic = [i for i, t in enumerate(texts) if ocr.ARABIC.search(t)]
    order = sorted(arabic, key=lambda i: -len(texts[i])) or sorted(range(len(texts)), key=lambda i: -len(texts[i]))
    sample = order[:14]
    seen = {i: read(i) for i in sample}
    results = []
    for method in (layer.plain, layer.flipped):
        good = shuffled = total = 0
        for i in sample:
            g, s, n = agreement(method(boxes[i]), seen[i])
            good, shuffled, total = good + g, shuffled + s, total + n
        if total and good >= .6 * total:
            results.append((shuffled, -good, method))
    best = min(results, key=lambda r: r[:2], default=None)
    return best[2] if best and best[0] == 0 else None
