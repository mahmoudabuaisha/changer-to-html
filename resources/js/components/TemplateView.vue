<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { api, ApiError } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import type { Item } from '../logic/operations.ts';
import { Refusal } from '../logic/rows.ts';
import { fill, isDate, missing, plainAmount, runsOf, type Template, textOf } from '../logic/template.ts';
import { LOOSE_AMOUNTS } from '../logic/fields.ts';
import { loadFonts, relayout } from '../render/relayout.ts';
import { pageHtml } from '../render/render.ts';
import type { DocumentModel } from '../render/types.ts';

const props = defineProps<{ templateId: number }>();
const emit = defineEmits<{ leave: []; made: [id: number] }>();
const template = shallowRef<Template | null>(null);
const values = ref<Record<string, string>>({});
const items = ref<Item[]>([{ description: '', qty: '1', price: '' }]);
const error = ref<string | null>(null);
const busy = ref(false);
const zoom = 0.7;

const today = (): string => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const result = computed<{ model: DocumentModel | null; error: string | null }>(() => {
  const tpl = template.value;
  if (!tpl) return { model: null, error: null };
  try { return { model: relayout(tpl.model, fill(tpl, values.value, items.value)), error: null }; } catch (e) { return { model: null, error: e instanceof Refusal ? e.message : 'unexpected' }; }
});
const last = shallowRef<DocumentModel | null>(null);
const shown = computed(() => { if (result.value.model) last.value = result.value.model; return last.value; });
const left = computed(() => (template.value ? missing(template.value, values.value, items.value) : []));
const noItems = computed(() => left.value.includes('items'));

const number = computed(() => { const f = template.value?.fields.find((x) => x.kind === 'invoice_number'); return f ? values.value[f.key]?.trim() ?? '' : ''; });
async function make(): Promise<void> {
  const tpl = template.value;
  if (!tpl || !result.value.model) return;
  busy.value = true;
  error.value = null;
  try {
    const { id } = await api.fillTemplate(tpl.id, { title: `${tpl.title} ${number.value}`.trim().slice(0, 120), number: number.value || null, model: result.value.model });
    emit('made', id);
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { busy.value = false; }
}
onMounted(async () => {
  try {
    const tpl = await api.template(props.templateId);
    await loadFonts(tpl.model);
    for (const f of tpl.fields) values.value[f.key] = f.start === 'today' ? today() : f.start === 'next' ? tpl.nextNumber ?? '' : f.start === 'text' ? (isDate(tpl, f.key) ? startDate(tpl, f.key) : LOOSE_AMOUNTS.includes(f.kind) ? plainAmount(runsOf(tpl.model, f.key)[0][0]) : f.value || textOf(runsOf(tpl.model, f.key)[0] ?? [])) : '';
    template.value = tpl;
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; }
});
function startDate(tpl: Template, key: string): string { const v = runsOf(tpl.model, key)[0]?.[0]?.value; return v?.type === 'date' ? v.iso ?? '' : ''; }
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden">
    <header class="flex items-center gap-2 border-b border-line bg-panel px-4 py-2">
      <button class="btn" @click="emit('leave')">{{ t('back') }}</button>
      <h1 class="min-w-0 truncate px-2 font-bold"><bdi>{{ template?.title }}</bdi></h1>
    </header>
    <p v-if="error" role="alert" class="bg-bad-soft px-4 py-2 text-bad">{{ errorText(error) }}</p>
    <div v-if="template" class="flex min-h-0 flex-1">
      <form class="flex w-[26rem] shrink-0 flex-col gap-4 overflow-y-auto border-e border-line bg-panel p-4" @submit.prevent="make">
        <label v-for="f in template.fields" :key="f.key" class="flex flex-col gap-1 text-sm">
          {{ f.label }}
          <input v-model="values[f.key]" :type="isDate(template, f.key) ? 'date' : 'text'" :dir="isDate(template, f.key) ? undefined : 'auto'" maxlength="300" class="rounded-md border border-line bg-white px-3 py-2 text-base" autocomplete="off" :data-field="f.kind">
        </label>
        <fieldset v-if="template.items" class="flex flex-col gap-2">
          <legend class="mb-1 text-sm font-medium">{{ t('items') }}</legend>
          <div v-for="(row, i) in items" :key="i" class="grid grid-cols-[1fr_4rem_5.5rem_auto] gap-2" data-test="item">
            <input v-model="row.description" dir="auto" maxlength="200" class="min-w-0 rounded-md border border-line bg-white px-2 py-1.5" :placeholder="t('itemDescription')" :aria-label="t('itemDescription')">
            <input v-model="row.qty" dir="ltr" inputmode="decimal" class="min-w-0 rounded-md border border-line bg-white px-2 py-1.5" :placeholder="t('itemQty')" :aria-label="t('itemQty')">
            <input v-model="row.price" dir="ltr" inputmode="decimal" class="min-w-0 rounded-md border border-line bg-white px-2 py-1.5" :placeholder="t('itemPrice')" :aria-label="t('itemPrice')">
            <button type="button" class="btn btn-small" :disabled="items.length === 1" :aria-label="t('itemRemove')" :title="t('itemRemove')" @click="items.splice(i, 1)">×</button>
          </div>
          <button type="button" class="btn self-start" data-test="item-add" @click="items.push({ description: '', qty: '1', price: '' })">{{ t('itemAdd') }}</button>
        </fieldset>
        <p v-if="result.error" role="alert" class="text-sm text-bad">{{ errorText(result.error) }}</p>
        <p v-else-if="noItems" class="text-sm text-muted">{{ t('itemsNeeded') }}</p>
        <p v-else-if="left.length" class="text-sm text-warn">{{ t('fieldsMissing') }} {{ template.fields.filter((f) => left.includes(f.key)).map((f) => f.label).join(t('comma')) }}</p>
        <button class="btn btn-main justify-center" :disabled="busy || noItems || !!result.error" data-test="make">{{ t('templateMake') }}</button>
      </form>
      <section class="min-w-0 flex-1 overflow-auto p-4" :aria-label="t('preview')">
        <template v-if="shown">
          <!-- eslint-disable-next-line vue/no-v-html : pageHtml escapes every string; see render.ts -->
          <div v-for="p in shown.pages" :key="p.id" class="mx-auto mb-6 bg-white shadow-sm last:mb-0" :class="{ 'opacity-60': noItems || result.error }" dir="ltr" :style="{ width: `calc(${p.widthMm}mm * ${zoom})`, height: `calc(${p.heightMm}mm * ${zoom})` }"><div class="origin-top-left" :style="{ transform: `scale(${zoom})` }" v-html="pageHtml(p, api.templateAsset(template.id), false)" /></div>
        </template>
      </section>
    </div>
  </div>
</template>
