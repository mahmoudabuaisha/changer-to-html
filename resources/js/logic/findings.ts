/** What looks wrong on the page. Arithmetic is exact and worked out here; nothing is ever changed by looking. */
import type { DocumentModel, Formula, Token } from '../render/types.ts';
import { abs, add, cmp, type Dec, dec, decOf, div, mul, near, neg, round } from './decimal.ts';
import { agrees, evaluate, Sheet, signLike } from './formulas.ts';
import { amountText, doubted, phrase, wordsFor } from './recalc.ts';
import { almost, plainWord } from './text.ts';
import { parseValue } from './values.ts';

export type FindingKind = 'line_total' | 'subtotal' | 'discount' | 'taxable_amount' | 'tax_amount' | 'grand_total' | 'balance_due' | 'amount_in_words'
  | 'date_impossible' | 'date_order' | 'row_repeated' | 'number_repeated' | 'number_missing' | 'currency_mixed' | 'name_differs' | 'iban' | 'spelling' | 'not_updated';
/** reading: something here was hard to read, so the page itself may be right. document: everything was read clearly. */
export interface Finding {
  key: string; kind: FindingKind; source: 'document' | 'reading'; token: string; related: string[];
  written: string; expected: string | null; why: string; fix: { formula: string } | { token: string; text: string } | null;
}

const CURRENCIES: [string, RegExp][] = [['ILS', /شيكل|شيقل|شواكل|شواقل|\bNIS\b|\bILS\b|₪/], ['JOD', /دينار|دنانير|\bJOD\b/], ['USD', /دولار|\bUSD\b|\$/], ['EUR', /يورو|\bEUR\b|€/], ['GBP', /\bGBP\b|£/], ['SAR', /ريال|\bSAR\b/], ['AED', /\bAED\b/]];

