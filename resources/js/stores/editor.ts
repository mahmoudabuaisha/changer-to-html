import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { api, ApiError } from '../api.ts';
import { relayout } from '../render/relayout.ts';
import { naturalWidth } from '../render/measure.ts';
import * as items from '../logic/elements.ts';
import * as grid from '../logic/grid.ts';
import { changes, inOrder, type Operation, renumber, run } from '../logic/operations.ts';
import { Refusal } from '../logic/rows.ts';
import { t } from '../i18n.ts';
import { check, type Finding } from '../logic/findings.ts';
import { link } from '../logic/link.ts';
import { compute, doubted, edit, recalculate, setOverride, wordsAround } from '../logic/recalc.ts';
import { Sheet } from '../logic/formulas.ts';
import { decOf } from '../logic/decimal.ts';
import type { Box, CellElement, DocumentModel, Element, Formula, Page, TextElement, Token } from '../render/types.ts';

export interface Found { token: Token; element: TextElement | CellElement; page: Page }
type SaveState = 'saved' | 'unsaved' | 'saving' | 'saveFailed';
const HISTORY = 200;
/** A change to the whole document, with the word or item to choose afterwards. */
type Work = (m: DocumentModel) => { model: DocumentModel; select?: string | null };

/** Models are replaced, never mutated, so undo is keeping the previous one. */
export const useEditor = defineStore('editor', () => {
  const id = ref(0);
  const model = shallowRef<DocumentModel | null>(null);
  const past = shallowRef<DocumentModel[]>([]);
  const future = shallowRef<DocumentModel[]>([]);
  const selected = ref<string | null>(null);
  /** An item chosen as a whole. A chosen word stands for the text it belongs to. */
  const picked = ref<string | null>(null);
  const saveState = ref<SaveState>('saved');
  const error = ref<string | null>(null);
  const flashed = ref<string[]>([]);
  const corrected = ref<string | null>(null);
  const reviewing = ref(false);
  /** A change that found no room on its page, kept so it can be tried again with a new page. */
  const stuck = shallowRef<{ work: Work; under: string } | null>(null);
  let nudged: { id: string; at: number } | null = null;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;

  const index = computed(() => {
    const map = new Map<string, Found>();
    for (const page of model.value?.pages ?? []) {
      for (const element of page.elements) {
        if (element.type !== 'text' && element.type !== 'cell') continue;
        for (const line of element.body.lines) for (const token of line.tokens) map.set(token.id, { token, element, page });
      }
    }
    return map;
  });
  const pageCount = computed(() => model.value?.pages.length ?? 0);
  /** Page numbers count from 1. The page of the selected item, otherwise the one in view. */
  const pageNumber = (p: Page): number => (model.value?.pages.indexOf(p) ?? -1) + 1;
  /** The page of the original file. A page continued on a new one still belongs to the page it came from. */
  const sheet = (p: Page): number => p.source.pageIndex + 1;
  const cleanImage = (p: Page): string => api.image(id.value, sheet(p), 'clean', p.source.cleanImage);
  const current = computed(() => (selected.value ? index.value.get(selected.value) ?? null : null));
  const target = computed<{ page: Page; element: Element } | null>(() => current.value ?? (model.value ? items.find(model.value, picked.value) : null));
  const doubts = computed(() => [...index.value.values()].filter((f) => f.token.evidence.review === 'doubtful' || f.token.evidence.review === 'unreadable')
    .sort((a, b) => pageNumber(a.page) - pageNumber(b.page) || a.element.box.y - b.element.box.y || a.element.box.x - b.element.box.x).map((f) => f.token.id));
  const overflows = computed(() => [...new Set([...index.value.values()].filter((f) => f.element.body.fit.overflow).map((f) => f.element.id))]);

  const findings = computed(() => (model.value ? check(model.value) : []));
  const overridden = computed(() => new Set((model.value?.formulas ?? []).filter((f) => f.overridden).map((f) => f.target)));
  /** The formula behind the selected item, also when it is one word of an amount in words. */
  const formula = computed<Formula | null>(() => {
    if (!model.value || !selected.value) return null;
    const sheet = new Sheet(model.value);
    return sheet.byTarget.get(selected.value) ?? wordsAround(sheet, selected.value);
  });

  function load(docId: number, m: DocumentModel): void {
    clearTimeout(timer);
    flashed.value = []; corrected.value = null; reviewing.value = false;
    // Documents converted before formulas existed are linked here. Their text does not change.
    id.value = docId; model.value = m.formulas.length ? m : link(m); past.value = []; future.value = []; selected.value = null; picked.value = null; nudged = null; saveState.value = 'saved'; error.value = null;
  }

  function commit(next: DocumentModel): void {
    past.value = [...past.value.slice(-HISTORY + 1), model.value!];
    future.value = [];
    replace(next);
  }
  function replace(next: DocumentModel): void {
    nudged = null;
    stuck.value = null;
    model.value = next;
    corrected.value = null;
    saveState.value = 'unsaved';
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 700);
  }

  /** One undo step. `touched` are the fields that changed by themselves; they light up for a moment. */
  function apply(next: DocumentModel, touched: string[] = [], reading = false): void {
    if (next === model.value || !model.value) return;
    adopt(relayout(model.value, next), touched, reading);
  }
  /**
   * Takes a model that is already laid out, such as a preview the user agreed to.
   * `reading` means the text now says what the paper says, so the content did not change.
   */
  function adopt(next: DocumentModel, touched: string[], reading = false): void {
    const other = !reading && !next.contentChanged && model.value !== null && items.saysOther(model.value, next);
    commit(other ? { ...next, contentChanged: true } : next);
    light(touched);
  }
  function light(touched: string[]): void {
    clearTimeout(flashTimer);
    flashed.value = touched;
    if (touched.length) flashTimer = setTimeout(() => { flashed.value = []; }, 2500);
  }

  function change(tokenId: string, to: (t: Token) => Token): void {
    const found = index.value.get(tokenId);
    if (!found || !model.value) return;
    const next = to(found.token);
    if (next === found.token) return;
    const { element, page } = found;
    const body = { ...element.body, lines: element.body.lines.map((l) => ({ ...l, tokens: l.tokens.map((t) => (t.id === tokenId ? next : t)) })) };
    apply({ ...model.value, pages: model.value.pages.map((p) => (p === page ? { ...p, elements: p.elements.map((e) => (e === element ? { ...element, body } as TextElement | CellElement : e)) } : p)) });
  }

  function setText(tokenId: string, raw: string): void {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!model.value || text === '' || text === index.value.get(tokenId)?.token.text) return;
    const r = edit(model.value, tokenId, text);
    apply(r.model, r.changed, r.reading);
    corrected.value = r.reading && recalculate(r.model, [tokenId]).changed.length ? tokenId : null;
  }
  /** After a reading was corrected the totals stay as printed, unless the user asks for them. */
  function updateTotals(): void {
    if (!corrected.value || !model.value) return;
    const r = recalculate(model.value, [corrected.value]);
    corrected.value = null;
    apply(r.model, r.changed);
  }
  const accept = (tokenId: string): void => change(tokenId, (t) => (t.kind === 'placeholder' ? t : { ...t, evidence: { ...t.evidence, review: 'accepted' } }));
  const chooseDate = (tokenId: string, iso: string): void => change(tokenId, (t) => (t.value?.type === 'date' ? { ...t, value: { ...t.value, iso, candidates: [] }, evidence: { ...t.evidence, review: 'accepted' } } : t));

  function fix(f: Finding): void {
    if (!f.fix || !model.value) return;
    if ('token' in f.fix) return setText(f.fix.token, f.fix.text);
    const id = f.fix.formula;
    const formula = model.value.formulas.find((x) => x.id === id);
    if (!formula) return;
    // A doubtful result may only have been misread, so it is corrected like a reading.
    if (f.expected && formula.op !== 'money_to_words' && doubted(index.value.get(formula.target)?.token ?? null)) return setText(formula.target, f.expected);
    useComputed(formula);
  }
  function useComputed(f: Formula): void {
    if (!model.value) return;
    const first = compute(setOverride(model.value, f.target, false), f);
    const rest = model.value.recalculation === 'on' ? recalculate(first.model, first.changed) : { model: first.model, changed: [] };
    apply(rest.model, [...first.changed, ...rest.changed]);
  }
  const ignore = (f: Finding): void => { if (model.value) apply({ ...model.value, ignoredFindings: [...new Set([...(model.value.ignoredFindings ?? []), f.key])] }); };
  const showIgnored = (): void => { if (model.value) apply({ ...model.value, ignoredFindings: [] }); };
  const setRecalculation = (on: boolean): void => { if (model.value) apply({ ...model.value, recalculation: on ? 'on' : 'off' }); };

  /** Runs a change to the chosen item. What cannot be done is explained instead. */
  function onItem(to: (m: DocumentModel, id: string) => DocumentModel): void {
    const id = target.value?.element.id;
    if (!model.value || !id) return;
    act((m) => ({ model: to(m, id) }));
  }
  function act(work: Work): void {
    if (!model.value) return;
    error.value = null;
    stuck.value = null;
    try {
      const { model: next, select } = work(model.value);
      const before = model.value;
      apply(next);
      if (model.value === before) return;
      const told = changes(before, model.value).flatMap((c) => c.tokens).filter((x) => x !== select);
      if (told.length) light(told);
      if (select) { if (index.value.has(select)) { picked.value = null; selected.value = select; } else pick(select); }
      else if (picked.value && !items.find(model.value, picked.value)) pick(null);
      else if (selected.value && !index.value.has(selected.value)) selected.value = null;
    } catch (e) {
      error.value = e instanceof Refusal ? e.message : 'unexpected';
      if (e instanceof Refusal && e.message === 'page_full' && e.under) stuck.value = { work, under: e.under };
    }
  }
  /** Tries the change that found no room again, after what follows went to a new page. */
  function continueOnNewPage(): void {
    const s = stuck.value;
    if (s) act((m) => s.work(run(m, [{ op: 'new_page', under: s.under }])));
  }
  const does = (...ops: Operation[]): void => act((m) => ({ model: run(m, ops) }));

  /** A new line under this one: an item with a price of zero where the columns are known, an empty row elsewhere. */
  function addRow(table: string, row: string): void {
    act((m) => {
      const at = grid.tableOf(m, table).table;
      if (at.rows.find((r) => r.id === row)?.kind === 'item') {
        try {
          const next = run(m, [{ op: 'add_row', table, after: row, description: t('newItem'), qty: '1', price: '0' }]);
          const now = grid.tableOf(next, table).table;
          const [id, column] = [now.rows[now.rows.findIndex((r) => r.id === row) + 1].id, now.columns.find((c) => c.role === 'line_description')?.id];
          const cell = next.pages.flatMap((p) => p.elements).find((e): e is CellElement => e.type === 'cell' && e.rowId === id && e.columnId === column);
          return { model: next, select: cell?.body.lines[0]?.tokens[0]?.id ?? null };
        } catch (e) { if (!(e instanceof Refusal) || e.message !== 'columns_unknown') throw e; }
      }
      const { model: next, cell } = grid.insertBlankRow(m, row);
      return { model: next, select: cell };
    });
  }
  const deleteRow = (row: string): void => does({ op: 'delete_row', row });
  const moveRow = (row: string, by: 1 | -1): void => act((m) => ({ model: renumber(grid.moveRow(m, row, by), m) }));
  const addColumn = (table: string, after: string): void => act((m) => { const { model: next, cell } = grid.insertColumn(m, table, after); return { model: next, select: cell }; });
  const deleteColumn = (table: string, column: string): void => act((m) => ({ model: grid.removeColumn(m, table, column) }));
  const moveColumn = (table: string, column: string, by: 1 | -1): void => act((m) => ({ model: grid.moveColumn(m, table, column, by) }));
  const fill = (cell: string, text: string): void => act((m) => {
    const next = run(m, [{ op: 'fill', cell, text }]);
    const e = items.find(next, cell)?.element;
    return { model: next, select: e && items.isText(e) ? e.body.lines[0].tokens[0].id : null };
  });
  const crop = (part: Box | null): void => onItem((m, id) => items.crop(m, id, part));

  /** The next place to fill in, in reading order: the value beside a label, an amount, or an empty cell. */
  function nextField(by: 1 | -1): boolean {
    const now = target.value?.element.id;
    const list = (model.value?.pages ?? []).flatMap((p) => inOrder(p));
    const at = list.findIndex((e) => e.id === now);
    const e = list[at + by];
    if (at < 0 || !e) return false;
    const tokens = e.body.lines.flatMap((l) => l.tokens);
    const colon = tokens.findIndex((k) => /[:：]$/.test(k.text));
    const token = tokens[colon + 1] && colon >= 0 ? tokens[colon + 1] : tokens.find((k) => k.value?.type === 'date' || decOf(k.value)) ?? tokens[0];
    if (token) { picked.value = null; selected.value = token.id; } else pick(e.id);
    return true;
  }
  const pick = (id: string | null): void => { selected.value = null; picked.value = id; };
  const restyle = (look: items.Look): void => onItem((m, id) => items.restyle(m, id, look));
  const resize = (w: number, h: number): void => onItem((m, id) => items.resize(m, id, w, h));
  const moveBy = (dx: number, dy: number): void => onItem((m, id) => items.moveBy(m, id, dx, dy));
  const lock = (on: boolean): void => onItem((m, id) => items.lock(m, id, on));
  const toggleTick = (): void => onItem(items.toggleTick);
  /** Steps that follow each other quickly are one undo step. */
  function nudge(dx: number, dy: number): void {
    const id = target.value?.element.id;
    if (!id) return;
    const going = nudged?.id === id && Date.now() - nudged.at < 1000;
    const steps = past.value;
    const now = model.value;
    moveBy(dx, dy);
    if (model.value === now) return;
    if (going) past.value = steps;
    nudged = { id, at: Date.now() };
  }
  function remove(): void { onItem(items.remove); if (!target.value) pick(null); }
  function duplicate(): void {
    let copy: string | null = null;
    onItem((m, id) => { const r = items.duplicate(m, id); copy = r?.id ?? null; return r?.model ?? m; });
    if (copy) pick(copy);
  }
  /** Lets text that does not fit run over more lines, as few as it needs. */
  function wrap(): void {
    onItem((m, id) => {
      for (let lines = 2; lines <= 12; lines++) {
        const next = relayout(m, items.wrap(m, id, lines));
        const e = items.find(next, id)?.element;
        if (e && items.isText(e) && !e.body.fit.overflow && e.body.fit.scale === 1) return next;
      }
      throw new Refusal('too_long');
    });
  }
  function widen(): void {
    const e = target.value?.element;
    if (e?.type === 'text') onItem((m, id) => items.widen(m, id, naturalWidth(e)));
  }
  async function replacePicture(file: File): Promise<void> {
    const at = target.value;
    if (!at || !('asset' in at.element)) return;
    error.value = null;
    try {
      const { asset, width, height } = await api.addPicture(id.value, sheet(at.page), file);
      const next = model.value && items.replaceImage(model.value, at.element.id, asset, width, height);
      if (next) apply(next);
    } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; }
  }

  async function proofread(): Promise<void> {
    await save();
    if (saveState.value !== 'saved') return;
    const { notes } = await api.proofread(id.value);
    if (model.value) apply({ ...model.value, languageNotes: notes });
  }

  function undo(): void {
    const prev = past.value.at(-1);
    if (!prev || !model.value) return;
    past.value = past.value.slice(0, -1); future.value = [...future.value, model.value];
    replace(prev);
  }
  function redo(): void {
    const next = future.value.at(-1);
    if (!next || !model.value) return;
    future.value = future.value.slice(0, -1); past.value = [...past.value, model.value];
    replace(next);
  }
  /** Review goes through the doubtful items in reading order, one at a time. */
  function nextDoubt(): void {
    const list = doubts.value;
    reviewing.value = list.length > 0;
    if (list.length) picked.value = null;
    if (list.length) selected.value = list[(list.indexOf(selected.value ?? '') + 1) % list.length];
  }
  /** Runs an answer to the current item, then moves on. An item that is still open keeps its place. */
  function answer(act: () => void): void {
    const list = doubts.value;
    const at = selected.value;
    act();
    if (!reviewing.value || (at && doubts.value.includes(at))) return;
    const next = [...list.slice(list.indexOf(at ?? '') + 1), ...list].find((x) => doubts.value.includes(x));
    if (next) selected.value = next;
    else reviewing.value = false;
  }

  const revision = ref(0);
  async function save(): Promise<void> {
    clearTimeout(timer);
    if (running) await running;
    if (saveState.value === 'saved' || !model.value) return;
    const sent = model.value;
    saveState.value = 'saving';
    running = (async () => {
      try {
        const res = await api.save(id.value, { ...sent, revision: revision.value });
        revision.value = res.revision;
        error.value = null;
        saveState.value = model.value === sent ? 'saved' : 'unsaved';
      } catch (e) {
        error.value = e instanceof ApiError ? e.message : 'unexpected';
        saveState.value = 'saveFailed';
      } finally { running = null; }
    })();
    await running;
    if ((saveState.value as SaveState) === 'unsaved') await save();
  }

  return { id, model, selected, saveState, error, revision, index, current, doubts, overflows, pageCount, pageNumber, cleanImage, past, future, findings, formula, overridden, flashed, corrected, reviewing, picked, target, stuck, continueOnNewPage, sheet, does, addRow, deleteRow, moveRow, addColumn, deleteColumn, moveColumn, fill, crop, nextField, pick, restyle, resize, moveBy, nudge, lock, toggleTick, remove, duplicate, wrap, widen, replacePicture, load, adopt, setText, accept, chooseDate, fix, useComputed, ignore, showIgnored, setRecalculation, updateTotals, proofread, answer, undo, redo, nextDoubt, save };
});
