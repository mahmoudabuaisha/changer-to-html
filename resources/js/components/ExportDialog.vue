<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api, ApiError, type ExportFormat } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import { useEditor } from '../stores/editor.ts';

/** The file as it will be, what is still open in it, and the ways to take it away. */
defineProps<{ placeholders: number; leftOut: { signature: boolean; qr: boolean }; page: number }>();
const emit = defineEmits<{ close: [] }>();
const store = useEditor();
const dialog = ref<HTMLDialogElement>();
const frame = ref<HTMLIFrameElement>();
const html = ref<string | null>(null);
const shown = ref(false);
const format = ref<ExportFormat>('pdf');
const dpi = ref<150 | 300 | 600>(300);
const only = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);
const formats = [['pdf', 'formatPdf'], ['png', 'formatPng'], ['jpg', 'formatJpg'], ['html', 'formatHtml']] as const;
const image = computed(() => format.value === 'png' || format.value === 'jpg');
const several = computed(() => store.pageCount > 1);
const extension = computed(() => (image.value && several.value && !only.value ? 'zip' : format.value));
const warned = computed(() => store.findings.length + store.doubts.length + store.overflows.length > 0);

async function saved(): Promise<void> {
  await store.save();
  if (store.saveState !== 'saved') throw new ApiError(store.error ?? 'unexpected');
}
async function doing(work: () => Promise<void>): Promise<void> {
  busy.value = true;
  error.value = null;
  try { await saved(); await work(); } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { busy.value = false; }
}
const load = (): Promise<void> => doing(async () => { html.value = await (await api.exported(store.id, 'html')).text(); });
const save = (page: number): Promise<void> => doing(async () => {
  const one = image.value && several.value && only.value;
  const file = await api.exported(store.id, format.value, image.value ? dpi.value : undefined, one ? page : undefined);
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: `${store.model?.title ?? 'document'}${one ? `-${page}` : ''}.${extension.value}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  dialog.value?.close();
});
/** The frame holds the exported file itself, so paper and file are the same. */
function print(): void { frame.value?.contentWindow?.focus(); frame.value?.contentWindow?.print(); }
onMounted(() => { dialog.value?.showModal(); void load(); });
</script>

<template>
  <dialog ref="dialog" class="m-auto h-[min(46rem,94vh)] w-[min(64rem,96vw)] rounded-lg bg-panel p-0 text-text backdrop:bg-text/40" aria-labelledby="export-title" data-test="export" @close="emit('close')" @keydown.stop>
    <div class="flex h-full min-h-0">
      <div class="relative min-w-0 flex-1 overflow-hidden bg-desk" dir="ltr">
        <iframe v-if="html" ref="frame" :srcdoc="html" sandbox="allow-same-origin allow-modals" :title="t('preview')" class="absolute start-0 top-0 h-[166.67%] w-[166.67%] origin-top-left scale-[.6]" data-test="export-preview" @load="shown = true" />
        <p v-if="!shown" class="absolute inset-0 flex items-center justify-center text-muted" role="status">{{ t(error ? 'previewFailed' : 'exporting') }}</p>
      </div>
      <form class="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-s border-line p-5" @submit.prevent="save(page)">
        <h2 id="export-title" class="text-lg font-bold">{{ t('export') }}</h2>
        <fieldset class="flex flex-col gap-2">
          <legend class="sr-only">{{ t('exportFormat') }}</legend>
          <label v-for="[f, label] in formats" :key="f" class="flex items-center gap-2"><input v-model="format" type="radio" name="format" :value="f" class="accent-act" :data-test="`format-${f}`">{{ t(label) }}</label>
        </fieldset>
        <template v-if="image">
          <label class="flex items-center justify-between gap-2">{{ t('exportDpi') }}
            <select v-model.number="dpi" class="rounded-md border border-line bg-white px-2 py-1" data-test="dpi"><option :value="150">150</option><option :value="300">300</option><option :value="600">600</option></select>
          </label>
          <label v-if="several" class="flex items-center gap-2"><input v-model="only" type="checkbox" class="accent-act" data-test="only-page">{{ t('exportOnly') }} <bdi>{{ page }}</bdi></label>
          <p v-if="several && !only" class="text-sm text-muted">{{ t('exportZip') }}</p>
        </template>
        <div v-if="warned || placeholders" class="flex flex-col gap-1 rounded-md bg-warn-soft p-3 text-sm text-warn" role="note" data-test="export-warning">
          <p class="font-bold">{{ t('warnTitle') }}</p>
          <p v-if="store.findings.length">{{ t('warnFindings') }} {{ store.findings.length }}</p>
          <p v-if="placeholders">{{ t('warnPlaceholders') }} {{ placeholders }}</p>
          <p v-if="store.doubts.length">{{ t('warnDoubt') }} {{ store.doubts.length }}</p>
          <p v-if="store.overflows.length">{{ t('warnOverflow') }} {{ store.overflows.length }}</p>
        </div>
        <p v-if="leftOut.signature" class="text-sm" data-test="warn-signature">{{ t('signatureOut') }}</p>
        <p v-if="leftOut.qr" class="text-sm">{{ t('qrOld') }}</p>
        <p v-if="error" role="alert" class="rounded-md bg-bad-soft px-3 py-2 text-sm text-bad">{{ errorText(error) }} <button v-if="!html" type="button" class="underline" @click="load">{{ t('tryAgain') }}</button></p>
        <div class="mt-auto flex flex-col gap-2">
          <button class="btn btn-main justify-center" :disabled="busy" data-test="export-anyway">{{ t(busy && shown ? 'exporting' : warned ? 'exportAnyway' : 'exportSave') }}</button>
          <button class="btn justify-center" type="button" :disabled="!shown || busy" data-test="print" @click="print">{{ t('print') }}</button>
          <button class="btn justify-center" type="button" @click="dialog?.close()">{{ t('cancel') }}</button>
        </div>
      </form>
    </div>
  </dialog>
</template>
