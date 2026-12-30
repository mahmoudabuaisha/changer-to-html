<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api, ApiError } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import { type FieldKind, fields, itemTables, LOOSE_AMOUNTS } from '../logic/fields.ts';
import { following, mark, runsOf, type Start, textOf } from '../logic/template.ts';
import { useEditor } from '../stores/editor.ts';

interface Row { key: string; kind: FieldKind; runs: string[][]; label: string; text: string; use: boolean; start: Start; date: boolean }
const props = defineProps<{ selected: string | null }>();
const emit = defineEmits<{ close: []; saved: [id: number] }>();
const editor = useEditor();
const dialog = ref<HTMLDialogElement>();
const model = editor.model!;
const title = ref(model.title);
const error = ref<string | null>(null);
const busy = ref(false);
const text = (run: string[]): string => textOf(run.map((id) => editor.index.get(id)!.token));
const isDate = (runs: string[][]): boolean => runs[0].length === 1 && editor.index.get(runs[0][0])?.token.kind === 'date';

function build(): Row[] {
  // A document made from a template already knows its fields.
  const known = [...new Set([...editor.index.values()].map((f) => f.token.templateField).filter((k) => k !== null))];
  const found = fields(model);
  const list = known.length ? known.map((key) => ({ key, kind: found.find((f) => f.key === key)?.kind ?? 'custom' as FieldKind, runs: runsOf(model, key).map((r) => r.map((x) => x.id)) })) : found;
  const rows: Row[] = list.map((f) => ({ ...f, label: f.kind === 'custom' ? '' : t(`field_${f.kind}`), text: text(f.runs[0]), use: true, date: isDate(f.runs), start: isDate(f.runs) ? (f.kind === 'issue_date' ? 'today' : 'none') : f.kind === 'invoice_number' && following(text(f.runs[0])) ? 'next' : LOOSE_AMOUNTS.includes(f.kind) ? 'text' : 'none' }));
  const at = props.selected ? editor.index.get(props.selected) : null;
  if (at && !rows.some((r) => r.runs.some((run) => run.includes(props.selected!)))) {
    const line = at.element.body.lines.find((l) => l.tokens.some((x) => x.id === props.selected))!.tokens;
    const colon = line.findIndex((x) => /[:：]$/.test(x.text));
    const after = colon >= 0 && line.findIndex((x) => x.id === props.selected) > colon;
    const run = line.slice(after ? colon + 1 : 0).map((x) => x.id);
    if (!rows.some((r) => r.runs.some((o) => o.some((id) => run.includes(id))))) rows.unshift({ key: `custom_${Date.now().toString(36)}`, kind: 'custom', runs: [run], label: after ? line.slice(0, colon + 1).map((x) => x.text).join(' ').replace(/\s*[:：]$/, '') : '', text: text(run), use: true, date: isDate([run]), start: 'none' });
  }
  return rows;
}
const rows = ref(build());
const table = itemTables(model)[0] ?? null;
const useItems = ref(table !== null);
const used = computed(() => rows.value.filter((r) => r.use));
const ready = computed(() => title.value.trim() !== '' && used.value.every((r) => r.label.trim()) && (used.value.length > 0 || useItems.value));

async function save(): Promise<void> {
  busy.value = true;
  error.value = null;
  try {
    const number = used.value.find((r) => r.kind === 'invoice_number' && r.start === 'next');
    const { id } = await api.saveTemplate({
      title: title.value.trim(), document_id: editor.id, items: useItems.value ? table : null, next_number: number ? following(number.text) : null,
      model: mark(model, used.value.flatMap((r) => r.runs.map((tokens) => ({ key: r.key, tokens })))),
      fields: used.value.map((r) => ({ key: r.key, kind: r.kind, label: r.label.trim(), start: r.start, value: r.start === 'text' ? r.text : '' })),
    });
    emit('saved', id);
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { busy.value = false; }
}
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="m-auto w-[min(46rem,94vw)] rounded-lg bg-panel p-5 text-text backdrop:bg-text/40" aria-labelledby="template-title" @close="emit('close')" @keydown.stop>
    <form class="flex flex-col gap-4" @submit.prevent="save">
      <h2 id="template-title" class="text-lg font-bold">{{ t('templateSave') }}</h2>
      <label class="flex flex-col gap-1 text-sm">{{ t('templateName') }}<input v-model="title" maxlength="120" class="rounded-md border border-line bg-white px-3 py-2 text-base" data-test="template-name"></label>
      <div>
        <h3 class="font-medium">{{ t('templateFields') }}</h3>
        <p class="mb-2 text-sm text-muted">{{ t('templateFieldsHint') }}</p>
        <p v-if="!rows.length" class="text-sm text-muted">{{ t('templateNoFields') }}</p>
        <ul class="max-h-[45vh] divide-y divide-line overflow-y-auto">
          <li v-for="r in rows" :key="r.key" class="grid grid-cols-[auto_1fr_1fr_11rem] items-center gap-3 py-2 text-sm" data-test="template-field" :data-kind="r.kind">
            <input v-model="r.use" type="checkbox" class="size-4 accent-act" :aria-label="r.label || r.text">
            <input v-model="r.label" :disabled="!r.use" maxlength="80" class="min-w-0 rounded-md border border-line bg-white px-2 py-1 disabled:opacity-50" :placeholder="t('fieldLabel')" :aria-label="t('fieldLabel')">
            <bdi class="truncate text-muted" :title="r.text">{{ r.text }}</bdi>
            <select v-model="r.start" :disabled="!r.use" class="rounded-md border border-line bg-white px-2 py-1 disabled:opacity-50" :aria-label="t('fieldStart')">
              <option value="none">{{ t('startNone') }}</option>
              <option value="text">{{ t('startText') }}</option>
              <option v-if="r.date" value="today">{{ t('startToday') }}</option>
              <option v-if="r.kind === 'invoice_number' && following(r.text)" value="next">{{ t('startNext') }}</option>
            </select>
          </li>
        </ul>
      </div>
      <label v-if="table" class="flex items-center gap-2 text-sm"><input v-model="useItems" type="checkbox" class="size-4 accent-act">{{ t('templateItems') }}</label>
      <p v-else class="text-sm text-muted">{{ t('templateNoItems') }}</p>
      <p v-if="error" role="alert" class="text-sm text-bad">{{ errorText(error) }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn" @click="dialog?.close()">{{ t('cancel') }}</button>
        <button class="btn btn-main" :disabled="!ready || busy" data-test="template-save">{{ t('templateSave') }}</button>
      </div>
    </form>
  </dialog>
</template>
