<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { api } from '../api.ts';
import { t } from '../i18n.ts';
import { isFree } from '../logic/elements.ts';
import { pageHtml } from '../render/render.ts';
import type { Page } from '../render/types.ts';
import { useEditor } from '../stores/editor.ts';
import { useProposal } from '../stores/proposal.ts';

const props = defineProps<{ page: Page; scale: number }>();
const emit = defineEmits<{ hover: [token: string | null] }>();
const store = useEditor();
const proposal = useProposal();
const root = ref<HTMLDivElement>();
const html = computed(() => pageHtml(props.page, api.asset(store.id)));
let typing: HTMLElement | null = null;

const tokenOf = (e: Event): HTMLElement | null => (e.target as HTMLElement).closest<HTMLElement>('[data-t]');
const find = (id: string | null): HTMLElement | null => (id ? root.value?.querySelector<HTMLElement>(`[data-t="${CSS.escape(id)}"]`) ?? null : null);

function decorate(): void {
  // While a change is previewed, only what it touches is marked.
  const trying = proposal.preview !== null;
  const wrong = new Set(trying ? [] : store.findings.map((f) => f.token));
  for (const el of root.value?.querySelectorAll<HTMLElement>('[data-t]') ?? []) {
    const found = store.index.get(el.dataset.t!);
    const review = found?.token.evidence.review;
    el.classList.toggle('is-doubtful', !trying && (review === 'doubtful' || review === 'unreadable'));
    el.classList.toggle('is-wrong', wrong.has(el.dataset.t!));
    el.classList.toggle('is-changed', trying ? proposal.marked.has(el.dataset.t!) : store.flashed.includes(el.dataset.t!));
    el.classList.toggle('is-overridden', store.overridden.has(el.dataset.t!));
    el.classList.toggle('is-selected', el.dataset.t === store.selected);
  }
  for (const el of root.value?.querySelectorAll<HTMLElement>('[data-e]') ?? []) el.classList.toggle('is-overflow', store.overflows.includes(el.dataset.e!));
  const out = proposal.shown?.contentChanged ? new Set(props.page.elements.filter((e) => e.type === 'signature' || e.type === 'stamp').map((e) => e.id)) : new Set<string>();
  for (const el of root.value?.querySelectorAll<HTMLElement>('[data-e]') ?? []) el.classList.toggle('is-void', out.has(el.dataset.e!));
}

/** The chosen item, when it is on this page and nothing is being previewed. */
const item = computed(() => (proposal.preview || store.target?.page !== props.page ? null : store.target.element));
const framed = computed(() => (item.value && !store.selected ? item.value : null));
const canResize = computed(() => framed.value && isFree(framed.value) && framed.value.type !== 'table' && framed.value.type !== 'line' && framed.value.box.w > 6);
const pull = ref<{ dx: number; dy: number; how: 'move' | 'size' } | null>(null);
const frame = computed(() => {
  if (!framed.value) return null;
  const { x, y, w, h } = framed.value.box;
  const p = pull.value ?? { dx: 0, dy: 0, how: 'move' };
  const move = p.how === 'move';
  return { left: `${x + (move ? p.dx : 0)}mm`, top: `${y + (move ? p.dy : 0)}mm`, width: `${Math.max(1, w + (move ? 0 : p.dx))}mm`, height: `${Math.max(1, h + (move ? 0 : p.dy))}mm`, '--zoom': props.scale };
});
let dragged = false;

/** Text above a picture is chosen first; between items that overlap, the smaller one. */
function choose(e: MouseEvent): void {
  if (dragged) { dragged = false; return; }
  if (proposal.preview) return;
  const token = tokenOf(e)?.dataset.t;
  if (token) { store.picked = null; store.selected = token; return; }
  const under = document.elementsFromPoint(e.clientX, e.clientY).flatMap((x) => { const el = root.value?.contains(x) ? x.closest<HTMLElement>('[data-e]') : null; return el ? [el] : []; });
  const area = (el: HTMLElement): number => { const r = el.getBoundingClientRect(); return r.width * r.height; };
  store.pick([...new Set(under)].sort((a, b) => area(a) - area(b))[0]?.dataset.e ?? null);
}

/** Only an item that is already chosen can be dragged, so a click never moves anything. */
function grab(e: PointerEvent, how: 'move' | 'size'): void {
  dragged = false;
  const el = framed.value;
  if (e.button !== 0 || !el || !isFree(el) || typing) return;
  if (how === 'move' && !(e.target as HTMLElement).closest(`[data-e="${CSS.escape(el.id)}"]`)) return;
  e.preventDefault();
  const mm = root.value!.getBoundingClientRect().width / props.page.widthMm;
  const at = (v: PointerEvent): [number, number] => [(v.clientX - e.clientX) / mm, (v.clientY - e.clientY) / mm];
  const move = (v: PointerEvent): void => {
    const [dx, dy] = at(v);
    if (pull.value || Math.hypot(dx, dy) * mm > 3) pull.value = { dx, dy, how };
  };
  const end = (v: PointerEvent): void => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    const p = pull.value;
    pull.value = null;
    if (!p || v.type === 'pointercancel' || store.target?.element.id !== el.id) return;
    dragged = how === 'move';
    if (how === 'move') store.moveBy(p.dx, p.dy); else store.resize(el.box.w + p.dx, el.box.h + p.dy);
  };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
}

function startTyping(id: string): void {
  const el = find(id);
  if (!el || typing || proposal.preview) return;
  typing = el;
  const before = el.textContent ?? '';
  el.classList.add('is-typing');
  el.contentEditable = 'plaintext-only';
  el.focus();
  getSelection()?.selectAllChildren(el);
  const finish = (keep: boolean): void => {
    if (typing !== el) return;
    typing = null;
    const text = el.textContent ?? '';
    el.contentEditable = 'false';
    el.classList.remove('is-typing');
    el.textContent = before; // the renderer writes the new text, so the page never holds unescaped input
    if (keep) store.setText(id, text);
  };
  el.addEventListener('blur', () => finish(true), { once: true });
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (!['Enter', 'Escape', 'Tab'].includes(e.key)) return;
    e.preventDefault();
    finish(e.key !== 'Escape');
    el.blur();
    if (e.key === 'Tab') store.nextField(e.shiftKey ? -1 : 1);
  });
}

onMounted(decorate);
watch([html, () => store.selected, () => store.overflows, () => store.index, () => store.flashed, () => proposal.preview], () => void nextTick(decorate));
watch(() => store.selected, (id) => void nextTick(() => find(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })));
defineExpose({ startTyping });
</script>

<template>
  <div class="relative origin-top-left" dir="ltr" :style="{ transform: `scale(${scale})`, width: `${page.widthMm}mm`, height: `${page.heightMm}mm` }">
    <!-- eslint-disable-next-line vue/no-v-html : pageHtml escapes every string; see render.ts -->
    <div
      ref="root" class="editing" @click="choose" @pointerdown="grab($event, 'move')"
      @dblclick="tokenOf($event) && startTyping(tokenOf($event)!.dataset.t!)"
      @mouseover="emit('hover', tokenOf($event)?.dataset.t ?? null)" @mouseleave="emit('hover', null)"
      v-html="html"
    />
    <div v-if="frame" class="frame" :class="{ 'is-locked': framed!.locked }" :style="frame" data-test="frame">
      <button v-if="canResize" type="button" tabindex="-1" :aria-label="t('itemResize')" data-test="resize" @pointerdown.stop="grab($event, 'size')" />
    </div>
  </div>
</template>
