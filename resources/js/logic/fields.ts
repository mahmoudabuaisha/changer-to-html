/** Finds the items a person changes from one invoice to the next: number, dates, customer. */
import type { CellElement, DocumentModel, Page, TableElement, TextElement, Token } from '../render/types.ts';
import { Sheet } from './formulas.ts';
import { has, words } from './text.ts';

export type FieldKind = 'invoice_number' | 'issue_date' | 'due_date' | 'delivery_date' | 'buyer_name' | 'buyer_tax_id' | 'phone' | 'discount' | 'shipping' | 'paid_amount' | 'custom';
/** Amounts that nothing on the page explains. In a template they must be seen, or last month's discount is given again. */
export const LOOSE_AMOUNTS: readonly string[] = ['discount', 'shipping', 'paid_amount'];
export interface Field { key: string; kind: FieldKind; runs: string[][] }

const FROM_ROLE: Partial<Record<string, FieldKind>> = { invoice_number: 'invoice_number', buyer_name: 'buyer_name', buyer_tax_id: 'buyer_tax_id', issue_date: 'issue_date', due_date: 'due_date', delivery_date: 'delivery_date' };

function kindOf(label: string): FieldKind | null {
  const w = words(label);
  const number = has(w, 'رقم', 'number', 'no', 'num') || label.includes('#');
  if (number && has(w, 'فاتوره', 'عرض', 'invoice', 'quotation', 'quote')) return 'invoice_number';
  if (has(w, 'هاتف', 'جوال', 'تلفون', 'phone', 'tel', 'mobile')) return 'phone';
  if (has(w, 'مرخص', 'مشتغل') || (number && has(w, 'ضريبي', 'vat', 'tax'))) return 'buyer_tax_id';
  if (w.length <= 3 && (has(w, 'ساده', 'سيد', 'عميل', 'زبون', 'مشتري', 'customer', 'client') || /^(bill(ed)? to|sold to|to)\b/i.test(label.trim()))) return 'buyer_name';
  return null;
}

export function fields(model: DocumentModel): Field[] {
  const out = new Map<FieldKind, string[][]>();
  const computed = new Set(model.formulas.map((f) => f.target));
  const put = (kind: FieldKind, run: Token[]): void => { if (run.length && !out.get(kind)?.some((r) => r[0] === run[0].id)) out.set(kind, [...(out.get(kind) ?? []), run.map((t) => t.id)]); };
  for (const page of model.pages) for (const e of page.elements) {
    if (e.type !== 'text' && !(e.type === 'cell' && !inItems(page, e))) continue;
    for (const { tokens } of e.body.lines) {
      const colon = tokens.findIndex((t) => /[:：]$/.test(t.text));
      const label = colon >= 0 ? tokens.slice(0, colon + 1).map((t) => t.text).join(' ') : '';
      const rest = colon >= 0 ? tokens.slice(colon + 1) : [];
      const kind = label ? kindOf(label) : null;
      for (const t of tokens) if (t.role && LOOSE_AMOUNTS.includes(t.role) && !computed.has(t.id)) put(t.role as FieldKind, [t]);
      const role = tokens.map((t) => FROM_ROLE[t.role ?? '']).find(Boolean);
      for (const t of tokens) if (t.kind === 'date' && t.role && FROM_ROLE[t.role]) put(FROM_ROLE[t.role]!, [t]);
      if (kind && rest.length && rest[0].kind !== 'date') put(kind, rest);
      else if (role && !tokens.some((t) => t.kind === 'date')) put(role, rest.length ? rest : tokens);
    }
  }
  return [...out].map(([kind, runs]) => ({ key: kind, kind, runs })).sort((a, b) => Number(LOOSE_AMOUNTS.includes(a.kind)) - Number(LOOSE_AMOUNTS.includes(b.kind)));
}
function inItems(page: Page, cell: CellElement | TextElement): boolean {
  if (cell.type !== 'cell') return false;
  const table = page.elements.find((e) => e.id === cell.tableId);
  return table?.type === 'table' && listsItems(table);
}
export const listsItems = (t: TableElement): boolean => t.columns.some((c) => c.role === 'line_total') && t.rows.some((r) => r.kind === 'item');
/** Tables that list items with a quantity and a price, so rows can be typed in. */
export function itemTables(model: DocumentModel): string[] {
  const need = ['line_description', 'line_qty', 'line_unit_price', 'line_total'];
  return [...new Sheet(model).tables.values()].filter((t) => need.every((r) => t.columns.some((c) => c.role === r)) && !t.columns.some((c) => c.role === 'line_tax_amount') && listsItems(t)).map((t) => t.id);
}
