"""Independent readings of one text segment: Tesseract, PaddleOCR (PP-OCRv5 Arabic), and our own reader for ٠١٢٣ numbers.

Both return text in logical order. Agreement between them is what makes a reading trustworthy.
"""
import functools
import os
import pathlib
import re
import unicodedata

import cv2
import numpy as np
import pytesseract
import yaml
from bidi import get_display

import numerals

# Tesseract runs once per line, several at a time. Its own threads only get in each other's way.
os.environ.setdefault('OMP_THREAD_LIMIT', '1')
MODELS = pathlib.Path(os.environ.get('OCR_MODELS', pathlib.Path(__file__).parent / 'models'))
TRAINED = pathlib.Path(__file__).parent / 'arabic.onnx'
MARKS = re.compile('[\u200e\u200f\u202a-\u202e\u2066-\u2069]')
ARABIC = re.compile('[\u0620-\u064a\ufb50-\ufeff]')


def clean(text):
    return re.sub(r'\s+', ' ', MARKS.sub('', unicodedata.normalize('NFKC', text))).strip()


def _words_to_logical(words, rtl):
    """words: [(text, x)] in any order. Rebuilds reading order from horizontal position."""
    ws = sorted(words, key=lambda w: w[1])
    if not rtl:
        return ' '.join(w[0] for w in ws)
    out, run = [], []

    def flush():
        # A colon on the left edge of a Latin run belongs to an earlier label: "RC-1 :Invoice No".
        parts, cur = [], []
        for t in run:
            if t.startswith(':') and cur:
                parts.append(cur)
                cur = []
            cur.append(t)
        if cur:
            parts.append(cur)
        for p in reversed(parts):
            s = ' '.join(p)
            out.append(s[1:].strip() + ':' if s.startswith(':') else s)
        run.clear()

    for t, _ in reversed(ws):
        if ARABIC.search(t):
            flush()
            out.append(t)
        else:
            run.insert(0, t)
    flush()
    return ' '.join(out)


@functools.cache
def _dictionary():
    file = MODELS / 'ara.words'
    return frozenset(file.read_text('utf-8').splitlines()) if file.is_file() else frozenset()


def tesseract(img, mode=7):
    d = pytesseract.image_to_data(img, lang='ara+eng', config=f'--psm {mode}', output_type=pytesseract.Output.DICT)
    words = [(clean(t), d['left'][i], float(d['conf'][i])) for i, t in enumerate(d['text']) if t.strip()]
    words = [w for w in words if w[0]]
    if not words:
        return '', 0.0, [], []
    rtl = any(ARABIC.search(w[0]) for w in words)
    boxes = [(d['left'][i], d['top'][i], d['width'][i], d['height'][i]) for i, t in enumerate(d['text']) if clean(t)]
    return _words_to_logical([(w[0], w[1]) for w in words], rtl), min(w[2] for w in words) / 100, boxes, [w[0] for w in sorted(words, key=lambda w: w[1])]


def paddle_words(img, boxes):
    """Reads each word alone. The Arabic model drops digits in long mixed lines but reads isolated words well."""
    words, conf = [], []
    for x, y, w, h in boxes:
        t, c = paddle(img[max(0, y - 6):y + h + 6, max(0, x - 6):x + w + 6])
        if t:
            words.append((t, x))
            conf.append(c)
    if not words:
        return '', 0.0
    return _words_to_logical(words, any(ARABIC.search(w[0]) for w in words)), min(conf)


@functools.cache
def _reader(file):
    import onnxruntime as ort
    ort.set_default_logger_severity(3)
    return ort.InferenceSession(str(file), providers=['CPUExecutionProvider'])


@functools.cache
def _chars():
    return [''] + yaml.safe_load((MODELS / 'rec.yml').read_text('utf-8'))['PostProcess']['character_dict'] + [' ']


def paddle(img):
    """Two copies of one reader. Ours, trained further, knows many more Arabic typefaces; the original knows the rest better."""
    h, w = img.shape[:2]
    img = cv2.resize(img, (max(16, round(w * 48 / h)), 48), interpolation=cv2.INTER_AREA if h > 48 else cv2.INTER_CUBIC)
    x = ((img.astype(np.float32) / 255 - .5) / .5).transpose(2, 0, 1)[None]
    if x.shape[3] < 320:
        x = np.pad(x, ((0, 0), (0, 0), (0, 0), (0, 320 - x.shape[3])))
    ours, theirs = _decoded(_reader(TRAINED), x), _decoded(_reader(MODELS / 'rec.onnx'), x)
    if not ARABIC.search(ours[0]) or (theirs[1] > ours[1] and theirs[0] and not ARABIC.search(theirs[0])):
        return theirs
    words = _dictionary()
    strange = lambda w: bool(re.search('[ء-ي]', w)) and w.strip(':،,;.؛()') not in words
    if theirs[1] > ours[1] + .15 and any(map(strange, ours[0].split())):
        ours, theirs = theirs, ours  # on worn paper the surer one is more often right
    a, b = ours[0].split(), theirs[0].split()
    if len(a) == len(b):
        # Either may see a letter too many. A real word is then the better reading.
        a = [v if strange(w) and re.search('[ء-ي]', v) and not strange(v) else w for w, v in zip(a, b)]
    return ' '.join(a), ours[1]


