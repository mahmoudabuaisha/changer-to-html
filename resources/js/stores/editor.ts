import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { api, ApiError } from '../api.ts';
import { fitText } from '../render/fit.ts';
import { naturalWidth } from '../render/measure.ts';
import type { CellElement, DocumentModel, Page, TextElement, Token } from '../render/types.ts';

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

  function load(docId: number, m: DocumentModel): void {
    clearTimeout(timer);
    id.value = docId; model.value = m; past.value = []; future.value = []; selected.value = null; saveState.value = 'saved'; error.value = null;
  }

  function commit(next: DocumentModel): void {
    past.value = [...past.value.slice(-HISTORY + 1), model.value!];
    future.value = [];
    replace(next);
  }
  function replace(next: DocumentModel): void {
    model.value = next;
    saveState.value = 'unsaved';
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 700);
  }

  /** Changes one token. Only its own element is laid out again, so nothing else can move. */
  function patch(tokenId: string, change: (t: Token) => Token): void {
    const found = index.value.get(tokenId);
    if (!found) return;
    const next = change(found.token);
    if (next === found.token) return;
    const { element, page } = found;
    const body = { ...element.body, lines: element.body.lines.map((l) => ({ ...l, tokens: l.tokens.map((t) => (t.id === tokenId ? next : t)) })) };
    const changed = { ...element, body } as TextElement | CellElement;
    if (next.text !== found.token.text) {
      const untouched = body.lines.every((l) => l.tokens.every((t) => t.text === t.evidence.originalText));
      changed.body = { ...body, fit: untouched ? { mode: 'auto', scale: 1, extendMm: { left: 0, right: 0 }, overflow: false } : fitText(changed, page, naturalWidth(changed)) };
    }
    commit({ ...model.value!, pages: model.value!.pages.map((p) => (p === page ? { ...p, elements: p.elements.map((e) => (e === element ? changed : e)) } : p)) });
  }

  function setText(tokenId: string, raw: string): void {
    const text = raw.replace(/\s+/g, ' ').trim();
    patch(tokenId, (t) => {
      if (text === t.text || text === '') return t;
      const arabic = /[\u0620-\u064a]/.test(text);
      const direction = arabic ? 'rtl' : t.kind === 'percent' || t.kind === 'symbol' ? t.direction : 'ltr';
      // The old value no longer describes this text; the server's parser is the only one that may set a new one.
      return { ...t, text, value: null, direction, kind: t.kind === 'placeholder' ? 'word' : t.kind, evidence: { ...t.evidence, review: 'corrected' } };
    });
  }
  const accept = (tokenId: string): void => patch(tokenId, (t) => (t.kind === 'placeholder' ? t : { ...t, evidence: { ...t.evidence, review: 'accepted' } }));
  const chooseDate = (tokenId: string, iso: string): void => patch(tokenId, (t) => (t.value?.type === 'date' ? { ...t, value: { ...t.value, iso, candidates: [] }, evidence: { ...t.evidence, review: 'accepted' } } : t));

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
  function nextDoubt(): void {
    const list = doubts.value;
    if (list.length) selected.value = list[(list.indexOf(selected.value ?? '') + 1) % list.length];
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

  return { id, model, selected, saveState, error, revision, index, current, doubts, overflows, pageCount, pageNumber, cleanImage, past, future, load, setText, accept, chooseDate, undo, redo, nextDoubt, save };
});
