"""Finds what is drawn rather than printed: signatures, round stamps, QR codes and tick boxes.

Each one is cut out with a transparent background, so it can lie over text and be moved or left out,
and is then erased from the page image, so nothing later mistakes it for text.
"""
import cv2
import numpy as np


def ink_of(p, level=45):
    return (np.abs(p.img.astype(np.int16) - p.bg).max(2) > level).astype(np.uint8)


def cutout(p, mask, box):
    """BGRA picture of the ink inside mask, without the paper."""
    x, y, w, h = box
    roi, m = p.img[y:y + h, x:x + w].astype(np.float32), mask[y:y + h, x:x + w] > 0
    d = np.abs(roi - p.bg).max(2)
    ink = np.median(roi[m & (d >= np.percentile(d[m], 70))], axis=0)
    full = max(float(np.abs(ink - p.bg).max()), 1)
    alpha = np.where(cv2.dilate(m.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0, np.clip(d / full, 0, 1), 0)
    solid = np.clip((roi - p.bg * (1 - alpha[..., None])) / np.maximum(alpha[..., None], .05), 0, 255)
    return np.dstack([np.where(alpha[..., None] > .05, solid, ink), alpha * 255]).astype(np.uint8)


def erase(p, mask):
    p.img[cv2.dilate(mask, np.ones((5, 5), np.uint8)) > 0] = p.bg


def bounds(mask):
    ys, xs = np.where(mask)
    return int(xs.min()), int(ys.min()), int(np.ptp(xs)) + 1, int(np.ptp(ys)) + 1


def same_ink(p, comp, near):
    """Neighbouring pieces in the colour of the mark, such as the text inside a stamp. Black text under it is left alone."""
    lab = cv2.cvtColor(p.img, cv2.COLOR_BGR2LAB).astype(np.int16)
    colour = np.median(lab[comp > 0], axis=0)
    grey = np.abs(colour[1:] - 128).max() < 12
    close = np.abs(lab[..., 1:] - colour[1:]).max(2) < (9 if grey else 22)
    if not grey:
        close &= np.abs(lab[..., 1:] - 128).max(2) > 8
    return ((near > 0) & (ink_of(p, 30) > 0) & close).astype(np.uint8)


def stamps_and_signatures(p, rules):
    """rules: the horizontal and vertical strokes. A short piece of a pen stroke looks straight too, so only long ones count."""
    found = []
    ink = ink_of(p)
    for m, side in zip(rules, (2, 3)):
        n, _, st, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
        for s in st[1:]:
            if s[side] > p.px(28) and s[5 - side] < p.px(1.6):
                ink[max(0, s[1] - 2):s[1] + s[3] + 2, max(0, s[0] - 2):s[0] + s[2] + 2] = 0
    # Small gaps in a pen stroke or a worn ring do not end it.
    loose = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(loose, connectivity=8)
    for i in range(1, n):
        x, y, w, h, area = (int(v) for v in st[i])
        if h < p.px(7) or w < p.px(12) or h > p.px(65) or w > p.px(95):
            continue
        comp = (lab == i).astype(np.uint8)
        part = comp[y:y + h, x:x + w]
        thick = 2 * float(np.percentile(cv2.distanceTransform(part, cv2.DIST_L2, 3)[part > 0], 98))
        hull = cv2.convexHull(np.column_stack(np.where(part))[:, ::-1])
        filled = cv2.contourArea(hull)
        round_ = filled / (np.pi / 4 * w * h)
        if .8 < w / h < 1.25 and h > p.px(16) and .93 < round_ < 1.07 and area < .45 * filled:
            disc = cv2.fillConvexPoly(np.zeros_like(comp), hull + [x, y], 1)
            mask = same_ink(p, comp, disc) | comp
            kind = 'stamp'
        elif area < .2 * w * h and thick < .1 * h and w > 1.2 * h and thick < p.px(1.4):
            # A frame or a chart line is thin too, but it is made of straight pieces.
            if hollow(part):
                continue
            # A flourish under or beside the name is part of the signature.
            near = np.zeros_like(comp)
            near[max(0, y - h // 4):y + h + h // 4, max(0, x - h // 4):x + w + h // 4] = 1
            mask, kind = with_flourish(lab, st, near, comp, same_ink(p, comp, near)), 'signature'
        else:
            continue
        found.append((kind, bounds(mask), mask))
    # The inner ring of a stamp is part of the stamp.
    return [f for f in found if not any(g is not f and inside(f[1], g[1]) and (g[0] == 'stamp') for g in found)]


def inside(a, b):
    return a[0] >= b[0] and a[1] >= b[1] and a[0] + a[2] <= b[0] + b[2] and a[1] + a[3] <= b[1] + b[3]


def with_flourish(lab, st, near, comp, alike):
    """Adds the pieces that lie wholly beside the signature and have its colour, unless they are as small as letters."""
    mask = comp.copy()
    h = bounds(comp)[3]
    for i in np.unique(lab[near > 0]):
        x, y, w, tall, area = (int(v) for v in st[i])
        if i == 0 or max(w, tall) < .7 * h or not near[y:y + tall, x:x + w].all():
            continue
        piece = lab[y:y + tall, x:x + w] == i
        if alike[y:y + tall, x:x + w][piece].mean() > .6 and area < .3 * max(w * tall, w * h / 4):
            mask[y:y + tall, x:x + w][piece] = 1
    return mask


def dashed_lines(p):
    """Rows of short strokes at even distances: a line to write on. They are too broken to be found as rules."""
    ink = ink_of(p)
    n, _, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    bits = sorted((int(y + h / 2), int(x), int(w), int(h)) for x, y, w, h, _ in st[1:] if h <= p.px(.9) and w <= p.px(5))
    out, row = [], []
    for b in bits + [(10 ** 9, 0, 0, 0)]:
        if row and b[0] - row[-1][0] > 1:
            for run in even_runs(sorted(row, key=lambda r: r[1]), p.px(4)):
                x0, x1 = run[0][1], run[-1][1] + run[-1][2]
                width = float(np.median([r[2] for r in run]))
                thick = float(np.median([r[3] for r in run]))
                if len(run) < 10 or x1 - x0 < p.px(15):
                    continue
                y = float(np.median([r[0] for r in run]))
                roi = p.img[int(y) - 1:int(y) + 2, x0:x1].reshape(-1, 3).astype(np.float32)
                d = np.abs(roi - p.bg).max(1)
                out.append({'px': (x0, int(y - thick / 2) - 1, x1 - x0, int(thick) + 3), 'y': y, 'thick': thick, 'style': 'dashed' if width > 1.7 * thick else 'dotted', 'colour': np.median(roi[d >= np.percentile(d, 80)], axis=0)})
            row = []
        row.append(b)
    return out


def even_runs(row, widest):
    runs, cur = [], [row[0]]
    for r in row[1:]:
        if r[1] - (cur[-1][1] + cur[-1][2]) <= widest and abs(r[2] - cur[-1][2]) <= max(3, .5 * cur[-1][2]):
            cur.append(r)
        else:
            runs.append(cur)
            cur = [r]
    runs.append(cur)
    # Text full stops are far apart and uneven; a dashed line is regular.
    return [c for c in runs if len(c) > 3 and np.std(np.diff([r[1] for r in c])) < .25 * np.mean(np.diff([r[1] for r in c]))]


def hollow(part):
    h, w = part.shape
    rows, cols = part.sum(1).max() / w, part.sum(0).max() / h
    return rows > .85 or cols > .85


def qr_codes(p):
    ok, quads = cv2.QRCodeDetector().detectMulti(p.img)[:2]
    out = []
    for q in quads if ok else []:
        x, y, w, h = cv2.boundingRect(q.astype(np.int32))
        if min(w, h) < p.px(8) or not .8 < w / h < 1.25:
            continue
        m = max(2, round(w * .02))
        out.append((max(0, x - m), max(0, y - m), w + 2 * m, h + 2 * m))
    return out


def tick_boxes(p):
    """Small empty or ticked squares, usually beside a choice on a form."""
    out = []
    ink = ink_of(p, 60)
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    for i in range(1, n):
        x, y, w, h, _ = (int(v) for v in st[i])
        if not (p.px(2.4) <= w <= p.px(7) and .87 < w / h < 1.15):
            continue
        part = (lab[y:y + h, x:x + w] == i).astype(np.uint8)
        t = max(2, p.px(.45))
        sides = [part[:t].max(0).mean(), part[-t:].max(0).mean(), part[:, :t].max(1).mean(), part[:, -t:].max(1).mean()]
        if min(sides) < .9:
            continue
        line = next((k for k in range(1, w // 3) if part[h // 5:-h // 5, k].mean() < .5), w // 4)
        inner = ink[y + line + 2:y + h - line - 2, x + line + 2:x + w - line - 2]
        fill = inner.mean() if inner.size else 1
        if fill > .6:
            continue
        frame = p.img[y:y + h, x:x + w][part > 0]
        tick = None
        if fill > .04:
            q = p.img[y + line + 2:y + h - line - 2, x + line + 2:x + w - line - 2][inner > 0].astype(np.float32)
            tick = np.median(q[np.abs(q - p.bg).max(1) >= np.percentile(np.abs(q - p.bg).max(1), 60)], axis=0)
        edge = p.img[y + h // 4:y + h - h // 4, x:x + max(1, line)].reshape(-1, 3).astype(np.float32)
        out.append({'px': (x, y, w, h), 'line': line, 'colour': np.median(edge if edge.size else frame, axis=0), 'tick': tick})
    return out
