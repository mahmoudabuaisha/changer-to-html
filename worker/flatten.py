"""Flattens creased, curved paper: takes away the stains that folds leave and straightens the printed lines.

Ruled lines were straight when they were printed, so how far they bend tells how the paper bends.
"""
import cv2
import numpy as np

LONG = .14    # of the page: a shorter line may be part of a letter
JOIN = 7      # mm: a fold can hide this much of a line


def without_edges(img):
    """Whatever lies wholly in the outermost strip is the rim of the sheet or the desk. Nothing is printed there."""
    h, w = img.shape[:2]
    lab, cs = comps((img.min(2) < 225).astype(np.uint8))
    m = .02 * w
    for i, x, y, cw, ch, _ in cs:
        if x + cw < m or x > w - m or y + ch < m or y > h - m:
            part = img[y:y + ch, x:x + cw]
            part[lab[y:y + ch, x:x + cw] == i] = 255
    return img


def comps(mask):
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    return lab, [(i, *(int(v) for v in st[i])) for i in range(1, n)]


def without_stains(img, k):
    """Pale smooth patches with ragged outlines are shade. Printed shading is rectangular, and pictures are dark or coloured."""
    f = min(1.0, 3 / k)  # three pixels per mm are enough for something this soft
    small = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    s = k * f
    size = int(4 * s) | 1
    base = cv2.morphologyEx(cv2.medianBlur(small, 3), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size)))
    d = (255 - base.astype(np.int16))
    dark, tint = d.max(2), d.max(2) - d.min(2)
    solid = ((dark > 95) | (tint > 45)).astype(np.uint8)
    solid = cv2.dilate(solid, np.ones((int(3 * s) | 1,) * 2, np.uint8))
    pale = ((dark > 4) & (solid == 0)).astype(np.uint8)
    lab, cs = comps(cv2.morphologyEx(pale, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)))
    keep = np.zeros_like(pale)
    for i, x, y, w, h, area in cs:
        if area > .88 * w * h and min(w, h) > 3 * s:
            keep[lab == i] = 1
    keep = cv2.dilate(keep, np.ones((3, 3), np.uint8)) | solid
    H, W = img.shape[:2]
    lift = cv2.GaussianBlur((255 - base.astype(np.float32)) * (1 - keep[:, :, None]), (0, 0), 1)
    lift = cv2.resize(lift, (W, H), interpolation=cv2.INTER_LINEAR)
    out = 255 - np.clip(255 - img.astype(np.float32) - lift * 1.15, 0, 255)
    # What a stain leaves behind is grain, far paler than any print.
    rest = 255 - out
    free = cv2.resize(1 - keep, (W, H), interpolation=cv2.INTER_NEAREST)[:, :, None]
    fade = np.clip((rest.max(2, keepdims=True) - 14) / 20, 0, 1)
    rest = rest * np.where(free > 0, fade, 1)
    # Worn print comes back to a strength at which its thin joins are not lost.
    peak = cv2.dilate(cv2.resize(rest.max(2), None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA), np.ones((max(3, int(1.2 * k)),) * 2, np.uint8))
    peak = cv2.resize(cv2.GaussianBlur(peak, (0, 0), k), (W, H))
    gain = np.where(peak > 40, np.clip(125 / np.maximum(peak, 1), 1, 1.9), 1)[:, :, None]
    return (255 - np.clip(rest * np.where(free > 0, gain, 1), 0, 255)).astype(np.uint8)


def chains(mask, k, horizontal):
    """Line pieces that continue each other, as lists of (along, across) points."""
    m = mask if horizontal else mask.T
    lab, cs = comps(np.ascontiguousarray(m))
    pieces = []
    for i, x, y, w, h, area in cs:
        if w < 4 * k or area / w > 3 * k or h > .12 * w + 3 * k:
            continue
        ys, xs = np.nonzero(lab[y:y + h, x:x + w] == i)
        n = np.bincount(xs, minlength=w)
        at = np.bincount(xs, ys, minlength=w) / np.maximum(n, 1) + y
        step = max(1, int(1.5 * k))
        pts = [(x + a, float(np.median(at[a:a + step][n[a:a + step] > 0]))) for a in range(0, w, step) if n[a:a + step].any()]
        if len(pts) > 1:
            pieces.append(np.array(pts, float))
    pieces.sort(key=lambda p: p[0, 0])
    out = []
    for p in pieces:
        best, near = None, 1.0 * k
        for c in out:
            gap = p[0, 0] - c[-1, 0]
            if not -2 * k < gap < JOIN * k:
                continue
            tail = c[-6:]
            slope = np.polyfit(tail[:, 0], tail[:, 1], 1)[0] if len(tail) > 2 else 0
            off = abs(c[-1, 1] + np.clip(slope, -.08, .08) * gap - p[0, 1])
            if off < near:
                best, near = c, off
        if best is None:
            out.append(p)
        else:
            i = next(i for i, c in enumerate(out) if c is best)
            out[i] = np.vstack([best, p])
    return [c for c in out if c[-1, 0] - c[0, 0] > LONG * m.shape[1]]


def field(lines, along, across, k):
    """A smooth shift for the whole page that makes every line straight. Values sit on a coarse grid."""
    cell = 9 * k
    nx, ny = int(np.ceil(along / cell)) + 1, int(np.ceil(across / cell)) + 1
    if nx * ny > 2600:
        return None
    rows, rhs = [], []

    def add(terms, value):
        r = np.zeros(nx * ny)
        for j, w in terms:
            r[j] += w
        rows.append(r)
        rhs.append(value)

    for c in lines:
        goal = float(np.median(c[:, 1]))
        for a, b in c[:: max(1, len(c) // 60)]:
            u, v = a / cell, goal / cell
            i, j = min(int(u), nx - 2), min(int(v), ny - 2)
            u, v = u - i, v - j
            add([(j * nx + i, (1 - u) * (1 - v)), (j * nx + i + 1, u * (1 - v)), ((j + 1) * nx + i, (1 - u) * v), ((j + 1) * nx + i + 1, u * v)], b - goal)
    for j in range(ny):
        for i in range(nx):
            n = j * nx + i
            if 0 < i < nx - 1:
                add([(n - 1, .1), (n, -.2), (n + 1, .1)], 0)
            if 0 < j < ny - 1:
                add([(n - nx, .1), (n, -.2), (n + nx, .1)], 0)
            add([(n, .004)], 0)  # far from every line nothing moves
    a = np.array(rows)
    g = np.linalg.solve(a.T @ a, a.T @ np.array(rhs)).reshape(ny, nx)
    a, b = np.meshgrid(np.arange(along, dtype=np.float32) / cell, np.arange(across, dtype=np.float32) / cell)
    return cv2.remap(g.astype(np.float32), a, b, cv2.INTER_LINEAR)


def straighten(img, k, rules):
    """Bends the page back until its ruled lines are straight. Returns the picture and the largest shift in mm."""
    h, w = img.shape[:2]
    hm, vm = rules(img)
    hs, vs = chains(hm, k, True), chains(vm, k, False)
    bend = max([float(np.ptp(np.percentile(c[:, 1], (3, 97)))) for c in hs + vs] or [0]) / k
    if len(hs) + len(vs) < 3 or not .35 < bend < 12:
        return img, 0.0
    dy = field(hs, w, h, k) if len(hs) > 1 else None
    dx = field(vs, h, w, k) if len(vs) > 1 else None
    x, y = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    if dy is not None:
        y = y + dy
    if dx is not None:
        x = x + dx.T
    return cv2.remap(img, x, y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=(255, 255, 255)), round(bend, 2)
