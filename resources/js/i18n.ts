import { computed, ref } from 'vue';

const ar = {
  app: 'معيد بناء المستندات',
  dropTitle: 'أفلت صورة الفاتورة هنا', dropHint: 'PNG أو JPG أو WebP، ويمكنك لصقها من الحافظة', choose: 'اختيار ملف',
  recent: 'المستندات', empty: 'لا توجد مستندات بعد. ارفع صورة فاتورة واضحة لتبدأ.', open: 'فتح', back: 'المستندات',
  modeLocal: 'قراءة محلية بلا ذكاء اصطناعي. أضف مفتاح Claude في ملف \u2066.env\u2069 لقراءة أدق.', modeClaude: 'تُرسل صور الصفحات إلى Claude API، وتحتفظ Anthropic بها 30 يومًا. كل ما عدا ذلك يبقى على جهازك.',
  queued: 'في الانتظار', clean: 'يبحث عن الجداول والنصوص', read: 'يقرأ النص', build: 'يبني النسخة ويطابق الخطوط', ready: 'جاهز', failed: 'توقف',
  retry: 'إعادة المحاولة من نفس الخطوة',
  original: 'الأصل', editable: 'النسخة القابلة للتعديل', sideBySide: 'جنبًا إلى جنب', overlay: 'تطابق', blend: 'شفافية الأصل', zoom: 'التكبير',
  undo: 'تراجع', redo: 'إعادة', pdf: 'تصدير PDF', exporting: 'يجهّز الملف', saved: 'محفوظ', saving: 'يحفظ', unsaved: 'غير محفوظ', saveFailed: 'تعذّر الحفظ',
  pick: 'اختر كلمة أو مبلغًا لتعديله. النقر المزدوج يعدّله في مكانه.', text: 'النص', was: 'في الأصل', apply: 'تطبيق', alternatives: 'قراءات أخرى',
  doubtful: 'قراءة غير مؤكدة. قارنها بالأصل.', unreadable: 'تعذّرت قراءته. اكتب ما تراه في الأصل.', confirm: 'القراءة صحيحة', ambiguousDate: 'التاريخ يُقرأ بطريقتين:',
  doubtCount: 'للمراجعة', next: 'التالي', overflow: 'النص أطول من مكانه حتى بعد تصغيره إلى 75%. اختصره.', shrunk: 'صُغّر الخط ليناسب المكان:',
  warnTitle: 'قبل التصدير', warnDoubt: 'عناصر لم تراجعها:', warnOverflow: 'نصوص أطول من مكانها:', exportAnyway: 'تصدير على أي حال', cancel: 'رجوع',
  unsupported_file: 'هذا النوع غير مدعوم حاليًا. استخدم PNG أو JPG أو WebP.', file_too_large: 'الملف أكبر من 40 ميغابايت.', unreadable_image: 'الملف تالف أو ليس صورة. جرّب نسخة أخرى.', image_too_small: 'الصورة صغيرة جدًا. استخدم صورة ضلعها الأطول 900 بكسل على الأقل.', no_text_found: 'لم يُعثر على نص في الصورة.', helper_failed: 'تعطل أحد برامج المعالجة. شغّل \u2066./install\u2069 ثم أعد المحاولة.', invalid_model: 'النتيجة غير مكتملة. أعد المحاولة.', unexpected: 'حدث خطأ غير متوقع. أعد المحاولة.', stale_revision: 'عُدّل المستند في نافذة أخرى. حدّث الصفحة لتحميل آخر نسخة.', network: 'تعذّر الاتصال بالبرنامج. تأكد أنه يعمل.',
  api_key_rejected: 'رُفض مفتاح Claude. راجعه في ملف \u2066.env\u2069.', api_no_credit: 'لا يوجد رصيد كافٍ في حساب Claude API.', api_busy: 'خدمة Claude مشغولة. أعد المحاولة بعد قليل.', api_rejected: 'رفضت خدمة Claude الطلب.', api_unreachable: 'تعذّر الوصول إلى Claude. تحقق من الإنترنت.', api_interrupted: 'انقطع الرد. أعد المحاولة.', api_refused: 'لم يعالج Claude هذا المستند.', api_incomplete: 'وصل رد Claude ناقصًا مرتين. أعد المحاولة.',
};
type Key = keyof typeof ar;
const en: Record<Key, string> = {
  app: 'Document Rebuilder',
  dropTitle: 'Drop an invoice image here', dropHint: 'PNG, JPG or WebP. You can also paste from the clipboard', choose: 'Choose file',
  recent: 'Documents', empty: 'No documents yet. Upload a clear invoice image to begin.', open: 'Open', back: 'Documents',
  modeLocal: 'Reading locally without AI. Add a Claude key to .env for more accurate reading.', modeClaude: 'Page images are sent to the Claude API, and Anthropic keeps them for 30 days. Everything else stays on this computer.',
  queued: 'Waiting', clean: 'Finding tables and text', read: 'Reading the text', build: 'Rebuilding and matching fonts', ready: 'Ready', failed: 'Stopped',
  retry: 'Retry from this step',
  original: 'Original', editable: 'Editable version', sideBySide: 'Side by side', overlay: 'Overlay', blend: 'Original opacity', zoom: 'Zoom',
  undo: 'Undo', redo: 'Redo', pdf: 'Export PDF', exporting: 'Preparing file', saved: 'Saved', saving: 'Saving', unsaved: 'Not saved', saveFailed: 'Could not save',
  pick: 'Select a word or amount to edit it. Double-click edits in place.', text: 'Text', was: 'In the original', apply: 'Apply', alternatives: 'Other readings',
  doubtful: 'Uncertain reading. Compare it with the original.', unreadable: 'Could not be read. Type what you see in the original.', confirm: 'Reading is correct', ambiguousDate: 'This date can be read two ways:',
  doubtCount: 'to review', next: 'Next', overflow: 'The text does not fit even at 75% size. Shorten it.', shrunk: 'Font reduced to fit:',
  warnTitle: 'Before exporting', warnDoubt: 'Items not reviewed:', warnOverflow: 'Texts that do not fit:', exportAnyway: 'Export anyway', cancel: 'Go back',
  unsupported_file: 'This type is not supported yet. Use PNG, JPG or WebP.', file_too_large: 'The file is larger than 40 MB.', unreadable_image: 'The file is damaged or not an image. Try another copy.', image_too_small: 'The image is too small. Use one at least 900 pixels on its longer side.', no_text_found: 'No text was found in the image.', helper_failed: 'A processing helper failed. Run ./install and try again.', invalid_model: 'The result was incomplete. Try again.', unexpected: 'Something unexpected went wrong. Try again.', stale_revision: 'This document was changed in another window. Reload to get the latest version.', network: 'Cannot reach the app. Check that it is running.',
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
