// Builds synthetic invoices (fictional data) as images, plus the truth read from the DOM.
// Usage: node samples/src/make.mjs, then worker/.venv/bin/python samples/src/degrade.py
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
const n = (minor, d = 2) => { const s = (minor / 10 ** d).toFixed(d); const [a, b] = s.split('.'); return a.replace(/\B(?=(\d{3})+$)/g, ',') + '.' + b; };
const L = (s) => `<bdi dir="ltr">${s}</bdi>`;
const page = (o) => `<!doctype html><html dir="${o.dir}"><meta charset="utf8"><style>${css}
*{box-sizing:border-box}body{margin:0;width:210mm;height:297mm;padding:14mm 15mm;position:relative;font:11pt/1.5 '${o.font}';color:#1c2430;background:#fff}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:.6mm solid ${o.color};padding-bottom:5mm}
h1{font-size:21pt;margin:0;color:${o.color};line-height:1.4}.co{font-weight:700;font-size:14pt}
.meta{display:flex;justify-content:space-between;margin:8mm 0}.meta p{margin:0 0 1.5mm}
table{width:100%;border-collapse:collapse}td,th{border:.3mm solid #8a94a3;padding:2mm 3mm;text-align:start}
th{background:${o.color};color:#fff;font-weight:700}.sum{width:88mm;margin-inline-start:auto;margin-top:7mm}.sum tr:last-child td{font-weight:700;background:#e9eef5}
.words{margin-top:9mm}footer{position:absolute;bottom:14mm;left:15mm;right:15mm;border-top:.3mm solid #8a94a3;padding-top:3mm;font-size:9pt}</style>
<header><div><div class="co">${o.company}</div><div>${o.sub}</div></div>${logo(o.color)}<h1>${o.title}</h1></header>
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
  'invoice-ar': ar(false), 'invoice-ar-errors': ar(true),
  'invoice-en': { dir: 'ltr', font: 'Plex', color: '#0f6b5c', company: 'Northfield Supplies Ltd', sub: '24 Harbour Road, Bristol', title: 'INVOICE',
    left: ['Invoice no: NF-20418', 'Issue date: 17 March 2026', 'Due date: 16 April 2026'], right: ['Bill to: Alder Research Group', 'Phone: +44 117 496 0312', 'Email: accounts@alder.example'],
    head: ['#', 'Description', 'Qty', 'Unit price', 'Amount'], rows: [['1', 'Laboratory glassware set', 4, '$86.50', '$346.00'], ['2', 'Nitrile gloves, box of 100', 25, '$7.20', '$180.00'], ['3', 'Digital thermometer', 6, '$31.75', '$190.50']],
    sums: [['Subtotal', '$716.50'], ['Discount', '-$16.50'], ['VAT 20%', '$140.00'], ['Total due', '$840.00']], words: 'Eight hundred forty US dollars only', foot: 'Payment within 30 days. Thank you for your business.' },
  'invoice-mixed': { dir: 'rtl', font: 'Amiri', color: '#7a2e3a', company: 'مركز الريادة Al-Reyada Center', sub: 'رام الله، شارع الإرسال', title: 'فاتورة Invoice',
    left: [`رقم Invoice No: ${L('RC-7731')}`, `التاريخ Date: ${L('09/02/2026')}`], right: ['العميل Client: Blue Olive Ltd', `البريد Email: ${L('info@blueolive.example')}`],
    head: ['البند Item', 'الكمية Qty', 'السعر Price', 'المجموع Total'], rows: [['استضافة Cloud Hosting', 12, L('45.000'), L('540.000')], ['تصميم شعار Logo', 1, L('220.500'), L('220.500')], ['دعم فني Support', 8, L('15.250'), L('122.000')]],
    sums: [['المجموع Subtotal', L('882.500')], ['ضريبة VAT 16%', L('141.200')], ['الإجمالي Total JOD', L('1,023.700')]], words: 'فقط ألف وثلاثة وعشرون دينارا وسبعمئة فلس', foot: 'شكرا لكم Thank you' },
};
const b = await launch();
for (const [name, o] of Object.entries(docs)) {
  const p = await b.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 200 / 96 });
  await p.setContent(page(o)); await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: path.join(root, `samples/images/${name}.png`) });
  await p.pdf({ path: path.join(root, `samples/files/raw-${name}.pdf`), width: '210mm', height: '297mm', printBackground: true });
  const truth = await p.evaluate(() => {
    const mm = (v) => +(v * 25.4 / 96).toFixed(3), words = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t; (t = w.nextNode());) for (const m of t.data.matchAll(/\S+/g)) {
      const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length); const q = r.getBoundingClientRect();
      words.push({ text: m[0], x: mm(q.x), y: mm(q.y), w: mm(q.width), h: mm(q.height) });
    }
    const lines = [...document.querySelectorAll('.co,.co+div,h1,.meta p,td,th,.words,footer')].map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), x: mm(r.x), y: mm(r.y), w: mm(r.width), h: mm(r.height) }; });
    return { words, lines };
  });
  fs.writeFileSync(path.join(root, `samples/truth/${name}.json`), JSON.stringify(truth, null, 1));
  await p.close();
}
await b.close();
