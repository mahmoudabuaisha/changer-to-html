/** Turning a document into a form that can be filled again and again. */
import type { DocumentModel, Token } from '../render/types.ts';
import { abs, decOf } from './decimal.ts';
import { type FieldKind, LOOSE_AMOUNTS } from './fields.ts';
import { Sheet } from './formulas.ts';
import { type Item, type Operation, parseDecimal, plain, run } from './operations.ts';
import { replaceLine } from './recalc.ts';
import { latinDigits, parseValue } from './values.ts';

/** What the form starts with: the text below, nothing, today's date, or the next number. */
export type Start = 'text' | 'none' | 'today' | 'next';
export interface TemplateField { key: string; kind: FieldKind; label: string; start: Start; value: string }
export interface Template { id: number; title: string; model: DocumentModel; fields: TemplateField[]; items: string | null; nextNumber: string | null }

/** Marks the items behind each field, so they are still known after their words change. */
export function mark(model: DocumentModel, runs: { key: string; tokens: string[] }[]): DocumentModel {
  const key = new Map(runs.flatMap((r) => r.tokens.map((id) => [id, r.key] as const)));
  return { ...model, ignoredFindings: [], languageNotes: [], pages: model.pages.map((p) => ({ ...p, elements: p.elements.map((e) => (e.type !== 'text' && e.type !== 'cell' ? e : { ...e, body: { ...e.body, lines: e.body.lines.map((l) => ({ ...l, tokens: l.tokens.map((t) => ({ ...t, templateField: key.get(t.id) ?? null })) })) } })) })) };
}

/** Neighbouring items of one field on one line. A field may stand in several places. */
export function runsOf(model: DocumentModel, key: string): Token[][] {
  const out: Token[][] = [];
  for (const p of model.pages) for (const e of p.elements) if (e.type === 'text' || e.type === 'cell') for (const l of e.body.lines) {
    let open: Token[] | null = null;
    for (const t of l.tokens) {
      if (t.templateField !== key) { open = null; continue; }
      if (!open) out.push(open = []);
      open.push(t);
    }
  }
  return out;
}
export const textOf = (run: Token[]): string => run.map((t, i) => t.text + (t.spaceAfter && i < run.length - 1 ? ' ' : '')).join('');

/** 0147 becomes 0148, in the same digits. */
export function following(number: string): string | null {
  const m = /^(.*?)([0-9]+|[٠-٩]+)([^0-9٠-٩]*)$/.exec(number);
  if (!m) return null;
  const next = (BigInt(latinDigits(m[2])) + 1n).toString().padStart(m[2].length, '0');
  return m[1] + (/[٠-٩]/.test(m[2]) ? next.replace(/\d/g, (d) => String.fromCharCode(0x660 + Number(d))) : next) + m[3];
}

/** The rows of the item table as they stand, for the form to start from. */
export function itemsOf(model: DocumentModel, tableId: string): Item[] {
  const sheet = new Sheet(model);
  const table = sheet.tables.get(tableId);
  if (!table) return [];
  const column = (role: string): string | undefined => table.columns.find((c) => c.role === role)?.id;
  return table.rows.filter((r) => r.kind === 'item').map((r) => {
    const cell = (role: string): Token[] => [...sheet.places.values()].filter((p) => p.element.type === 'cell' && p.element.rowId === r.id && p.element.columnId === column(role)).map((p) => p.token);
    const value = (role: string): string => { const v = cell(role).map((t) => decOf(t.value)).find(Boolean); return v ? plain(v) : ''; };
    return { description: textOf(cell('line_description')), qty: value('line_qty'), price: value('line_unit_price') };
  });
}

const complete = (i: Item): boolean => i.description.trim() !== '' && parseDecimal(i.qty) !== null && parseDecimal(i.price) !== null;

/** What is still missing before a document can be made. Keys of fields, and "items". */
export function missing(template: Template, values: Record<string, string>, items: Item[]): string[] {
  return [...template.fields.filter((f) => !LOOSE_AMOUNTS.includes(f.kind) && !values[f.key]?.trim()).map((f) => f.key), ...(template.items && (!items.length || !items.every(complete)) ? ['items'] : [])];
}

/** The template with the form's values in it. Empty fields show [؟], so an old customer's name can never be left behind. */
export function fill(template: Template, values: Record<string, string>, items: Item[]): DocumentModel {
  const start: DocumentModel = { ...template.model, recalculation: 'on', formulas: template.model.formulas.map((f) => ({ ...f, overridden: false })) };
  const rows = items.filter(complete);
  let model = template.items && rows.length ? run(start, [{ op: 'items', table: template.items, items: rows }]) : start;
  for (const f of template.fields) for (const tokens of runsOf(model, f.key)) {
    const only = tokens.length === 1 ? tokens[0] : null;
    const loose = LOOSE_AMOUNTS.includes(f.kind);
    // An amount left empty is none at all. It keeps the sign it is printed with.
    const typed = values[f.key]?.trim() || (loose ? '0' : '');
    const value = loose && only && (decOf(only.value)?.n ?? 0n) < 0n && !typed.startsWith('-') ? `-${typed}` : typed;
    if (!value) {
      const [first, ...rest] = tokens;
      model = replaceLine(model, new Sheet(model), first.id, (l) => ({ ...l, tokens: l.tokens.filter((t) => !rest.includes(t)).map((t) => (t === first ? { ...t, ...parseValue('[؟]', null), text: '[؟]', spaceAfter: tokens.at(-1)!.spaceAfter, evidence: { ...t.evidence, review: 'unreadable' } } : t)) }));
      continue;
    }
    const op: Operation = only?.value?.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? { op: 'date', token: only.id, iso: value }
      : only && decOf(only.value) && parseDecimal(value) ? { op: 'number', token: only.id, value }
        : { op: 'phrase', tokens: tokens.map((t) => t.id), text: value };
    model = run(model, [op]);
  }
  return model;
}

/** An amount as the form shows it: without sign, symbol or thousands. */
export const plainAmount = (t: Token): string => { const v = decOf(t.value); return v ? plain(abs(v)) : t.text; };

export const isDate = (template: Template, key: string): boolean => { const [run] = runsOf(template.model, key); return run?.length === 1 && run[0].value?.type === 'date'; };
