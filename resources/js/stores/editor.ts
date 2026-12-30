import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { api, ApiError } from '../api.ts';
import { fitText } from '../render/fit.ts';
import { naturalWidth } from '../render/measure.ts';
import { check, type Finding } from '../logic/findings.ts';
import { link } from '../logic/link.ts';
import { compute, doubted, edit, recalculate, setOverride, wordsAround } from '../logic/recalc.ts';
import { Sheet } from '../logic/formulas.ts';
import type { CellElement, DocumentModel, Formula, Page, TextElement, Token } from '../render/types.ts';

export interface Found { token: Token; element: TextElement | CellElement; page: Page }
type SaveState = 'saved' | 'unsaved' | 'saving' | 'saveFailed';
const HISTORY = 200;

/** Models are replaced, never mutated, so undo is keeping the previous one. */
export const useEditor = defineStore('editor', () => {
  const id = ref(0);
  const model = shallowRef<DocumentModel | null>(null);
  const past = shallowRef<DocumentModel[]>([]);
  const future = shallowRef<DocumentModel[]>([]);
  const selected = ref<string | null>(null);
  const saveState = ref<SaveState>('saved');
  const error = ref<string | null>(null);
  const flashed = ref<string[]>([]);
  const corrected = ref<string | null>(null);
  const reviewing = ref(false);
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
  const cleanImage = (p: Page): string => api.image(id.value, pageNumber(p), 'clean', p.source.cleanImage);
  const current = computed(() => (selected.value ? index.value.get(selected.value) ?? null : null));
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
    id.value = docId; model.value = m.formulas.length ? m : link(m); past.value = []; future.value = []; selected.value = null; saveState.value = 'saved'; error.value = null;
  }

  function commit(next: DocumentModel): void {
    past.value = [...past.value.slice(-HISTORY + 1), model.value!];
    future.value = [];
    replace(next);
  }
  function replace(next: DocumentModel): void {
    model.value = next;
    corrected.value = null;
    saveState.value = 'unsaved';
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 700);
  }

  /** Lays out again only the elements whose text changed, so nothing else can move. */
  function relayout(before: DocumentModel, after: DocumentModel): DocumentModel {
    const old = new Map(before.pages.flatMap((p) => p.elements.map((e) => [e.id, e])));
    const text = (e: TextElement | CellElement): string => JSON.stringify(e.body.lines.map((l) => l.tokens.map((t) => t.text)));
    return { ...after, pages: after.pages.map((page) => {
      if (page.elements.every((e) => old.get(e.id) === e)) return page;
      return { ...page, elements: page.elements.map((e) => {
        const o = old.get(e.id);
        if ((e.type !== 'text' && e.type !== 'cell') || !o || o.type !== e.type || text(o as typeof e) === text(e)) return e;
        const untouched = e.body.lines.every((l) => l.tokens.every((t) => t.text === t.evidence.originalText));
        return { ...e, body: { ...e.body, fit: untouched ? { mode: 'auto' as const, scale: 1, extendMm: { left: 0, right: 0 }, overflow: false } : fitText(e, page, naturalWidth(e)) } };
      }) };
    }) };
  }

  /** One undo step. `touched` are the fields that changed by themselves; they light up for a moment. */
  function apply(next: DocumentModel, touched: string[] = []): void {
    if (next === model.value || !model.value) return;
    commit(relayout(model.value, next));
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
    apply(r.model, r.changed);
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

  return { id, model, selected, saveState, error, revision, index, current, doubts, overflows, pageCount, pageNumber, cleanImage, past, future, findings, formula, overridden, flashed, corrected, reviewing, load, setText, accept, chooseDate, fix, useComputed, ignore, showIgnored, setRecalculation, updateTotals, proofread, answer, undo, redo, nextDoubt, save };
});
