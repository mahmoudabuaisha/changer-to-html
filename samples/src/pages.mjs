// Builds the samples that are not invoices: a contract, a letter, a form and a brochure (fictional data).
// The truth is one entry per printed line, read from the DOM. `marks` lists what is not text: signatures, stamps, QR codes, tick boxes.
// Usage: node samples/src/pages.mjs [NAME…]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../tools/browser.mjs';
import { embeddedFontCss } from '../../tools/fonts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const L = (s) => `<bdi dir="ltr">${s}</bdi>`;
const logo = (c) => `<svg data-m="image" width="20mm" height="20mm" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="${c}"/><path d="M28 62 L50 26 L72 62 Z" fill="#fff"/><rect x="30" y="68" width="40" height="7" fill="#fff"/></svg>`;
const sign = (d, c = '#1d3f91') => `<svg data-m="signature" width="44mm" height="17mm" viewBox="0 0 176 68" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const SIGN = ['M8 44 C20 8 34 6 30 34 S14 62 26 50 S56 14 60 30 S46 58 62 44 S84 22 86 38 S78 54 96 40 S118 26 120 38 S114 50 132 36 L168 22 M40 60 C80 50 120 50 160 56',
  'M10 30 C30 4 46 10 34 34 S12 60 34 52 L70 20 L62 54 L92 24 C98 18 104 26 96 38 S96 52 110 42 S140 18 146 32 S140 46 166 34'];
const stamp = (id, text, c) => `<svg data-m="stamp" width="36mm" height="36mm" viewBox="0 0 144 144" style="transform:rotate(-9deg)"><g fill="none" stroke="${c}"><circle cx="72" cy="72" r="66" stroke-width="4"/><circle cx="72" cy="72" r="44" stroke-width="2"/></g><path id="${id}" d="M72 20 a52 52 0 1 1 -.1 0" fill="none"/><g fill="${c}"><text font-family="Cairo" font-weight="700" font-size="13" direction="rtl"><textPath href="#${id}" startOffset="50%" text-anchor="middle">${text}</textPath></text><path d="M72 46 l7 17 18 1 -14 12 5 18 -16 -10 -16 10 5 -18 -14 -12 18 -1 z"/></g></svg>`;
const qr = () => {
  const py = "import cv2,sys,numpy as np;q=cv2.QRCodeEncoder.create().encode('https://bustan.example/visit');sys.stdout.buffer.write(cv2.imencode('.png',cv2.resize(q,None,fx=12,fy=12,interpolation=cv2.INTER_NEAREST))[1].tobytes())";
  return `data:image/png;base64,${execFileSync(path.join(root, 'worker/.venv/bin/python'), ['-c', py]).toString('base64')}`;
};
const base = (dir, font, body, css = '') => `<!doctype html><html dir="${dir}"><meta charset="utf8"><style>${embeddedFontCss()}
*{box-sizing:border-box}body{margin:0;width:210mm;height:297mm;position:relative;font:11pt/1.75 '${font}';color:#1c2430;background:#fff;overflow:hidden}p,h1,h2,h3{margin:0}${css}</style><body>${body}</body></html>`;

const clause = (h, p) => `<h2 data-l>${h}</h2><p data-l class="j">${p}</p>`;
const docs = {
  'contract-ar': () => base('rtl', 'Cairo', `<div style="padding:16mm 20mm">
<h1 data-l>عقد تقديم خدمات</h1><p data-l class="no">رقم العقد: ${L('CT-2026-081')}</p>
<p data-l class="j">تم الاتفاق في مدينة نابلس بتاريخ ${L('12/05/2026')} بين كل من شركة المدار للتقنية ويمثلها السيد سامر عودة، ويشار إليها في هذا العقد بالطرف الأول، وبين مؤسسة البيان للتدريب وتمثلها السيدة ليلى حداد، ويشار إليها بالطرف الثاني.</p>
${clause('المادة الأولى: موضوع العقد', 'يلتزم الطرف الأول بتصميم موقع إلكتروني للطرف الثاني وتشغيله، ويشمل ذلك إعداد الصفحات وتدريب الموظفين على إدارة المحتوى خلال مدة لا تتجاوز ستين يوما من تاريخ التوقيع.')}
${clause('المادة الثانية: قيمة العقد', `اتفق الطرفان على أن تكون القيمة الإجمالية للعقد ${L('18,500.00')} شيكل، تدفع على ثلاث دفعات متساوية، وتستحق الدفعة الأولى عند توقيع العقد.`)}
${clause('المادة الثالثة: السرية', 'يحافظ كل طرف على سرية المعلومات التي يحصل عليها من الطرف الآخر، ولا يجوز نشرها أو استخدامها لغير أغراض هذا العقد إلا بموافقة خطية مسبقة.')}
${clause('المادة الرابعة: إنهاء العقد', 'يحق لأي من الطرفين إنهاء العقد بإشعار خطي قبل ثلاثين يوما، على أن يسدد الطرف الثاني قيمة الأعمال المنجزة حتى تاريخ الإنهاء.')}
<div class="sg"><div><p data-l><b>الطرف الأول</b></p><p data-l>سامر عودة</p>${sign(SIGN[0])}</div><div style="align-self:center">${stamp('a', 'شركة المدار للتقنية', '#7a2a6d')}</div><div><p data-l><b>الطرف الثاني</b></p><p data-l>ليلى حداد</p>${sign(SIGN[1])}</div></div></div>`,
  'h1{text-align:center;font-size:20pt;color:#23395d;line-height:1.5}.no{text-align:center;margin-bottom:6mm;font-size:10pt}h2{font-size:12.5pt;margin-top:4.5mm;color:#23395d}.j{text-align:justify}.sg{display:flex;justify-content:space-between;margin-top:9mm;text-align:center}.sg svg{display:block;margin:2mm auto 0}'),
  'letter-en': () => base('ltr', 'IBM Plex Sans Arabic', `<div style="padding:16mm 24mm"><header>${logo('#7b341e')}<div><p data-l class="co">Harrow &amp; Finch Archive</p><p data-l class="s">17 Mill Lane, Norwich</p></div></header>
<p data-l>4 June 2026</p><p data-l style="margin-top:6mm">Dr Imogen Hale</p><p data-l>Coastal Studies Trust</p>
<p data-l style="margin:8mm 0 4mm"><b>Subject: Loan of the tidal charts</b></p><p data-l>Dear Dr Hale,</p>
<p data-l class="b">Thank you for your letter of 21 May. We are pleased to confirm that the archive will lend the Trust its collection of tidal charts for the autumn exhibition. The collection holds 46 sheets, and each one has been photographed and catalogued.</p>
<p data-l class="b">The charts will be ready for transport from 14 September. Please arrange insurance for the full value of the loan, which our conservator has set at £12,400.00, and send us a copy of the policy at least ten days before collection.</p>
<p data-l class="b">If you would like to inspect the sheets in advance, our reading room is open from Tuesday to Friday.</p>
<p data-l class="b">Yours sincerely,</p>${sign(SIGN[0], '#1b1f2a')}<p data-l><b>Rowan Finch</b></p><p data-l>Head of Collections</p></div>`,
  'body{line-height:1.6}header{display:flex;gap:6mm;align-items:center;border-bottom:.5mm solid #7b341e;padding-bottom:5mm;margin-bottom:9mm}.co{font-weight:700;font-size:15pt;color:#7b341e}.s{font-size:10pt}.b{margin-top:4mm}svg[data-m=signature]{display:block;margin:4mm 0 2mm}'),
  'form-ar': () => {
    const f = (l, v = '', w = 1) => `<div style="flex:${w}"><p data-l class="lb">${l}</p><div class="bx">${v ? `<span data-l>${v}</span>` : ''}</div></div>`;
    const c = (l, on) => `<div class="ck"><svg data-m="${on ? 'checked' : 'unchecked'}" width="4.6mm" height="4.6mm" viewBox="0 0 46 46"><rect x="2" y="2" width="42" height="42" fill="#fff" stroke="#44546a" stroke-width="3.4"/>${on ? '<path d="M11 24 l9 10 L36 12" fill="none" stroke="#1d3f91" stroke-width="5"/>' : ''}</svg><span data-l>${l}</span></div>`;
    return base('rtl', 'Cairo', `<div style="padding:15mm 18mm"><header><div><h1 data-l>طلب التحاق بدورة تدريبية</h1><p data-l>مركز الواحة للتعليم المستمر</p></div>${logo('#23614e')}</header>
<h3 data-l>بيانات المتقدم</h3><div class="r">${f('الاسم الكامل', 'هدى سليم منصور', 2)}${f('رقم الهوية', L('904417326'))}</div><div class="r">${f('تاريخ الميلاد', L('08/11/1998'))}${f('رقم الهاتف', L('+970 56-210-8834'))}${f('المدينة', 'طولكرم')}</div><div class="r">${f('العنوان')}</div>
<h3 data-l>بيانات الدورة</h3><div class="r">${f('اسم الدورة', 'أساسيات المحاسبة', 2)}${f('رسوم الدورة', `${L('650.00')} شيكل`)}</div>
<h3 data-l>وقت الدوام</h3><div class="r cs">${c('صباحي', false)}${c('مسائي', true)}${c('نهاية الأسبوع', false)}</div>
<h3 data-l>طريقة الدفع</h3><div class="r cs">${c('نقدا', true)}${c('تحويل بنكي', false)}</div>
<h3 data-l>ملاحظات</h3><i class="dl"></i><i class="dl"></i>
<p data-l style="margin-top:8mm">أقر بأن جميع البيانات الواردة في هذا الطلب صحيحة.</p>
<div class="r" style="margin-top:8mm"><p data-l style="flex:1">توقيع المتقدم:</p><p data-l style="flex:1">تاريخ الطلب: ${L('02/02/2026')}</p></div></div>`,
    'header{display:flex;justify-content:space-between;align-items:center;border-bottom:.6mm solid #23614e;padding-bottom:4mm}h1{font-size:18pt;color:#23614e;line-height:1.5}h3{font-size:12pt;color:#23614e;margin:6mm 0 2mm}.r{display:flex;gap:6mm;margin-bottom:3mm}.lb{font-size:9.5pt;color:#44546a;line-height:1.6}.bx{border:.3mm solid #8a94a3;height:10mm;padding:0 3mm;display:flex;align-items:center}.ck{display:flex;gap:2.5mm;align-items:center}.cs{gap:16mm}.dl{display:block;border-bottom:.35mm dashed #8a94a3;height:9mm}');
  },
  'brochure-ar': () => {
    const card = (i, h, p) => `<div class="cd"><svg data-m="image" width="13mm" height="13mm" viewBox="0 0 26 26"><circle cx="13" cy="13" r="13" fill="#c8641b"/>${i}</svg><h3 data-l>${h}</h3><p data-l>${p}</p></div>`;
    return base('rtl', 'Cairo', `<canvas id="c" width="1654" height="1250" style="position:absolute;inset:0;width:210mm;height:158.7mm"></canvas>
<div class="hero"><p data-l class="tag">مزرعة البستان</p><h1 data-l>موسم الزيتون بدأ</h1><p data-l class="sub">زورونا في عطلة نهاية الأسبوع وشاركونا القطاف</p><p data-l class="pr">تذكرة العائلة ${L('35.00')} شيكل</p></div>
<div class="cards">${card('<path d="M13 5 l6 8 h-4 v8 h-4 v-8 h-4 z" fill="#fff"/>', 'جولة في الحقول', 'مرشد يرافقكم بين الأشجار القديمة')}${card('<rect x="7" y="7" width="12" height="12" rx="3" fill="#fff"/>', 'معصرة حجرية', 'شاهدوا الزيت من الثمرة إلى الزجاجة')}${card('<path d="M6 16 a7 7 0 0 0 14 0 z" fill="#fff"/>', 'غداء ريفي', 'خبز الطابون وزيت الموسم الجديد')}</div>
<div class="ft"><div><p data-l><b>للحجز والاستفسار</b></p><p data-l>هاتف: ${L('+970 59-300-7712')}</p><p data-l>الموقع: طريق وادي النسيم، سلفيت</p></div><span data-m="qr"><img src="${qr()}"></span></div>
<script>const c=document.getElementById('c'),x=c.getContext('2d');let s=11;const r=()=>(s=(s*16807)%2147483647)/2147483647;let g=x.createLinearGradient(0,0,0,700);g.addColorStop(0,'#2f5d7c');g.addColorStop(.6,'#c98b52');g.addColorStop(1,'#e3b878');x.fillStyle=g;x.fillRect(0,0,1654,1250);
for(let k=0;k<4;k++){x.fillStyle=['#7b7a4a','#5f6a38','#4a5a2c','#33441f'][k];x.beginPath();x.moveTo(0,1250);for(let i=0;i<=1654;i+=6)x.lineTo(i,560+k*120+60*Math.sin(i/(210-k*30)+k*2)+22*Math.sin(i/47+k));x.lineTo(1654,1250);x.fill();}
for(let i=0;i<900;i++){const y=820+r()*420,w=6+(y-800)/14;x.fillStyle=['#3c4d22aa','#6d7a3caa','#2a3818aa','#8a8f52aa'][Math.floor(r()*4)];x.beginPath();x.ellipse(r()*1654,y,w,w*.6,r()*3,0,7);x.fill();}
const d=x.getImageData(0,0,1654,1250);for(let i=0;i<d.data.length;i+=4){const n=(r()-.5)*9;d.data[i]+=n;d.data[i+1]+=n;d.data[i+2]+=n;}x.putImageData(d,0,0);</script>`,
    '.hero{position:absolute;top:17mm;left:16mm;right:16mm;color:#fff}.tag{font-size:13pt;font-weight:700;color:#ffe2b8}h1{font-size:40pt;line-height:1.5}.sub{font-size:15pt}.pr{display:inline-block;margin-top:7mm;background:#c8641b;font-weight:700;font-size:14pt;padding:1.5mm 6mm}.cards{position:absolute;top:166mm;left:14mm;right:14mm;display:flex;gap:8mm}.cd{flex:1;text-align:center}.cd h3{font-size:14pt;color:#33441f;margin-top:2mm}.cd p{font-size:10.5pt;line-height:1.7}.ft{position:absolute;bottom:0;left:0;right:0;height:56mm;background:#33441f;color:#fff;padding:0 16mm;display:flex;justify-content:space-between;align-items:center;font-size:12pt}.ft img{display:block;width:34mm;height:34mm;border:2mm solid #fff}');
  },
};
const only = process.argv.slice(2);
const b = await launch();
for (const [name, html] of Object.entries(docs).filter(([k]) => !only.length || only.includes(k))) {
  const p = await b.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 200 / 96 });
  await p.setContent(html());
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: path.join(root, `samples/images/${name}.png`) });
  const truth = await p.evaluate(() => {
    const mm = (v) => +(v * 25.4 / 96).toFixed(3);
    const box = (l, t, r, b) => ({ x: mm(l), y: mm(t), w: mm(r - l), h: mm(b - t) });
    const words = [], lines = [];
    for (const e of document.querySelectorAll('[data-l]')) {
      let line = null;
      const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      let glued = false;
      for (let t; (t = w.nextNode());) {
        for (const m of t.data.matchAll(/\S+/g)) {
          const g = document.createRange(); g.setStart(t, m.index); g.setEnd(t, m.index + m[0].length);
          const heavy = getComputedStyle(t.parentElement).fontWeight >= 600 ? m[0].length : -m[0].length;
          const q = g.getBoundingClientRect(), join = glued && m.index === 0;
          words.push({ text: m[0], ...box(q.left, q.top, q.right, q.bottom) });
          if (line && Math.abs((q.top + q.bottom) / 2 - (line.t + line.b) / 2) < (line.b - line.t) / 2) {
            line.text += (join ? '' : ' ') + m[0];
            line.heavy += heavy;
            line.l = Math.min(line.l, q.left); line.r = Math.max(line.r, q.right); line.t = Math.min(line.t, q.top); line.b = Math.max(line.b, q.bottom);
          } else lines.push(line = { text: m[0], l: q.left, t: q.top, r: q.right, b: q.bottom, heavy });
        }
        glued = !/\s$/.test(t.data);
      }
    }
    const marks = [...document.querySelectorAll('[data-m]')].map((e) => { const r = e.getBoundingClientRect(); return { kind: e.dataset.m, ...box(r.left, r.top, r.right, r.bottom) }; });
    return { words, lines: lines.map((l) => ({ text: l.text, ...box(l.l, l.t, l.r, l.b), bold: l.heavy > 0 })), marks, findings: [] };
  });
  fs.writeFileSync(path.join(root, `samples/truth/${name}.json`), JSON.stringify(truth, null, 1));
  await p.close();
}
await b.close();
