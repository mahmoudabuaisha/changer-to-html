// Builds synthetic invoices (fictional data) as images, plus the truth read from the DOM.
// `findings` lists the mistakes planted in a sample. Without it the invoice is correct and nothing may be reported.
// Usage: node samples/src/make.mjs [NAME…], then worker/.venv/bin/python samples/src/degrade.py
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../tools/browser.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const font = (fam, pkg, w) => ['arabic', 'latin'].map((s) => {
  const f = path.join(root, `node_modules/@fontsource/${pkg}/files/${pkg}-${s}-${w}-normal.woff2`);
  const range = s === 'arabic' ? 'U+0600-06FF,U+FB50-FEFF' : 'U+0000-024F,U+2000-22FF';
  return `@font-face{font-family:'${fam}';font-weight:${w};unicode-range:${range};src:url(data:font/woff2;base64,${fs.readFileSync(f).toString('base64')})}`;
}).join('');
const css = [['Cairo', 'cairo'], ['Amiri', 'amiri'], ['Plex', 'ibm-plex-sans-arabic']].flatMap(([a, b]) => [400, 700].map((w) => font(a, b, w))).join('');
const logo = (c) => `<svg data-logo width="22mm" height="22mm" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="${c}"/><path d="M25 65 L50 25 L75 65 Z" fill="#fff"/><rect x="30" y="70" width="40" height="7" fill="#fff"/></svg>`;
// A drawn emblem in the manner of calligraphic logos: strokes of uneven width that no engine should read.
const emblem = '<svg data-logo width="42mm" height="30mm" viewBox="0 0 140 100" fill="none" stroke="#3a2b2b" stroke-linecap="round"><path d="M20 80C-5 60 40 10 60 30S30 95 50 92S80 60 74 20" stroke-width="7"/><path d="M78 88C90 70 88 40 100 14M94 86C108 66 104 40 116 18M108 80C122 62 118 44 130 26" stroke-width="10"/><path d="M50 92C70 97 100 97 112 78" stroke-width="5"/></svg>';
const n = (minor, d = 2) => { const s = (minor / 10 ** d).toFixed(d); const [a, b] = s.split('.'); return a.replace(/\B(?=(\d{3})+$)/g, ',') + '.' + b; };
const L = (s) => `<bdi dir="ltr">${s}</bdi>`;
const page = (o) => `<!doctype html><html dir="${o.dir}"><meta charset="utf8"><style>${css}
*{box-sizing:border-box}body{margin:0;width:210mm;height:297mm;padding:14mm 15mm;position:relative;font:11pt/1.5 '${o.font}';color:#1c2430;background:#fff}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:.6mm solid ${o.color};padding-bottom:5mm}
h1{font-size:21pt;margin:0;color:${o.color};line-height:1.4}.co{font-weight:700;font-size:14pt}
.meta{display:flex;justify-content:space-between;margin:8mm 0}.meta p{margin:0 0 1.5mm}
table{width:100%;border-collapse:collapse}td,th{border:.3mm solid #8a94a3;padding:2mm 3mm;text-align:start}
th{background:${o.color};color:#fff;font-weight:700}.sum{width:88mm;margin-inline-start:auto;margin-top:7mm}.sum tr:last-child td{font-weight:700;background:#e9eef5}
.words{margin-top:9mm}footer{position:absolute;bottom:14mm;left:15mm;right:15mm;border-top:.3mm solid #8a94a3;padding-top:3mm;font-size:9pt}${o.boxed ? 'td,th{border:.55mm solid #4a4040;text-align:center;padding:2.6mm 2mm}th{background:none;color:inherit;font-weight:400}.sum tr:last-child td{background:none;font-weight:400}.sum{width:80mm}' : ''}</style>
<header><div><div class="co">${o.company}</div><div>${o.sub}</div></div>${o.boxed ? emblem : logo(o.color)}<h1>${o.title}</h1></header>
<div class="meta"><div>${o.left.map((x) => `<p>${x}</p>`).join('')}</div><div>${o.right.map((x) => `<p>${x}</p>`).join('')}</div></div>
<table><tr>${o.head.map((h) => `<th>${h}</th>`).join('')}</tr>${o.rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>
<table class="sum">${o.sums.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>
<p class="words">${o.words}</p><footer>${o.foot}</footer></html>`;
const arRows = (bad) => [[1, 'ورق طباعة A4', 12, 1850], [2, 'حبر طابعة أسود', 3, 14500], [3, 'كرسي مكتب', 2, 42000], [4, 'صيانة أجهزة', 5, 9000]]
  .map(([i, d, q, p]) => [i, d, q, L(n(p)), L(n(q * p + (bad && i === 2 ? 1000 : 0)))]);
