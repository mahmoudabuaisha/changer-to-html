"""Draws training pictures for the Arabic reader: words and short lines in many fonts, worn like scans and photos.

Usage: make_data.py FONTS_DIR WORDS OUT.npz COUNT SEED [--only a,b | --without a,b]
FONTS_DIR is a node_modules/@fontsource folder. WORDS is a list of Arabic words, one a line. No real document is used.
"""
import io
import pathlib
import random
import re
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'digits'))
import make_data as digits  # noqa: E402

HEIGHT = 48
BOOK = ('amiri', 'amiri', 'lateef', 'scheherazade-new', 'noto-naskh-arabic', 'mirza')
EAST = str.maketrans('0123456789', '٠١٢٣٤٥٦٧٨٩')
# What business papers say most. Everything else comes from the general word list.
COMMON = ('فاتورة ضريبية مبيعات رقم الفاتورة تاريخ التاريخ الإصدار الاستحقاق السادة العميل الزبون اسم هاتف الهاتف البريد الإلكتروني العنوان مشتغل مرخص البيان البند الصنف الوصف '
          'الكمية العدد سعر السعر الوحدة المبلغ القيمة المجموع الفرعي الخصم الإضافة ضريبة الضريبة المضافة الإجمالي الاجمالي المستحق المدفوع الباقي الرصيد فقط لا غير شكرا لكم ملاحظات '
          'التوقيع الختم شركة مؤسسة مركز مكتب محل مطعم شارع مدينة عرض طلب سند قبض صرف إيصال عقد اتفاقية الطرف الأول الثاني المادة بند على من في إلى عن مع هذا خلال يوم شهر سنة نقدا شيك تحويل بنك حساب').split()
UNITS = 'واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة عشرة عشر عشرون ثلاثون أربعون خمسون ستون سبعون ثمانون تسعون مئة مئتان ثلاثمئة أربعمئة خمسمئة ستمئة سبعمئة ثمانمئة تسعمئة ألف ألفان آلاف مليون'.split()
MONEY = 'دينار دينارا دنانير شيكل شيكلا شواكل دولار دولارا ريال ريالا درهم درهما جنيه جنيها فلس فلسا أغورة هللة قرش قرشا سنت سنتا'.split()


def arabic(r, words, stacked):
    k = r.random()
    w = r.choice(stacked) if k < .12 else r.choice(words) if k < .68 else r.choice(COMMON) if k < .84 else r.choice(['', 'و']) + r.choice(UNITS) if k < .95 else r.choice(MONEY)
    k = r.random()
    return w + (r.choice(':::::::::،،،،،،.........؛') if k < .22 else '') if k < .97 else f'({w})'


def value(r):
    d = lambda n: ''.join(r.choice('0123456789') for _ in range(n))
    k = r.random()
    if k < .4:
        whole = r.randint(0, 10 ** r.randint(1, 6))
        s = (f'{whole:,}' if r.random() < .6 else str(whole)) + r.choice(['.00', '.' + d(2), '.' + d(3), '.000', '.' + r.choice('0123456789') + '00', ''])
    elif k < .6:
        s = r.choice(['/', '-', '/']).join(r.choice([(d(2), d(2), '20' + d(2)), ('20' + d(2), d(2), d(2))]))
    elif k < .7:
        s = r.choice(['%' + d(2), d(2) + '%', d(1) + '%'])
    elif k < .75:
        s = r.choice(['05', '02', '+970 5', '+962 7']) + d(r.randint(1, 2)) + r.choice(['-', ' ', '']) + d(3) + r.choice(['-', '', ' ']) + d(4)
    elif k < .8:
        s = r.choice(['INV', 'PO', 'RC', 'A', 'BD', 'NF']) + '-' + d(r.randint(2, 5))
    else:
        s = d(r.choice([1, 1, 1, 2, 2, 3, 4, 5, 7]))
    return s.translate(EAST).replace('%', '٪').replace(',', '٬').replace('.', '٫') if r.random() < .12 and '-' not in s else s


def latin(r):
    while len(w := digits.latin(r)) < 2:  # a lone O or l cannot be told from a number
        pass
    return w