def _decoded(session, x):
    """The model writes characters as they appear from left to right; get_display turns that into logical order."""
    p = session.run(None, {session.get_inputs()[0].name: x})[0][0]
    ids, conf, text, scores = p.argmax(1), p.max(1), '', []
    for i, k in enumerate(ids):
        if k and (i == 0 or ids[i - 1] != k):
            text += _chars()[k]
            scores.append(float(conf[i]))
    if ARABIC.search(text):
        text = get_display(text, base_dir='R')
    return clean(text), min(scores) if scores else 0.0


def _colon(gray):
    """Does the piece end, on its left, with two dots one above the other? The engines often lose this mark."""
    n, _, c, _ = cv2.connectedComponentsWithStats((gray < 128).astype(np.uint8))
    parts = sorted((c[i] for i in range(1, n) if c[i][4] > 8), key=lambda b: b[0])
    if len(parts) < 3:
        return False
    a, b = sorted(parts[:2], key=lambda b: b[1])
    size = max(a[2], a[3], b[2], b[3])
    return bool(abs(a[0] - b[0]) < .5 * size and abs(a[4] - b[4]) < .4 * max(a[4], b[4]) and size < .3 * (gray.shape[0] - 28)
                and size < b[1] - a[1] and min(p[0] for p in parts[2:]) > max(a[0] + a[2], b[0] + b[2]) - 2)


def read(img, line_img):
    """All engines on one line. Returns (readings, visual words, parts).

    parts is None for most lines. A line with ٠١٢٣ digits is read in pieces: each such number alone, by the reader
    made for them as well, and the text between them without them.
    """
    def general(a, b):
        text, conf, boxes, visual = tesseract(a)
        line = paddle(b)
        if not text and line[0]:
            # Tesseract sometimes gives up on a clear line, more often on Windows. Its simpler mode then reads it, but
            # makes the same mistakes as the other engine. So it may only confirm real Arabic words which that one read too.
            text, conf, boxes, visual = tesseract(a, 13)
            text = ' '.join(w for w in text.split() if w in _dictionary() and w in line[0].split())
        alone = paddle_words(a, boxes) if len(boxes) > 1 and key(text) != key(line[0]) else line
        return {'tesseract': (text, conf), 'paddle': line, 'paddle_words': alone}, visual

    gray = img[:, :, 0]
    found = numerals.find(gray)
    if found and any(len(f[2]) == 1 for f in found) and len(numerals.words(gray)) > len(found):
        # One round letter can pass for ٥, and "of" too. In a Latin line there are no such digits.
        seen = tesseract(img)[0]
        found = found if ARABIC.search(seen) or len(re.findall('[A-Za-z]', seen)) < 4 else []
    if not found:
        readings, visual = general(img, line_img)
        return readings, visual, None

    def cut(x0, x1):
        a = img[:, x0:x1]
        ys = np.where((a[:, :, 0] < 128).any(1))[0]
        if not len(ys):
            return None
        a = a[ys[0]:ys[-1] + 1]
        return [cv2.copyMakeBorder(a, y, y, x, x, cv2.BORDER_CONSTANT, value=(255, 255, 255)) for y, x in ((14, 14), (6, 11))]

    parts, at = [], 0
    for x0, x1, text, conf in [*found, (img.shape[1], None, None, None)]:
        between = cut(at, max(at, x0 - 1)) if x0 - at > 4 else None
        if between:
            readings, visual = general(*between)
            if _colon(between[0][:, :, 0]):
                # Not after a reading that lacks the last words: "Invoice:" for "Invoice number:".
                most = max(len(r[0].split()) for r in readings.values())
                readings = {e: (r[0].rstrip(' :') + ':' if r[0] and len(r[0].split()) == most else r[0], r[1]) for e, r in readings.items()}
            if any(r[0] for r in readings.values()):
                parts.append((readings, visual))
        if text is not None:
            readings, _ = general(*cut(x0, x1))
            parts.append(({**readings, 'numerals': (text, conf)}, [text]))
            at = x1 + 1
    # Such numbers stand in Arabic lines, where every piece follows the one on its right.
    whole = {}
    for e in ('tesseract', 'paddle', 'paddle_words', 'numerals'):
        said = [p[0][e] for p in reversed(parts) if e in p[0]]
        whole[e] = (' '.join(t for t, _ in said if t), min(c for _, c in said))
    return whole, [w for p in parts for w in p[1]], [{e: r[0] for e, r in p[0].items()} for p in reversed(parts)]


def key(text):
    """Comparison form: look-alike marks that never change meaning are unified."""
    text = re.sub(r'%(\d+(?:[.,]\d+)?)', r'\1%', clean(text))  # an Arabic line shows 16% as %16
    return text.replace(' ', '').replace('،', ',').replace('ـ', '').replace('٪', '%')
