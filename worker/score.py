"""Measures an exported PDF against the original image and the sample truth. Usage: score.py NAME PDF MODEL_JSON [OUT_PNG [PAGE]]

Reports position error of each word's ink, text accuracy of the model, silent errors in values, and
whether the words copied from the PDF equal the words in the model.
"""
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import unicodedata
from collections import Counter

import cv2
import numpy as np
import pypdfium2

import ocr
from compare_lib import lev

ROOT = pathlib.Path(__file__).resolve().parents[1]


def ink_box(gray, box, k):
    x, y, w, h = (int(round(v * k)) for v in box)
    roi = gray[max(0, y):y + h, max(0, x):x + w].astype(int)
    if roi.size == 0:
        return None
    bg = np.median(np.concatenate([roi[0], roi[-1]]))
    d = np.abs(roi - bg)
    if d.max() < 40:
        return None
    ys, xs = np.where(d > .45 * d.max())
    return np.array([xs.min(), ys.min(), xs.max(), ys.max()]) / k


def marks_found(truth, elements):
    """Signatures, stamps, codes, tick boxes and pictures: is each one there, in its place, and is nothing else?"""
    kinds = {'signature': 'signature', 'stamp': 'stamp', 'qr': 'qr', 'image': 'image'}
    left = [e for e in elements if e['type'] in kinds or 'checked' in e]
    for m in truth:
        want = kinds.get(m['kind'], 'shape')
        cx, cy = m['x'] + m['w'] / 2, m['y'] + m['h'] / 2
        hit = next((e for e in left if e['type'] == want and e['box']['x'] <= cx <= e['box']['x'] + e['box']['w'] and e['box']['y'] <= cy <= e['box']['y'] + e['box']['h']), None)
        wrong = hit is not None and want == 'shape' and hit['checked'] != (m['kind'] == 'checked')
        if hit is None or wrong:
            print('   MARK ', m['kind'], 'missed' if hit is None else 'read wrongly', round(cx), round(cy))
        if hit is not None:
            left.remove(hit)
    for e in left if truth else []:
        print('   MARK extra', e['type'], e['box'])
    if truth:
        print(f'   marks {len(truth)}, layered' if any(e['type'] == 'qr' for e in elements) else f'   marks {len(truth)}')


def main(name, pdf, model_path, out=None, number=1):
    number = int(number) - 1
    truth = json.loads((ROOT / f'samples/truth/{name}.json').read_text('utf-8'))
    model = json.loads(pathlib.Path(model_path).read_text('utf-8'))
    orig = cv2.imread(str(ROOT / f'samples/images/{name}.png'))
    doc = pypdfium2.PdfDocument(pdf)
    k = orig.shape[1] / 210
    page = doc[number].render(scale=k * 25.4 / 72).to_numpy()[:, :, :3]
    page = cv2.resize(page, (orig.shape[1], orig.shape[0]), interpolation=cv2.INTER_AREA) if page.shape != orig.shape else page
    a, b = cv2.cvtColor(orig, cv2.COLOR_BGR2GRAY), cv2.cvtColor(page, cv2.COLOR_BGR2GRAY)

    off = []
    inset = .9 if name == 'boxed-ar' else .4  # its frame is .55 mm thick, and the frame is not the text
    for l in truth['lines']:
        box = (l['x'] + inset, l['y'] + inset, l['w'] - 2 * inset, l['h'] - 2 * inset)
        p, q = ink_box(a, box, k), ink_box(b, box, k)
        if p is not None and q is not None:
            off.append((float(np.abs(p - q).max()), l['text']))
        else:
            off.append((99.0, l['text']))
    off.sort(reverse=True)

    lines, tokens = [], []
    for e in model['pages'][number]['elements']:
        for line in e.get('body', {}).get('lines', []):
            tokens += line['tokens']
            bx, body = e['box'], e['body']
            _, pr, _, pl = e['style']['paddingMm']
            half = line['widthMm'] / 2
            at_right = (body['align'] in ('start', 'justify')) == (body['direction'] == 'rtl')
            mid = bx['x'] + bx['w'] / 2 if body['align'] == 'center' else bx['x'] + bx['w'] - pr - half if at_right else bx['x'] + pl + half
            lines.append((''.join(t['text'] + (' ' if t['spaceAfter'] else '') for t in line['tokens']), mid, bx['y'] + line['baselineMm'] - 1, {t['evidence']['review'] for t in line['tokens']}, line['tokens'], body['style']['fontWeight'] >= 600))
    err = n = silent = flagged = 0
    heavy = []
    for l in truth['lines']:
        hit = [m for m in lines if l['x'] - 1 <= m[1] <= l['x'] + l['w'] + 1 and l['y'] <= m[2] <= l['y'] + l['h']]
        got = hit[0] if hit else ('', 0, 0, {'doubtful'}, [], None)
        if hit and got[5] != l['bold']:
            heavy.append(('bold' if l['bold'] else 'regular') + ' ' + l['text'])
        w = ocr.key(l['text'])
        err += lev(w, ocr.key(got[0]))
        n += len(w)
        if ocr.key(got[0]) != w:
            bad = got[3] <= {'ok'}
            silent += bad
            print(('   SILENT ' if bad else '   flagged '), l['text'], '->', got[0])
    flagged = sum(t['evidence']['review'] != 'ok' for t in tokens)
    norm = lambda s: re.sub('[\u200e\u200f\u202a-\u202e\u2066-\u2069]', '', s)
    want = Counter(t['text'] for t in tokens if re.search('[\u0620-\u064a]', t['text']))
    readers = {'pdfium': '\n'.join(p.get_textpage().get_text_range() for p in [doc[number]]), 'poppler': subprocess.run(['pdftotext', '-f', str(number + 1), '-l', str(number + 1), pdf, '-'], capture_output=True, text=True).stdout}
    copy = {r: sum((want & Counter(re.findall('[\u0620-\u064a\u064b-\u0652]+', norm(t)))).values()) for r, t in readers.items()}
    vals = [o[0] for o in off]
    print(f"   weight wrong {len(heavy)}/{len(truth['lines'])}: {' | '.join(heavy)}")
    marks_found(truth.get('marks', []), model['pages'][number]['elements'])
    check = model['pages'][number]['selfCheck'] or {}
    print(f"{pathlib.Path(pdf).stem} p{number + 1} [{model['pages'][number]['sourceKind']}] self-check {check.get('score')} rounds {check.get('rounds')} best {check.get('bestRound')} left {[r['text'] for r in check.get('remaining', [])]}")
    print(f'  {name}: max {vals[0]:.2f} mm ({off[0][1]}), median {np.median(vals):.2f} mm, over 1 mm {sum(v > 1 for v in vals)}/{len(vals)} | text {100 * (1 - err / n):.1f}% | silent {silent} | doubtful tokens {flagged}/{len(tokens)} | Arabic words copied {copy} of {sum(want.values())}')
    if out:
        gap = np.full((orig.shape[0], 40, 3), 90, np.uint8)
        cv2.imwrite(out, np.hstack([orig, gap, page]))


main(*sys.argv[1:])
