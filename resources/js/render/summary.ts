/** The one-page list of changes. Every string comes from the document, so every string is escaped. */
import { esc } from './render.ts';

export interface SummaryInput {
  title: string; locale: 'ar' | 'en'; fileHash: string; fromTemplate: boolean; created: string; timeZone: string; edits: number;
  changes: { old: string | null; new: string | null; at: string; page: number | null; where: string }[];
}
const WORDS = {
  ar: { head: 'ملخص التغييرات', added: 'أُضيف', removed: 'حُذف', read: 'قُرئ', print: 'بصمة الملف الأصلي', template: 'أُنشئ من قالب', old: 'قبل', now: 'بعد', where: 'السطر كما هو الآن', page: 'صفحة', time: 'آخر تغيير', none: 'لم يتغير شيء في نص المستند.', count: 'كلمات تغيّرت', more: 'تغييرات أخرى لا تتسع لها هذه الصفحة:' },
  en: { head: 'Summary of changes', added: 'added', removed: 'removed', read: 'Read', print: 'Fingerprint of the original file', template: 'Made from a template', old: 'Before', now: 'After', where: 'The line as it is now', page: 'Page', time: 'Last changed', none: 'Nothing in the text of this document was changed.', count: 'Words changed', more: 'Further changes that do not fit on this page:' },
} as const;

export function summaryHtml(s: SummaryInput, rows: number, fontCss: string): string {
  const w = WORDS[s.locale];
  const time = (iso: string): string => new Intl.DateTimeFormat(s.locale === 'ar' ? 'ar-u-nu-latn' : 'en', { dateStyle: 'medium', timeStyle: 'short', timeZone: s.timeZone }).format(new Date(iso));
  const cell = (v: string | null, none: string): string => (v === null ? `<td class="none">${none}</td>` : `<td><bdi>${esc(v)}</bdi></td>`);
  const list = s.changes.slice(0, rows).map((c) => `<tr>${cell(c.old, w.added)}${cell(c.new, w.removed)}<td class="where"><bdi>${esc(c.where)}</bdi></td><td>${c.page ?? ''}</td><td class="time">${esc(time(c.at))}</td></tr>`).join('');
  const left = s.changes.length - Math.min(rows, s.changes.length);
  return `<!doctype html><html lang="${s.locale}" dir="${s.locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${esc(s.title)}</title><style>${fontCss}
@page{size:210mm 297mm;margin:0}*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'IBM Plex Sans Arabic',sans-serif;color:#1b2529;font-size:9.5pt;line-height:1.5}
main{width:210mm;height:297mm;padding:16mm 16mm 12mm;overflow:hidden}
h1{font-size:16pt}h2{font-size:11pt;font-weight:400;color:#5b686e;margin-bottom:4mm}
dl{display:grid;grid-template-columns:max-content 1fr;gap:0 5mm;margin-bottom:5mm}dt{color:#5b686e}
code{font-family:inherit;font-size:7.5pt;direction:ltr;unicode-bidi:isolate}
table{width:100%;border-collapse:collapse;table-layout:fixed}th{text-align:start;font-weight:700;border-bottom:.4mm solid #1b2529;padding:1mm 1.5mm}
td{border-bottom:.2mm solid #cbd2d6;padding:1mm 1.5mm;vertical-align:top;overflow-wrap:anywhere}.none,.where,.time{color:#5b686e}.where,.time{font-size:8pt}
.w{width:18%}.p{width:9%}.t{width:20%}p{margin-top:4mm}</style></head><body><main><h1>${w.head}</h1><h2><bdi>${esc(s.title)}</bdi></h2>
<dl><dt>${w.read}</dt><dd>${esc(time(s.created))}</dd>${s.fromTemplate ? `<dt></dt><dd>${w.template}</dd>` : `<dt>${w.print}</dt><dd><code>SHA-256 ${esc(s.fileHash)}</code></dd>`}<dt>${w.count}</dt><dd>${s.changes.length}</dd></dl>
${s.changes.length ? `<table><thead><tr><th class="w">${w.old}</th><th class="w">${w.now}</th><th>${w.where}</th><th class="p">${w.page}</th><th class="t">${w.time}</th></tr></thead><tbody>${list}</tbody></table>` : `<p>${w.none}</p>`}${left ? `<p>${w.more} ${left}</p>` : ''}</main></body></html>`;
}