const ar = (bad) => ({ dir: 'rtl', font: 'Cairo', color: '#1f4e79', company: 'شركة النخيل للتجهيزات', sub: 'الخليل، شارع السلام', title: 'فاتورة ضريبية',
  left: [`رقم الفاتورة: ${L('INV-2026-0147')}`, `تاريخ الإصدار: ${L('17/03/2026')}`, `تاريخ الاستحقاق: ${L('16/04/2026')}`],
  right: ['السادة: مؤسسة الأفق التعليمية', `هاتف: ${L('+970 59-123-4567')}`, `مشتغل مرخص: ${L('562418973')}`],
  head: ['#', 'البيان', 'الكمية', 'سعر الوحدة', 'المجموع'], rows: arRows(bad),
  sums: bad ? [['المجموع الفرعي', L('1,957.00')], ['الخصم', L('-57.00')], ['ضريبة القيمة المضافة 16%', L('314.00')], ['الإجمالي المستحق', L('2,204.00')]]
    : [['المجموع الفرعي', L('1,947.00')], ['الخصم', L('-47.00')], ['ضريبة القيمة المضافة 16%', L('304.00')], ['الإجمالي المستحق', L('2,204.00')]],
  words: 'فقط ألفان ومئتان وأربعة شواكل لا غير', foot: 'شكرا لتعاملكم معنا. البضاعة المباعة ترد خلال سبعة أيام.' });
