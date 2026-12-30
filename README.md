<div dir="rtl">

# معيد بناء المستندات

أداة محلية لمستخدم واحد. تعطيها صورة فاتورة، فتبني منها نسخة HTML نظيفة بالشكل نفسه. تنقر أي كلمة أو مبلغ لتعدّله، ثم تصدّر PDF بنص عربي قابل للنسخ.

**الحالة: المرحلة 1 من 6.** تعمل الآن مع صورة واضحة من صفحة واحدة (PNG أو JPG أو WebP). ملفات PDF، والصور المائلة، وفحص الأخطاء الحسابية، وتحديث المجاميع تلقائيًا، كلها في المراحل التالية. راجع [الخطة](docs/PLAN.md) و[القرارات](docs/DECISIONS.md).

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

ثم افتح `http://127.0.0.1:8000`.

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
| `worker` | Python: كشف الجداول والنصوص، وOCR، وتصحيح نص PDF |
| `resources/js/render` | تحويل النموذج إلى HTML. يستخدمه المحرر والتصدير معًا |
| `tools` | مطابقة الخطوط والتصدير عبر Chromium |
| `docs/schema` | مخطط نموذج المستند |

</div>

# Document Rebuilder

A local, single-user tool. Give it a photo of an invoice and it builds a clean HTML version that looks the same. Click any word or amount to change it, then export a PDF whose Arabic text copies correctly.

**Status: milestone 1 of 6.** It handles one clear single-page image (PNG, JPG or WebP). PDFs, skewed photos, arithmetic checks and automatic totals come in later milestones.

Run `./install` once, then `./start`, and open `http://127.0.0.1:8000`. On Windows use WSL2. Without a Claude key, documents are read locally with OCR and nothing is sent anywhere. With `ANTHROPIC_API_KEY` set in `.env`, page images go to the Claude API, where Anthropic keeps them for 30 days.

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
