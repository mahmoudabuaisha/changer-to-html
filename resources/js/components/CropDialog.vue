<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { t } from '../i18n.ts';
import type { Box, ImageElement, Point } from '../render/types.ts';

/** Two corners say which part of a picture is shown. The whole picture is kept, so a crop can be undone at any time. */
const props = defineProps<{ element: ImageElement; src: string }>();
const emit = defineEmits<{ close: []; crop: [part: Box | null] }>();
const LEAST = 0.03;
const dialog = ref<HTMLDialogElement>();
const svg = ref<SVGSVGElement>();
const size = ref<Point>([0, 0]);
const from = ref<Point>([props.element.crop?.x ?? 0, props.element.crop?.y ?? 0]);
const to = ref<Point>([(props.element.crop?.x ?? 0) + (props.element.crop?.w ?? 1), (props.element.crop?.y ?? 0) + (props.element.crop?.h ?? 1)]);
const held = ref<0 | 1 | null>(null);
const corners = computed(() => [from.value, to.value].map(([x, y]) => [x * size.value[0], y * size.value[1]] as Point));
const r = computed(() => Math.max(...size.value) / 45);
const limit = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));

function put(i: 0 | 1, x: number, y: number): void {
  if (i === 0) from.value = [limit(x, 0, to.value[0] - LEAST), limit(y, 0, to.value[1] - LEAST)];
  else to.value = [limit(x, from.value[0] + LEAST, 1), limit(y, from.value[1] + LEAST, 1)];
}
function drag(e: PointerEvent): void {
  const m = svg.value?.getScreenCTM();
  if (held.value === null || !m) return;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
  put(held.value, p.x / size.value[0], p.y / size.value[1]);
}
function nudge(i: 0 | 1, e: KeyboardEvent): void {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  e.preventDefault();
  const [x, y] = (i ? to : from).value;
  const k = e.shiftKey ? 0.05 : 0.01;
  put(i, x + d[0] * k, y + d[1] * k);
}
const hold = (i: 0 | 1, e: PointerEvent): void => { held.value = i; svg.value?.setPointerCapture(e.pointerId); };
function apply(): void {
  emit('crop', { x: from.value[0], y: from.value[1], w: to.value[0] - from.value[0], h: to.value[1] - from.value[1] });
  dialog.value?.close();
}
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="m-auto w-[min(36rem,94vw)] rounded-lg bg-panel p-5 text-text backdrop:bg-text/40" aria-labelledby="crop-title" @close="emit('close')" @keydown.stop>
    <h2 id="crop-title" class="text-lg font-bold">{{ t('crop') }}</h2>
    <p class="mb-3 text-sm text-muted">{{ t('cropHint') }}</p>
    <div class="flex justify-center rounded-md bg-desk p-4" dir="ltr">
      <div class="relative">
        <img :src="src" alt="" class="max-h-[55vh] min-h-32 max-w-full bg-white object-contain" @load="size = [($event.target as HTMLImageElement).naturalWidth, ($event.target as HTMLImageElement).naturalHeight]">
        <svg v-if="size[0]" ref="svg" class="absolute inset-0 size-full touch-none overflow-visible" :viewBox="`0 0 ${size[0]} ${size[1]}`" @pointermove="drag" @pointerup="held = null" @pointercancel="held = null">
          <path :d="`M0 0H${size[0]}V${size[1]}H0ZM${corners[0][0]} ${corners[0][1]}V${corners[1][1]}H${corners[1][0]}V${corners[0][1]}Z`" class="fill-text/50" />
          <circle v-for="i in [0, 1] as const" :key="i" :cx="corners[i][0]" :cy="corners[i][1]" :r="r" tabindex="0" role="button" :aria-label="t(i ? 'bottomRight' : 'topLeft')" class="cursor-grab fill-panel stroke-act focus-visible:fill-act" :stroke-width="r / 3" :data-test="`crop-${i}`" @pointerdown.prevent="hold(i, $event)" @keydown="nudge(i, $event)" />
        </svg>
      </div>
    </div>
    <div class="mt-4 flex justify-end gap-2">
      <button class="btn me-auto" type="button" @click="from = [0, 0]; to = [1, 1]">{{ t('wholeImage') }}</button>
      <button class="btn" type="button" @click="dialog?.close()">{{ t('cancel') }}</button>
      <button class="btn btn-main" type="button" data-test="crop-apply" @click="apply">{{ t('crop') }}</button>
    </div>
  </dialog>
</template>
