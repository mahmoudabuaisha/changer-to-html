/**
 * Finds out which number is which, and how they depend on each other. It reads headings and labels;
 * when several structures are possible (tax on top or included, before or after the discount) it takes
 * the one the written numbers follow. It never changes a text.
 */
import type { CellElement, DocumentModel, Element, Formula, NumberFormat, Page, Ref, TableElement, TextElement, Token } from '../render/types.ts';
import { agrees, Sheet } from './formulas.ts';
import { cmp, decOf, mul, near } from './decimal.ts';
import { has, words } from './text.ts';
import { readWords } from './words.ts';

type Textual = TextElement | CellElement;
interface Pair { kind: SummaryKind; amount: string; rate: string | null; label: string; y: number }
type SummaryKind = 'subtotal' | 'discount' | 'taxable_amount' | 'tax_amount' | 'shipping' | 'paid_amount' | 'balance_due' | 'grand_total' | 'total';

const isText = (e: Element): e is Textual => e.type === 'text' || e.type === 'cell';
const tokensOf = (e: Textual): Token[] => e.body.lines.flatMap((l) => l.tokens);
const textOf = (list: Token[]): string => list.map((t) => t.text).join(' ');
const isAmount = (t: Token): boolean => t.value?.type === 'money' || t.value?.type === 'number';
/** A lone unreadable or misread number still marks its place, so the right value can be suggested. */
const holdsNumber = (t: Token): boolean => isAmount(t) || t.kind === 'placeholder' || (t.kind !== 'percent' && t.kind !== 'date' && t.evidence.review !== 'ok' && /\d/.test(t.text));

export function columnRole(heading: string): string | null {
  const w = words(heading);
  if (heading.trim() === '#' || (w.length <= 2 && w.every((x) => ['م', 'ت', 'no', 'sl', 'sr', 'رقم', 'مسلسل', 'تسلسل', '#'].includes(x)) && w.length > 0)) return 'line_no';
  const total = has(w, 'مجموع', 'اجمالي', 'total');
  if (has(w, 'ضريبه', 'vat', 'tax') && !total) return heading.includes('%') || has(w, 'نسبه', 'rate') ? 'line_tax_rate' : 'line_tax_amount';
  if (has(w, 'خصم', 'discount') && !total) return 'line_discount';
  if (total) return 'line_total';
  if (has(w, 'سعر', 'price', 'rate', 'cost')) return 'line_unit_price';
  if (has(w, 'amount', 'مبلغ', 'قيمه')) return 'line_total';
  if (has(w, 'كميه', 'عدد', 'qty', 'quantity', 'hours', 'ساعات')) return 'line_qty';
  if (has(w, 'وحده', 'unit')) return 'line_unit';
  if (has(w, 'بيان', 'بند', 'وصف', 'صنف', 'تفاصيل', 'خدمه', 'سلعه', 'description', 'item', 'details', 'product', 'service')) return 'line_description';
  return null;
}

export function summaryKind(label: string): SummaryKind | null {
  const w = words(label.replace(/ض\.?\s?ق\.?\s?م\.?/g, 'ضريبة'));
  if (has(w, 'تاريخ', 'date')) return null;
  const total = has(w, 'مجموع', 'اجمالي', 'total', 'مستحق', 'due', 'جمله');
  const tax = has(w, 'ضريبه', 'vat', 'tax');
  const before = has(w, 'قبل', 'before', 'excluding', 'excl');
  const after = has(w, 'بعد', 'after', 'شامل', 'شامله', 'including', 'inclusive', 'incl');
  const not = has(w, 'غير', 'not');
  if (has(w, 'subtotal', 'فرعي') || (w.includes('sub') && total)) return 'subtotal';
  if (has(w, 'خصم', 'discount')) return after ? 'taxable_amount' : before ? 'subtotal' : 'discount';
  if (has(w, 'خاضع', 'taxable', 'صافي', 'net')) return 'taxable_amount';
  if (tax && total && (before || (after && not))) return 'subtotal';
  if (tax && total && after) return 'grand_total';
  if (tax) return 'tax_amount';
  if (has(w, 'متبقي', 'باقي', 'رصيد', 'balance', 'remaining')) return 'balance_due';
  if (has(w, 'مدفوع', 'مدفوعه', 'دفعه', 'مقبوض', 'عربون', 'paid', 'deposit', 'advance')) return 'paid_amount';
  if (has(w, 'شحن', 'توصيل', 'نقل', 'shipping', 'delivery', 'freight', 'تقريب', 'rounding')) return 'shipping';
  return total ? 'total' : null;
}