def parts(r, words, stacked):
    """Pieces of one line from left to right, each with what it says from left to right."""
    k = r.random()
    if k < .02:
        c = r.choice('##-/%')
        return [(c, c, False)]
    if k < .16:
        n = r.randint(1, 4)
        return [(w, w, False) for w in (latin(r) if r.random() < .5 else value(r) for _ in range(n))]
    line = [arabic(r, words, stacked) for _ in range(r.choice([1, 1, 1, 2, 2, 3, 3, 4, 5]))]
    if r.random() < .22:
        line.insert(r.randint(0, len(line)), value(r) if r.random() < .8 else latin(r))
    out = []
    for w in reversed(line):
        rtl = any('\u0620' <= c <= '\u064a' for c in w)
        seen = w[::-1].translate(str.maketrans('()', ')(')) if rtl else w
        drawn = w
        if rtl and r.random() < .03 and len(w) > 4:  # a stretched word says the same
            at = next((i for i in range(1, len(w) - 1) if w[i - 1] in 'بتثجحخسشصضطظعغفقكلمنهي' and w[i] in 'بتثجحخسشصضطظعغفقكلمنهيراد'), None)
            drawn = w[:at] + 'ـ' * r.randint(1, 4) + w[at:] if at else w
        out.append((drawn, seen, rtl))
    return out


def draw(pair, line, size, gap):
    made = []
    for text, _, rtl in line:
        # The Arabic files of these fonts hold no ":" or "." or brackets; the Latin files do.
        runs = re.findall(r'[:.()]+|[^:.()]+', text)[::-1] if rtl else [text]
        for k, run in enumerate(runs):
            arab = rtl and run[0] not in ':.()'
            font = next((f for f, have in (pair if arab else pair[::-1]) if all(ord(c) in have for c in run)), None)
            if font is None:
                return None
            drawn = run.translate(str.maketrans('()', ')(')) if rtl and not arab else run
            way = 'rtl' if arab else 'ltr'
            made.append((drawn, font, way, font.getlength(drawn, direction=way), gap if k == len(runs) - 1 else 0))
    img = Image.new('L', (int(sum(m[3] + m[4] for m in made)) + size * 2, size * 4), 0)
    g, x = ImageDraw.Draw(img), size
    for text, font, way, w, after in made:
        g.text((x, size * 2.5), text, font=font, fill=255, anchor='ls', direction=way)
        x += w + after
    return np.asarray(img)


def framed(g, r):
    """Cut and scaled as worker/ocr.py hands a line or a word to the reader."""
    ys, xs = np.where(255 - g.astype(int) > .3 * (255 - int(g.min())))
    if len(xs) < 20:
        return None
    g = g[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    k = 60 / g.shape[0] if r.random() < .7 else r.uniform(34, 60) / g.shape[0]
    g = cv2.resize(g, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC)
    g = cv2.copyMakeBorder(g, r.randint(2, 12), r.randint(2, 12), r.randint(3, 14), r.randint(3, 14), cv2.BORDER_CONSTANT, value=255)
    return cv2.resize(g, (max(16, round(g.shape[1] * HEIGHT / g.shape[0])), HEIGHT), interpolation=cv2.INTER_AREA)


def main(folder, words, out, count, seed, flag='', names=''):
    r, n = random.Random(int(seed)), np.random.default_rng(int(seed))
    names = set(names.split(',')) if names else set()
    fonts = digits.load(folder, names if flag == '--only' else set(), names if flag == '--without' else set())
    words = [w for w in pathlib.Path(words).read_text('utf-8').split() if 1 < len(w) < 14 and all('\u0621' <= c <= '\u064a' for c in w)]
    # Book typefaces write these letters on top of each other. Official papers often use such typefaces, so they come up more.
    stacked = [w for w in words if re.search('لم[جحخ]|ل[جحخم]|[بتثني]ي$|[بتثني]م|م[جحخ]|لله', w)]
    fonts += [f for name in BOOK for f in digits.load(folder, {name} if flag != '--only' or name in names else {'-'}, names if flag == '--without' else set())] * 3
    flat, widths, labels = [], [], []
    while len(widths) < int(count):
        size, line = r.randint(28, 60), parts(r, words, stacked)
        pair = [(ImageFont.truetype(io.BytesIO(b), size, layout_engine=ImageFont.Layout.RAQM), have) for b, have in r.choice(fonts)]
        img = draw(pair, line, size, size * r.uniform(.2, .42))
        g = None if img is None else framed(digits.worn(img, r, n, size, 12), r)
        label = ' '.join(s for _, s, _ in line)
        if g is None or g.shape[1] > 560 or g.shape[1] < 5 * len(label):
            continue
        flat.append(g.ravel())
        widths.append(g.shape[1])
        labels.append(label)
    np.savez_compressed(out, flat=np.concatenate(flat), widths=np.array(widths), labels=np.array(labels))


if __name__ == '__main__':
    main(*sys.argv[1:])
