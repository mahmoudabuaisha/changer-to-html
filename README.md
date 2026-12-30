<div dir="rtl">

# معيد بناء المستندات

أداة محلية لمستخدم واحد. تعطيها صورة فاتورة أو ملف PDF، فتبني منها نسخة HTML نظيفة بالشكل نفسه. تنقر أي كلمة أو مبلغ لتعدّله، ثم تصدّر PDF بنص عربي قابل للنسخ.

**الحالة: المرحلة 5 من 6.** تعمل الآن مع PDF وصور الهاتف المائلة والمسح الباهت (PNG وJPG وWebP وHEIC)، وحتى 50 صفحة في الملف. وتفحص الحسابات والتواريخ والترقيم وتعرض ما تجده دون أن تغيّر شيئًا، ثم تحدّث المجاميع والمبلغ بالكلمات عندما تعدّل رقمًا. وتنفّذ أوامر مكتوبة مثل «أضف خصم 10%» بعد أن تعرض عليك ما سيتغير، وتحفظ أي مستند قالبًا، وترجعك إلى أي نسخة سابقة. وتقرأ العقود والنماذج والرسائل والبروشورات، وتفصل التوقيعات والأختام والشعارات ورموز QR كعناصر مستقلة. راجع [الخطة](docs/PLAN.md) و[القرارات](docs/DECISIONS.md).

## التشغيل

تحتاج إلى PHP 8.3 وComposer وNode 22.18 أو أحدث وPython 3 وTesseract مع اللغة العربية. على Windows استخدم WSL2. إذا نقص شيء، يخبرك أمر التثبيت بما تثبّته.

</div>

```bash
./install
```

```bash
./start
```

<div dir="rtl">

ثم افتح `http://127.0.0.1:8000`. بعد كل تحديث للكود، شغّل `./install` مرة أخرى قبل `./start`.

## القراءة باستخدام Claude

بلا مفتاح، تقرأ الأداة محليًا بمحركي OCR ولا ترسل شيئًا. لقراءة أدق، ضع مفتاحك في ملف `.env` ثم أعد التشغيل:

</div>

```
ANTHROPIC_API_KEY=
```

<div dir="rtl">

عندها تُرسل صور الصفحات إلى Claude API، وتحتفظ Anthropic بها 30 يومًا. المفتاح لا يصل إلى المتصفح ولا يُكتب في السجلات.

## البنية

| المكان | الوظيفة |
|---|---|
| `app/Documents` | القراءة، ودمج المصادر، وبناء نموذج المستند |
| `app/Jobs/ConvertDocument.php` | خطوات التحويل. كل خطوة تُحفظ، وإعادة المحاولة تكمل من حيث توقفت |
| `worker` | Python: فتح الملفات، وتقويم الصور، ونص PDF، وكشف الجداول، والتوقيعات والأختام، وفصل النص عن التصميم، وOCR، والمقارنة بالأصل |
| `resources/js/render` | تحويل النموذج إلى HTML. يستخدمه المحرر والتصدير معًا |
| `resources/js/logic` | الحسابات: ربط الأرقام بالصيغ، وفحص الأخطاء، وإعادة الحساب، والمبلغ بالكلمات، والأوامر، والقوالب. أعداد صحيحة فقط، ويستخدمها المحرر وخطوة التحويل معًا |
| `tools` | مطابقة الخطوط والتصدير عبر Chromium |
| `docs/schema` | مخطط نموذج المستند |

</div>

# Document Rebuilder

A local, single-user tool. Give it a photo or PDF of an invoice and it builds a clean HTML version that looks the same. Click any word or amount to change it, then export a PDF whose Arabic text copies correctly.

**Status: milestone 5 of 6.** It handles PDFs, skewed phone photos and faint scans (PNG, JPG, WebP, HEIC), up to 50 pages per file. It checks the sums, dates and numbering and reports what it finds without changing anything. When you edit a number, the totals and the amount in words follow. Commands such as “Add a discount of 10%” are previewed before they are applied, any document can be saved as a template, and earlier versions can be restored. Contracts, forms, letters and brochures work too, with signatures, stamps, logos and QR codes kept as separate items.

Run `./install` once and again after every update, then `./start`, and open `http://127.0.0.1:8000`. On Windows use WSL2. Without a Claude key, documents are read locally with OCR and nothing is sent anywhere. With `ANTHROPIC_API_KEY` set in `.env`, page images go to the Claude API, where Anthropic keeps them for 30 days.

## Tests

```bash
vendor/bin/phpunit
```

```bash
npm test
```

```bash
npm run e2e
```

`npm run e2e` needs `./start` running. PHPUnit needs `composer install` without `--no-dev`.
