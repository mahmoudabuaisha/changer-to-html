<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { api } from '../api.ts';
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
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); finish(e.key === 'Enter'); }
  });
}

onMounted(decorate);
watch([html, () => store.selected, () => store.overflows, () => store.index, () => store.flashed, () => proposal.preview], () => void nextTick(decorate));
watch(() => store.selected, (id) => void nextTick(() => find(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })));
defineExpose({ startTyping });
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html : pageHtml escapes every string; see render.ts -->
  <div
    ref="root" class="editing origin-top-left" dir="ltr" :style="{ transform: `scale(${scale})` }"
    @click="store.selected = proposal.preview ? null : tokenOf($event)?.dataset.t ?? null"
    @dblclick="tokenOf($event) && startTyping(tokenOf($event)!.dataset.t!)"
    @mouseover="emit('hover', tokenOf($event)?.dataset.t ?? null)" @mouseleave="emit('hover', null)"
    v-html="html"
  />
</template>
