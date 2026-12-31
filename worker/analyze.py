"""Finds the structure of a clean page image: fills, rules, tables, pictures and text segments.

Usage: analyze.py [--mode=clean|layered] IMAGE OUT_DIR [WIDTH_MM HEIGHT_MM [PDF PAGE]]   ->  OUT_DIR/layout.json, pictures and numbered crop sheets
All output geometry is in millimetres. Text is only read here, never interpreted.
"""
import hashlib
import json
import pathlib
import sys
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

import artwork
import marks
import ocr
import pdf_layer

A4 = (210.0, 297.0)


def page_size(w, h):
    a, b = (A4 if h >= w else A4[::-1])
    if abs((h / w) / (b / a) - 1) < .02:
        return a, b
    long = 297.0
    return (round(long * w / h, 2), long) if h >= w else (long, round(long * h / w, 2))


def hexcolor(bgr):
    b, g, r = (int(round(float(v))) for v in bgr)
    return f'#{r:02x}{g:02x}{b:02x}'


def comps(mask):
    n, _, st, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    return [tuple(int(v) for v in st[i]) for i in range(1, n)]


def merge(vals, tol):
    out = []
    for v in sorted(vals):
        if out and v - out[-1][-1] <= tol:
            out[-1].append(v)
        else:
            out.append([v])
    return [sum(g) / len(g) for g in out]


