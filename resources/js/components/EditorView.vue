<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { api, ApiError, type Summary } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import { coded, signed } from '../logic/elements.ts';
import { loadFonts } from '../render/relayout.ts';
import { useEditor } from '../stores/editor.ts';
import { useProposal } from '../stores/proposal.ts';
import type { Page } from '../render/types.ts';
import CommandBar from './CommandBar.vue';
import CheckReport from './CheckReport.vue';
import CornersDialog from './CornersDialog.vue';
import FindingsPanel from './FindingsPanel.vue';
import Inspector from './Inspector.vue';
import ModeDialog from './ModeDialog.vue';
import LocaleSwitch from './LocaleSwitch.vue';
import PageCanvas from './PageCanvas.vue';
import SourcePage from './SourcePage.vue';
import TemplateDialog from './TemplateDialog.vue';
import VersionsDialog from './VersionsDialog.vue';

const props = defineProps<{ docId: number }>();
const emit = defineEmits<{ leave: []; template: [id: number] }>();
const store = useEditor();
const proposal = useProposal();
const error = ref<string | null>(null);
const zoom = ref(0.7);
const overlay = ref(false);
const blend = ref(50);
const hovered = ref<string | null>(null);
const exporting = ref(false);
const warning = ref<HTMLDialogElement>();
const sourcePane = ref<HTMLElement>();
const editPane = ref<HTMLElement>();
const canvas = ref<InstanceType<typeof PageCanvas>[]>([]);

/** Until this document is loaded, the store still holds the one before it. */
const loaded = ref(false);
const pages = computed(() => (loaded.value ? store.model?.pages ?? [] : []));
const shownPages = computed(() => (loaded.value ? proposal.shown?.pages ?? [] : []));
const analyzer = ref<Summary['analyzer']>('local');
const fromTemplate = ref(false);
const dialog = ref<'versions' | 'template' | 'reread' | 'mode' | null>(null);
const menu = ref<HTMLDetailsElement>();
const inView = ref(1);
const page = computed(() => pages.value[inView.value - 1] ?? pages.value[0] ?? null);
const checked = computed(() => store.current?.page ?? page.value);
const leftOut = computed(() => (store.model?.contentChanged ? { signature: signed(store.model), qr: coded(store.model) } : { signature: false, qr: false }));
const placeholders = computed(() => [...store.index.values()].filter((f) => f.token.kind === 'placeholder').length);
const area = ref<[number, number, number, number] | null>(null);
const untouched = ref<Record<string, boolean>>({});
const adjusting = shallowRef<Page | null>(null); // kept as the store's own object, so its number can be found
const working = ref<string | null>(null);
let gone = false;
const box = (p: Page): Record<string, string> => ({ width: `calc(${p.widthMm}mm * ${zoom.value})`, height: `calc(${p.heightMm}mm * ${zoom.value})` });
const wasCleaned = (p: Page): boolean => p.source.originalImage !== p.source.cleanImage;
const setZoom = (z: number): void => { zoom.value = Math.min(3, Math.max(0.3, Math.round(z * 20) / 20)); };

/** Both panes show the same place. */
function scrolled(e: Event): void {
  const from = e.target as HTMLElement;
  const middle = from.getBoundingClientRect().top + from.clientHeight / 2;
  const at = [...from.querySelectorAll('[data-sheet]')].findIndex((s) => s.getBoundingClientRect().bottom >= middle);
  if (at >= 0) inView.value = at + 1;
  for (const p of [sourcePane.value, editPane.value]) {
    if (p && p !== from && (Math.abs(p.scrollTop - from.scrollTop) > 1 || Math.abs(p.scrollLeft - from.scrollLeft) > 1)) p.scrollTo(from.scrollLeft, from.scrollTop);
  }
}

function goTo(n: number): void {
  const target = Math.min(pages.value.length, Math.max(1, n));
  store.pick(null);
  const pane = editPane.value;
  const sheet = pane?.querySelectorAll('[data-sheet]')[target - 1];
  if (pane && sheet) pane.scrollTop += sheet.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16;
}

