/**
 * Understands common commands in Arabic and English without any AI. A pattern must match the whole
 * sentence; anything else is left for Claude, or refused when there is no key, never half-guessed.
 */
import type { CellElement, DocumentModel, Token } from '../render/types.ts';
import { abs, cmp, decOf } from './decimal.ts';
import { fields, listsItems } from './fields.ts';
import { Sheet } from './formulas.ts';
import { CURRENCIES, occurrences, type Operation, parseDecimal } from './operations.ts';
import { plainWord } from './text.ts';
import { latinDigits, parseValue } from './values.ts';

export type Question = 'which_date' | 'which_row' | 'which_item' | 'which_day' | 'which_tax';
export type Reply =
  | { kind: 'ops'; ops: Operation[] }
  | { kind: 'ask'; question: Question; options: { label: string; ops: Operation[] }[] }
  | { kind: 'currency'; to: string }
  | { kind: 'refused'; code: string }
  | { kind: 'unknown' };

const SET = '(?:غير|غيري|بدل|عدل|اجعل|خلي|خل|حول|حدث|change|set|make|update|switch|convert)';
const ADD = '(?:اضف|اضيف|ضيف|ضف|زد|ضع|حط|اعمل|طبق|اعط|add|apply|give|put|insert)';
const DEL = '(?:احذف|حذف|امسح|شيل|ازل|الغ|الغي|delete|remove|drop)';
const TO = '(?:الي|ل|=|to|into|as|on)';
const ROW = '(?:سطر|صف|بند|row|line|item)';
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)';
const PCT = '(?:%|٪|بالميه|بالمئه|بالمائه|في الميه|في المئه|في المائه|percent)';
const ORDINALS = [['اول', 'اولي', 'first', '1st'], ['ثاني', 'ثانيه', 'second', '2nd'], ['ثالث', 'ثالثه', 'third', '3rd'], ['رابع', 'رابعه', 'fourth', '4th'], ['خامس', 'خامسه', 'fifth', '5th'], ['سادس', 'سادسه', 'sixth', '6th'], ['سابع', 'سابعه', 'seventh', '7th'], ['ثامن', 'ثامنه', 'eighth', '8th'], ['تاسع', 'تاسعه', 'ninth', '9th'], ['عاشر', 'عاشره', 'tenth', '10th']];
const LAST = ['اخير', 'اخيره', 'last'];
const ORD = `(?:ال)?(\\d{1,3}|${[...ORDINALS.flat(), ...LAST].sort((a, b) => b.length - a.length).join('|')})`;
const MONEY: [string, RegExp][] = [
  ['USD', /^(?:دولار|دولارات)(?: امريكي)?$|^(?:us )?dollars?$|^usd$|^\$$/], ['JOD', /^(?:دينار|دنانير)(?: اردني)?$|^(?:jordanian )?dinars?$|^jod$/], ['ILS', /^(?:شيكل|شيقل|شواكل)(?: اسرائيلي| جديد)?$|^shekels?$|^(?:ils|nis)$|^₪$/],
  ['EUR', /^يورو$|^euros?$|^eur$|^€$/], ['GBP', /^جنيه استرليني$|^(?:british )?pounds?$|^gbp$|^£$/], ['EGP', /^جنيه(?: مصري)?$|^egyptian pounds?$|^egp$/], ['SAR', /^ريال(?: سعودي)?$|^saudi riyals?$|^sar$/], ['QAR', /^ريال قطري$|^qar$/], ['AED', /^درهم(?: اماراتي)?$|^dirhams?$|^aed$/], ['KWD', /^دينار كويتي$|^kwd$/],
];

