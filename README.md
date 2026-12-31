<div dir="rtl">

# معيد بناء المستندات

أداة محلية لمستخدم واحد. تعطيها صورة فاتورة أو ملف PDF، فتبني منها نسخة HTML نظيفة بالشكل نفسه. تنقر أي كلمة أو مبلغ لتعدّله، ثم تصدّر PDF بنص عربي قابل للنسخ.

## ماذا تفعل

- **تقرأ** PDF وصور الهاتف المائلة والمسح الباهت (PNG وJPG وWebP وHEIC)، حتى 50 صفحة في الملف: فواتير وعقود ونماذج ورسائل وبروشورات.
- **تفحص** الحسابات والتواريخ والترقيم والمبلغ بالكلمات، وتعرض ما تجده دون أن تغيّر شيئًا.
- **تعدّل** أي كلمة أو مبلغ فتتحدث المجاميع، ولا يتحرك ما لم تعدّله. وتضيف أسطر الجدول وأعمدته وتنقلها، وتقص الصور وتستبدلها، وتبحث وتستبدل.
- **تنفّذ أوامر مكتوبة** مثل «أضف خصم 10%» بعد أن تعرض ما سيتغير.
- **تحفظ** القوالب والنسخ السابقة وملخصًا لكل ما تغيّر.
- **تصدّر** PDF، وصور PNG وJPG بدقة 150 أو 300 أو 600، وملف HTML يعمل بلا إنترنت، وتطبع مباشرة.

راجع [الخطة](docs/PLAN.md) و[القرارات](docs/DECISIONS.md) و[النتائج المقيسة](docs/RESULTS.md).

## التشغيل

### على Windows

انقر مرتين على `windows-start.cmd`. هذا الملف وحده يكفي: يثبّت كل ما يلزم في المرة الأولى، ويضع أيقونة «معيد بناء المستندات» على سطح المكتب، ثم يفتح الأداة في المتصفح. قد يطلب Windows إذنك لتثبيت Tesseract.

بعدها استخدم الأيقونة. كل فتحة تنزّل آخر تحديث من GitHub إن وُجد. لإيقاف الأداة أغلق نافذتها من شريط المهام. ضع المشروع في مسار بحروف إنجليزية.

### على Ubuntu 24.04

يثبّت هذا الأمر البرامج الناقصة والأداة معًا:

</div>

```bash
./setup-ubuntu
```

```bash
./start
```

<div dir="rtl">

### على الأنظمة الأخرى

تحتاج إلى PHP 8.3 وComposer وNode 22.18 أو أحدث وPython 3 وTesseract مع اللغة العربية. إذا نقص شيء، يخبرك أمر التثبيت:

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

صفحة «الإعدادات» تبيّن هل المفتاح موجود، وما يُرسل، وأين تُحفظ المستندات، والتكلفة التقديرية.

## لوحة المفاتيح

| المفتاح | الوظيفة |
|---|---|
| `Tab` و`Shift+Tab` | الحقل التالي أو السابق |
| `Enter` و`Esc` | تعديل المحدد في مكانه، أو إلغاء التحديد |
| الأسهم، ومع `Shift` | تحريك المحدد نصف ملم، أو 5 ملم |
| `Delete` | حذف العنصر المحدد كاملًا |
| `Ctrl+Z` و`Ctrl+Y` | تراجع، وإعادة |
| `Ctrl+S` و`Ctrl+F` و`Ctrl+P` | حفظ، وبحث واستبدال، وتصدير وطباعة |
| `?` | هذه القائمة داخل المحرر |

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

## What it does

- **Reads** PDFs, skewed phone photos and faint scans (PNG, JPG, WebP, HEIC), up to 50 pages per file: invoices, contracts, forms, letters and brochures.
- **Checks** sums, dates, numbering and the amount in words, and reports what it finds without changing anything.
- **Edits** any word or amount. Totals follow, and what you did not edit does not move. Rows and columns can be added, moved and removed, pictures cropped and replaced, and text found and replaced.
- **Follows commands** such as “Add a discount of 10%”, previewed before they are applied.
- **Keeps** templates, earlier versions and a one-page summary of changes.
- **Exports** PDF, PNG and JPG at 150, 300 or 600 DPI, and an HTML file that works offline, and prints directly.

See the [plan](docs/PLAN.md), the [decisions](docs/DECISIONS.md) and the [measured results](docs/RESULTS.md) (in Arabic).

## Running it

You need PHP 8.3, Composer, Node 22.18 or later, Python 3, and Tesseract with Arabic. The install command names anything that is missing.

Run `./install` once and again after every update, then `./start`, and open `http://127.0.0.1:8000`. On Windows, double-click `windows-start.cmd`. It installs and updates what is needed, puts an icon on the desktop and opens the tool. On Ubuntu 24.04, `./setup-ubuntu` installs the missing programs and the tool. Without a Claude key, documents are read locally with OCR and nothing is sent anywhere. With `ANTHROPIC_API_KEY` set in `.env`, page images go to the Claude API, where Anthropic keeps them for 30 days. The Settings page shows whether a key is present, what is sent, where documents are kept and the estimated cost.

## Structure

| Place | What it does |
|---|---|
| `app/Documents` | Reads, merges the sources and builds the document model |
| `app/Jobs/ConvertDocument.php` | The conversion steps. Each one is kept, so a retry goes on from where it stopped |
| `worker` | Python: opening files, straightening photos, PDF text, tables, signatures and stamps, OCR, comparison with the original |
| `resources/js/render` | Turns the model into HTML, for the editor and for every export |
| `resources/js/logic` | Sums, checks, amounts in words, commands, tables and templates. Whole numbers only |
| `tools` | Font matching, and export through Chromium |
| `docs/schema` | The schema of the document model |

Keyboard shortcuts: press `?` in the editor.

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
