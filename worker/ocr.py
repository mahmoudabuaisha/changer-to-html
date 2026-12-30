"""Two independent readings of one text segment: Tesseract and PaddleOCR (PP-OCRv5 Arabic).

Both return text in logical order. Agreement between them is what makes a reading trustworthy.
"""
import os
import pathlib
import re
import unicodedata

import cv2
import numpy as np
import pytesseract
import yaml
from bidi import get_display

# Tesseract runs once per line, several at a time. Its own threads only get in each other's way.
os.environ.setdefault('OMP_THREAD_LIMIT', '1')
MODELS = pathlib.Path(os.environ.get('OCR_MODELS', pathlib.Path(__file__).parent / 'models'))
MARKS = re.compile('[\u200e\u200f\u202a-\u202e\u2066-\u2069]')
ARABIC = re.compile('[\u0620-\u064a\ufb50-\ufeff]')
_rec = None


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


def tesseract(img):
    d = pytesseract.image_to_data(img, lang='ara+eng', config='--psm 7', output_type=pytesseract.Output.DICT)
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


def paddle(img):
    """The model writes characters as they appear from left to right; get_display turns that into logical order."""
    global _rec
    if _rec is None:
        import onnxruntime as ort
        ort.set_default_logger_severity(3)
        chars = yaml.safe_load((MODELS / 'rec.yml').read_text('utf-8'))['PostProcess']['character_dict']
        _rec = (ort.InferenceSession(str(MODELS / 'rec.onnx'), providers=['CPUExecutionProvider']), [''] + chars + [' '])
    session, chars = _rec
    h, w = img.shape[:2]
    img = cv2.resize(img, (max(16, round(w * 48 / h)), 48), interpolation=cv2.INTER_AREA if h > 48 else cv2.INTER_CUBIC)
    x = ((img.astype(np.float32) / 255 - .5) / .5).transpose(2, 0, 1)[None]
    if x.shape[3] < 320:
        x = np.pad(x, ((0, 0), (0, 0), (0, 0), (0, 320 - x.shape[3])))
    p = session.run(None, {session.get_inputs()[0].name: x})[0][0]
    ids, conf, text, scores = p.argmax(1), p.max(1), '', []
    for i, k in enumerate(ids):
        if k and (i == 0 or ids[i - 1] != k):
            text += chars[k]
            scores.append(float(conf[i]))
    if ARABIC.search(text):
        text = get_display(text, base_dir='R')
    return clean(text), min(scores) if scores else 0.0


def key(text):
    """Comparison form: look-alike marks that never change meaning are unified."""
    text = re.sub(r'%(\d+(?:[.,]\d+)?)', r'\1%', clean(text))  # an Arabic line shows 16% as %16
    return text.replace(' ', '').replace('،', ',').replace('ـ', '').replace('٪', '%')
