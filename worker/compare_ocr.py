"""Scores each OCR engine, and their agreement, against samples/truth. Usage: compare_ocr.py [sample ...]"""
import json
import pathlib
import re
import sys
import tempfile
import time

import analyze
import ocr
from compare_lib import lev

ROOT = pathlib.Path(__file__).resolve().parents[1]
ENG = ('tesseract', 'paddle', 'paddle_words')
CRITICAL = re.compile(r'\d')


for name in sys.argv[1:] or ['invoice-ar', 'invoice-ar-errors', 'invoice-en', 'invoice-mixed']:
    t0 = time.time()
    lay = analyze.run(ROOT / f'samples/images/{name}.png', pathlib.Path(tempfile.mkdtemp()))
    truth = json.loads((ROOT / f'samples/truth/{name}.json').read_text('utf-8'))
    err, n, crit, okc, silent, missing, doubt = dict.fromkeys(ENG, 0), 0, 0, dict.fromkeys(ENG, 0), 0, 0, 0
    for l in truth['lines']:
        hit = [s for s in lay['segments'] if l['x'] - 1 <= s['ink']['x'] + s['ink']['w'] / 2 <= l['x'] + l['w'] + 1 and l['y'] <= s['ink']['y'] + s['ink']['h'] / 2 <= l['y'] + l['h']]
        want = ocr.key(l['text'])
        n += len(want)
        if len(hit) != 1:
            missing += 1
            print('   segment problem', l['text'], len(hit))
            continue
        got = {r['engine']: ocr.key(r['text']) for r in hit[0]['readings']}
        for e in err:
            err[e] += lev(want, got[e])
        isc = bool(CRITICAL.search(want))
        crit += isc
        for e in okc:
            okc[e] += isc and got[e] == want
        votes = {got['paddle'], got['paddle_words']}
        if got['tesseract'] in votes and got['tesseract'] != want:
            silent += 1
            print('   AGREED BUT WRONG', want, got['tesseract'])
        elif got['tesseract'] not in votes:
            doubt += 1
            print('   doubtful  want', want, *(f'| {got[e]}' for e in ENG))
    print(f"{name:18}", *(f"{e} {100 * (1 - err[e] / n):.1f}% ({okc[e]}/{crit})" for e in ENG), f"| doubtful {doubt} silent {silent} missing {missing} | {time.time() - t0:.1f}s | tables {[(len(t['ys']) - 1, len(t['xs']) - 1) for t in lay['tables']]} rules {len(lay['rules'])} pics {len(lay['pictures'])} segs {len(lay['segments'])}")
