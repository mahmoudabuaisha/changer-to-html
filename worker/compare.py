"""Measures a rendered page against the cleaned original.

Usage: compare.py ORIGINAL RENDER REGIONS_JSON PX_PER_MM   ->   JSON on stdout
REGIONS_JSON maps a region id to its ink box in original pixels. Results are in millimetres.
"""
import json
import pathlib
import sys

import cv2
import numpy as np


def ink(gray, box, pad):
    x, y, w, h = box
    x0, y0 = max(0, int(x - pad)), max(0, int(y - pad))
    roi = gray[y0:int(y + h + pad), x0:int(x + w + pad)].astype(int)
    if roi.size == 0:
        return None
    d = np.abs(roi - np.median(np.concatenate([roi[0], roi[-1]])))
    if d.max() < 40:
        return None
    ys, xs = np.where(d > .45 * d.max())
    return np.array([x0 + xs.min(), y0 + ys.min(), x0 + xs.max() + 1, y0 + ys.max() + 1], float)


def edges(gray, level=45):
    g = cv2.GaussianBlur(gray, (0, 0), 1)
    return (cv2.morphologyEx(g, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)) > level).astype(np.uint8)


def near(mask, r):
    r = max(1, int(round(r)))
    return cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1)))


def lonely(a, b, k):
    """Areas with strong ink in a and not even faint ink close by in b, as [x, y, w, h] in mm."""
    only = a & (1 - near(b, 1.2 * k))
    joined = cv2.morphologyEx(only, cv2.MORPH_CLOSE, np.ones((int(2.5 * k), int(2.5 * k)), np.uint8))
    out = []
    n, lab, st, _ = cv2.connectedComponentsWithStats(joined)
    for i in range(1, n):
        x, y, w, h, _ = st[i]
        if only[y:y + h, x:x + w].sum() > .5 * k * k and max(w, h) > 1.5 * k:
            out.append([round(float(v) / k, 1) for v in (x, y, w, h)])
    return sorted(out, key=lambda b: -b[2] * b[3])[:20]


orig, ren = (cv2.imread(p, cv2.IMREAD_GRAYSCALE) for p in sys.argv[1:3])
ren = cv2.resize(ren, (orig.shape[1], orig.shape[0]), interpolation=cv2.INTER_AREA) if ren.shape != orig.shape else ren
k = float(sys.argv[4])
lines = {}
for name, box in json.loads(pathlib.Path(sys.argv[3]).read_text()).items():
    a, b = ink(orig, box, .5 * k), ink(ren, box, .8 * k)
    if a is not None and b is not None:
        dx, dy = ((b[0] + b[2]) - (a[0] + a[2])) / 2 / k, ((b[1] + b[3]) - (a[1] + a[3])) / 2 / k
        lines[name] = {'dx': round(dx, 3), 'dy': round(dy, 3), 'rw': round((b[2] - b[0]) / max(1, a[2] - a[0]), 4)}
ea, eb = edges(orig), edges(ren)
p = (eb & near(ea, .35 * k)).sum() / max(1, eb.sum())
r = (ea & near(eb, .35 * k)).sum() / max(1, ea.sum())
json.dump({'score': round(float(2 * p * r / max(1e-9, p + r)), 4), 'lines': lines, 'missing': lonely(ea, edges(ren, 12), k), 'extra': lonely(eb, edges(orig, 12), k)}, sys.stdout)
