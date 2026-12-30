/** Changing the document: one edit, and everything that is computed from it. Models are replaced, never mutated. */
import { added, ids } from './rows.ts';
import type { CellElement, DocumentModel, Formula, Line, TextElement, Token } from '../render/types.ts';
import { abs, cmp, type Dec, decOf, round } from './decimal.ts';
import { evaluate, Sheet, signLike } from './formulas.ts';
import { link } from './link.ts';
import { parseValue, writeLike } from './values.ts';
import { readWords, writeWords } from './words.ts';

export interface Result { model: DocumentModel; changed: string[] }

export const doubted = (t: Token | null): boolean => t?.evidence.review === 'doubtful' || t?.evidence.review === 'unreadable';

export function replaceLine(model: DocumentModel, sheet: Sheet, id: string, change: (l: Line) => Line): DocumentModel {
  const at = sheet.places.get(id);
  if (!at) return model;
  const body = { ...at.element.body, lines: at.element.body.lines.map((l) => (l === at.line ? change(l) : l)) };
  const element = { ...at.element, body } as TextElement | CellElement;
  return { ...model, pages: model.pages.map((p) => (p === at.page ? { ...p, elements: p.elements.map((e) => (e === at.element ? element : e)) } : p)) };
}

export function written(t: Token, text: string, model: DocumentModel): Token {
  const { kind, value } = parseValue(text, model.currency);
  const arabic = /[\u0620-\u064a]/.test(text);
  const direction = arabic ? 'rtl' : kind === 'percent' && t.kind === 'percent' ? t.direction : kind === 'symbol' ? t.direction : 'ltr';
  return { ...t, text, kind, value, direction, language: arabic ? 'ar' : kind === 'word' && /[A-Za-z]/.test(text) ? 'en' : 'none', evidence: { ...t.evidence, review: 'corrected' } };
}

/** Several words typed in the place of one become several items, so each can be chosen and can move to the next line. */
function writtenWords(t: Token, text: string, model: DocumentModel): Token[] {
  const whole = written(t, text, model);
  const parts = text.split(' ');
  if (parts.length < 2 || whole.kind !== 'word') return [whole];
  const next = ids(model);
  return parts.map((part, i) => ({ ...written(i ? added(t, next('tk')) : t, part, model), spaceAfter: i < parts.length - 1 || t.spaceAfter }));
}

/** The text a computed amount would have in this place, in the style of the page. */
export function amountText(sheet: Sheet, id: string, amount: Dec): string {
  const t = sheet.token(id)!;
  const like = [t, ...[...sheet.places.values()].map((p) => p.token)];
  const format = (t.value && 'format' in t.value ? t : like.find((o) => o.role === t.role && o.value?.type === 'money') ?? like.find((o) => o.value?.type === 'money') ?? like.find((o) => o.value?.type === 'number'))!;
  if (!format.value || !('format' in format.value)) return String(amount.n);
  const f = format.value.format;
  // Whole numbers stay whole unless the result needs the decimals the other totals have.
  const scale = cmp(round(amount, f.fractionDigits), round(amount, sheet.scale)) === 0 ? f.fractionDigits : Math.max(f.fractionDigits, sheet.scale);
  const big = like.filter((o) => { const v = decOf(o.value); return v !== null && (o.kind === 'money' || o.kind === 'number') && abs(v).n >= 1000n * 10n ** BigInt(v.s) && o.role !== null; });
  const group = f.groupSeparator || big.map((o) => (o.value && 'format' in o.value ? o.value.format.groupSeparator : ''))[0];
  return writeLike(format.text, f, amount, scale, group ?? (f.digits === 'latin' ? ',' : '٬'));
}

export function phrase(line: Line, target: string, f: Formula): { start: number; end: number; text: string } {
  const start = line.tokens.findIndex((t) => t.id === target);
  const tail = f.words?.suffix ? f.words.suffix.split(' ').length : 0;
  const end = Math.max(start, line.tokens.length - 1 - tail);
  return { start, end, text: line.tokens.slice(start, end + 1).map((t) => t.text).join(' ') };
}

export function wordsFor(sheet: Sheet, f: Formula): { now: ReturnType<typeof readWords>; amount: Dec; text: string } | null {
  const at = sheet.places.get(f.target);
  const [source] = sheet.inputs(f);
  const v = sheet.value(source);
  if (!at || !v) return null;
  const code = sheet.model.currency?.code ?? null;
  const p = phrase(at.line, f.target, f);
  const now = readWords(p.text.split(' '), code);
  const use = code ?? now?.codes?.[0];
  return use ? { now, amount: abs(v), text: writeWords(v, use, p.text) } : null;
}

