"""Resizes a page to the largest size Claude processes without resizing it again. Usage: shrink.py IN OUT"""
import math
import sys

import cv2

EDGE, TOKENS = 2576, 4784


def fits(w, h):
    a, b = math.ceil(w / 28), math.ceil(h / 28)
    return a * 28 <= EDGE and b * 28 <= EDGE and a * b <= TOKENS


img = cv2.imread(sys.argv[1])
h, w = img.shape[:2]
k = 1.0
while not fits(round(w * k), round(h * k)):
    k -= .005
cv2.imwrite(sys.argv[2], cv2.resize(img, (round(w * k), round(h * k)), interpolation=cv2.INTER_AREA) if k < 1 else img)