const LABELS = ['خصم', 'فرعي', 'مجموع', 'اجمالي', 'ضريبه', 'متبقي', 'مدفوع'];

/** What a label means. A word marked for review may be misread by a letter or two, so its nearest label is tried; its text stays. */
function meaning(label: Token[]): SummaryKind | null {
  const kind = summaryKind(textOf(label));
  if (kind || !label.some((t) => t.evidence.review === 'doubtful')) return kind;
  const nearest = (t: Token): string => {
    if (t.kind !== 'word' || t.evidence.review !== 'doubtful') return t.text;
    const w = words(t.text)[0] ?? '';
    return LABELS.find((l) => w.length >= 3 && steps(w, l) <= (l.length > 3 ? 1 : 2) && [...l].filter((c) => w.includes(c)).length >= 2) ?? t.text;
  };
  return summaryKind(label.map(nearest).join(' '));
}

/** Letters to add, drop or change to turn one word into the other. */
function steps(a: string, b: string): number {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => [...next, j ? Math.min(up + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i], []);
  return row[b.length];
}

/** @param reread true after a reading was corrected: formulas chosen while it was wrong are chosen again. */
export function link(written: DocumentModel, reread = false): DocumentModel {
  const model = settled(written);
  const roles = new Map<string, string | null>();
  const kinds = new Map<string, TableElement['rows'][number]['kind']>();
  const columns = new Map<string, string | null>();
  const found: Formula[] = [];
  const make = (target: string, op: Formula['op'], inputs: Ref[], words: Formula['words'] = null): Formula => ({ id: `fm_${target.replace(/^tk_/, '')}`, target, op, inputs, rounding: 'half_up', enabled: true, overridden: false, words });

  /** The model as understood so far, so that candidate formulas can be tried on it. */
  const view = (formulas: Formula[] = found): Sheet => new Sheet({
    ...model, formulas,
    pages: model.pages.map((p) => ({ ...p, elements: p.elements.map((e) => {
      if (e.type === 'table') return { ...e, rows: e.rows.map((r) => ({ ...r, kind: kinds.get(r.id) ?? r.kind })), columns: e.columns.map((c) => ({ ...c, role: columns.has(c.id) ? columns.get(c.id)! : c.role })) };
      if (!isText(e) || !tokensOf(e).some((t) => roles.has(t.id))) return e;
      return { ...e, body: { ...e.body, lines: e.body.lines.map((l) => ({ ...l, tokens: l.tokens.map((t) => (roles.has(t.id) ? { ...t, role: roles.get(t.id)! } : t)) })) } };
    }) })),
  });
  /** The first candidate the written numbers follow. Without one, the first candidate, so the mismatch is reported. */
  const best = (candidates: Formula[]): Formula => {
    const sheet = view();
    return candidates.find((f) => agrees(f, sheet) === true) ?? candidates[0];
  };

  let open: string[] = []; // item tables whose totals have not been reached yet
  for (const page of model.pages) {
    const cells = new Map<string, CellElement[]>();
    for (const e of page.elements) if (e.type === 'cell') cells.set(e.rowId, [...(cells.get(e.rowId) ?? []), e]);
    const pairs: Pair[] = [];
    const used = new Set<string>();
    for (const table of page.elements.filter((e): e is TableElement => e.type === 'table').sort((a, b) => a.box.y - b.box.y)) {
      if (items(table, cells, pairs, used)) open.push(table.id);
    }
    free(page, pairs, used);
    dates(page);
    const grand = totals(pairs, open);
    if (pairs.some((p) => p.kind !== 'paid_amount')) open = [];
    inWords(page, grand);
  }

  const next = view([]).model;
  const alive = new Sheet(next);
  const stays = (f: Formula): boolean => alive.places.has(f.target) && f.inputs.every((r) => ('token' in r ? alive.places.has(r.token) : alive.tables.has(r.tableId)));
  const kept = model.formulas.filter((f) => stays(f) && (!reread || f.overridden || f.op === 'money_to_words' || agrees(f, alive) === true));
  const old = new Map(model.formulas.map((f) => [f.target, f]));
  const formulas = [...kept, ...found.filter((f) => !kept.some((k) => k.target === f.target)).map((f) => ({ ...f, overridden: old.get(f.target)?.overridden ?? false }))];
  return { ...next, formulas: withoutCycles(formulas, new Sheet({ ...next, formulas })) };

  /** Returns true when the table lists items. Two-column tables and rows labelled as totals go to `pairs`. */
  function items(table: TableElement, cells: Map<string, CellElement[]>, pairs: Pair[], used: Set<string>): boolean {
    const at = (row: string, column: string): CellElement | undefined => cells.get(row)?.find((c) => c.columnId === column);
    const number = (c: CellElement | undefined): Token | null => {
      const list = c ? tokensOf(c).filter(holdsNumber) : [];
      return list.length === 1 ? list[0] : null;
    };
    const summary = (row: string): void => {
      const list = cells.get(row) ?? [];
      const amounts = list.flatMap((c) => (tokensOf(c).some((t) => t.language !== 'none' && t.kind === 'word' && !/\d/.test(t.text) && !summaryUnit(t.text)) ? [] : tokensOf(c).filter(holdsNumber).map((t) => ({ t, x: c.box.x }))));
      const amount = amounts.length ? amounts.reduce((a, b) => (page(table).direction === 'rtl' ? (b.x < a.x ? b : a) : b.x > a.x ? b : a)).t : null;
      const label = list.filter((c) => !amount || !tokensOf(c).includes(amount));
      const text = label.map((c) => textOf(tokensOf(c))).join(' ');
      const kind = amount && (meaning(label.flatMap(tokensOf)) ?? hinted(amount));
      if (amount && kind) { pairs.push({ kind, amount: amount.id, rate: rateIn(label.flatMap(tokensOf), kind), label: text, y: list[0].box.y }); used.add(amount.id); }
    };
    if (table.columns.length <= 2) { table.rows.forEach((r) => summary(r.id)); return false; }

    const byRole = new Map<string, string>();
    const headRow = table.rows.slice(0, 2).find((r) => table.columns.filter((c) => { const cell = at(r.id, c.id); return cell && !number(cell) && columnRole(textOf(tokensOf(cell))); }).length >= 2);
    if (headRow) for (const c of table.columns) {
      const role = columnRole(textOf(tokensOf(at(headRow.id, c.id) ?? ({ body: { lines: [] } } as unknown as CellElement))));
      if (role && !byRole.has(role)) byRole.set(role, c.id);
      else if (role === 'line_total' && matches(byRole.get('line_total')!) < matches(c.id)) byRole.set(role, c.id);
    }
    const body = table.rows.filter((r) => r !== headRow && (!headRow || table.rows.indexOf(r) > table.rows.indexOf(headRow)));
    /** Rows where quantity × price gives the amount in this column. */
    function matches(total: string, qty = byRole.get('line_qty'), price = byRole.get('line_unit_price')): number {
      if (!qty || !price) return 0;
      return table.rows.filter((r) => {
        const [q, p, t] = [qty, price, total].map((c) => decOf(number(at(r.id, c))?.value ?? null));
        return q && p && t && near(mul(q, p), t, Math.max(t.s, 1));
      }).length;
    }
    // Unreadable headings: three columns where a × b = c on most rows can only be quantity, price and total.
    if (!byRole.has('line_total') || !byRole.has('line_qty') || !byRole.has('line_unit_price')) {
      const free = table.columns.map((c) => c.id).filter((c) => ![...byRole].some(([r, id]) => id === c && !['line_total', 'line_qty', 'line_unit_price'].includes(r)));
      let top = { n: 1, q: '', p: '', t: '' };
      for (const t of free) for (const q of free) for (const p of free) {
        if (new Set([t, q, p]).size < 3 || (byRole.get('line_total') ?? t) !== t || (byRole.get('line_qty') ?? q) !== q || (byRole.get('line_unit_price') ?? p) !== p) continue;
        const money = body.filter((r) => number(at(r.id, p))?.value?.type === 'money').length - body.filter((r) => number(at(r.id, q))?.value?.type === 'money').length;
        const n = matches(t, q, p);
        if (n > top.n && n * 2 > body.length && money >= 0) top = { n, q, p, t };
      }
      if (top.q) { byRole.set('line_total', top.t); byRole.set('line_qty', top.q); byRole.set('line_unit_price', top.p); }
      else for (const role of ['line_total', 'line_qty', 'line_unit_price']) {
        // Last resort: what the reader said about most cells of a column.
        const c = table.columns.find((k) => ![...byRole.values()].includes(k.id) && body.filter((r) => number(at(r.id, k.id))?.role === role).length * 2 > body.length);
        if (c && !byRole.has(role)) byRole.set(role, c.id);
      }
    }
    if (!byRole.has('line_total')) return false;

    if (headRow) kinds.set(headRow.id, 'header');
    for (const c of table.columns) columns.set(c.id, [...byRole].find(([, id]) => id === c.id)?.[0] ?? null);
    const rows: Record<string, Token | null>[] = [];
    for (const r of body) {
      const get = (role: string): Token | null => (byRole.has(role) ? number(at(r.id, byRole.get(role)!)) : null);
      const label = (cells.get(r.id) ?? []).flatMap(tokensOf).filter((t) => !holdsNumber(t));
      if (!get('line_qty') && !get('line_unit_price') && meaning(label)) { kinds.set(r.id, 'summary'); summary(r.id); continue; }
      const row: Record<string, Token | null> = {};
      for (const role of byRole.keys()) {
        const cell = at(r.id, byRole.get(role)!);
        row[role] = role === 'line_discount' || role === 'line_tax_rate' || role === 'line_tax_amount' ? (cell ? tokensOf(cell).find((t) => decOf(t.value) !== null) ?? null : null) : get(role);
        if (role !== 'line_description' && role !== 'line_unit' && row[role]) roles.set(row[role]!.id, role);
      }
      const isItem = row.line_total !== null || (row.line_qty ?? null) !== null;
      kinds.set(r.id, isItem ? 'item' : 'other');
      if (isItem) rows.push(row);
    }
    if (byRole.has('line_qty') && byRole.has('line_unit_price')) {
      const extras = [['line_discount', -1], ['line_tax_amount', 1], ['line_tax_rate', 1]] as const;
      const present = extras.filter(([r]) => byRole.has(r));
      const options = present.reduce<(typeof present)[]>((all, x) => [...all, ...all.map((o) => [...o, x])], [[]]);
      const build = (row: Record<string, Token | null>, extra: typeof present): Formula | null => (row.line_qty && row.line_unit_price && row.line_total
        ? make(row.line_total.id, 'multiply', [{ token: row.line_qty.id }, { token: row.line_unit_price.id }, ...extra.flatMap(([r, sign]): Ref[] => (row[r] ? [{ token: row[r].id, sign }] : []))]) : null);
      const sheet = view();
      const score = (o: typeof present): number => rows.filter((r) => { const f = build(r, o); return f && agrees(f, sheet) === true; }).length;
      const top = options.reduce((a, b) => (score(b) > score(a) ? b : a));
      // With discount or tax columns, a structure that no row follows is a guess, and guesses raise false alarms.
      if (!present.length || score(top) > 0) for (const r of rows) { const f = build(r, top); if (f) found.push(f); }
    }
    return rows.length > 0;
  }

  function page(e: Element): Page { return model.pages.find((p) => p.elements.includes(e))!; }
  function hinted(t: Token): SummaryKind | null {
    return t.role && ['subtotal', 'discount', 'taxable_amount', 'tax_amount', 'shipping', 'paid_amount', 'balance_due', 'grand_total'].includes(t.role) ? t.role as SummaryKind : null;
  }
  function summaryUnit(w: string): boolean { return has(words(w), 'شيكل', 'شواكل', 'دينار', 'دولار', 'يورو', 'ريال', 'درهم', 'جنيه') || /^(ILS|NIS|JOD|USD|EUR|GBP|SAR|AED)$/i.test(w); }
  function rateIn(label: Token[], kind: SummaryKind | null): string | null {
    if (kind !== 'tax_amount' && kind !== 'discount') return null;
    const list = label.filter((t) => t.kind === 'percent' || /\d/.test(t.text) || t.kind === 'placeholder');
    return list.length === 1 ? list[0].id : null;
  }

  /** Totals written outside tables: "Total 4,197.50", or a label with its amount beside it. */
  function free(p: Page, pairs: Pair[], used: Set<string>): void {
    const texts = p.elements.filter((e): e is TextElement => e.type === 'text');
    const written = (t: Token): boolean => t.value?.type === 'money' || (t.value?.type === 'number' && (t.value.format.fractionDigits > 0 || model.currency === null) && t.value.format.fractionDigits < 4);
    for (const e of texts) for (const line of e.body.lines) {
      const amounts = line.tokens.filter(written);
      const label = line.tokens.filter((t) => !amounts.includes(t));
      if (label.length > 9) continue;
      const kind = meaning(label);
      if (!kind) continue;
      let amount: Token | null = amounts.length === 1 ? amounts[0] : null;
      if (!amounts.length) {
        const y = e.box.y + line.baselineMm;
        const beside = texts.filter((o) => o !== e && Math.abs(o.box.y + (o.body.lines[0]?.baselineMm ?? 0) - y) < 2 && tokensOf(o).filter(written).length === 1 && tokensOf(o).every((t) => written(t) || summaryUnit(t.text) || t.kind === 'symbol'));
        const nearest = beside.sort((a, b) => Math.abs(a.box.x - e.box.x) - Math.abs(b.box.x - e.box.x))[0];
        amount = nearest ? tokensOf(nearest).find(written)! : null;
      }
      if (amount && !used.has(amount.id)) { used.add(amount.id); pairs.push({ kind, amount: amount.id, rate: rateIn(label, kind), label: textOf(label), y: e.box.y }); }
    }
  }

  function totals(pairs: Pair[], tables: string[]): string | null {
    pairs.sort((a, b) => a.y - b.y);
    // A plain "total" is the grand total when it is the last one, and the subtotal when another follows it.
    const plain = pairs.filter((p) => p.kind === 'total');
    const hasGrand = pairs.some((p) => p.kind === 'grand_total');
    plain.forEach((p, i) => {
      const paidBefore = pairs.some((q) => q.kind === 'paid_amount' && q.y < p.y);
      if (paidBefore && (hasGrand || i > 0) && !pairs.some((q) => q.kind === 'balance_due')) p.kind = 'balance_due';
      else if (i === 0 && (plain.length > 1 || hasGrand) && !pairs.some((q) => q.kind === 'subtotal') && pairs.some((q) => q.y > p.y && ['discount', 'tax_amount', 'shipping', 'taxable_amount'].includes(q.kind))) p.kind = 'subtotal';
      else p.kind = 'grand_total';
    });
    for (const p of pairs) { roles.set(p.amount, p.kind); if (p.rate) roles.set(p.rate, p.kind === 'discount' ? 'discount_rate' : 'tax_rate'); }

    const one = (k: SummaryKind): Pair | undefined => pairs.find((p) => p.kind === k);
    const all = (k: SummaryKind): Pair[] => pairs.filter((p) => p.kind === k);
    const ref = (p: Pair, sign?: 1 | -1): Ref => ({ token: p.amount, ...(sign ? { sign } : {}) });
    const lines: Ref[] = tables.map((tableId) => ({ column: 'line_total', tableId }));
    const sub = one('subtotal');
    const start = sub ? [ref(sub)] : lines;
    if (sub && lines.length) found.push(make(sub.amount, 'sum', lines));
    const [cuts, extra, taxes] = [all('discount'), all('shipping'), all('tax_amount')];
    for (const d of cuts) if (d.rate && start.length) found.push(make(d.amount, 'percent_of', [{ token: d.rate }, ...start]));
    const less = [...start, ...cuts.map((d) => ref(d, -1))];
    const more = extra.map((s) => ref(s));
    const taxable = one('taxable_amount');
    if (taxable && start.length && taxable.amount !== sub?.amount) found.push(best([make(taxable.amount, 'sum', less), make(taxable.amount, 'sum', [...less, ...more])]));
    const base = taxable ? [ref(taxable)] : less;
    const grands = all('grand_total');
    const grand = grands[0];
    let within = false;
    if (grand && start.length) {
      const over = make(grand.amount, 'sum', [...base, ...taxes.map((x) => ref(x)), ...more]);
      const incl = make(grand.amount, 'sum', [...base, ...more]);
      const f = taxes.length ? best(has(words(taxes[0].label), 'شامل', 'شامله', 'including', 'included', 'incl', 'منها') ? [incl, over] : [over, make(grand.amount, 'sum', [...less, ...taxes.map((x) => ref(x)), ...more]), incl]) : over;
      within = taxes.length > 0 && f === incl;
      // A total over nothing but itself proves nothing.
      if (f.inputs.length) found.push(f);
      for (const g of grands.slice(1)) found.push(make(g.amount, 'sum', [ref(grand)]));
    }
    for (const x of taxes) if (x.rate && start.length) {
      const over = [base, less, start, [...base, ...more]].map((b) => make(x.amount, 'percent_of', [{ token: x.rate! }, ...b]));
      const inside = [make(x.amount, 'percent_within', [{ token: x.rate }, ...(grand ? [ref(grand)] : base)])];
      const f = best(within ? inside : over);
      // With several rates, the base of each one is not stated, so only a rate that fits is linked.
      if (taxes.length === 1 || agrees(f, view()) === true) found.push(f);
    }
    const [paid, balance] = [all('paid_amount'), one('balance_due')];
    if (balance && grand && paid.length) found.push(make(balance.amount, 'sum', [ref(grand), ...paid.map((p) => ref(p, -1))]));
    return grand?.amount ?? balance?.amount ?? null;
  }

  function inWords(p: Page, amount: string | null): void {
    const value = amount ? decOf(new Sheet(model).token(amount)?.value ?? null) : null;
    if (!amount) return;
    for (const e of p.elements.filter(isText)) for (const line of e.body.lines) {
      const list = line.tokens.map((t) => t.text);
      const read = readWords(list, model.currency?.code ?? null);
      if (!read || (read.end === read.start && value && cmp(read.amount, value) !== 0)) continue;
      const join = (from: number, to: number): string => line.tokens.slice(from, to).map((t) => t.text).join(' ');
      line.tokens.forEach((t) => roles.set(t.id, 'amount_in_words'));
      found.push(make(line.tokens[read.start].id, 'money_to_words', [{ token: amount }], { language: read.language, prefix: join(0, read.start), suffix: join(read.end + 1, list.length) }));
    }
  }

  function dates(p: Page): void {
    const texts = p.elements.filter(isText);
    for (const e of texts) for (const line of e.body.lines) for (const t of line.tokens) {
      if (t.kind !== 'date') continue;
      let label = textOf(line.tokens.filter((x) => x.kind !== 'date'));
      if (!label.trim()) {
        const y = e.box.y + line.baselineMm;
        const beside = texts.filter((o) => o !== e && o.body.lines.length > 0 && Math.abs(o.box.y + o.body.lines[0].baselineMm - y) < 2);
        const gap = (o: Textual): number => Math.max(o.box.x - e.box.x - e.box.w, e.box.x - o.box.x - o.box.w);
        label = beside.length ? textOf(tokensOf(beside.sort((a, b) => gap(a) - gap(b))[0])) : '';
      }
      const w = words(label);
      if (has(w, 'استحقاق', 'due', 'دفع', 'سداد')) roles.set(t.id, 'due_date');
      else if (has(w, 'تسليم', 'توصيل', 'delivery')) roles.set(t.id, 'delivery_date');
      else if (has(w, 'اصدار', 'issue', 'issued') || (w.length <= 3 && has(w, 'تاريخ', 'date'))) roles.set(t.id, 'issue_date');
    }
  }
}