class Page:
    def __init__(self, img, size=None):
        self.img = img
        self.seen = img.copy()  # what the reader is shown; marks are erased from img only
        self.h, self.w = img.shape[:2]
        self.wmm, self.hmm = size or page_size(self.w, self.h)
        self.k = self.w / self.wmm  # pixels per mm
        self.gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        small = img[::4, ::4].reshape(-1, 3)
        q, c = np.unique(small // 8, axis=0, return_counts=True)
        top = q[c.argmax()]
        self.bg = np.median(small[(small // 8 == top).all(1)], axis=0)
        if c.max() < .25 * len(small):
            # A photographed design: no exact colour dominates. The paper is the lightest colour that covers a good part of it.
            soft = cv2.GaussianBlur(cv2.resize(img, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA), (0, 0), 3).reshape(-1, 3)
            q, c = np.unique(soft // 20, axis=0, return_counts=True)
            wide = q[c > .1 * len(soft)]
            if len(wide):
                light = wide[wide.sum(1).argmax()]
                self.bg = np.median(soft[(np.abs((soft // 20).astype(int) - light) <= 1).all(1)], axis=0)

    def mm(self, x, y, w, h):
        return {'x': round(x / self.k, 3), 'y': round(y / self.k, 3), 'w': round(w / self.k, 3), 'h': round(h / self.k, 3)}

    def px(self, mm):
        return max(1, int(round(mm * self.k)))

    def rules(self):
        """Thin straight strokes of either polarity, on paper or on a fill."""
        g, t = self.gray, self.px(1.3) | 1
        out = {}
        for d in 'hv':
            thin = (1, t) if d == 'h' else (t, 1)
            long = (self.px(7), 1) if d == 'h' else (1, self.px(5))
            k = cv2.getStructuringElement(cv2.MORPH_RECT, thin)
            hat = cv2.max(cv2.morphologyEx(g, cv2.MORPH_TOPHAT, k), cv2.morphologyEx(g, cv2.MORPH_BLACKHAT, k))
            m = (hat > 22).astype(np.uint8) * 255
            # A border between a dark header and white paper is a step, not a stroke.
            a = g.astype(np.int16)
            step = np.zeros_like(m)
            if d == 'h':
                step[3:-3] = (np.abs(a[6:] - a[:-6]) > 30) * 255
            else:
                step[:, 3:-3] = (np.abs(a[:, 6:] - a[:, :-6]) > 30) * 255
            m |= cv2.morphologyEx(step, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, long))
            close = (3, 1) if d == 'h' else (1, 3)
            m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, close))
            m = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, long))
            out[d] = m
        return out['h'], out['v']

    def fills(self):
        diff = np.abs(cv2.medianBlur(self.img, 5).astype(np.int16) - self.bg).max(2)
        m = (diff > 9).astype(np.uint8) * 255
        k = cv2.getStructuringElement(cv2.MORPH_RECT, (self.px(3), self.px(3)))
        close = cv2.getStructuringElement(cv2.MORPH_RECT, (self.px(.6), self.px(.6)))
        return cv2.morphologyEx(cv2.morphologyEx(m, cv2.MORPH_CLOSE, close), cv2.MORPH_OPEN, k)


def stroke(p, mask_box, horizontal):
    """Colour and thickness of a rule, sampled across it at several places."""
    x, y, w, h = mask_box
    pad = p.px(.6)
    if horizontal:
        s = p.img[max(0, y - pad):y + h + pad, x + w // 10:x + w - w // 10].astype(np.float32)
        prof = np.median(s, axis=1)
    else:
        s = p.img[y + h // 10:y + h - h // 10, max(0, x - pad):x + w + pad].astype(np.float32)
        prof = np.median(s, axis=0)
    side = np.minimum(np.abs(prof - prof[0]).max(1), np.abs(prof - prof[-1]).max(1))
    peak = int(side.argmax())
    width = float(side.sum() / max(side.max(), 1))
    return {'color': hexcolor(prof[peak]), 'widthMm': round(width / p.k, 3), 'style': 'solid'}


def find_tables(p, hm, vm):
    union = cv2.dilate(cv2.bitwise_or(hm, vm), np.ones((5, 5), np.uint8))
    tables, used = [], []
    for x, y, w, h, _ in comps(union):
        hs = [c for c in comps(hm[y:y + h, x:x + w])]
        vs = [c for c in comps(vm[y:y + h, x:x + w])]
        # A real border runs through the table; aligned digits only imitate a short one.
        # Crisp borders can break where they cross, so pieces on one line count together.
        def solid(cs, pos, size, full):
            return [c for c in cs if c[size] > .4 * full or sum(o[size] for o in cs if abs(o[pos] + o[5 - size] / 2 - c[pos] - c[5 - size] / 2) <= 3) > .8 * full]

        hs, vs = solid(hs, 1, 2, w), solid(vs, 0, 3, h)
        if len(hs) < 2 or len(vs) < 2:
            continue
        # Two lines closer than 2 mm are one border, seen double in a slanted or blurred picture.
        ys = merge([y + c[1] + c[3] / 2 for c in hs], p.px(2))
        xs = merge([x + c[0] + c[2] / 2 for c in vs], p.px(2))
        if len(ys) < 2 or len(xs) < 2:
            continue
        # The typical line, because one beside a dark header picks up some of its colour.
        each = [stroke(p, (x + c[0], y + c[1], c[2], c[3]), True) for c in hs] + [stroke(p, (x + c[0], y + c[1], c[2], c[3]), False) for c in vs]
        each.sort(key=lambda s: sum(int(s['color'][i:i + 2], 16) for i in (1, 3, 5)))
        st = each[len(each) // 2]
        tables.append({'xs': xs, 'ys': ys, 'stroke': st})
        used.append((x, y, w, h))
    return tables, used


def without_letters(p, vm, used):
    """The stem of a large I or an alef is as straight as a rule, but it has letters right beside it."""
    dark = np.abs(p.img.astype(np.int16) - p.bg).max(2) > 60
    for x, y, w, h, _ in comps(vm):
        if h > p.px(12) or any(u[0] - 4 <= x <= u[0] + u[2] + 4 and u[1] - 4 <= y <= u[1] + u[3] + 4 for u in used):
            continue
        near = p.px(1.6)
        left, right = dark[y:y + h, max(0, x - near):max(0, x - 3)], dark[y:y + h, x + w + 3:x + w + near]
        if left.sum() + right.sum() > .15 * h * near:
            vm[y:y + h, x:x + w] = 0


def segments(p, ink, regions):
    """regions: cells first, then the whole page with tables masked out."""
    out = []
    for region in regions:
        x, y, w, h = region['px']
        m = ink[y:y + h, x:x + w]
        if not m.any():
            continue
        gap = p.px(5) if region['cell'] is not None else p.px(3.6)
        rows = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_RECT, (gap, 1)))
        rows = cv2.dilate(rows, cv2.getStructuringElement(cv2.MORPH_RECT, (1, p.px(.5))))
        boxes = [list(c[:4]) for c in comps(rows)]
        # Dots and marks above or below a line join the line they overlap horizontally.
        boxes.sort(key=lambda b: -b[2] * b[3])
        lines = []
        for b in boxes:
            for l in lines:
                ov = min(l[0] + l[2], b[0] + b[2]) - max(l[0], b[0])
                vgap = max(l[1], b[1]) - min(l[1] + l[3], b[1] + b[3])
                if ov > .5 * b[2] and vgap < p.px(.5) and b[3] < .6 * l[3]:
                    X, Y = min(l[0], b[0]), min(l[1], b[1])
                    l[2], l[3] = max(l[0] + l[2], b[0] + b[2]) - X, max(l[1] + l[3], b[1] + b[3]) - Y
                    l[0], l[1] = X, Y
                    break
            else:
                lines.append(b)
        for bx, by, bw, bh in lines:
            q = m[by:by + bh, bx:bx + bw]
            ys, xs = np.where(q)
            if len(xs) < 6:
                continue
            X, Y = x + bx + xs.min(), y + by + ys.min()
            W, H = int(np.ptp(xs)) + 1, int(np.ptp(ys)) + 1
            if H < p.px(.35):
                continue
            out.append({'px': (int(X), int(Y), W, H), 'cell': region['cell'], 'fill': region['fill']})
    out.sort(key=lambda s: (s['px'][1] // p.px(4), s['px'][0]))
    return out


def crop(p, box, pad):
    x, y, w, h = box
    a = p.seen[max(0, y - pad):y + h + pad, max(0, x - pad):x + w + pad]
    return a if a.size else p.seen[y:y + h, x:x + w]


def for_ocr(p, s):
    """Dark text on white, letters about 60 px tall including their marks."""
    if 'gray' in s:
        g = s['gray']
    else:
        x, y, w, h = s['px']
        pad = p.px(.35)
        a = p.img[max(0, y - pad):y + h + pad, max(0, x - pad):x + w + pad].astype(np.float32)
        d = np.abs(a - s['bg']).max(2)
        top = max(float(np.percentile(d, 99.5)), 1)
        g = 255 - np.clip(d / top, 0, 1) * 255
    scale = np.clip(p.px(3.6) and 34 / p.px(3.6) * 1.6, 1, 3)
    if g.shape[0] * scale > 170:  # a headline; both engines are trained on ordinary letters
        scale = 110 / g.shape[0]
    g = cv2.resize(g, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    g = np.clip(g, 0, 255).astype(np.uint8)
    pad = 14
    tess = cv2.copyMakeBorder(g, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=255)
    pdl = cv2.copyMakeBorder(g, 3, 3, 8, 8, cv2.BORDER_CONSTANT, value=255)
    return cv2.cvtColor(tess, cv2.COLOR_GRAY2BGR), cv2.cvtColor(pdl, cv2.COLOR_GRAY2BGR)


def sheets(p, segs, out):
    """Numbered zoomed crops for the vision model: it answers by number, never by coordinates."""
    rows = []
    for s in segs:
        c = crop(p, s['px'], p.px(.8))
        f = min(2.0, 1500 / c.shape[1])
        c = cv2.resize(c, None, fx=f, fy=f, interpolation=cv2.INTER_CUBIC)
        row = np.full((max(c.shape[0], 34) + 14, 1660, 3), 255, np.uint8)
        cv2.putText(row, s['id'], (8, 30), cv2.FONT_HERSHEY_SIMPLEX, .8, (0, 0, 200), 2)
        row[7:7 + c.shape[0], 120:120 + c.shape[1]] = c
        row[-1] = 200
        rows.append(row)
    files, cur, height = [], [], 0
    for r in rows + [None]:
        if r is None or height + r.shape[0] > 2000:
            if cur:
                name = f'sheet-{len(files) + 1}.png'
                cv2.imwrite(str(out / name), np.vstack(cur))
                files.append(name)
            cur, height = [], 0
        if r is not None:
            cur.append(r)
            height += r.shape[0]
    return files


def around(t, pad):
    """The strength of the ink in and just around one line of text."""
    x, y, w, h = t['px']
    ax, ay = t['at']
    a = np.pad(t['amount'], pad)
    return a[y - ay:y - ay + h + 2 * pad, x - ax:x - ax + w + 2 * pad]


def save_picture(out, img):
    buf = cv2.imencode('.png', img)[1].tobytes()
    name = hashlib.sha256(buf).hexdigest()
    (out / f'{name}.png').write_bytes(buf)
    return f'sha256:{name}'


def loose_pictures(p, taken):
    """Small pictures on plain paper beside the artwork, such as icons. Holes and inner shapes belong to them."""
    d = (np.abs(p.img.astype(np.int16) - p.bg).max(2) > 12).astype(np.uint8)
    d = cv2.morphologyEx(cv2.morphologyEx(d, cv2.MORPH_CLOSE, np.ones((p.px(.5), p.px(.5)), np.uint8)), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    out = []
    for x, y, w, h, area in comps(d):
        if min(w, h) < p.px(4) or w * h > .04 * p.w * p.h or area < .15 * w * h:
            continue
        if any(x < t[0] + t[2] and t[0] < x + w and y < t[1] + t[3] and t[1] < y + h for t in taken):
            continue
        # Something inside the artwork is part of it. A loose picture has paper all around.
        o = p.px(1)
        around_it = p.img[max(0, y - o):y + h + o, max(0, x - o):x + w + o].astype(np.int16)
        t = p.px(.4)
        ring = np.concatenate([around_it[:t].reshape(-1, 3), around_it[-t:].reshape(-1, 3), around_it[:, :t].reshape(-1, 3), around_it[:, -t:].reshape(-1, 3)])
        if (np.abs(ring - p.bg).max(1) < 20).mean() < .9:
            continue
        out.append({'px': (x, y, w, h)})
    return out


def merged_rules(rules):
    """The two edges of a thick coloured rule can be found as rules of their own."""
    out = []
    for r in sorted(rules, key=lambda r: -r['stroke']['widthMm']):
        for o in out:
            flat = r['from'][1] == r['to'][1]
            if flat != (o['from'][1] == o['to'][1]):
                continue
            i, j = (0, 1) if flat else (1, 0)
            gap = abs(r['from'][j] - o['from'][j])
            shared = min(r['to'][i], o['to'][i]) - max(r['from'][i], o['from'][i])
            if gap < max(.45, o['stroke']['widthMm']) and shared > .8 * (r['to'][i] - r['from'][i]):
                o['at'].append(r['from'][j])
                break
        else:
            out.append({**r, 'at': [r['from'][r['from'][1] == r['to'][1]]]})
    for o in out:
        j = 1 if o['from'][1] == o['to'][1] else 0
        at = o.pop('at')
        middle = round((min(at) + max(at)) / 2, 3)
        o['from'][j] = o['to'][j] = middle
    return out


def find_pictures(p, fillmask, used):
    """Solid blobs that are not a table. A flat rectangle is a panel, anything else is a picture."""
    pictures, panels = [], []
    for x, y, w, h, area in comps(fillmask):
        if any(x < u[0] + u[2] and u[0] < x + w and y < u[1] + u[3] and u[1] < y + h for u in used):
            continue
        if w < p.px(4) or h < p.px(4):
            continue
        roi = p.img[y:y + h, x:x + w].reshape(-1, 3).astype(np.int16)
        med = np.median(roi, axis=0)
        flat = (np.abs(roi - med).max(1) < 14).mean()
        if flat > .8 and area > .95 * w * h:
            panels.append({'px': (x, y, w, h), 'color': hexcolor(med), 'bg': med})
        else:
            o = p.px(.6)
            x0, y0 = max(0, x - o), max(0, y - o)
            d = np.abs(p.img[y0:y + h + o, x0:x + w + o].astype(np.int16) - p.bg).max(2) > 12
            ys, xs = np.where(d)
            pictures.append({'px': (int(x0 + xs.min()), int(y0 + ys.min()), int(np.ptp(xs)) + 1, int(np.ptp(ys)) + 1)})
    return pictures, panels


def take_marks(p, out):
    """Cuts signatures, stamps, codes, tick boxes and dashed lines out of the page before its text is looked for."""
    found, ticks, dashes = [], [], []

    def keep(kind, box, picture):
        found.append({'kind': kind, 'box': p.mm(*box), 'px': [int(v) for v in box], 'asset': save_picture(out, picture)})

    for box in marks.qr_codes(p):
        x, y, w, h = box
        keep('qr', box, p.img[y:y + h, x:x + w])
        ring = np.concatenate([p.img[y, x:x + w], p.img[min(p.h, y + h) - 1, x:x + w]])
        p.img[y:y + h, x:x + w] = np.median(ring, axis=0)
    for t in marks.tick_boxes(p):
        x, y, w, h = t['px']
        ticks.append({'box': p.mm(x, y, w, h), 'px': [int(v) for v in t['px']], 'checked': t['tick'] is not None, 'stroke': {'color': hexcolor(t['colour']), 'widthMm': round(t['line'] / p.k, 3), 'style': 'solid'}, 'tick': None if t['tick'] is None else hexcolor(t['tick'])})
        p.img[max(0, y - 2):y + h + 2, max(0, x - 2):x + w + 2] = p.bg
    for l in marks.dashed_lines(p):
        x, y, w, h = l['px']
        dashes.append({'from': [round(x / p.k, 3), round((l['y'] + .5) / p.k, 3)], 'to': [round((x + w) / p.k, 3), round((l['y'] + .5) / p.k, 3)], 'stroke': {'color': hexcolor(l['colour']), 'widthMm': round(l['thick'] / p.k, 3), 'style': l['style']}})
        p.img[y - 1:y + h + 1, max(0, x - 1):x + w + 1] = p.bg
    for kind, box, mask in marks.stamps_and_signatures(p, p.rules()):
        keep(kind, box, marks.cutout(p, mask, box))
        marks.erase(p, mask)
    p.gray = cv2.cvtColor(p.img, cv2.COLOR_BGR2GRAY)
    return found, ticks, dashes


# Text printed over a picture of at least this share of the page makes it a design, not a form with a photo.
DESIGN_SHARE = .1


def design_text(p, mode, used):
    """The text boxes when the page is a design whose artwork must be kept, otherwise None."""
    if mode == 'clean':
        return None
    big = [b['px'] for b in find_pictures(p, p.fills(), used)[0] if b['px'][2] * b['px'][3] > DESIGN_SHARE * p.w * p.h]
    if not big and mode != 'layered':
        return None
    boxes = artwork.text_boxes(p.img)
    over = [b for b in boxes if any(g[0] <= b[0] + b[2] / 2 <= g[0] + g[2] and g[1] <= b[1] + b[3] / 2 <= g[1] + g[3] for g in big)]
    letters = {tuple(b): artwork.letters_in(p.img, b) for b in boxes}
    # A letter or two in the grain of a photo does not make a design. A word does.
    if mode != 'layered' and not any(letters[tuple(b)] > 3 for b in over):
        return None
    return [b for b in boxes if letters[tuple(b)]]


def run(src, out, size=None, pdf=None, mode=None):
    out.mkdir(parents=True, exist_ok=True)
    img = cv2.imread(str(src), cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit('unreadable_image')
    if max(img.shape[:2]) < 900:
        raise SystemExit('image_too_small')
    p = Page(img, size)
    found, ticks, dashes = take_marks(p, out)
    hm, vm = p.rules()
    tables, used = find_tables(p, hm, vm)
    texts, background = design_text(p, mode, used), None
    if texts is not None:
        # The artwork stays one picture. Only its text and the small loose pictures on plain paper are taken out.
        lifted, _, p.img = artwork.lift(p.img, texts, p.px)
        tables, used = [], []
        hm[:], vm[:] = 0, 0
    without_letters(p, vm, used)
    fillmask = p.fills()
    rulemask = cv2.dilate(cv2.bitwise_or(hm, vm), np.ones((5, 5), np.uint8))

    pictures, panels = find_pictures(p, fillmask, used)
    if texts is not None:
        pictures, panels = loose_pictures(p, [t['px'] for t in lifted]), []
    for b in pictures:
        x, y, w, h = b['px']
        b['asset'] = save_picture(out, p.img[y:y + h, x:x + w])
        if texts is not None:
            p.img[max(0, y - 2):y + h + 2, max(0, x - 2):x + w + 2] = p.bg
    if texts is not None:
        background = save_picture(out, p.img)

    ink = np.zeros((p.h, p.w), np.uint8)
    regions, page_free = [], np.full((p.h, p.w), 255, np.uint8)
    for ti, t in enumerate(tables):
        t['cells'] = []
        for r in range(len(t['ys']) - 1):
            for c in range(len(t['xs']) - 1):
                x0, x1, y0, y1 = t['xs'][c], t['xs'][c + 1], t['ys'][r], t['ys'][r + 1]
                m = p.px(.45)
                box = (int(x0 + m), int(y0 + m), int(x1 - x0 - 2 * m), int(y1 - y0 - 2 * m))
                roi = p.img[box[1]:box[1] + max(0, box[3]), box[0]:box[0] + max(0, box[2])].astype(np.int16)
                if not roi.size:  # too narrow to hold anything
                    t['cells'].append({'r': r, 'c': c, 'fill': None})
                    continue
                edge = np.concatenate([roi[:3].reshape(-1, 3), roi[-3:].reshape(-1, 3)])
                bg = np.median(edge, axis=0)
                d = np.abs(roi - bg).max(2)
                thr = max(40, .35 * np.percentile(d, 99.8))
                ink[box[1]:box[1] + box[3], box[0]:box[0] + box[2]] = (d > thr) * 255
                fill = None if np.abs(bg - p.bg).max() < 6 else hexcolor(bg)
                t['cells'].append({'r': r, 'c': c, 'fill': fill})
                regions.append({'px': box, 'cell': [ti, r, c], 'fill': bg})
        for r in range(len(t['ys']) - 1):  # one row, one shade, even when the light was not
            row = [c for c in t['cells'] if c['r'] == r and c['fill']]
            shades = np.array([[int(c['fill'][i:i + 2], 16) for i in (5, 3, 1)] for c in row])
            if len(row) == len(t['xs']) - 1 and np.ptp(shades, axis=0).max() < 16:
                for c in row:
                    c['fill'] = hexcolor(np.median(shades, axis=0))
        page_free[int(t['ys'][0]) - 4:int(t['ys'][-1]) + 5, int(t['xs'][0]) - 4:int(t['xs'][-1]) + 5] = 0
    for b in pictures + panels:
        x, y, w, h = b['px']
        page_free[max(0, y - 3):y + h + 3, max(0, x - 3):x + w + 3] = 0
    d = np.abs(p.img.astype(np.int16) - p.bg).max(2)
    free = ((d > 60) * 255).astype(np.uint8) & page_free & ~rulemask
    for b in panels:
        x, y, w, h = b['px']
        d = np.abs(p.img[y:y + h, x:x + w].astype(np.int16) - b['bg']).max(2)
        ink[y:y + h, x:x + w] = (d > 60) * 255
        regions.append({'px': b['px'], 'cell': None, 'fill': b['bg']})
    if texts is None:
        segs = segments(p, ink, regions)
        segs += segments(p, free, [{'px': (0, 0, p.w, p.h), 'cell': None, 'fill': p.bg}])
    else:
        segs = [{'px': t['px'], 'cell': None, 'fill': p.bg, 'ink': t['ink'], 'gray': (255 - around(t, p.px(.35)) * 255).astype(np.float32)} for t in lifted]
    segs.sort(key=lambda s: (round(s['px'][1] / p.px(3)), s['px'][0]))

    for i, s in enumerate(segs):
        s['id'], s['bg'] = f's{i + 1}', np.asarray(s.pop('fill'), np.float32)

    def read(s):
        return ocr.read(*for_ocr(p, s))

    if segs:
        read(segs[0])  # loads the model once before the threads start
    layer = method = None
    if pdf and segs:
        layer = pdf_layer.Layer(pdf[0], pdf[1], p.w, p.h)
        method = pdf_layer.choose(layer, [s['px'] for s in segs], lambda i: [r[0] for r in read(segs[i])[0].values()])

    def read_any(s):
        text = method(s['px']) if method else ''
        if text:
            return [{'engine': 'pdf_text', 'text': text, 'confidence': 1}], layer.visual(s['px']), None
        readings, visual, parts = read(s)
        return [{'engine': e, 'text': r[0], 'confidence': round(r[1], 3)} for e, r in readings.items()], visual, parts

    with ThreadPoolExecutor(4) as ex:
        reads = list(ex.map(read_any, segs))
    result = []
    for s, (readings, visual, parts) in zip(segs, reads):
        x, y, w, h = s['px']
        roi = p.img[y:y + h, x:x + w].reshape(-1, 3).astype(np.float32)
        dist = np.abs(roi - s['bg']).max(1) if 'gray' not in s else 255 - s['gray'].ravel()
        strong = roi[dist >= np.percentile(dist, 99)] if 'gray' not in s else s['ink'][None]
        cover = float(np.clip(dist / max(np.percentile(dist, 98), 1), 0, 1).mean())
        result.append({'id': s['id'], 'ink': p.mm(x, y, w, h), 'inkPx': [x, y, w, h], 'cell': s['cell'], 'color': hexcolor(np.median(strong, axis=0)), 'coverage': round(cover, 4), 'visual': visual, 'readings': readings, **({'parts': parts} if parts else {})})

    rules = []
    for m, hor in ((hm, True), (vm, False)):
        for x, y, w, h, _ in comps(m):
            cx, cy = x + w / 2, y + h / 2
            inside = [b['px'] for b in pictures] + used
            if any(u[0] - 4 <= cx <= u[0] + u[2] + 4 and u[1] - 4 <= cy <= u[1] + u[3] + 4 for u in inside):
                continue
            if (h if hor else w) > p.px(1.6):
                continue
            if any(x < s['px'][0] + s['px'][2] and s['px'][0] < x + w and y < s['px'][1] + s['px'][3] and s['px'][1] < y + h for s in segs):
                continue
            a, b = ((x, cy), (x + w, cy)) if hor else ((cx, y), (cx, y + h))
            rules.append({'from': [round(a[0] / p.k, 3), round(a[1] / p.k, 3)], 'to': [round(b[0] / p.k, 3), round(b[1] / p.k, 3)], 'stroke': stroke(p, (x, y, w, h), hor)})
    pics = []
    for b in pictures:
        x, y, w, h = b['px']
        pics.append({'box': p.mm(x, y, w, h), 'px': [x, y, w, h], 'asset': b['asset']})
    layout = {
        'page': {'widthMm': p.wmm, 'heightMm': p.hmm, 'widthPx': p.w, 'heightPx': p.h, 'color': hexcolor(p.bg), 'renderMode': 'clean' if background is None else 'layered', 'background': background},
        'marks': found, 'ticks': ticks,
        'panels': [{'box': p.mm(*b['px']), 'px': list(b['px']), 'color': b['color']} for b in panels],
        'textLayer': None if pdf is None else ('trusted' if method else 'broken'), 'rules': merged_rules(rules) + dashes, 'pictures': pics, 'segments': result, 'sheets': sheets(p, segs, out),
        'tables': [{'xs': [round(v / p.k, 3) for v in t['xs']], 'ys': [round(v / p.k, 3) for v in t['ys']], 'stroke': t['stroke'], 'cells': t['cells']} for t in tables]}
    (out / 'layout.json').write_text(json.dumps(layout, ensure_ascii=False), 'utf-8')
    return layout


if __name__ == '__main__':
    a = [v for v in sys.argv[1:] if not v.startswith('--mode=')]
    wanted = next((v[7:] for v in sys.argv[1:] if v.startswith('--mode=')), None)
    run(pathlib.Path(a[0]), pathlib.Path(a[1]), (float(a[2]), float(a[3])) if len(a) > 3 else None, (a[4], int(a[5])) if len(a) > 5 else None, wanted)
