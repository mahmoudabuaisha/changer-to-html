<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api, ApiError } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import type { Page, Point } from '../render/types.ts';
import { useEditor } from '../stores/editor.ts';

const props = defineProps<{ page: Page; number: number }>();
const emit = defineEmits<{ close: []; started: [] }>();
const store = useEditor();
const dialog = ref<HTMLDialogElement>();
const svg = ref<SVGSVGElement>();
const size = ref<Point>([0, 0]);
const corners = ref<Point[]>([]);
const held = ref<number | null>(null);
const active = ref(0);
const error = ref<string | null>(null);
const busy = ref(false);
const edited = computed(() => props.page.elements.some((e) => (e.type === 'text' || e.type === 'cell') && e.body.lines.some((l) => l.tokens.some((k) => k.evidence.review === 'corrected'))));
const r = computed(() => Math.max(...size.value) / 55);
const names = computed(() => [t('topLeft'), t('topRight'), t('bottomRight'), t('bottomLeft')]);

const whole = (): Point[] => { const [w, h] = size.value; return [[0, 0], [w, 0], [w, h], [0, h]]; };
function loaded(e: Event): void {
  const img = e.target as HTMLImageElement;
  size.value = [img.naturalWidth, img.naturalHeight];
  corners.value = (props.page.source.corners ?? whole()).map(([x, y]) => [x, y] as Point);
}
const clamp = (x: number, y: number): Point => [Math.min(size.value[0], Math.max(0, x)), Math.min(size.value[1], Math.max(0, y))];
function drag(e: PointerEvent): void {
  const m = svg.value?.getScreenCTM();
  if (held.value === null || !m) return;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
  corners.value = corners.value.map((c, i) => (i === held.value ? clamp(p.x, p.y) : c));
}
function hold(i: number, e: PointerEvent): void { held.value = active.value = i; svg.value?.setPointerCapture(e.pointerId); }
function nudge(i: number, e: KeyboardEvent): void {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  e.preventDefault();
  const k = e.shiftKey ? 20 : 3;
  corners.value = corners.value.map((c, j) => (i === j ? clamp(c[0] + d[0] * k, c[1] + d[1] * k) : c));
}
/** The held corner, magnified, because a finger or cursor covers it. */
const lens = computed(() => { const [x, y] = corners.value[active.value] ?? [0, 0]; const s = Math.max(...size.value) / 14; return `${x - s} ${y - s} ${s * 2} ${s * 2}`; });
async function apply(): Promise<void> {
  busy.value = true;
  error.value = null;
  try {
    await store.save();
    if (store.saveState !== 'saved') throw new ApiError(store.error ?? 'unexpected');
    await api.corners(store.id, props.number, corners.value, store.revision);
    emit('started');
  } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { busy.value = false; }
}
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="m-auto w-[min(60rem,94vw)] rounded-lg bg-panel p-5 text-text backdrop:bg-text/40" aria-labelledby="corners-title" @close="emit('close')" @keydown.stop>
    <h2 id="corners-title" class="text-lg font-bold">{{ t('corners') }}</h2>
    <p class="mb-3 text-sm text-muted">{{ t('cornersHint') }}</p>
    <div class="flex gap-4">
      <div class="relative min-w-0 flex-1" dir="ltr">
        <img :src="api.image(store.id, number, 'raw')" alt="" class="mx-auto max-h-[62vh] max-w-full" @load="loaded">
        <svg v-if="size[0]" ref="svg" class="absolute inset-0 size-full touch-none" :viewBox="`0 0 ${size[0]} ${size[1]}`" data-test="corners" @pointermove="drag" @pointerup="held = null" @pointercancel="held = null">
          <polygon :points="corners.map((c) => c.join(',')).join(' ')" class="fill-act/15 stroke-act" :stroke-width="r / 5" />
          <circle
            v-for="(c, i) in corners" :key="i" :cx="c[0]" :cy="c[1]" :r="r" tabindex="0" role="button" :aria-label="names[i]" :data-corner="i"
            class="cursor-grab fill-panel/70 stroke-act focus:outline-none focus-visible:fill-act" :stroke-width="r / 3" @pointerdown.prevent="hold(i, $event)" @focus="active = i" @keydown="nudge(i, $event)"
          />
        </svg>
      </div>
      <figure v-if="size[0]" class="w-40 shrink-0">
        <svg :viewBox="lens" class="aspect-square w-full rounded border border-line bg-white" aria-hidden="true">
          <image :href="api.image(store.id, number, 'raw')" :width="size[0]" :height="size[1]" />
          <polygon :points="corners.map((c) => c.join(',')).join(' ')" class="fill-none stroke-act" :stroke-width="r / 10" />
        </svg>
        <figcaption class="mt-1 text-sm text-muted">{{ names[active] }}</figcaption>
        <button class="btn mt-3 w-full justify-center" type="button" @click="corners = whole()">{{ t('wholeImage') }}</button>
      </figure>
    </div>
    <p v-if="edited" class="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">{{ t('cornersLose') }}</p>
    <p v-if="error" role="alert" class="mt-3 rounded-md bg-bad-soft px-3 py-2 text-bad">{{ errorText(error) }}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="btn" type="button" @click="dialog?.close()">{{ t('cancel') }}</button>
      <button class="btn btn-main" type="button" :disabled="busy || !size[0]" data-test="corners-apply" @click="apply">{{ t('cornersApply') }}</button>
    </div>
  </dialog>
</template>