async function open(): Promise<void> {
  const doc = await api.get(props.docId);
  if (!doc.model) return emit('leave');
  await loadFonts(doc.model);
  proposal.clear();
  store.load(props.docId, doc.model);
  store.revision = doc.revision;
  loaded.value = true;
  analyzer.value = doc.analyzer;
  fromTemplate.value = doc.from_template;
}

function choose(what: 'versions' | 'template' | 'reread' | 'mode'): void {
  if (menu.value) menu.value.open = false;
  proposal.clear();
  dialog.value = what;
}
/** Work on the server that needs the document as it is on the screen. */
async function onSaved(work: () => Promise<void>): Promise<void> {
  dialog.value = null;
  error.value = null;
  try {
    await store.save();
    if (store.saveState === 'saved') await work();
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; }
}
const restore = (version: number): Promise<void> => onSaved(async () => { await api.restore(props.docId, version, store.revision); await open(); });
const setMode = (mode: Page['renderMode']): Promise<void> => onSaved(async () => { if (page.value) { await api.mode(props.docId, store.pageNumber(page.value), mode, store.revision); await reconverted(); } });
const reread = (): Promise<void> => onSaved(async () => { await api.reconvert(props.docId, store.revision); await reconverted(); });

/** One page is being converted again. The editor is covered until the new page is ready. */
async function reconverted(): Promise<void> {
  adjusting.value = null;
  working.value = 'queued';
  try {
    for (;;) {
      const d = await api.status(props.docId);
      if (gone) return;
      if (d.status === 'ready') {
        await open();
        error.value = d.error;
        break;
      }
      working.value = d.step ?? 'queued';
      await new Promise((done) => { setTimeout(done, 800); });
    }
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { working.value = null; }
}

async function exportPdf(force = false): Promise<void> {
  if (!force && (store.doubts.length || store.overflows.length || store.findings.length || leftOut.value.signature || leftOut.value.qr)) return void warning.value?.showModal();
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
  if (dialog.value || !loaded.value) return;
  const typing = (e.target as HTMLElement).matches('input, textarea, [contenteditable]:not([contenteditable=false])');
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (k === 's') { e.preventDefault(); void store.save(); }
    else if (k === 'p') { e.preventDefault(); void exportPdf(); }
    else if (!typing && k === 'z') { e.preventDefault(); proposal.clear(); if (e.shiftKey) store.redo(); else store.undo(); }
    else if (!typing && k === 'y') { e.preventDefault(); proposal.clear(); store.redo(); }
  } else if (!typing && proposal.preview && e.key === 'Escape') { proposal.clear();
  } else if (!typing && store.selected && e.key === 'Enter' && !(e.target as HTMLElement).closest('button')) {
    e.preventDefault();
    for (const c of canvas.value) c.startTyping(store.selected);
  } else if (!typing && e.key === 'Escape') { store.pick(null); store.reviewing = false;
  } else if (!typing && !proposal.preview && store.target && !e.altKey) {
    const step = e.shiftKey ? 5 : 0.5;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    // Arrow keys on a control belong to that control.
    if (by && !(e.target as HTMLElement).closest('button, select, summary')) { e.preventDefault(); store.nudge(by[0], by[1]); }
    else if (e.key === 'Delete' && store.picked) { e.preventDefault(); store.remove(); }
  }
}
const leaving = (e: BeforeUnloadEvent): void => { if (store.saveState !== 'saved') e.preventDefault(); };

onMounted(async () => {
  addEventListener('keydown', key);
  addEventListener('beforeunload', leaving);
  try {
    await open();
    if ((await api.status(props.docId)).status !== 'ready') await reconverted();
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; }
});
onUnmounted(() => { gone = true; removeEventListener('keydown', key); removeEventListener('beforeunload', leaving); void store.save(); });
</script>

