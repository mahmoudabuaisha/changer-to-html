<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { api, ApiError } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import { useEditor } from '../stores/editor.ts';
import Inspector from './Inspector.vue';
import LocaleSwitch from './LocaleSwitch.vue';
import PageCanvas from './PageCanvas.vue';
import SourcePage from './SourcePage.vue';

const props = defineProps<{ docId: number }>();
const emit = defineEmits<{ leave: [] }>();
const store = useEditor();
const error = ref<string | null>(null);
const zoom = ref(0.7);
const overlay = ref(false);
const blend = ref(50);
const hovered = ref<string | null>(null);
const exporting = ref(false);
const warning = ref<HTMLDialogElement>();
const panes = ref<HTMLElement[]>([]);
const canvas = ref<InstanceType<typeof PageCanvas>[]>([]);

const page = computed(() => store.model?.pages[0] ?? null);
const box = computed(() => (page.value ? { width: `calc(${page.value.widthMm}mm * ${zoom.value})`, height: `calc(${page.value.heightMm}mm * ${zoom.value})` } : {}));
const setZoom = (z: number): void => { zoom.value = Math.min(3, Math.max(0.3, Math.round(z * 20) / 20)); };

/** Both panes show the same place. */
function scrolled(e: Event): void {
  const from = e.target as HTMLElement;
  for (const p of panes.value) {
    if (p !== from && (Math.abs(p.scrollTop - from.scrollTop) > 1 || Math.abs(p.scrollLeft - from.scrollLeft) > 1)) p.scrollTo(from.scrollLeft, from.scrollTop);
  }
}

async function exportPdf(force = false): Promise<void> {
  if (!force && (store.doubts.length || store.overflows.length)) return void warning.value?.showModal();
  exporting.value = true;
  error.value = null;
  try {
    await store.save();
    if (store.saveState !== 'saved') return;
    const url = URL.createObjectURL(await api.pdf(props.docId));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${store.model?.title ?? 'document'}.pdf` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { exporting.value = false; }
}

function key(e: KeyboardEvent): void {
  const typing = (e.target as HTMLElement).matches('input, textarea, [contenteditable]:not([contenteditable=false])');
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (k === 's') { e.preventDefault(); void store.save(); }
    else if (k === 'p') { e.preventDefault(); void exportPdf(); }
    else if (!typing && k === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); }
    else if (!typing && k === 'y') { e.preventDefault(); store.redo(); }
  } else if (!typing && store.selected && e.key === 'Enter' && !(e.target as HTMLElement).closest('button')) {
    e.preventDefault();
    canvas.value[0]?.startTyping(store.selected);
  } else if (!typing && e.key === 'Escape') store.selected = null;
}
const leaving = (e: BeforeUnloadEvent): void => { if (store.saveState !== 'saved') e.preventDefault(); };

onMounted(async () => {
  addEventListener('keydown', key);
  addEventListener('beforeunload', leaving);
  try {
    const doc = await api.get(props.docId);
    if (!doc.model) return emit('leave');
    await Promise.all([400, 700].map((w) => document.fonts.load(`${w} 16px "${doc.model!.fontSubstitutions[0]?.used ?? 'Cairo'}"`, 'أب ab 12')));
    store.load(props.docId, doc.model);
    store.revision = doc.revision;
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; }
});
onUnmounted(() => { removeEventListener('keydown', key); removeEventListener('beforeunload', leaving); void store.save(); });
</script>

<template>
  <div class="flex h-full flex-col">
    <header class="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2">
      <button class="btn" @click="emit('leave')">{{ t('back') }}</button>
      <h1 class="min-w-0 truncate px-2 font-bold"><bdi>{{ store.model?.title }}</bdi></h1>
      <span class="me-auto text-sm" :class="store.saveState === 'saveFailed' ? 'text-bad' : 'text-muted'" role="status" data-test="save-state" :data-state="store.saveState">{{ t(store.saveState) }}</span>
      <button class="btn" :disabled="!store.past.length" data-test="undo" @click="store.undo()">{{ t('undo') }}</button>
      <button class="btn" :disabled="!store.future.length" @click="store.redo()">{{ t('redo') }}</button>
      <button class="btn" :aria-pressed="overlay" data-test="overlay" @click="overlay = !overlay">{{ t(overlay ? 'sideBySide' : 'overlay') }}</button>
      <label v-if="overlay" class="flex items-center gap-2 text-sm">{{ t('blend') }}<input v-model.number="blend" type="range" min="0" max="100" class="w-28 accent-act"></label>
      <div class="flex items-center gap-1" dir="ltr" role="group" :aria-label="t('zoom')">
        <button class="btn" aria-label="-" @click="setZoom(zoom - .1)">−</button>
        <span class="w-12 text-center text-sm tabular-nums">{{ Math.round(zoom * 100) }}%</span>
        <button class="btn" aria-label="+" @click="setZoom(zoom + .1)">+</button>
      </div>
      <LocaleSwitch />
      <button class="btn btn-main" :disabled="exporting || !page" data-test="pdf" @click="exportPdf()">{{ t(exporting ? 'exporting' : 'pdf') }}</button>
    </header>
    <p v-if="error ?? store.error" role="alert" class="bg-bad-soft px-4 py-2 text-bad">{{ errorText(error ?? store.error) }}</p>

    <div v-if="page" class="flex min-h-0 flex-1">
      <div class="flex min-w-0 flex-1 gap-px">
        <section v-if="!overlay" ref="panes" class="min-w-0 flex-1 overflow-auto p-4" :aria-label="t('original')" @scroll.passive="scrolled">
          <h2 class="mb-2 text-sm font-medium text-muted">{{ t('original') }}</h2>
          <div class="mx-auto bg-white shadow-sm" :style="box"><SourcePage :token="hovered ?? store.selected" /></div>
        </section>
        <section ref="panes" class="min-w-0 flex-1 overflow-auto p-4" :aria-label="t('editable')" @scroll.passive="scrolled">
          <h2 class="mb-2 text-sm font-medium text-muted">{{ t('editable') }}</h2>
          <div class="relative mx-auto bg-white shadow-sm" :style="box" dir="ltr">
            <PageCanvas ref="canvas" :page="page" :scale="zoom" @hover="hovered = $event" />
            <div v-if="overlay" class="pointer-events-none absolute inset-0" :style="{ opacity: blend / 100 }"><SourcePage :token="hovered ?? store.selected" /></div>
          </div>
        </section>
      </div>
      <Inspector />
    </div>

    <dialog ref="warning" class="m-auto w-96 rounded-lg bg-panel p-6 text-text backdrop:bg-text/40">
      <h2 class="mb-3 text-lg font-bold">{{ t('warnTitle') }}</h2>
      <p v-if="store.doubts.length">{{ t('warnDoubt') }} {{ store.doubts.length }}</p>
      <p v-if="store.overflows.length">{{ t('warnOverflow') }} {{ store.overflows.length }}</p>
      <div class="mt-5 flex justify-end gap-2">
        <button class="btn" @click="warning?.close()">{{ t('cancel') }}</button>
        <button class="btn btn-main" data-test="export-anyway" @click="warning?.close(); exportPdf(true)">{{ t('exportAnyway') }}</button>
      </div>
    </dialog>
  </div>
</template>