/** Writes the computed result of one formula into the page. */
export function compute(model: DocumentModel, f: Formula, sheet = new Sheet(model)): Result {
  if (f.op === 'money_to_words') {
    const w = wordsFor(sheet, f);
    return !w || (w.now && cmp(w.now.amount, w.amount) === 0) ? { model, changed: [] } : sayWords(model, sheet, f, w.text);
  }
  const v = evaluate(f, sheet);
  const t = sheet.token(f.target);
  if (!v || !t) return { model, changed: [] };
  const text = amountText(sheet, f.target, signLike(f, v, sheet));
  const now = decOf(t.value);
  const next = written(t, text, model);
  if (now && cmp(now, decOf(next.value) ?? now) === 0) return { model, changed: [] };
  return { model: replaceLine(model, sheet, f.target, (l) => ({ ...l, tokens: l.tokens.map((o) => (o === t ? next : o)) })), changed: [t.id] };
}

/** Writes an amount in words over the old phrase. */
export function sayWords(model: DocumentModel, sheet: Sheet, f: Formula, words: string): Result {
  const changed: string[] = [];
  const next = replaceLine(model, sheet, f.target, (line) => {
    const { start, end } = phrase(line, f.target, f);
    const old = line.tokens.slice(start, end + 1);
    const list = words.split(' ').map((text, i): Token => {
      const base = old[i] ?? { ...old[0], id: `${f.target}w${i}`, evidence: { ...old[0].evidence, region: old.at(-1)!.evidence.region, originalText: null, readings: [], alternatives: [], disagreement: false } };
      const t = written(base, text, model);
      if (base.text !== text || !old[i]) changed.push(t.id);
      return { ...t, role: 'amount_in_words', spaceAfter: true };
    });
    const last = list.length - 1;
    list[last] = { ...list[last], spaceAfter: old.at(-1)!.spaceAfter };
    return { ...line, tokens: [...line.tokens.slice(0, start), ...list, ...line.tokens.slice(end + 1)] };
  });
  return { model: next, changed };
}

/** Updates everything that depends on the given tokens, inputs before results. Overridden fields stay, and so do fields that cannot be worked out. */
export function recalculate(model: DocumentModel, from: string[]): Result {
  const first = new Sheet(model);
  const order: Formula[] = [];
  const seen = new Set<string>();
  const visit = (f: Formula): void => {
    if (seen.has(f.id)) return;
    seen.add(f.id);
    for (const id of first.inputs(f)) { const g = first.byTarget.get(id); if (g) visit(g); }
    order.push(f);
  };
  model.formulas.forEach(visit);
  const dirty = new Set(from);
  const changed: string[] = [];
  let now = model;
  for (const f of order) {
    if (!f.enabled || f.overridden || dirty.has(f.target)) continue;
    const sheet = now === model ? first : new Sheet(now);
    if (!sheet.inputs(f).some((id) => dirty.has(id))) continue;
    const r = compute(now, f, sheet);
    now = r.model;
    for (const id of r.changed) { dirty.add(id); changed.push(id); }
  }
  return { model: now, changed };
}

export const setOverride = (model: DocumentModel, target: string, overridden: boolean): DocumentModel =>
  ({ ...model, formulas: model.formulas.map((f) => (f.target === target && f.overridden !== overridden ? { ...f, overridden } : f)) });

/** The amount-in-words formula whose phrase contains this token. */
export function wordsAround(sheet: Sheet, id: string): Formula | null {
  const at = sheet.places.get(id);
  return at?.token.role === 'amount_in_words' ? sheet.model.formulas.find((f) => f.op === 'money_to_words' && at.line.tokens.some((t) => t.id === f.target)) ?? null : null;
}

/**
 * One typed change. Correcting a word that was doubtful is fixing the reading, not the document, so
 * it changes nothing else: the original must first be shown as it was written.
 *
 * @param meant true when the user asked for a change, so it cannot be a corrected reading
 */
export function edit(model: DocumentModel, id: string, text: string, meant = false): Result & { reading: boolean } {
  const sheet = new Sheet(model);
  const t = sheet.token(id);
  if (!t || text === t.text) return { model, changed: [], reading: false };
  const reading = !meant && doubted(t);
  let next = link(replaceLine(model, sheet, id, (l) => ({ ...l, tokens: l.tokens.flatMap((o) => (o === t ? writtenWords(o, text, model) : [o])) })), reading);
  if (reading || model.recalculation === 'off') return { model: next, changed: [], reading };
  const after = new Sheet(next);
  const own = after.byTarget.get(id);
  const around = own ?? wordsAround(after, id);
  if (around) {
    const w = around.op === 'money_to_words' ? wordsFor(after, around) : null;
    const v = around.op === 'money_to_words' ? null : evaluate(around, after);
    const equal = around.op === 'money_to_words' ? Boolean(w?.now && cmp(w.now.amount, w.amount) === 0) : v !== null && compute(next, around, after).changed.length === 0;
    next = setOverride(next, around.target, !equal);
  }
  return { ...recalculate(next, [id]), reading: false };
}
