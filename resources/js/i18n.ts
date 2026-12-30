import { computed, ref } from 'vue';

const ar = {
  app: 'معيد بناء المستندات',
  dropTitle: 'أفلت الفاتورة هنا', dropHint: 'PDF أو صورة من الهاتف أو الماسح. يمكنك أيضًا لصق صورة من الحافظة', choose: 'اختيار ملف',
  recent: 'المستندات', empty: 'لا توجد مستندات بعد. ارفع فاتورة لتبدأ.', open: 'فتح', back: 'المستندات',
  modeLocal: 'قراءة محلية بلا ذكاء اصطناعي. أضف مفتاح Claude في ملف \u2066.env\u2069 لقراءة أدق.', modeClaude: 'تُرسل صور الصفحات إلى Claude API، وتحتفظ Anthropic بها 30 يومًا. كل ما عدا ذلك يبقى على جهازك.',
  queued: 'في الانتظار', opening: 'يفتح الملف', clean: 'يعدل ميل الصورة وإضاءتها', find: 'يبحث عن الجداول والنصوص', read: 'يقرأ النص', build: 'يبني النسخة ويطابق الخطوط', check: 'يقارن النسخة بالأصل',
  page: 'صفحة', pages: 'صفحات', pagePrevious: 'الصفحة السابقة', pageNext: 'الصفحة التالية',
  showRaw: 'الصورة قبل التنظيف', showClean: 'الصورة بعد التنظيف', corners: 'تعديل الزوايا', cornersHint: 'اسحب النقاط الأربع إلى زوايا الورقة. يمكنك أيضًا تحريك النقطة المحددة بمفاتيح الأسهم.', cornersApply: 'تطبيق وإعادة القراءة', cornersLose: 'عدّلت نصوصًا في هذه الصفحة. ستُقرأ الصفحة من جديد وتضيع تعديلاتها، وتبقى تعديلات الصفحات الأخرى.', wholeImage: 'الصورة كاملة', topLeft: 'أعلى اليسار', topRight: 'أعلى اليمين', bottomRight: 'أسفل اليمين', bottomLeft: 'أسفل اليسار', bad_corners: 'ضع النقاط الأربع حول الورقة بحيث لا تتقاطع الأضلاع.',
  checkTitle: 'المقارنة بالأصل', checkNone: 'لم تُقارن هذه الصفحة بالأصل.', checkClean: 'لم يجد القياس فرقًا في الأماكن أو الخطوط. راجع الكلمات المعلّمة بنفسك.', checkMissing: 'رسم في الأصل غير موجود هنا', checkExtra: 'رسم هنا غير موجود في الأصل', checkPosition: 'نص بعيد عن مكانه الأصلي بمقدار', ready: 'جاهز', failed: 'توقف',
  retry: 'إعادة المحاولة من نفس الخطوة',
  original: 'الأصل', editable: 'النسخة القابلة للتعديل', sideBySide: 'جنبًا إلى جنب', overlay: 'تطابق', blend: 'شفافية الأصل', zoom: 'التكبير',
  undo: 'تراجع', redo: 'إعادة', pdf: 'تصدير PDF', exporting: 'يجهّز الملف', saved: 'محفوظ', saving: 'يحفظ', unsaved: 'غير محفوظ', saveFailed: 'تعذّر الحفظ',
  pick: 'اختر كلمة أو مبلغًا لتعديله. النقر المزدوج يعدّله في مكانه.', text: 'النص', was: 'في الأصل', apply: 'تطبيق', alternatives: 'قراءات أخرى',
  doubtful: 'قراءة غير مؤكدة. قارنها بالأصل.', unreadable: 'تعذّرت قراءته. اكتب ما تراه في الأصل.', confirm: 'القراءة صحيحة', ambiguousDate: 'التاريخ يُقرأ بطريقتين:',
  doubtCount: 'للمراجعة', next: 'التالي', overflow: 'النص أطول من مكانه حتى بعد تصغيره إلى 75%. اختصره.', shrunk: 'صُغّر الخط ليناسب المكان:',
  warnTitle: 'قبل التصدير', warnDoubt: 'عناصر لم تراجعها:', warnOverflow: 'نصوص أطول من مكانها:', exportAnyway: 'تصدير على أي حال', cancel: 'رجوع',
  unsupported_file: 'هذا النوع غير مدعوم حاليًا. استخدم PDF أو PNG أو JPG أو WebP أو HEIC.', file_too_large: 'الملف أكبر من 40 ميغابايت.', unreadable_image: 'الملف تالف أو ليس صورة. جرّب نسخة أخرى.', unreadable_pdf: 'ملف PDF تالف أو فارغ. جرّب نسخة أخرى.', pdf_locked: 'ملف PDF محمي بكلمة مرور. احفظ نسخة بلا كلمة مرور ثم ارفعها.', too_many_pages: 'الملف أطول من 50 صفحة. قسّمه ثم ارفع الأجزاء.', image_too_small: 'الصورة صغيرة جدًا. استخدم صورة ضلعها الأطول 900 بكسل على الأقل.', no_text_found: 'لم يُعثر على نص في الصورة.', helper_failed: 'تعطل أحد برامج المعالجة. شغّل \u2066./install\u2069 ثم أعد المحاولة.', invalid_model: 'النتيجة غير مكتملة. أعد المحاولة.', unexpected: 'حدث خطأ غير متوقع. أعد المحاولة.', stale_revision: 'عُدّل المستند في نافذة أخرى. حدّث الصفحة لتحميل آخر نسخة.', network: 'تعذّر الاتصال بالبرنامج. تأكد أنه يعمل.',
  api_key_rejected: 'رُفض مفتاح Claude. راجعه في ملف \u2066.env\u2069.', api_no_credit: 'لا يوجد رصيد كافٍ في حساب Claude API.', api_busy: 'خدمة Claude مشغولة. أعد المحاولة بعد قليل.', api_rejected: 'رفضت خدمة Claude الطلب.', api_unreachable: 'تعذّر الوصول إلى Claude. تحقق من الإنترنت.', api_interrupted: 'انقطع الرد. أعد المحاولة.', api_refused: 'لم يعالج Claude هذا المستند.', api_incomplete: 'وصل رد Claude ناقصًا مرتين. أعد المحاولة.',
};
type Key = keyof typeof ar;
const en: Record<Key, string> = {
  app: 'Document Rebuilder',
  dropTitle: 'Drop an invoice here', dropHint: 'A PDF, a phone photo or a scan. You can also paste an image from the clipboard', choose: 'Choose file',
  recent: 'Documents', empty: 'No documents yet. Upload an invoice to begin.', open: 'Open', back: 'Documents',
  modeLocal: 'Reading locally without AI. Add a Claude key to .env for more accurate reading.', modeClaude: 'Page images are sent to the Claude API, and Anthropic keeps them for 30 days. Everything else stays on this computer.',
  queued: 'Waiting', opening: 'Opening the file', clean: 'Straightening and evening the light', find: 'Finding tables and text', read: 'Reading the text', build: 'Rebuilding and matching fonts', check: 'Comparing with the original',
  page: 'Page', pages: 'pages', pagePrevious: 'Previous page', pageNext: 'Next page',
  showRaw: 'Image before cleanup', showClean: 'Image after cleanup', corners: 'Adjust corners', cornersHint: 'Drag the four points to the corners of the sheet. Arrow keys also move the selected point.', cornersApply: 'Apply and read again', cornersLose: 'You edited text on this page. The page will be read again and those edits will be lost. Edits on other pages stay.', wholeImage: 'Whole image', topLeft: 'Top left', topRight: 'Top right', bottomRight: 'Bottom right', bottomLeft: 'Bottom left', bad_corners: 'Place the four points around the sheet so that its sides do not cross.',
  checkTitle: 'Compared with the original', checkNone: 'This page was not compared with the original.', checkClean: 'Measurement found no difference in placement or lines. Review the marked words yourself.', checkMissing: 'Something drawn in the original is missing here', checkExtra: 'Something drawn here is not in the original', checkPosition: 'Text away from its original place by', ready: 'Ready', failed: 'Stopped',
  retry: 'Retry from this step',
  original: 'Original', editable: 'Editable version', sideBySide: 'Side by side', overlay: 'Overlay', blend: 'Original opacity', zoom: 'Zoom',
  undo: 'Undo', redo: 'Redo', pdf: 'Export PDF', exporting: 'Preparing file', saved: 'Saved', saving: 'Saving', unsaved: 'Not saved', saveFailed: 'Could not save',
  pick: 'Select a word or amount to edit it. Double-click edits in place.', text: 'Text', was: 'In the original', apply: 'Apply', alternatives: 'Other readings',
  doubtful: 'Uncertain reading. Compare it with the original.', unreadable: 'Could not be read. Type what you see in the original.', confirm: 'Reading is correct', ambiguousDate: 'This date can be read two ways:',
  doubtCount: 'to review', next: 'Next', overflow: 'The text does not fit even at 75% size. Shorten it.', shrunk: 'Font reduced to fit:',
  warnTitle: 'Before exporting', warnDoubt: 'Items not reviewed:', warnOverflow: 'Texts that do not fit:', exportAnyway: 'Export anyway', cancel: 'Go back',
  unsupported_file: 'This type is not supported yet. Use PDF, PNG, JPG, WebP or HEIC.', file_too_large: 'The file is larger than 40 MB.', unreadable_image: 'The file is damaged or not an image. Try another copy.', unreadable_pdf: 'The PDF is damaged or empty. Try another copy.', pdf_locked: 'The PDF is protected by a password. Save a copy without one and upload it.', too_many_pages: 'The file is longer than 50 pages. Split it and upload the parts.', image_too_small: 'The image is too small. Use one at least 900 pixels on its longer side.', no_text_found: 'No text was found in the image.', helper_failed: 'A processing helper failed. Run ./install and try again.', invalid_model: 'The result was incomplete. Try again.', unexpected: 'Something unexpected went wrong. Try again.', stale_revision: 'This document was changed in another window. Reload to get the latest version.', network: 'Cannot reach the app. Check that it is running.',
  api_key_rejected: 'The Claude key was rejected. Check it in .env.', api_no_credit: 'The Claude API account has no credit.', api_busy: 'Claude is busy. Try again shortly.', api_rejected: 'Claude rejected the request.', api_unreachable: 'Cannot reach Claude. Check the internet connection.', api_interrupted: 'The reply was cut off. Try again.', api_refused: 'Claude did not process this document.', api_incomplete: 'Claude replied incompletely twice. Try again.',
};
export type Locale = 'ar' | 'en';
const saved = (): Locale => { try { return localStorage.getItem('rebuilder:locale:v1') === 'en' ? 'en' : 'ar'; } catch { return 'ar'; } };
export const locale = ref<Locale>(saved());
export const dir = computed(() => (locale.value === 'ar' ? 'rtl' : 'ltr'));
export const t = (key: Key): string => (locale.value === 'ar' ? ar : en)[key];
export const errorText = (code: string | null): string => t(code !== null && code in ar ? (code as Key) : 'unexpected');
export function setLocale(l: Locale): void {
  locale.value = l;
  document.documentElement.lang = l;
  document.documentElement.dir = dir.value;
  try { localStorage.setItem('rebuilder:locale:v1', l); } catch { /* private window */ }
}