export function check(model: DocumentModel): Finding[] {
  const sheet = new Sheet(model);
  const out: Finding[] = [];
  const text = (id: string): string => sheet.token(id)?.text ?? '';
  const report = (kind: FindingKind, tokens: string[], o: { written: string; expected?: string | null; why?: string; fix?: Finding['fix']; reading?: boolean }): void => {
    const expected = o.expected ?? null;
    out.push({
      kind, token: tokens[0], related: tokens, written: o.written, expected, why: o.why ?? '', fix: o.fix ?? null,
      source: o.reading ?? tokens.some((id) => doubted(sheet.token(id))) ? 'reading' : 'document', key: `${kind}:${tokens[0]}:${o.written}:${expected ?? o.why ?? ''}`.slice(0, 600),
    });
  };

  for (const f of model.formulas) if (f.enabled) f.op === 'money_to_words' ? inWords(f) : sums(f);
  dates();
  rows();
  names();
  currency();
  for (const { token } of sheet.places.values()) if (token.value?.type === 'code' && token.value.checksum === 'invalid') report('iban', [token.id], { written: token.text });
  for (const n of model.languageNotes ?? []) {
    const t = sheet.token(n.tokenId);
    if (t?.text === n.text) report(n.kind === 'name' ? 'name_differs' : 'spelling', [n.tokenId], { written: n.text, expected: n.suggestion, why: n.note, fix: n.suggestion ? { token: n.tokenId, text: n.suggestion } : null });
  }
  const ignored = new Set(model.ignoredFindings);
  const order = [...sheet.places.keys()];
  return out.filter((x) => !ignored.has(x.key)).sort((a, b) => order.indexOf(a.token) - order.indexOf(b.token));

  function sums(f: Formula): void {
    const target = sheet.token(f.target);
    if (!target || agrees(f, sheet) === true) return;
    const kind = (target.role ?? 'grand_total') as FindingKind;
    const ids = [f.target, ...sheet.inputs(f)];
    const raw = evaluate(f, sheet);
    const value = decOf(target.value);
    const expected = raw && signLike(f, raw, sheet);
    // Something it depends on was changed, but another part cannot be read, so this amount is still the old one.
    const edited = (id: string): boolean => { const t = sheet.token(id); return t !== null && t.text !== t.evidence.originalText; };
    const unread = ids.slice(1).find((id) => sheet.value(id) === null);
    if (!raw && unread && !edited(f.target) && ids.slice(1).some((id) => id !== unread && edited(id))) return report('not_updated', [unread, f.target], { written: target.text, why: text(unread), reading: true });
    if (!expected || !value || ids.some((id) => doubted(sheet.token(id)))) {
      const better = reread(f, ids, value);
      if (better) { report(kind, [better.token, ...ids], { written: text(better.token), expected: better.text, why: explain(f, better), fix: better, reading: true }); return; }
    }
    if (!expected) return; // an input is unreadable; it is already marked for review
    const want = amountText(sheet, f.target, expected);
    report(kind, ids, { written: target.text, expected: want, why: explain(f, { token: f.target, text: want }), fix: { formula: f.id }, reading: obscure(f.target) || undefined });
  }

  /** Is there an amount beside this total whose label could not be read? Then the sum may simply be missing it. */
  function obscure(id: string): boolean {
    const at = model.pages.flatMap((p) => p.elements).find((e) => e.type === 'cell' && e.body.lines.flatMap((l) => l.tokens).some((t) => t.id === id));
    if (at?.type !== 'cell') return false;
    const rows = new Map<string, Token[]>();
    for (const e of model.pages.flatMap((p) => p.elements)) if (e.type === 'cell' && e.tableId === at.tableId) rows.set(e.rowId, [...(rows.get(e.rowId) ?? []), ...e.body.lines.flatMap((l) => l.tokens)]);
    return [...rows.values()].some((r) => r.some((t) => t.value?.type === 'money' && t.role === null) && r.some((t) => t.kind === 'word' && doubted(t)));
  }

  /** The reading of one doubtful item that would make the written numbers agree. */
  function reread(f: Formula, ids: string[], value: Dec | null): { token: string; text: string } | null {
    const doubtful = ids.filter((id) => doubted(sheet.token(id)) || sheet.value(id) === null);
    const holds = (id: string, v: Dec): boolean => {
      if (id === f.target) return agrees(f, sheet, v) === true;
      const r = evaluate(f, sheet, (i) => (i === id ? v : sheet.value(i)));
      return r !== null && value !== null && near(signLike(f, r, sheet), value, sheet.scale);
    };
    for (const id of doubtful) for (const a of sheet.token(id)?.evidence.alternatives ?? []) {
      const v = decOf(parseValue(a, model.currency).value);
      if (v && holds(id, v)) return { token: id, text: a };
    }
    if (doubtful.length !== 1) return null;
    const [id] = doubtful;
    if (id === f.target) {
      const v = evaluate(f, sheet);
      return v && value === null ? { token: id, text: amountText(sheet, id, signLike(f, v, sheet)) } : null;
    }
    if (!value) return null;
    const get = (i: string): Dec | null => sheet.value(i);
    if (f.op === 'percent_of' && 'token' in f.inputs[0] && f.inputs[0].token === id) {
      const base = f.inputs.slice(1).flatMap((r) => sheet.expand(r).map((i) => { const v = get(i); return v && r.sign === -1 ? neg(abs(v)) : v; })).reduce<Dec | null>((a, v) => (a && v ? add(a, v) : null), dec(0));
      if (!base || base.n === 0n) return null;
      for (const s of [0, 1]) {
        const rate = round(div(mul(abs(value), dec(100)), base), s);
        if (rate.n > 0n && rate.n <= 100n * 10n ** BigInt(s) && holds(id, rate)) return { token: id, text: `${s ? `${rate.n / 10n}.${rate.n % 10n}` : rate.n}%` };
      }
      return null;
    }
    if (f.op === 'multiply' && f.inputs.length === 2) {
      const other = sheet.inputs(f).find((i) => i !== id);
      const v = other ? get(other) : null;
      if (!v || v.n === 0n) return null;
      const s = sheet.token(id)?.role === 'line_qty' ? 0 : sheet.scale;
      const solved = round(div(value, v), s);
      if (cmp(mul(solved, v), value) === 0) return { token: id, text: s ? amountText(sheet, id, solved) : String(solved.n) };
    }
    return null;
  }

  /** The sum behind a result, as it would be written on paper. */
  function explain(f: Formula, use: { token: string; text: string }): string {
    const show = (id: string): string => (id === use.token ? use.text : text(id));
    const terms = f.inputs.flatMap((r) => sheet.expand(r).map((id) => ({ s: show(id).replace(/^-/, r.sign === -1 ? '' : '-'), sign: r.sign })));
    const join = (list: typeof terms): string => {
      const shown = list.length > 7 ? [...list.slice(0, 3), { s: '…', sign: undefined }, ...list.slice(-2)] : list;
      return shown.map((t, i) => (i === 0 ? t.s : ` ${t.sign === -1 ? '−' : '+'} ${t.s}`)).join('');
    };
    const result = show(f.target);
    if (f.op === 'multiply') return `${terms.filter((t) => t.sign === undefined).map((t) => t.s).join(' × ')}${terms.filter((t) => t.sign !== undefined).map((t) => ` ${t.sign === -1 ? '−' : '+'} ${t.s}`).join('')} = ${result}`;
    if (f.op === 'percent_of') return `${terms.length > 2 ? `(${join(terms.slice(1))})` : terms[1]?.s} × ${terms[0].s} = ${result}`;
    if (f.op === 'percent_within') return `${join(terms.slice(1))} ÷ (100% + ${terms[0].s}) × ${terms[0].s} = ${result}`;
    return `${join(terms)} = ${result}`;
  }

  function inWords(f: Formula): void {
    const w = wordsFor(sheet, f);
    const at = sheet.places.get(f.target);
    if (!w?.now || !at || cmp(w.now.amount, w.amount) === 0) return;
    const p = phrase(at.line, f.target, f);
    const own = at.line.tokens.slice(p.start, p.end + 1);
    const [amount] = sheet.inputs(f);
    report('amount_in_words', [f.target, amount], { written: p.text, expected: w.text, why: text(amount), fix: { formula: f.id }, reading: !w.now.exact || [...own, sheet.token(amount)].some((t) => doubted(t)) });
  }

  function dates(): void {
    const seen: Record<string, { t: Token; days: string[] }[]> = {};
    for (const { token: t, page } of sheet.places.values()) {
      if (t.value?.type !== 'date') continue;
      const days = t.value.iso ? [t.value.iso] : t.value.candidates;
      if (!days.length) report('date_impossible', [t.id], { written: t.text });
      else if (t.role) (seen[`${page.id}/${t.role}`] ??= []).push({ t, days });
    }
    for (const p of model.pages) for (const issue of (seen[`${p.id}/issue_date`] ?? []).slice(0, 1)) for (const due of seen[`${p.id}/due_date`] ?? []) {
      // An ambiguous date is wrong only when both of its readings are.
      if (due.days.every((d) => issue.days.every((i) => d < i))) report('date_order', [due.t.id, issue.t.id], { written: due.t.text, why: issue.t.text });
    }
  }

  function rows(): void {
    for (const table of sheet.tables.values()) {
      const items = table.rows.filter((r) => r.kind === 'item').map((r) => {
        const cells = [...sheet.places.values()].filter((p) => p.element.type === 'cell' && p.element.rowId === r.id);
        const no = cells.find((p) => p.token.role === 'line_no')?.token ?? null;
        // A line the user has just added, with no price yet, repeats nothing.
        const total = cells.find((p) => p.token.role === 'line_total')?.token;
        const waiting = decOf(total?.value ?? null)?.n === 0n && cells.every((p) => p.token.evidence.originalText === null);
        return { no, waiting, shown: table.columns.map((c) => cells.filter((p) => p.element.type === 'cell' && p.element.columnId === c.id && p.token !== no).map((p) => p.token.text).join(' ')).filter(Boolean).join(' · '), first: cells.find((p) => p.token !== no)?.token ?? null, rest: table.columns.map((c) => cells.filter((p) => p.element.type === 'cell' && p.element.columnId === c.id && p.token !== no).map((p) => plainWord(p.token.text)).join(' ')).join('|') };
      });
      items.forEach((it, i) => {
        const same = it.first && !it.waiting && it.rest.replaceAll('|', '') ? items.slice(0, i).find((o) => o.rest === it.rest) : undefined;
        if (it.first && same?.first) report('row_repeated', [it.first.id, same.first.id], { written: it.shown, why: '' });
        const [a, b] = [decOf(items[i - 1]?.no?.value ?? null), decOf(it.no?.value ?? null)];
        if (!a || !b || !it.no || a.s || b.s) return;
        if (items.slice(0, i).some((o) => { const v = decOf(o.no?.value ?? null); return v && cmp(v, b) === 0; })) report('number_repeated', [it.no.id], { written: it.no.text });
        else if (b.n > a.n + 1n) report('number_missing', [it.no.id, items[i - 1].no!.id], { written: `${a.n}, ${b.n}`, why: String(a.n + 1n) });
      });
    }
  }

  function currency(): void {
    // Page by page: one file may hold several invoices.
    for (const page of model.pages) {
      const first = new Map<string, Token>();
      for (const p of sheet.places.values()) for (const [code, pattern] of CURRENCIES) if (p.page === page && !first.has(code) && pattern.test(p.token.text)) first.set(code, p.token);
      if (first.size > 1) report('currency_mixed', [...first.values()].map((t) => t.id).reverse(), { written: [...first.keys()].join(' + ') });
    }
  }

  /** The same name spelled two ways: every word equal except for one letter in one of them. */
  function names(): void {
    const label = /^(الساده|العميل|الزبون|المورد|المشتري|البائع|client|customer|buyer|seller|supplier|bill|to|vendor)$/i;
    const company = /^(شركه|مؤسسه|مركز|مكتب|مصنع|جمعيه|ltd|inc|llc|co|group|center|centre|company)$/i;
    const lines = [...new Set([...sheet.places.values()].map((p) => p.line))].map((l) => l.tokens.filter((t) => t.kind === 'word' && plainWord(t.text)));
    const known: Token[][] = [];
    for (const l of lines) {
      const from = l.findLastIndex((t, i) => i < 3 && label.test(plainWord(t.text))) + 1;
      const name = l.slice(from);
      if (name.length < 2 || name.length > 7 || (from === 0 && !name.some((t) => company.test(plainWord(t.text))))) continue;
      for (const o of known) {
        const [a, b] = [o, name].map((n) => n.map((t) => plainWord(t.text)));
        if (a.length !== b.length || a.join() === b.join() || !a.every((w, i) => w === b[i] || (w.length > 3 && b[i].length > 3 && almost(w, b[i])))) continue;
        const at = a.findIndex((w, i) => w !== b[i]);
        report('name_differs', [name[at].id, o[at].id], { written: name.map((t) => t.text).join(' '), expected: o.map((t) => t.text).join(' '), fix: { token: name[at].id, text: o[at].text } });
      }
      known.push(name);
    }
  }
}