/** One spelling for every variant. The text keeps its words in place, so names can still be cut out of the original. */
export const norm = (s: string): string => latinDigits(s).toLowerCase().replace(/[\u064b-\u0652\u0640\u200e\u200f\u2066-\u2069«»"“”]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/٫/g, '.').replace(/\s+/g, ' ').replace(/[.!؟?،,]+$/, '').trim();
/** Splits "النص إلى ..." on the original text, so a name keeps the spelling the user typed. */
const tidy = (s: string): string => s.replace(/[«»"“”]/g, '').replace(/\s+/g, ' ').trim();

const day = (today: string, add: number): string => new Date(Date.parse(today) + add * 864e5).toISOString().slice(0, 10);

function days(text: string, today: string): string[] {
  if (/^(?:ال)?(?:يوم|تاريخ اليوم|today)$|^today's date$/.test(text)) return [today];
  if (/^(?:غدا|بكره|بكرا|tomorrow)$/.test(text)) return [day(today, 1)];
  if (/^(?:امس|yesterday)$/.test(text)) return [day(today, -1)];
  const after = /^(?:بعد |in )?(\d{1,3}) (?:يوم|يوما|ايام|days?)(?: from (?:now|today))?$/.exec(text);
  if (after) return [day(today, Number(after[1]))];
  const month = text.replace(/[a-z]+/g, (w) => w[0].toUpperCase() + w.slice(1));
  const { value } = parseValue(month, null);
  return value?.type === 'date' ? (value.iso ? [value.iso] : value.candidates) : [];
}

const currencyIn = (text: string): string | null => MONEY.find(([, re]) => re.test(text.replace(/^(?:ال|the )/, '')))?.[0] ?? null;

interface RowInfo { id: string; no: string | null; description: string }
function rows(model: DocumentModel): RowInfo[] {
  return model.pages.flatMap((p) => p.elements.flatMap((e) => (e.type !== 'table' || !listsItems(e) ? [] : e.rows.filter((r) => r.kind === 'item').map((r) => {
    const cell = (role: string): string => p.elements.filter((c): c is CellElement => c.type === 'cell' && c.rowId === r.id && c.columnId === e.columns.find((k) => k.role === role)?.id).flatMap((c) => c.body.lines.flatMap((l) => l.tokens.map((t) => t.text))).join(' ');
    return { id: r.id, no: latinDigits(cell('line_no')) || null, description: cell('line_description') };
  }))));
}
/** A row by position. When its printed number says otherwise, both are offered. */
function rowBy(model: DocumentModel, word: string): RowInfo[] {
  const list = rows(model);
  if (LAST.includes(word)) return list.slice(-1);
  const n = /^\d+$/.test(word) ? Number(word) : ORDINALS.findIndex((o) => o.includes(word)) + 1;
  const printed = list.filter((r) => r.no === String(n));
  const placed = list[n - 1];
  return [...new Set([...(placed ? [placed] : []), ...printed])];
}
const forRows = (found: RowInfo[], ops: (r: RowInfo) => Operation[]): Reply => (found.length === 0 ? { kind: 'refused', code: 'row_missing' }
  : found.length === 1 ? { kind: 'ops', ops: ops(found[0]) }
    : { kind: 'ask', question: 'which_row', options: found.map((r) => ({ label: [r.no, r.description].filter(Boolean).join(' · '), ops: ops(r) })) });

/** @param today the user's local date, ISO */
export function understand(model: DocumentModel, raw: string, today: string): Reply {
  const text = norm(raw);
  const sheet = new Sheet(model);
  const tokens = [...sheet.places.values()].map((p) => p.token);
  const m = (pattern: string): RegExpExecArray | null => new RegExp(`^${pattern}$`).exec(text);
  const lineText = (id: string): string => sheet.places.get(id)!.line.tokens.map((t) => t.text + (t.spaceAfter ? ' ' : '')).join('').trim();
  let g: RegExpExecArray | null;

  // Currency
  g = m(`${SET} (?:the )?(?:ال)?(?:عمله|currency)(?: ${TO})? (.+)`) ?? m(`${SET} (?:the |all )?(?:كل )?(?:ال)?(?:مبالغ|اسعار|فاتوره|amounts|prices|invoice) ${TO} ?(.+)`) ?? m(`${SET} ${TO} ?(.+)`);
  if (g) {
    const to = currencyIn(g[1].replace(/^لل?/, '')) ?? currencyIn(g[1]);
    if (to && CURRENCIES.includes(to)) return { kind: 'currency', to };
  }

  // Discount
  if (m(`${DEL} (?:the )?(?:ال)?(?:خصم|discount)`)) return { kind: 'ops', ops: [{ op: 'remove_discount' }] };
  g = m(`(?:(?:${SET}|${ADD}) )?(?:an? |the )?(?:ال)?(?:خصم|خصما|discount)(?: (?:بقيمه|بنسبه|بمقدار|قدره|of|${TO}))? ?${NUM} ?(${PCT})?(?: (.+))?`) ?? m(`(?:${ADD}) (?:an? )?${NUM} ?(${PCT})?(?: (.+?))? (?:خصم|discount)`);
  if (g) {
    const value = g[1].replaceAll(',', '');
    if (g[2] && !g[3]) return { kind: 'ops', ops: [{ op: 'discount', percent: value }] };
    if (!g[2] && (!g[3] || currencyIn(g[3]) === model.currency?.code)) return { kind: 'ops', ops: [{ op: 'discount', amount: value }] };
  }

  // Tax rate
  g = m(`${SET} (?:the )?(?:نسبه )?(?:ال)?(?:ضريبه|vat|tax)(?: القيمه المضافه)?(?: rate)?(?: ${TO})? ?${NUM} ?${PCT}?`);
  if (g) {
    const rates = tokens.filter((t) => t.role === 'tax_rate');
    if (!rates.length) return { kind: 'refused', code: 'no_tax' };
    const percent = g[1];
    return rates.length === 1 ? { kind: 'ops', ops: [{ op: 'tax_rate', percent }] } : { kind: 'ask', question: 'which_tax', options: rates.map((t) => ({ label: lineText(t.id), ops: [{ op: 'number', token: t.id, value: percent }] })) };
  }

  // Dates
  g = m(`${SET} (?:the )?(?:ال)?(?:(issue|invoice|due|delivery|payment) )?(?:تاريخ|date)(?: (?:ال)?(اصدار|فاتوره|استحقاق|دفع|سداد|تسليم))?(?: ${TO})? ?(.+)`);
  if (g) {
    const when = days(g[3], today);
    const which = g[1] ?? g[2];
    const role = !which ? null : /issue|invoice|اصدار|فاتوره/.test(which) ? 'issue_date' : /delivery|تسليم/.test(which) ? 'delivery_date' : 'due_date';
    const all = tokens.filter((t) => t.kind === 'date');
    const found = role ? all.filter((t) => t.role === role) : all;
    if (when.length) {
      if (!found.length) return { kind: 'refused', code: 'no_date' };
      const ops = (t: Token, iso: string): Operation[] => [{ op: 'date', token: t.id, iso }];
      if (found.length > 1) return when.length > 1 ? { kind: 'refused', code: 'bad_date' } : { kind: 'ask', question: 'which_date', options: found.map((t) => ({ label: lineText(t.id), ops: ops(t, when[0]) })) };
      return when.length > 1 ? { kind: 'ask', question: 'which_day', options: when.map((iso) => ({ label: iso, ops: ops(found[0], iso) })) } : { kind: 'ops', ops: ops(found[0], when[0]) };
    }
  }

  // Rows
  g = m(`${DEL} (?:the )?(?:ال)?${ROW}(?: (?:رقم|number|no|#))? ?${ORD}`) ?? m(`${DEL} (?:the )?${ORD} (?:${ROW}|سطر)`);
  if (g) return forRows(rowBy(model, g[1]), (r) => [{ op: 'delete_row', row: r.id }]);
  g = m(`${DEL} (?:the )?(?:ال)?(?:${ROW} )?(.+)`);
  if (g) {
    const name = g[1];
    const found = rows(model).filter((r) => norm(r.description) === name);
    if (found.length) return forRows(found, (r) => [{ op: 'delete_row', row: r.id }]);
  }
  g = m(`${ADD} (?:an? )?(?:new )?${ROW}(?: جديد)?:? (.+?)[،,]? (?:و)?(?:ال)?(?:كميه|عدد|quantity|qty) ${NUM}[،,]? (?:و)?(?:ب)?(?:ال)?(?:سعر|price|at)(?: الوحده)? ?${NUM}`);
  if (g) {
    const tables = [...sheet.tables.values()].filter(listsItems);
    if (!tables.length) return { kind: 'refused', code: 'row_missing' };
    const at = text.indexOf(g[1]);
    return { kind: 'ops', ops: [{ op: 'add_row', table: tables.at(-1)!.id, description: original(raw, text, at, g[1]), qty: g[2].replaceAll(',', ''), price: g[3].replaceAll(',', '') }] };
  }
  g = m(`${SET} (?:the )?(?:ال)?(كميه|عدد|سعر|price|quantity|qty)(?: of| in| for)?(?: في)?(?: the)? (?:ال)?${ROW}(?: رقم)? ?${ORD}(?: ${TO})? ?${NUM}`);
  if (g) {
    const role = /سعر|price/.test(g[1]) ? 'line_unit_price' : 'line_qty';
    const value = g[3].replaceAll(',', '');
    const cell = (r: RowInfo): Token | undefined => [...sheet.places.values()].find((p) => p.element.type === 'cell' && p.element.rowId === r.id && p.token.role === role)?.token;
    const found = rowBy(model, g[2]).filter(cell);
    return forRows(found, (r) => [{ op: 'number', token: cell(r)!.id, value }]);
  }

  // Names and numbers in the heading
  const split = /^(.+?)\s+(?:إلى|الى|الي|to|into)\s+(.+)$/i.exec(tidy(raw));
  if (split) {
    const what = norm(split[1]);
    const verb = new RegExp(`^${SET} (?:the )?`).exec(what)?.[0];
    if (verb) {
      const name = what.slice(verb.length);
      const kind = /^(?:اسم )?(?:ال)?(?:عميل|زبون)$|^(?:customer|client)(?: name)?$/.test(name) ? 'buyer_name' : /^رقم (?:ال)?فاتوره$|^invoice (?:number|no)$/.test(name) ? 'invoice_number' : null;
      const field = kind && fields(model).find((f) => f.kind === kind);
      if (field) return { kind: 'ops', ops: field.runs.map((run) => ({ op: 'phrase', tokens: run, text: split[2] })) };
      if (!kind) {
        const from = split[1].split(/\s+/).slice(verb.trim().split(' ').length).join(' ');
        if (occurrences(model, from).length) return replacing(model, from, split[2], sheet);
      }
    }
  }
  const swap = /^(?:استبدل|بدّل|بدل|غيّر|غير|replace)\s+(.+?)\s+(?:بكلمة\s+|ب(?:ـ)?\s*|with\s+|by\s+)(.+)$/i.exec(tidy(raw));
  if (swap) return occurrences(model, swap[1]).length ? replacing(model, swap[1], swap[2], sheet) : { kind: 'refused', code: 'not_found' };
  return { kind: 'unknown' };
}

/** Every copy of a word is replaced. An amount may stand for different things, so each place is offered. */
function replacing(model: DocumentModel, find: string, to: string, sheet: Sheet): Reply {
  const found = occurrences(model, find);
  const value = parseDecimal(to);
  if (parseDecimal(find) && found.length > 1) {
    return { kind: 'ask', question: 'which_item', options: found.map(([id]) => {
      const p = sheet.places.get(id)!;
      const about = p.element.type === 'cell' ? p.page.elements.filter((e): e is CellElement => e.type === 'cell' && p.element.type === 'cell' && e.rowId === p.element.rowId) .sort((a, b) => (p.page.direction === 'rtl' ? b.box.x - a.box.x : a.box.x - b.box.x)).map((c) => c.body.lines.flatMap((l) => l.tokens.map((t) => t.text)).join(' ')).filter(Boolean).join(' · ') : p.line.tokens.map((t) => t.text).join(' ');
      return { label: about, ops: [value ? { op: 'number', token: id, value: to } : { op: 'set', token: id, text: to }] };
    }) };
  }
  const only = found.length === 1 ? sheet.token(found[0][0]) : null;
  const v = decOf(only?.value ?? null);
  if (only && v && value) return cmp(abs(v), abs(value)) === 0 ? { kind: 'refused', code: 'nothing_changed' } : { kind: 'ops', ops: [{ op: 'number', token: only.id, value: latinDigits(to) }] };
  return { kind: 'ops', ops: [{ op: 'replace', find, to }] };
}

/** The words of the original that stand where the pattern matched in the normalised text. */
function original(raw: string, text: string, at: number, part: string): string {
  const before = text.slice(0, at).trim().split(' ').filter(Boolean).length;
  const count = part.split(' ').length;
  return tidy(raw).split(' ').slice(before, before + count).join(' ').replace(/[،,:]+$/, '') || plainWord(part);
}
