"""Straightens a photographed or scanned page and evens out its light.

Usage: clean.py RAW OUT_PNG OUT_JSON [CORNERS_JSON]
CORNERS_JSON holds four [x, y] points in raw pixels: top left, top right, bottom right, bottom left.
A page that is already clean passes through unchanged.
"""
import json
import pathlib
import sys

import cv2
import numpy as np

import analyze
import flatten

A4 = 297 / 210


def order(q):
    q = np.asarray(q, np.float64).reshape(4, 2)
    c = q.mean(0)
    q = q[np.argsort(np.arctan2(q[:, 1] - c[1], q[:, 0] - c[0]))]  # clockwise on screen
    return np.roll(q, -int(np.argmin(q.sum(1))), axis=0)


def refine(gray, q):
    """Fits a line to the paper's edge along each side, then intersects the lines."""
    g = cv2.GaussianBlur(gray, (0, 0), 2).astype(np.float32)
    h, w = g.shape
    reach = max(6, int(.012 * max(h, w)))
    lines = []
    for i in range(4):
        a, b = q[i], q[(i + 1) % 4]
        d = (b - a) / np.linalg.norm(b - a)
        inward = np.array([-d[1], d[0]])  # points into the page for clockwise corners
        pts = []
        for t in np.linspace(.06, .94, 60):
            c = a + (b - a) * t
            s = np.arange(-reach, reach + 1)
            xy = c + s[:, None] * inward
            if (xy < 1).any() or (xy[:, 0] > w - 2).any() or (xy[:, 1] > h - 2).any():
                continue
            v = cv2.remap(g, xy[:, 0].astype(np.float32), xy[:, 1].astype(np.float32), cv2.INTER_LINEAR).ravel()
            grad = v[4:] - v[:-4]  # paper is brighter than the desk
            k = int(grad.argmax())
            if grad[k] > 12:
                pts.append(c + (s[k] + 2) * inward)
        if len(pts) < 15:
            lines.append((a, d))
            continue
        vx, vy, x0, y0 = cv2.fitLine(np.float32(pts), cv2.DIST_HUBER, 0, .01, .01).ravel()
        lines.append((np.array([x0, y0], np.float64), np.array([vx, vy], np.float64)))
    out = []
    for i in range(4):
        (p, r), (o, s) = lines[i - 1], lines[i]
        den = r[0] * s[1] - r[1] * s[0]
        if abs(den) < 1e-6:
            return q
        out.append(p + r * (((o - p)[0] * s[1] - (o - p)[1] * s[0]) / den))
    out = np.array(out)
    return out if np.abs(out - q).max() < 3 * reach else q


def find_page(img):
    """The four corners of a sheet of paper lying on something darker, or None."""
    h, w = img.shape[:2]
    f = 900 / max(h, w)
    small = cv2.GaussianBlur(cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA), (0, 0), 1.5)
    lab = cv2.cvtColor(small, cv2.COLOR_BGR2LAB)
    masks = [cv2.threshold(lab[:, :, 0], 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]]
    masks.append(cv2.dilate(cv2.Canny(small, 30, 90), np.ones((3, 3), np.uint8)))
    best, best_area = None, .2 * small.shape[0] * small.shape[1]
    for m in masks:
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
        for c in cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
            hull = cv2.convexHull(c)
            if cv2.contourArea(hull) < best_area:
                continue
            for eps in (.015, .025, .04, .06):
                q = cv2.approxPolyDP(hull, eps * cv2.arcLength(hull, True), True)
                if len(q) == 4:
                    area = cv2.contourArea(q)
                    if area > best_area and area > .85 * cv2.contourArea(hull):
                        best, best_area = order(q), area
                    break
    if best is None:
        return None
    H, W = small.shape[:2]
    inside = (best[:, 0] > 3) & (best[:, 0] < W - 4) & (best[:, 1] > 3) & (best[:, 1] < H - 4)
    # A sheet that touches the frame on every side is a scan, and its corners are the image's.
    if best_area > .97 * H * W or inside.sum() < 2:
        return None
    return refine(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (best + .5) / f)


