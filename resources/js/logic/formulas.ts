/** Working out what a computed field should say, from the values written on the page. */
import type { DocumentModel, Element, Formula, Line, Page, Ref, TableElement, TextElement, CellElement, Token } from '../render/types.ts';
import { abs, add, type Dec, dec, decOf, div, MINOR_DIGITS, mul, near, neg, round } from './decimal.ts';

export interface Place { token: Token; line: Line; element: TextElement | CellElement; page: Page }
const AMOUNTS = new Set(['line_total', 'subtotal', 'discount', 'taxable_amount', 'tax_amount', 'shipping', 'paid_amount', 'balance_due', 'grand_total']);

/** A model seen through its token ids. Built once per model and never changed. */
export class Sheet {
  readonly model: DocumentModel;
  readonly places = new Map<string, Place>();
  readonly tables = new Map<string, TableElement>();
  readonly byTarget = new Map<string, Formula>();
  /** Digits after the point that totals on this document are written with. */
  readonly scale: number;
  private readonly columns = new Map<string, string[]>();

  constructor(model: DocumentModel) {
    this.model = model;
    let scale = -1;
    for (const page of model.pages) {
      for (const e of page.elements as Element[]) {
        if (e.type === 'table') this.tables.set(e.id, e);
        if (e.type !== 'text' && e.type !== 'cell') continue;
        for (const line of e.body.lines) for (const token of line.tokens) {
          this.places.set(token.id, { token, line, element: e, page });
          if (token.role && AMOUNTS.has(token.role) && token.value && 'format' in token.value) scale = Math.max(scale, token.value.format.fractionDigits);
        }
      }
    }
    this.scale = scale >= 0 ? scale : model.currency?.minorDigits ?? 2;
    for (const f of model.formulas) this.byTarget.set(f.target, f);
  }

  value(id: string): Dec | null { return decOf(this.places.get(id)?.token.value ?? null); }
  token(id: string): Token | null { return this.places.get(id)?.token ?? null; }

  /** The tokens behind a reference. A column gives one per item row that has an amount. */
  expand(ref: Ref): string[] {
    if ('token' in ref) return [ref.token];
    const key = `${ref.tableId}/${ref.column}`;
    let ids = this.columns.get(key);
    if (!ids) {
      const items = new Set(this.tables.get(ref.tableId)?.rows.filter((r) => r.kind === 'item').map((r) => r.id));
      ids = [...this.places.values()].filter((p) => p.token.role === ref.column && p.element.type === 'cell' && p.element.tableId === ref.tableId && items.has(p.element.rowId)).map((p) => p.token.id);
      this.columns.set(key, ids);
    }
    return ids;
  }
  inputs(f: Formula): string[] { return f.inputs.flatMap((r) => this.expand(r)); }
}

/** Null when an input cannot be read. `get` lets a caller replace written values by exact ones. */
export function evaluate(f: Formula, sheet: Sheet, get: (id: string) => Dec | null = (id) => sheet.value(id)): Dec | null {
  if (f.op === 'money_to_words') return null;
  const terms: { v: Dec; sign?: 1 | -1; percent: boolean }[] = [];
  for (const ref of f.inputs) for (const id of sheet.expand(ref)) {
    const v = get(id);
    if (!v) return null;
    terms.push({ v, sign: ref.sign, percent: sheet.token(id)?.value?.type === 'percent' });
  }
  if (!terms.length) return null;
  const signed = (t: { v: Dec; sign?: 1 | -1 }): Dec => (t.sign === -1 ? neg(abs(t.v)) : t.v);
  const total = (list: typeof terms): Dec => list.reduce((a, t) => add(a, signed(t)), dec(0));
  if (f.op === 'multiply') {
    const product = terms.filter((t) => t.sign === undefined).reduce((a, t) => mul(a, t.v), dec(1));
    return terms.filter((t) => t.sign !== undefined).reduce((a, t) => add(a, t.percent ? mul(mul(product, signed(t)), dec(1, 2)) : signed(t)), product);
  }
  if (f.op === 'percent_of' || f.op === 'percent_within') {
    const [rate, ...base] = terms;
    if (!base.length) return null;
    const b = total(base);
    return f.op === 'percent_of' ? mul(mul(b, rate.v), dec(1, 2)) : div(mul(b, rate.v), add(dec(100), rate.v));
  }
  return total(terms);
}

/**
 * Whether the written result follows from the written inputs, allowing for normal rounding: the
 * result may have been worked out from unrounded inputs, but it may not be off for any other reason.
 */
export function agrees(f: Formula, sheet: Sheet, written = sheet.value(f.target)): boolean | null {
  const plain = evaluate(f, sheet);
  if (!plain || !written) return null;
  const same = (x: Dec): boolean => near(signLike(f, x, sheet), written, sheet.scale);
  if (same(plain)) return true;
  const exact = (id: string, depth = 0): Dec | null => {
    const own = sheet.byTarget.get(id);
    const value = sheet.value(id);
    if (!own || !value || depth > 8 || own.op === 'money_to_words') return value;
    const v = evaluate(own, sheet, (i) => exact(i, depth + 1));
    return v && near(signLike(own, v, sheet), value, sheet.scale) ? signLike(own, v, sheet) : value;
  };
  const unrounded = evaluate(f, sheet, (id) => exact(id));
  if (unrounded !== null && same(unrounded)) return true;
  // Some systems round the tax of each line before adding.
  if (f.op === 'percent_of' && f.inputs.length === 2) {
    const [rate, base] = f.inputs;
    const sub = 'token' in base ? sheet.byTarget.get(base.token) : null;
    const r = 'token' in rate ? sheet.value(rate.token) : null;
    const lines = 'token' in base ? (sub?.op === 'sum' ? sheet.inputs(sub) : []) : sheet.expand(base);
    if (r && lines.length > 1) return same(lines.reduce((a, id) => add(a, round(mul(mul(sheet.value(id) ?? dec(0), r), dec(1, 2)), sheet.scale)), dec(0)));
  }
  return false;
}

/** A discount is computed as an amount; the page decides whether it is printed with a minus. */
export function signLike(f: Formula, v: Dec, sheet: Sheet): Dec {
  const t = sheet.token(f.target);
  if (t?.role !== 'discount') return v;
  return (sheet.value(f.target)?.n ?? 0n) < 0n ? neg(abs(v)) : abs(v);
}
export const minorDigits = (code: string | null | undefined): number => MINOR_DIGITS[code ?? ''] ?? 2;
