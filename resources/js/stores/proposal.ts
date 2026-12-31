import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { api, ApiError } from '../api.ts';
import { type Question, understand } from '../logic/commands.ts';
import { type Change, changes, type Operation, run } from '../logic/operations.ts';
import { Refusal } from '../logic/rows.ts';
import { relayout } from '../render/relayout.ts';
import type { DocumentModel } from '../render/types.ts';
import { useEditor } from './editor.ts';

type Asking =
  | { kind: 'choice'; question: Question; options: { label: string; ops: Operation[] }[] }
  | { kind: 'currency'; to: string }
  | { kind: 'open'; message: string };
interface Preview { model: DocumentModel; changes: Change[]; version: number | null }

const localToday = (): string => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

/** What would change, shown on the page before anything does. Commands and older versions both end up here. */
export const useProposal = defineStore('proposal', () => {
  const editor = useEditor();
  const preview = shallowRef<Preview | null>(null);
  const asking = shallowRef<Asking | null>(null);
  const error = ref<string | null>(null);
  const message = ref('');
  const thinking = ref(false);
  /** The same change with room made for it on a new page. */
  const onNewPage = shallowRef<Operation[] | null>(null);
  let turn = 0;

  const shown = computed(() => preview.value?.model ?? editor.model);
  const marked = computed(() => new Set(preview.value?.changes.flatMap((c) => c.tokens) ?? []));

  function clear(): void { turn++; preview.value = null; asking.value = null; error.value = null; message.value = ''; onNewPage.value = null; thinking.value = false; }
  function refuse(e: unknown): void { error.value = e instanceof Refusal || e instanceof ApiError ? e.message : 'unexpected'; }

  function propose(ops: Operation[]): void {
    const now = editor.model;
    if (!now) return;
    clear();
    try {
      const next = relayout(now, run(now, ops));
      const list = changes(now, next);
      if (!list.length) throw new Refusal('nothing_changed');
      editor.selected = null;
      preview.value = { model: next, changes: list, version: null };
    } catch (e) {
      refuse(e);
      if (e instanceof Refusal && e.message === 'page_full' && e.under && !ops.some((o) => o.op === 'items')) onNewPage.value = [{ op: 'new_page', under: e.under }, ...ops];
    }
  }

  async function ask(text: string): Promise<void> {
    const now = editor.model;
    if (!now || !text.trim()) return;
    clear();
    const mine = turn;
    const reply = understand(now, text, localToday());
    if (reply.kind === 'ops') return propose(reply.ops);
    if (reply.kind === 'ask') { asking.value = { kind: 'choice', question: reply.question, options: reply.options }; return; }
    if (reply.kind === 'currency') { asking.value = reply; return; }
    if (reply.kind === 'refused') { error.value = reply.code; return; }
    thinking.value = true;
    try {
      // Claude is shown the saved text, so it must be this one.
      await editor.save();
      if (editor.saveState !== 'saved') throw new ApiError(editor.error ?? 'unexpected');
      const answer = await api.command(editor.id, text, localToday(), editor.revision);
      if (mine !== turn) return;
      if (editor.model !== now) throw new ApiError('stale_revision');
      const money = answer.operations.find((o) => o.op === 'currency');
      if (answer.status === 'question') asking.value = { kind: 'open', message: answer.message };
      else if (answer.status === 'impossible') { error.value = 'command_impossible'; message.value = answer.message; }
      else if (money) { if (answer.operations.length > 1) throw new Refusal('one_at_a_time'); asking.value = { kind: 'currency', to: money.to }; }
      else propose(answer.operations as Operation[]);
    } catch (e) { if (mine === turn) refuse(e); } finally { if (mine === turn) thinking.value = false; }
  }

  function showVersion(id: number, model: DocumentModel): void {
    if (!editor.model) return;
    clear();
    editor.selected = null;
    preview.value = { model, changes: changes(editor.model, model), version: id };
  }

  /** One undo step, whatever the number of changes. */
  function accept(): void {
    const p = preview.value;
    if (!p || p.version !== null) return;
    clear();
    editor.adopt(p.model, p.changes.flatMap((c) => c.tokens));
  }

  return { preview, onNewPage, asking, error, message, thinking, shown, marked, clear, propose, ask, showVersion, accept };
});
