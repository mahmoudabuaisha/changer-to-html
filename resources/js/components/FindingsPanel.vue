<script setup lang="ts">
import { computed, ref } from 'vue';
import { ApiError } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import type { Finding } from '../logic/findings.ts';
import { useEditor } from '../stores/editor.ts';

defineProps<{ analyzer: 'local' | 'claude' | 'template' }>();
const store = useEditor();
const busy = ref(false);
const error = ref<string | null>(null);
const groups = computed(() => (['document', 'reading'] as const).map((source) => ({ source, list: store.findings.filter((f) => f.source === source) })).filter((g) => g.list.length));
const ignored = computed(() => store.model?.ignoredFindings?.length ?? 0);
/** Numbers still in doubt mean some sums could not be checked properly, so a clean result must not be claimed. */
const unsure = computed(() => store.doubts.filter((id) => { const k = store.index.get(id)?.token; return k && (k.kind === 'placeholder' || /[\d٠-٩۰-۹]/.test(k.text)); }).length);
const inSums = (f: Finding): boolean => !['amount_in_words', 'spelling', 'name_differs', 'date_order', 'number_missing', 'row_repeated'].includes(f.kind);

function place(f: Finding): string {
  const found = store.index.get(f.token);
  if (!found) return '';
  const parts = store.pageCount > 1 ? [`${t('page')} ${store.pageNumber(found.page)}`] : [];
  const { element } = found;
  if (element.type === 'cell') {
    const table = found.page.elements.find((e) => e.id === element.tableId);
    const row = table?.type === 'table' ? table.rows.filter((r) => r.kind === 'item').findIndex((r) => r.id === element.rowId) : -1;
    if (row >= 0) parts.push(`${t('row')} ${row + 1}`);
  }
  return parts.join('، ');
}
async function proofread(): Promise<void> {
  busy.value = true;
  error.value = null;
  try { await store.proofread(); } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { busy.value = false; }
}
</script>

<template>
  <section class="flex flex-col gap-3 border-t border-line pt-4 text-sm" data-test="findings">
    <h2 class="font-bold">{{ t('findingsTitle') }}</h2>
    <p v-if="unsure" class="rounded-md bg-warn-soft p-3 text-warn" data-test="unsure">{{ t('findingsPartial') }} <bdi>{{ unsure }}</bdi></p>
    <p v-else-if="!store.findings.length" class="text-muted">{{ t(store.model?.formulas.length ? 'findingsNone' : 'findingsNothing') }}</p>
    <div v-for="g in groups" :key="g.source" class="flex flex-col gap-2">
      <h3 class="font-medium" :class="g.source === 'document' ? 'text-bad' : 'text-warn'">{{ t(g.source === 'document' ? 'findingsDocument' : 'findingsReading') }} ({{ g.list.length }})</h3>
      <article v-for="f in g.list" :key="f.key" class="flex flex-col gap-1.5 rounded-md border p-3" :class="g.source === 'document' ? 'border-bad/40' : 'border-warn/40'" data-test="finding" :data-kind="f.kind" :data-source="f.source">
        <button class="text-start" @click="store.selected = f.token">
          <span class="font-medium">{{ t(`f_${f.kind}`) }}</span> <span v-if="place(f)" class="text-muted">{{ place(f) }}</span>
          <span class="mt-1 block">{{ t('written') }}: <bdi>{{ f.written }}</bdi></span>
          <span v-if="f.expected" class="block">{{ t('expected') }}: <bdi class="font-bold">{{ f.expected }}</bdi></span>
          <span v-if="f.why" class="block text-muted"><template v-if="f.kind === 'date_order'">{{ `${t('issuedOn')}: ` }}</template><template v-else-if="f.kind === 'number_missing'">{{ `${t('missingNumber')}: ` }}</template><template v-else-if="f.kind === 'amount_in_words'">{{ `${t('inFigures')}: ` }}</template><bdi :dir="inSums(f) ? 'ltr' : 'auto'" class="tabular-nums">{{ f.why }}</bdi></span>
        </button>
        <div class="flex gap-2">
          <button v-if="f.fix" class="btn btn-small btn-main" data-test="fix" @click="store.fix(f)">{{ t('fix') }}</button>
          <button class="btn btn-small" data-test="ignore" @click="store.ignore(f)">{{ t('ignore') }}</button>
        </div>
      </article>
    </div>
    <button v-if="ignored" class="self-start text-muted underline" data-test="show-ignored" @click="store.showIgnored()">{{ t('showIgnored') }} ({{ ignored }})</button>
    <button v-if="analyzer === 'claude'" class="btn justify-center" :disabled="busy" @click="proofread">{{ t(busy ? 'proofreading' : 'proofread') }}</button>
    <p v-else class="text-muted">{{ t('proofreadNeedsKey') }}</p>
    <p v-if="error" role="alert" class="text-bad">{{ errorText(error) }}</p>
    <label v-if="store.model?.formulas.length" class="flex items-center gap-2 border-t border-line pt-3">
      <input type="checkbox" class="size-4 accent-act" data-test="recalculation" :checked="store.model.recalculation === 'on'" @change="store.setRecalculation(($event.target as HTMLInputElement).checked)">{{ t('recalculation') }}
    </label>
  </section>
</template>
