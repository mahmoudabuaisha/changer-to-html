"""Text that is printed over a photo or a coloured design.

The boxes come from a text detection model. The letters are then separated from what is behind them,
and the design is repaired where they stood, so live text can take their place.
"""
import os
import pathlib
import re

import cv2
import numpy as np

import ocr

MODELS = pathlib.Path(os.environ.get('OCR_MODELS', pathlib.Path(__file__).parent / 'models'))


def text_boxes(img, longest=1920):
    import onnxruntime as ort
    ort.set_default_logger_severity(3)
    session = ort.InferenceSession(str(MODELS / 'det.onnx'), providers=['CPUExecutionProvider'])
    h, w = img.shape[:2]
    f = min(1, longest / max(h, w))
    W, H = (max(32, round(v * f / 32) * 32) for v in (w, h))
    x = cv2.resize(img, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    x = ((x - [.485, .456, .406]) / [.229, .224, .225]).astype(np.float32).transpose(2, 0, 1)[None]
    prob = session.run(None, {session.get_inputs()[0].name: x})[0][0, 0]
    out = []
    contours, _ = cv2.findContours((prob > .3).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    for c in contours:
        bx, by, bw, bh = cv2.boundingRect(c)
        if min(bw, bh) < 4 or prob[by:by + bh, bx:bx + bw][cv2.drawContours(np.zeros((bh, bw), np.uint8), [c - [bx, by]], -1, 1, -1) > 0].mean() < .6:
            continue
        # The model marks the core of a line; this grows it back to the full letters.
        grow = bw * bh * 1.6 / (2 * (bw + bh))
        x0, y0, x1, y1 = (bx - grow) * w / W, (by - grow) * h / H, (bx + bw + grow) * w / W, (by + bh + grow) * h / H
        out.append([max(0, int(x0)), max(0, int(y0)), min(w, int(x1) + 1), min(h, int(y1) + 1)])
    return [(a, b, c - a, d - b) for a, b, c, d in joined(out)]


def joined(boxes):
    """Pieces of one line, split at a wide space or a number, become one box again."""
    boxes = sorted(boxes)
    again = True
    while again:
        again = False
        for i, a in enumerate(boxes):
            for j in range(i + 1, len(boxes)):
                b = boxes[j]
                ha, hb = a[3] - a[1], b[3] - b[1]
                shared = min(a[3], b[3]) - max(a[1], b[1])
                if shared > .6 * min(ha, hb) and max(ha, hb) < 1.6 * min(ha, hb) and max(a[0], b[0]) - min(a[2], b[2]) < .45 * min(ha, hb):
                    boxes[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    del boxes[j]
                    again = True
                    break
            if again:
                break
    return boxes


def behind(roi):
    """The colour behind the letters at every point, as a gentle slope fitted to the edge of the box."""
    h, w = roi.shape[:2]
    t = max(2, h // 12)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    a = np.dstack([np.ones((h, w), np.float32), xx / w, yy / h]).reshape(-1, 3)
    edge = np.zeros((h, w), bool)
    edge[:t] = edge[-t:] = True
    edge[:, :t] = edge[:, -t:] = True
    use = edge.ravel()
    flat = roi.reshape(-1, 3).astype(np.float32)
    for _ in range(4):
        k, *_ = np.linalg.lstsq(a[use], flat[use], rcond=None)
        off = np.abs(flat - a @ k).max(1)
        use = edge.ravel() & (off <= max(6, np.percentile(off[edge.ravel()], 75)))
    noise = float(np.sqrt(np.mean((flat[use] - (a @ k)[use]) ** 2)))
    return (a @ k).reshape(h, w, 3), noise


def letters_in(img, box):
    """How many letters a box really holds. An icon can look like a letter to the detector; reading it settles the question."""
    x, y, w, h = box
    text, sure = ocr.paddle(img[y:y + h, x:x + w])
    letters = re.sub(r'\W', '', text)
    # The grain of a desk or a leaf can pass for one or two letters, but not for a whole word.
    if sure < (.35 if len(letters) > 3 else .6):
        return 0
    return len(letters) if len(letters) > 1 or w < .9 * h else 0


def lift(img, boxes, px):
    """Returns the text ink per box, the ink mask and the page without its text."""
    clean = img.copy()
    mask = np.zeros(img.shape[:2], np.uint8)
    out = []
    for x, y, w, h in boxes:
        roi = img[y:y + h, x:x + w]
        bg, noise = behind(roi)
        d = np.abs(roi.astype(np.float32) - bg).max(2)
        # One ink colour: what differs from the background in another direction is part of the picture.
        strong = d >= max(np.percentile(d, 97), 40)
        if strong.sum() < 12:
            continue
        ink = np.median(roi[strong].astype(np.float32), axis=0)
        axis = ink - bg
        amount = ((roi - bg) * axis).sum(2) / np.maximum((axis ** 2).sum(2), 1)
        amount = np.clip(amount, 0, 1) * (np.abs(axis).max(2) > 30)
        m = (amount > max(.4, 3 * noise / max(np.abs(axis).max(), 1))).astype(np.uint8)
        n, lab, st, _ = cv2.connectedComponentsWithStats(m)
        for i in range(1, n):
            if st[i][4] < max(4, px(.12) ** 2, (.04 * h) ** 2):
                m[lab == i] = 0
        if not m.any():
            continue
        ys, xs = np.where(m)
        box = (int(x + xs.min()), int(y + ys.min()), int(np.ptp(xs)) + 1, int(np.ptp(ys)) + 1)
        mask[y:y + h, x:x + w] |= m
        # The faint edge of a letter must go as well, or a shadow of the old word stays behind.
        r = max(2, px(.3))
        wide = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1)))
        part = clean[y:y + h, x:x + w]
        if noise < 3:
            part[wide > 0] = np.clip(bg[wide > 0], 0, 255).astype(np.uint8)
        else:
            fixed = cv2.inpaint(part, wide, max(3, px(.6)), cv2.INPAINT_TELEA)
            grain = np.random.default_rng(1).normal(0, min(noise, 6), (h, w, 1))
            part[wide > 0] = np.clip(fixed + grain, 0, 255).astype(np.uint8)[wide > 0]
        out.append({'px': box, 'ink': ink, 'amount': amount, 'at': (x, y)})
    return out, mask, clean
