"""Reads numbers written with Eastern Arabic digits (٠١٢٣). The two general engines hardly know them.

A small network made for this tool (tools/digits) reads one word at a time. It also knows Western digits and
letters, so that it can say "this is not such a number" instead of forcing a reading.
"""
import pathlib
import re

import cv2
import numpy as np

HEIGHT = 32
OTHER = 'x'
CHARS = '٠١٢٣٤٥٦٧٨٩0123456789٫٬./-٪' + OTHER
EAST, WEST = set('٠١٢٣٤٥٦٧٨٩'), set('0123456789')
MODEL = pathlib.Path(__file__).parent / 'numerals.onnx'
GAP = .2  # of the line height, about the space between two words
WIDE = .4
SURE = .4  # a weak reading is still only a suggestion: the word is marked for review unless another engine agrees
ALONE = .85  # one digit has no neighbours to support it, and ١ looks like a letter
# Digits with single marks between them, a sign or a percent mark at either end. Never two kinds of digits.
WHOLE = re.compile('^[-٪]?[٠-٩]+(?:[٫٬./-][٠-٩]+)*[-٪]?$')
_net = None


def normal(gray):
    """Dark ink on white, cut to its ink and brought to one height. None when there is no ink."""
    d = 255 - gray.astype(np.float32)
    top = float(np.percentile(d, 99.5)) if d.size else 0
    if top < 30:
        return None
    d = np.clip(d / top, 0, 1)
    ys, xs = np.where(cv2.blur(d, (3, 3)) > .3)  # a single dark dot is dust
    if not len(xs):
        return None
    d = d[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    inner = HEIGHT - 6
    d = cv2.resize(d, (max(3, round(d.shape[1] * inner / d.shape[0])), inner), interpolation=cv2.INTER_AREA if d.shape[0] > inner else cv2.INTER_CUBIC)
    return (np.clip(cv2.copyMakeBorder(d, 3, 3, 6, 6, cv2.BORDER_CONSTANT, value=0), 0, 1) * 255).astype(np.uint8)


def decode(p):
    """p: probabilities, one row for each step from left to right. The weakest character gives the confidence."""
    text, conf, last, sure = '', [], 0, 1.0
    for row in p:
        k = int(row.argmax())
        if k and k != last:
            text += CHARS[k - 1]
            conf.append(float(row[k]))
        elif k:
            conf[-1] = max(conf[-1], float(row[k]))
        else:
            sure = min(sure, float(row[0]) + float(np.sort(row)[-2]) * .5)
        last = k
    return text, min([sure, *conf]) if conf else 0.0


def read(gray):
    global _net
    strip = normal(gray)
    if strip is None or strip.shape[1] > 640:
        return '', 0.0
    if _net is None:
        import onnxruntime as ort
        ort.set_default_logger_severity(3)
        _net = ort.InferenceSession(str(MODEL), providers=['CPUExecutionProvider'])
    x = strip.astype(np.float32)[None, None] / 255
    p = _net.run(None, {_net.get_inputs()[0].name: x})[0][0]
    text, conf = decode(p)
    if EAST & set(text) and WEST & set(text):  # nobody mixes both kinds in one number: ٥ was taken for 0
        kinds = [sum(c in kind for c in text) for kind in (EAST, WEST)]
        p[:, [CHARS.index(c) + 1 for c in (WEST if kinds[0] >= kinds[1] else EAST)]] = 0
        text, conf = decode(p)
    if text.count('٫') > 1:  # some fonts draw both marks alike, and a number has one decimal mark
        text = text.replace('٫', '٬', text.count('٫') - 1)
    if EAST & set(text) and strip.shape[1] > 45 * len(text) + 12:  # too wide for so few signs, so some were passed over
        return OTHER, conf
    return text, conf


def _ink(gray):
    d = 255 - gray.astype(np.float32)
    return cv2.blur(np.clip(d / max(float(np.percentile(d, 99.5)), 1), 0, 1), (3, 3)) > .3


def words(gray):
    """[from, to) of each written word along the line, told by the gaps in the ink."""
    ink = _ink(gray)
    rows = np.where(ink.any(1))[0]
    if not len(rows):
        return []
    xs = np.where(ink.any(0))[0]
    gap = GAP * (rows[-1] - rows[0] + 1)
    cuts = np.where(np.diff(xs) > max(gap, 5))[0]
    return [(int(a), int(b) + 1) for a, b in zip([xs[0], *xs[cuts + 1]], [*xs[cuts], xs[-1]])]


def _even(gray):
    """False when one step between neighbouring signs is much wider than the rest: two numbers, not one."""
    xs = np.where(_ink(gray).any(0))[0]
    cuts = np.where(np.diff(xs) > 1)[0]
    mid = (np.array([xs[0], *xs[cuts + 1]]) + np.array([*xs[cuts], xs[-1]])) / 2
    step = np.diff(mid)
    return len(step) < 3 or step.max() < 2.2 * np.median(step)


def _letters(gray):
    """A clear word. A lone zero or comma is too little to tell, so it never counts as one."""
    rows = np.where(_ink(gray).any(1))[0]
    text, conf = read(gray)
    return OTHER in text and conf > .8 and len(rows) > 0 and rows[-1] - rows[0] > .5 * (gray.shape[0] - 28)


def find(gray):
    """The numbers with Eastern digits in one line: [(from, to, text, confidence)], left to right."""
    spans, out, i = words(gray), [], 0
    near = lambda k: k < len(spans) - 1 and spans[k + 1][0] - spans[k][1] < WIDE * gray.shape[0]
    letters = [_letters(gray[:, a:b]) for a, b in spans]
    while i < len(spans):
        # In many fonts the gap beside a zero is as wide as a space, so everything up to the next word is one number.
        # It is taken whole or not at all: half a number is worse than none.
        last = i
        while not letters[i] and near(last) and not letters[last + 1]:
            last += 1
        for a, b in [] if letters[i] else [(i, last)] if _even(gray[:, spans[i][0]:spans[last][1]]) else _split(gray, spans, i, last):
            text, conf = read(gray[:, spans[a][0]:spans[b][1]])
            alone = len(text) == 1
            if alone and text == '١' and len(spans) > 1:
                continue  # inside a line this is far more often a letter
            if conf >= (ALONE if alone else SURE) and EAST & set(text) and set(text) != {'٠'} and WHOLE.match(text):
                out.append((spans[a][0], spans[b][1], _logical(text), conf))
        i = last + 1
    return out


def _split(gray, spans, i, last):
    """Two numbers with a clear space between them."""
    if i == last:
        return []
    gaps = [spans[k + 1][0] - spans[k][1] for k in range(i, last)]
    at = i + int(np.argmax(gaps))
    halves = [(i, at), (at + 1, last)]
    return halves if all(_even(gray[:, spans[a][0]:spans[b][1]]) for a, b in halves) else []


def _logical(text):
    """A dash turns the order around: ٠٥٩-١٢٣٤ is shown with ٠٥٩ on the right."""
    sign = '-' if text.startswith('-') else ''
    return sign + '-'.join(reversed(text.removeprefix('-').split('-'))) if '-' in text.strip('-') else text