def page_shape(q, shape):
    """Height divided by width of the real sheet, corrected for perspective (Zhang and He, 2007)."""
    h, w = shape[:2]
    m1, m2, m4, m3 = [np.array([p[0] - w / 2, p[1] - h / 2, 1.0]) for p in q]  # tl, tr, br, bl
    top = (np.linalg.norm(q[1] - q[0]) + np.linalg.norm(q[2] - q[3])) / 2
    side = (np.linalg.norm(q[3] - q[0]) + np.linalg.norm(q[2] - q[1])) / 2
    ratio = side / top
    k2 = np.dot(np.cross(m1, m4), m3) / np.dot(np.cross(m2, m4), m3)
    k3 = np.dot(np.cross(m1, m4), m2) / np.dot(np.cross(m3, m4), m2)
    n2, n3 = k2 * m2 - m1, k3 * m3 - m1
    long = max(h, w)

    def seen_with(f):
        a = (n2[0] ** 2 + n2[1] ** 2) / f ** 2 + n2[2] ** 2
        b = (n3[0] ** 2 + n3[1] ** 2) / f ** 2 + n3[2] ** 2
        return float(np.sqrt(b / a))

    # The four corners also tell the lens, but corners that are a few pixels off tell it badly, and a wrong lens squeezes the
    # page. So the plain measure and every usual phone lens have a say: a sheet that can be A4 is A4.
    views = [ratio] + [seen_with(f * long) for f in (.6, .7, .8, 1, 1.3, 1.6)]
    for r in (A4, 1 / A4):
        if min(views) * .97 < r < max(views) * 1.03:
            return r
    if abs(n2[2] * n3[2]) > 1e-9:
        f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2])
        ratio = seen_with(float(np.clip(np.sqrt(max(f2, 0)), .6 * long, 1.6 * long)))
    for r in (A4, 1 / A4):
        if abs(ratio / r - 1) < .09:
            return r
    return ratio


def paper(img):
    """Colour of the bare paper at every point. Ink, table headers and logos are bridged over."""
    h, w = img.shape[:2]
    f = 420 / max(h, w)
    small = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41))  # about 29 mm on A4
    bg = cv2.morphologyEx(cv2.medianBlur(small, 3), cv2.MORPH_CLOSE, k)
    bg = cv2.GaussianBlur(bg, (0, 0), 7)
    return cv2.resize(bg, (w, h), interpolation=cv2.INTER_CUBIC).astype(np.float32)


