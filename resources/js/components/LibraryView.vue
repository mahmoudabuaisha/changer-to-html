<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { api, ApiError, type Summary, type TemplateSummary } from '../api.ts';
import { errorText, t, when } from '../i18n.ts';
import LocaleSwitch from './LocaleSwitch.vue';

const emit = defineEmits<{ open: [id: number]; fill: [id: number]; settings: [] }>();
const templates = ref<TemplateSummary[]>([]);
const removing = ref<number | null>(null);
const docs = ref<Summary[] | null>(null);
const analyzer = ref<'local' | 'claude'>('local');
const error = ref<string | null>(null);
const over = ref(false);
const input = ref<HTMLInputElement>();
let timer: ReturnType<typeof setTimeout> | undefined;
let gone = false;

const busy = (d: Summary): boolean => d.status === 'queued' || d.status === 'working';
const fail = (e: unknown): void => { error.value = e instanceof ApiError ? e.message : 'unexpected'; };

async function refresh(): Promise<void> {
  clearTimeout(timer);
  try {
    const res = await api.list();
    docs.value = res.documents;
    analyzer.value = res.analyzer;
    if (error.value === 'network') error.value = null;
  } catch (e) { fail(e); }
  if (!gone && (docs.value?.some(busy) || error.value === 'network')) timer = setTimeout(() => void refresh(), 1000);
}
async function upload(files: Iterable<File> | null | undefined): Promise<void> {
  error.value = null;
  for (const f of files ?? []) {
    try { await api.upload(f); } catch (e) { fail(e); }
  }
  await refresh();
}
async function retry(id: number): Promise<void> {
  try { await api.retry(id); } catch (e) { fail(e); }
  await refresh();
}
const pasted = (e: ClipboardEvent): void => { if (e.clipboardData?.files.length) void upload(e.clipboardData.files); };

async function remove(id: number): Promise<void> {
  try { await api.deleteTemplate(id); templates.value = await api.templates(); } catch (e) { fail(e); }
  removing.value = null;
}
onMounted(() => { void refresh(); api.templates().then((l) => { templates.value = l; }, fail); addEventListener('paste', pasted); });
onUnmounted(() => { gone = true; clearTimeout(timer); removeEventListener('paste', pasted); });
</script>

<template>
  <main class="mx-auto flex min-h-full max-w-3xl flex-col gap-8 px-6 py-10">
    <header class="flex items-center justify-between gap-4">
      <h1 class="me-auto text-2xl font-bold">{{ t('app') }}</h1>
      <button class="btn" data-test="settings" @click="emit('settings')">{{ t('settings') }}</button>
      <LocaleSwitch />
    </header>

    <section
      class="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-6 py-14 text-center" :class="over ? 'border-act bg-act-soft' : 'border-line bg-panel'"
      @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="over = false; upload($event.dataTransfer?.files)"
    >
      <h2 class="text-xl font-bold">{{ t('dropTitle') }}</h2>
      <p class="text-muted">{{ t('dropHint') }}</p>
      <button class="btn btn-main" @click="input?.click()">{{ t('choose') }}</button>
      <input ref="input" type="file" class="hidden" accept="application/pdf,image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif" multiple data-test="file" @change="upload(input?.files).then(() => { input!.value = '' })">
      <p class="max-w-lg text-sm text-muted">{{ t(analyzer === 'claude' ? 'modeClaude' : 'modeLocal') }}</p>
    </section>

    <p v-if="error" role="alert" class="rounded-md bg-bad-soft px-4 py-3 text-bad">{{ errorText(error) }}</p>

    <section v-if="templates.length">
      <h2 class="mb-3 font-bold">{{ t('templates') }}</h2>
      <ul class="divide-y divide-line rounded-lg border border-line bg-panel">
        <li v-for="x in templates" :key="x.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3" data-test="template">
          <div class="min-w-0 flex-1">
            <p class="truncate font-medium"><bdi>{{ x.title }}</bdi></p>
            <p v-if="removing === x.id" class="text-sm text-bad">{{ t('templateRemoveHint') }}</p>
            <p v-else-if="x.next_number" class="text-sm text-muted">{{ t('nextNumber') }} <bdi>{{ x.next_number }}</bdi></p>
          </div>
          <template v-if="removing === x.id">
            <button class="btn border-bad text-bad" data-test="template-remove-yes" @click="remove(x.id)">{{ t('templateRemove') }}</button>
            <button class="btn" @click="removing = null">{{ t('cancel') }}</button>
          </template>
          <template v-else>
            <button class="btn" data-test="template-remove" @click="removing = x.id">{{ t('templateRemove') }}</button>
            <button class="btn btn-main" data-test="template-fill" @click="emit('fill', x.id)">{{ t('templateFill') }}</button>
          </template>
        </li>
      </ul>
    </section>

    <section v-if="docs">
      <h2 class="mb-3 font-bold">{{ t('recent') }}</h2>
      <p v-if="!docs.length" class="text-muted">{{ t('empty') }}</p>
      <ul v-else class="divide-y divide-line rounded-lg border border-line bg-panel">
        <li v-for="d in docs" :key="d.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3" data-test="doc">
          <div class="min-w-0 flex-1">
            <p class="truncate font-medium"><bdi>{{ d.title }}</bdi></p>
            <p v-if="d.status === 'failed'" class="text-sm text-bad">{{ errorText(d.error) }}</p>
            <p v-else class="text-sm text-muted" aria-live="polite">
              {{ busy(d) ? t(d.step ?? 'queued') : when(d.updated_at) }}
              <template v-if="busy(d) && d.page && d.page_count > 1"> · {{ t('page') }} <bdi>{{ d.page }} / {{ d.page_count }}</bdi></template>
              <template v-else-if="!busy(d) && d.page_count > 1"> · <bdi>{{ d.page_count }}</bdi> {{ t('pages') }}</template>
              <bdi v-if="d.cost_micro_usd"> · ${{ (d.cost_micro_usd / 1e6).toFixed(2) }}</bdi>
            </p>
          </div>
          <span v-if="busy(d)" class="size-4 animate-spin rounded-full border-2 border-act border-t-transparent motion-reduce:animate-none" />
          <button v-else-if="d.status === 'failed'" class="btn" @click="retry(d.id)">{{ t('retry') }}</button>
          <button v-else class="btn" data-test="open" @click="emit('open', d.id)">{{ t('open') }}</button>
        </li>
      </ul>
    </section>
  </main>
</template>