/** 3.333 alone could be three thousand. The other amounts on the document show which mark is the decimal one. */
function settled(model: DocumentModel): DocumentModel {
  const marks = new Set<string>();
  const unclear = new Set<Token>();
  for (const { token: t } of new Sheet(model).places.values()) {
    if (t.value?.type !== 'money' && t.value?.type !== 'number') continue;
    const f = t.value.format;
    if (f.fractionDigits > 0) marks.add(f.decimalSeparator);
    else if (/^-?\d{1,3}[.,]\d{3}$/.test(t.text)) unclear.add(t);
  }
  const [mark] = marks;
  const minor = model.currency?.minorDigits ?? 2;
  if (marks.size !== 1 || ![...unclear].some((t) => t.text.includes(mark))) return model;
  const read = (t: Token): Token => {
    if (!unclear.has(t) || !t.text.includes(mark) || t.value?.type !== 'number') return t;
    const format = { ...t.value.format, groupSeparator: '' as const, decimalSeparator: mark as NumberFormat['decimalSeparator'], fractionDigits: 3 };
    const { unscaled } = t.value.decimal;
    return model.currency && minor <= 3
      ? { ...t, kind: 'money', value: { type: 'money', amountMinor: unscaled, extraDigits: 3 - minor, currency: model.currency.code, format } }
      : { ...t, value: { type: 'number', decimal: { unscaled, scale: 3 }, format } };
  };
  return { ...model, pages: model.pages.map((p) => ({ ...p, elements: p.elements.map((e) => (isText(e) && tokensOf(e).some((t) => unclear.has(t)) ? { ...e, body: { ...e.body, lines: e.body.lines.map((l) => ({ ...l, tokens: l.tokens.map(read) })) } } : e)) })) };
}

function withoutCycles(formulas: Formula[], sheet: Sheet): Formula[] {
  const state = new Map<string, 'open' | 'done'>();
  const bad = new Set<string>();
  const visit = (id: string): void => {
    const f = sheet.byTarget.get(id);
    if (!f || state.get(id) === 'done') return;
    if (state.get(id) === 'open') { bad.add(id); return; }
    state.set(id, 'open');
    sheet.inputs(f).forEach(visit);
    state.set(id, 'done');
  };
  formulas.forEach((f) => visit(f.target));
  return formulas.filter((f) => !bad.has(f.target));
}