def skew(gray):
    """Angle in degrees that makes text rows sharpest."""
    f = 1000 / max(gray.shape)
    g = cv2.resize(gray, None, fx=f, fy=f, interpolation=cv2.INTER_AREA).astype(np.float32)
    ink = np.clip(cv2.GaussianBlur(g, (0, 0), 15) - g - 6, 0, None)
    ink = np.minimum(ink, np.percentile(ink, 99.5) + 1)
    h, w = ink.shape

    def sharp(a):
        r = cv2.warpAffine(ink, cv2.getRotationMatrix2D((w / 2, h / 2), a, 1), (w, h))
        return float(np.square(np.diff(r[h // 20:-h // 20].sum(1))).sum() + np.square(np.diff(r.sum(0))).sum() * .3)

    best = max(np.arange(-8, 8.01, .5), key=sharp)
    for step in (.1, .02):
        best = max(np.arange(best - 5 * step, best + 5.01 * step, step), key=sharp)
    return float(best)


def is_design(bg):
    """Large coloured areas that no shadow explains. A shadow darkens white paper but does not colour it."""
    small = cv2.resize(bg, None, fx=.1, fy=.1, interpolation=cv2.INTER_AREA)
    white = small.reshape(-1, 3)[small.min(2).ravel() >= np.percentile(small.min(2), 95)].mean(0)
    even = np.clip(small / np.maximum(white, 60), 0, 1.2)
    return float(((even.max(2) - even.min(2)) / np.maximum(even.max(2), .05) > .16).mean()) > .06, white


def even_light(img):
    bg = paper(img)
    design, white = is_design(bg)
    if design:
        # Evening out the light would wash the artwork out, so only the tint of the light is removed.
        if white.min() > 236 or white.min() < 150:
            return img, False
        return np.clip(img.astype(np.float32) / white * 255, 0, 255).astype(np.uint8), True
    level = np.percentile(bg, 5, axis=(0, 1))
    uneven = float((np.percentile(bg, 98, axis=(0, 1)) - np.percentile(bg, 2, axis=(0, 1))).max())
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    noise = float(np.median(np.abs(g - cv2.medianBlur(g.astype(np.uint8), 3)))) * 1.48
    if uneven < 6 and level.min() > 244 and noise < 1.5:
        return img, False
    out = np.clip(img.astype(np.float32) / np.maximum(bg, 30) * 255, 0, 255)
    if noise >= 1:
        out = cv2.bilateralFilter(out.astype(np.float32), 5, 22, 2.2)
    dark = 255 - out.min(2)
    ink = dark[dark > max(25, 5 * noise)]
    if ink.size > 500:
        # The darkest strokes become dark again, and everything paler rises in the same proportion.
        top = float(np.percentile(ink, 97))
        if top < 195:
            out = 255 - (255 - out) * min(215 / top, 3.2)
    # Paper itself ends pure white instead of faintly speckled.
    d = 255 - out
    keep = np.clip((d.max(2, keepdims=True) - 5) / 8, 0, 1)
    return np.clip(255 - d * keep, 0, 255).astype(np.uint8), True


BENT = 1.0  # mm a ruled line strays before the paper counts as creased


def main(src, dst, info, corners=None):
    img = cv2.imread(src)
    if img is None:
        raise SystemExit('unreadable_image')
    if max(img.shape[:2]) < 900:
        raise SystemExit('image_too_small')
    h, w = img.shape[:2]
    chosen = json.loads(pathlib.Path(corners).read_text()) if corners else None
    q = order(chosen) if chosen else find_page(img)
    kind, m = 'scan', np.eye(3)
    if q is not None:
        kind = 'photo'
        ratio = page_shape(q, img.shape)
        side = max(np.linalg.norm(q[i] - q[(i + 1) % 4]) for i in range(4))
        long = int(np.clip(side, 2340, 3508))
        W, H = (round(long / ratio), long) if ratio >= 1 else (long, round(long * ratio))
        m = cv2.getPerspectiveTransform(np.float32(q), np.float32([[0, 0], [W, 0], [W, H], [0, H]]))
        img = cv2.warpPerspective(img, m, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    angle = skew(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
    H, W = img.shape[:2]
    if .06 < abs(angle) < 7.5:
        r = np.vstack([cv2.getRotationMatrix2D((W / 2, H / 2), angle, 1), [0, 0, 1]])
        img = cv2.warpAffine(img, r[:2], (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        m = r @ m
    else:
        angle = 0.0
    img, changed = even_light(img)
    if q is not None:  # a sliver of desk can remain along the edge
        e = round(.004 * max(H, W))
        img = cv2.copyMakeBorder(img[e:-e, e:-e], e, e, e, e, cv2.BORDER_REPLICATE) if is_design(paper(img))[0] else cv2.copyMakeBorder(img[e:-e, e:-e], e, e, e, e, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    bend = 0.0
    if not is_design(paper(img))[0]:
        H, W = img.shape[:2]
        k = W / analyze.page_size(W, H)[0]

        def rules(i):
            return analyze.Page(i).rules()

        # A picture that some app already brightened can still show folded paper.
        # Flat paper, however shaded, is left alone: this treatment costs it fine detail.
        if flatten.straighten(img, k, rules)[1] >= BENT:
            img = flatten.without_stains(img, k)
            for _ in range(2):  # the second look finds the lines that were too bent for the first
                img, b = flatten.straighten(img, k, rules)
                bend = max(bend, b)
                if not b:
                    break
            img = flatten.without_edges(img)
    cv2.imwrite(dst, img)
    pathlib.Path(info).write_text(json.dumps({
        'kind': kind, 'corners': None if q is None else [[round(float(x), 1), round(float(y), 1)] for x, y in q],
        'chosenBy': 'user' if chosen else 'auto', 'angle': round(angle, 2), 'relit': changed, 'bendMm': bend,
        'matrix': [round(float(v), 9) for v in (m / m[2, 2]).ravel()], 'rawWidth': w, 'rawHeight': h}))


if __name__ == '__main__':
    main(*sys.argv[1:5])