const docs = {
  'invoice-ar': ar(false), 'invoice-ar-errors': { ...ar(true), findings: ['line_total', 'tax_amount', 'grand_total'] },
  'invoice-en': { dir: 'ltr', font: 'Plex', color: '#0f6b5c', company: 'Northfield Supplies Ltd', sub: '24 Harbour Road, Bristol', title: 'INVOICE',
    left: ['Invoice no: NF-20418', 'Issue date: 17 March 2026', 'Due date: 16 April 2026'], right: ['Bill to: Alder Research Group', 'Phone: +44 117 496 0312', 'Email: accounts@alder.example'],
    head: ['#', 'Description', 'Qty', 'Unit price', 'Amount'], rows: [['1', 'Laboratory glassware set', 4, '$86.50', '$346.00'], ['2', 'Nitrile gloves, box of 100', 25, '$7.20', '$180.00'], ['3', 'Digital thermometer', 6, '$31.75', '$190.50']],
    sums: [['Subtotal', '$716.50'], ['Discount', '-$16.50'], ['VAT 20%', '$140.00'], ['Total due', '$840.00']], words: 'Eight hundred forty US dollars only', foot: 'Payment within 30 days. Thank you for your business.' },
  'invoice-mixed': { dir: 'rtl', font: 'Amiri', color: '#7a2e3a', company: 'مركز الريادة Al-Reyada Center', sub: 'رام الله، شارع الإرسال', title: 'فاتورة Invoice',
    left: [`رقم Invoice No: ${L('RC-7731')}`, `التاريخ Date: ${L('09/02/2026')}`], right: ['العميل Client: Blue Olive Ltd', `البريد Email: ${L('info@blueolive.example')}`],
    head: ['البند Item', 'الكمية Qty', 'السعر Price', 'المجموع Total'], rows: [['استضافة Cloud Hosting', 12, L('45.000'), L('540.000')], ['تصميم شعار Logo', 1, L('220.500'), L('220.500')], ['دعم فني Support', 8, L('15.250'), L('122.000')]],
    sums: [['المجموع Subtotal', L('882.500')], ['ضريبة VAT 16%', L('141.200')], ['الإجمالي Total JOD', L('1,023.700')]], words: 'فقط ألف وثلاثة وعشرون دينارا وسبعمئة فلس', foot: 'شكرا لكم Thank you' },
  'checks-en': { dir: 'ltr', font: 'Plex', color: '#3d4a7a', company: 'Harbour Print Ltd', sub: '8 Quay Street, Leith', title: 'INVOICE',
    left: ['Invoice no: HP-3391', 'Issue date: 17 March 2026', 'Due date: 2 March 2026'], right: ['Bill to: Fernway School', 'IBAN: GB82 WEST 1234 5698 7654 33'],
    head: ['#', 'Description', 'Qty', 'Unit price', 'Amount'], rows: [['1', 'Toner cartridge', 4, '$62.00', '$248.00'], ['2', 'Copy paper, box', 10, '$18.50', '$185.00'], ['3', 'Copy paper, box', 10, '$18.50', '$185.00'], ['5', 'Label printer', 1, '$129.90', '$129.90']],
    sums: [['Subtotal', '$747.90'], ['Discount 10%', '-$70.00'], ['VAT 20%', '$135.58'], ['Total due', '$813.48']], words: 'Eight hundred thirteen US dollars and eighty-four cents only', foot: 'Payment within 14 days.',
    findings: ['date_order', 'iban', 'row_repeated', 'number_missing', 'discount', 'amount_in_words'] },
  'checks-ar': { dir: 'rtl', font: 'Cairo', color: '#5a3d1e', company: 'مكتبة الزيتون', sub: 'نابلس، شارع رفيديا', title: 'فاتورة',
    left: [`رقم الفاتورة: ${L('ZT-0912')}`, `تاريخ الإصدار: ${L('31/02/2026')}`], right: ['السادة: مدرسة الكرمل'],
    head: ['#', 'البيان', 'الكمية', 'سعر الوحدة', 'المجموع'], rows: [[1, 'دفاتر مدرسية', 6, L('35.00'), L('210.00')], [2, 'حقيبة أدوات', 2, L('150.00'), L('300.00')], [2, 'أقلام حبر', 8, L('12.50'), L('100.00')]],
    sums: [['المجموع الفرعي', L('601.00')], ['ضريبة القيمة المضافة 16%', L('96.16')], ['الإجمالي المستحق', L('679.16')]], words: 'فقط ستمئة وتسعة وسبعون شيكلا وست عشرة أغورة لا غير', foot: 'شكرا لتعاملكم معنا.',
    findings: ['date_impossible', 'number_repeated', 'subtotal', 'grand_total'] },
  'inclusive-ar': { dir: 'rtl', font: 'Cairo', color: '#1e5a46', company: 'مؤسسة البيدر', sub: 'جنين، شارع الناصرة', title: 'فاتورة',
    left: [`رقم الفاتورة: ${L('BD-5520')}`, `تاريخ الإصدار: ${L('٢٢/٠٣/٢٠٢٦')}`], right: ['السادة: جمعية السنابل', `IBAN: ${L('PS92 PALS 0000 0000 0400 1234 5670 2')}`],
    head: ['البند', 'العدد', 'السعر', 'الإجمالي'], rows: [['طاولة اجتماعات', '٣', L('١٢٠٫٠٠'), L('٣٦٠٫٠٠')], ['مصباح مكتبي', '٤', L('٤٥٫٥٠'), L('١٨٢٫٠٠')]],
    sums: [['المجموع', L('٥٤٢٫٠٠')], ['خصم ٥٪', L('٢٧٫١٠')], ['الإجمالي شامل الضريبة', L('٥١٤٫٩٠')], ['منها ضريبة ١٦٪', L('٧١٫٠٢')], ['المدفوع', L('٢٠٠٫٠٠')], ['المتبقي', L('٣١٤٫٩٠')]], words: 'فقط خمسمئة وأربعة عشر شيكلا وتسعون أغورة لا غير', foot: 'شكرا لتعاملكم معنا.' },
  'digits-ar': { dir: 'rtl', font: 'Amiri', color: '#4a2f6b', company: 'شركة الساحل للتوريدات', sub: 'غزة، شارع البحر', title: 'فاتورة',
    left: [`رقم الفاتورة: ${L('٠٠٤٧')}`, `تاريخ الإصدار: ${L('٠٥/١١/٢٠٢٦')}`, `تاريخ الاستحقاق: ${L('٢٠/١١/٢٠٢٦')}`], right: ['السادة: مدرسة المنار', `هاتف: ${L('٠٥٩-٨٧٦٥٤٣٢')}`],
    head: ['#', 'البيان', 'الكمية', 'سعر الوحدة', 'المجموع'], rows: [['١', 'حاسوب مكتبي', '٣', L('١٬٨٥٠٫٠٠'), L('٥٬٥٥٠٫٠٠')], ['٢', 'شاشة عرض', '٦', L('٤٧٩٫٥٠'), L('٢٬٨٧٧٫٠٠')], ['٣', 'لوحة مفاتيح', '١٥', L('٣٦٫٢٠'), L('٥٤٣٫٠٠')], ['٤', 'كابل شبكة', '٢٤', L('٧٫٢٥'), L('١٧٤٫٠٠')]],
    sums: [['المجموع الفرعي', L('٩٬١٤٤٫٠٠')], ['الخصم', L('١٤٤٫٠٠')], ['ضريبة القيمة المضافة ١٦٪', L('١٬٤٤٠٫٠٠')], ['الإجمالي المستحق', L('١٠٬٤٤٠٫٠٠')]], words: 'فقط عشرة آلاف وأربعمئة وأربعون شيكلا لا غير', foot: 'شكرا لتعاملكم معنا.' },
  'boxed-ar': { dir: 'rtl', font: 'Plex', boxed: true, color: '#3a2b2b', company: 'مطعم السنديان', sub: 'طولكرم، دوار النخلة', title: 'فاتورة مبيعات',
    left: [`التاريخ: ${L('2026-11-08')}`, 'طاولة رقم: 7'], right: ['اسم الزبون: Green Fork'],
    head: ['م', 'اسم الصنف', 'الكمية', 'السعر', 'الإجمالي'], rows: [[1, 'عصير برتقال', 10, 10, 100], [2, 'معكرونة بالدجاج', 3, 35, 105], [3, 'فطيرة زعتر كبيرة', 6, 40, 240], [4, 'سلة خبز محمص', 1, 35, 35], [5, 'سلطة خضار', 2, 10, 20]],
    sums: [['المجموع', 500], ['الخصم', 0], ['الإضافة', 0], ['الإجمالي', 500]], words: 'ملاحظات: الطلب جاهز للاستلام', foot: 'شكرا لزيارتكم.' },
  'line-tax-en': { dir: 'ltr', font: 'Plex', color: '#444c56', company: 'Meridian Tools Co', sub: '51 Foundry Lane, Derby', title: 'QUOTATION',
    left: ['Quotation no: Q-118', 'Date: 5 May 2026'], right: ['Customer: Oakfield Farm'],
    head: ['Item', 'Qty', 'Unit price', 'Discount', 'Tax 16%', 'Total'], rows: [['Hand drill', 10, '25.00', '25.00', '36.00', '261.00'], ['Work bench', 4, '80.00', '0.00', '51.20', '371.20'], ['Tool chest', 3, '19.99', '5.99', '8.64', '62.62']],
    sums: [['Total due USD', '694.82']], words: 'US Dollars Six Hundred Ninety-Four and 82/100', foot: 'Valid for 30 days.' },
};
const b = await launch();
const only = process.argv.slice(2);
for (const [name, o] of Object.entries(docs).filter(([k]) => !only.length || only.includes(k))) {
  const p = await b.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 200 / 96 });
  await p.setContent(page(o)); await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: path.join(root, `samples/images/${name}.png`) });
  if (/^(invoice-(ar|en|mixed)|inclusive-ar)$/.test(name)) await p.pdf({ path: path.join(root, `samples/files/raw-${name}.pdf`), width: '210mm', height: '297mm', printBackground: true });
  const truth = await p.evaluate(() => {
    const mm = (v) => +(v * 25.4 / 96).toFixed(3), words = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t; (t = w.nextNode());) for (const m of t.data.matchAll(/\S+/g)) {
      const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length); const q = r.getBoundingClientRect();
      words.push({ text: m[0], x: mm(q.x), y: mm(q.y), w: mm(q.width), h: mm(q.height) });
    }
    const lines = [...document.querySelectorAll('.co,.co+div,h1,.meta p,td,th,.words,footer')].map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), x: mm(r.x), y: mm(r.y), w: mm(r.width), h: mm(r.height), bold: getComputedStyle(e).fontWeight >= 600 }; });
    return { words, lines };
  });
  fs.writeFileSync(path.join(root, `samples/truth/${name}.json`), JSON.stringify({ ...truth, findings: o.findings ?? [] }, null, 1));
  await p.close();
}
await b.close();