<template>
  <div class="relative flex h-full flex-col overflow-hidden">
    <header class="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2">
      <button class="btn" @click="emit('leave')">{{ t('back') }}</button>
      <h1 class="min-w-0 truncate px-2 font-bold"><bdi v-if="loaded">{{ store.model?.title }}</bdi></h1>
      <span class="me-auto text-sm" :class="store.saveState === 'saveFailed' ? 'text-bad' : 'text-muted'" role="status" data-test="save-state" :data-state="store.saveState">{{ t(store.saveState) }}</span>
      <button class="btn" :disabled="!loaded || !store.past.length" data-test="undo" @click="proposal.clear(); store.undo()">{{ t('undo') }}</button>
      <button class="btn" :disabled="!loaded || !store.future.length" @click="proposal.clear(); store.redo()">{{ t('redo') }}</button>
      <button class="btn" :aria-pressed="overlay" data-test="overlay" @click="overlay = !overlay">{{ t(overlay ? 'sideBySide' : 'overlay') }}</button>
      <label v-if="overlay" class="flex items-center gap-2 text-sm">{{ t('blend') }}<input v-model.number="blend" type="range" min="0" max="100" class="w-28 accent-act"></label>
      <div class="flex items-center gap-1" dir="ltr" role="group" :aria-label="t('zoom')">
        <button class="btn" aria-label="-" @click="setZoom(zoom - .1)">−</button>
        <span class="w-12 text-center text-sm tabular-nums">{{ Math.round(zoom * 100) }}%</span>
        <button class="btn" aria-label="+" @click="setZoom(zoom + .1)">+</button>
      </div>
      <div v-if="pages.length > 1" class="flex items-center gap-1" role="group" :aria-label="t('page')">
        <button class="btn" :disabled="inView <= 1" :aria-label="t('pagePrevious')" @click="goTo(inView - 1)">↑</button>
        <span class="text-sm tabular-nums" data-test="page-number">{{ t('page') }} <bdi>{{ inView }} / {{ pages.length }}</bdi></span>
        <button class="btn" :disabled="inView >= pages.length" :aria-label="t('pageNext')" data-test="page-next" @click="goTo(inView + 1)">↓</button>
      </div>
      <details ref="menu" class="relative" @keydown.escape="menu!.open = false">
        <summary class="btn cursor-pointer list-none" data-test="more">{{ t('more') }}</summary>
        <div class="absolute end-0 z-10 mt-1 flex w-56 flex-col rounded-md border border-line bg-panel py-1 shadow-sm">
          <button class="px-4 py-2 text-start hover:bg-act-soft" data-test="menu-versions" @click="choose('versions')">{{ t('versions') }}</button>
          <button class="px-4 py-2 text-start hover:bg-act-soft" data-test="menu-template" @click="choose('template')">{{ t('templateSave') }}</button>
          <button v-if="!fromTemplate" class="px-4 py-2 text-start hover:bg-act-soft" data-test="menu-mode" @click="choose('mode')">{{ t('modeTitle') }}</button>
          <button v-if="!fromTemplate" class="px-4 py-2 text-start hover:bg-act-soft" data-test="menu-reread" @click="choose('reread')">{{ t('reread') }}</button>
        </div>
      </details>
      <LocaleSwitch />
      <button class="btn btn-main" :disabled="exporting || !page" data-test="pdf" @click="exportPdf()">{{ t(exporting ? 'exporting' : 'pdf') }}</button>
    </header>
    <p v-if="error ?? store.error" role="alert" class="bg-bad-soft px-4 py-2 text-bad">{{ errorText(error ?? store.error) }}</p>

    <CommandBar v-if="page" @restore="restore" />

    <div v-if="page" class="flex min-h-0 flex-1">
      <div class="flex min-w-0 flex-1 gap-px">
        <section v-if="!overlay" ref="sourcePane" class="min-w-0 flex-1 overflow-auto p-4" :aria-label="t('original')" @scroll.passive="scrolled">
          <div class="mb-2 flex h-7 items-center gap-2">
            <h2 class="me-auto text-sm font-medium text-muted">{{ t('original') }}</h2>
            <template v-if="page">
              <button v-if="wasCleaned(page)" class="btn btn-small" :aria-pressed="!!untouched[page.id]" data-test="untouched" @click="untouched[page.id] = !untouched[page.id]">{{ t(untouched[page.id] ? 'showClean' : 'showRaw') }}</button>
              <button class="btn btn-small" data-test="corners-open" @click="adjusting = page">{{ t('corners') }}</button>
            </template>
          </div>
          <div v-for="p in pages" :key="p.id" class="mx-auto mb-6 bg-white shadow-sm last:mb-0" :style="box(p)" data-sheet>
            <SourcePage :page="p" :token="hovered ?? store.selected" :area="p === checked ? area : null" :view="untouched[p.id] ? 'raw' : 'clean'" />
          </div>
        </section>
        <section ref="editPane" class="min-w-0 flex-1 overflow-auto p-4" :aria-label="t('editable')" @scroll.passive="scrolled">
          <h2 class="mb-2 flex h-7 items-center text-sm font-medium text-muted">{{ t('editable') }}</h2>
          <div v-for="(p, i) in shownPages" :key="p.id" class="relative mx-auto mb-6 bg-white shadow-sm last:mb-0" :style="box(p)" dir="ltr" data-sheet>
            <PageCanvas ref="canvas" :page="p" :scale="zoom" @hover="hovered = $event" />
            <div v-if="overlay && pages[i]" class="pointer-events-none absolute inset-0" :style="{ opacity: blend / 100 }"><SourcePage :page="pages[i]" :token="hovered ?? store.selected" :area="pages[i] === checked ? area : null" /></div>
          </div>
        </section>
      </div>
      <Inspector><FindingsPanel :analyzer="analyzer" /><CheckReport v-if="checked" :page="checked" :number="store.pageNumber(checked)" @area="area = $event" /></Inspector>
    </div>

    <CornersDialog v-if="adjusting" :page="adjusting" :number="store.pageNumber(adjusting)" @close="adjusting = null" @started="reconverted" />
    <VersionsDialog v-if="dialog === 'versions'" @close="dialog = null" />
    <TemplateDialog v-if="dialog === 'template'" :selected="store.selected" @close="dialog = null" @saved="emit('template', $event)" />
    <ModeDialog v-if="dialog === 'mode' && page" :page="page" @close="dialog = null" @choose="setMode" />
    <div v-if="dialog === 'reread'" class="fixed inset-0 z-10 flex items-center justify-center bg-text/40" @keydown.escape="dialog = null">
      <div class="w-96 rounded-lg bg-panel p-6" role="dialog" aria-modal="true" aria-labelledby="reread-title">
        <h2 id="reread-title" class="mb-2 text-lg font-bold">{{ t('reread') }}</h2>
        <p>{{ t('rereadHint') }}</p>
        <div class="mt-5 flex justify-end gap-2">
          <button class="btn" @click="dialog = null">{{ t('cancel') }}</button>
          <button class="btn btn-main" data-test="reread-go" @click="reread">{{ t('reread') }}</button>
        </div>
      </div>
    </div>
    <div v-if="working" class="fixed inset-0 z-10 flex items-center justify-center bg-desk/85" role="status" data-test="working">
      <p class="flex items-center gap-3 rounded-lg bg-panel px-6 py-4 shadow-sm"><span class="size-4 animate-spin rounded-full border-2 border-act border-t-transparent motion-reduce:animate-none" />{{ errorText(working) }}</p>
    </div>

    <dialog ref="warning" class="m-auto w-96 rounded-lg bg-panel p-6 text-text backdrop:bg-text/40">
      <h2 class="mb-3 text-lg font-bold">{{ t('warnTitle') }}</h2>
      <p v-if="store.findings.length">{{ t('warnFindings') }} {{ store.findings.length }}</p>
      <p v-if="placeholders">{{ t('warnPlaceholders') }} {{ placeholders }}</p>
      <p v-if="store.doubts.length">{{ t('warnDoubt') }} {{ store.doubts.length }}</p>
      <p v-if="store.overflows.length">{{ t('warnOverflow') }} {{ store.overflows.length }}</p>
      <p v-if="leftOut.signature" class="mt-2" data-test="warn-signature">{{ t('signatureOut') }}</p>
      <p v-if="leftOut.qr" class="mt-2">{{ t('qrOld') }}</p>
      <div class="mt-5 flex justify-end gap-2">
        <button class="btn" @click="warning?.close()">{{ t('cancel') }}</button>
        <button class="btn btn-main" data-test="export-anyway" @click="warning?.close(); exportPdf(true)">{{ t('exportAnyway') }}</button>
      </div>
    </dialog>
  </div>
</template>
