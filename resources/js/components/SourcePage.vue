<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api } from '../api.ts';
import type { Page, Point } from '../render/types.ts';
import { useEditor } from '../stores/editor.ts';

/** view "raw" is the untouched photo; the highlight is carried back to it through the page's homography. */
const props = withDefaults(defineProps<{ page: Page; token: string | null; area?: [number, number, number, number] | null; view?: 'raw' | 'clean' }>(), { area: null, view: 'clean' });
const store = useEditor();
const size = ref<[number, number]>([1, 1]);
/** Regions are stored in pixels of the cleaned image, also while the untouched photo is shown. */
const cleanSize = ref<[number, number]>([1, 1]);
const probe = new Image();
probe.onload = () => { cleanSize.value = [probe.naturalWidth, probe.naturalHeight]; };
watch(() => props.page.source.cleanImage, () => { probe.src = store.cleanImage(props.page); }, { immediate: true });

function toRaw([x, y]: Point): Point {
  const h = props.page.source.homography;
  if (!h) return [x, y];
  const [a, b, c, d, e, f, g, i, j] = h;
  const p = [(e * j - f * i) * x + (c * i - b * j) * y + (b * f - c * e), (f * g - d * j) * x + (a * j - c * g) * y + (c * d - a * f), (d * i - e * g) * x + (b * g - a * i) * y + (a * e - b * d)];
  return [p[0] / p[2], p[1] / p[2]];
}
const points = computed(() => {
  const found = store.index.get(props.token ?? '');
  const region = found?.page === props.page ? found.token.evidence.region : null;
  const { widthMm, heightMm } = props.page;
  const [w, h] = cleanSize.value;
  let quad: Point[] | null = null;
  // Slightly larger than the word, so the outline never crosses its letters. Units: page millimetres.
  if (region) quad = region.map(([x, y], i) => [x / (w / widthMm) + (i === 0 || i === 3 ? -1 : 1), y / (h / heightMm) + (i < 2 ? -1 : 1)]);
  else if (props.area) { const [x, y, aw, ah] = props.area; quad = [[x - 1, y - 1], [x + aw + 1, y - 1], [x + aw + 1, y + ah + 1], [x - 1, y + ah + 1]]; }
  if (!quad) return null;
  return quad.map((p) => (props.view === 'raw' ? toRaw(p) : [p[0] * (size.value[0] / widthMm), p[1] * (size.value[1] / heightMm)]).join(',')).join(' ');
});
const src = computed(() => (props.view === 'raw' ? api.image(store.id, store.pageNumber(props.page), 'raw', props.page.source.originalImage) : store.cleanImage(props.page)));
</script>

<template>
  <div class="relative size-full" dir="ltr">
    <img :src="src" alt="" class="size-full" :class="view === 'raw' && 'object-contain'" loading="lazy" @load="size = [($event.target as HTMLImageElement).naturalWidth, ($event.target as HTMLImageElement).naturalHeight]">
    <svg class="absolute inset-0 size-full" :viewBox="`0 0 ${size[0]} ${size[1]}`" aria-hidden="true">
      <polygon v-if="points" :points="points" class="fill-act/15 stroke-act" :stroke-width="size[0] / 420" data-test="region" />
    </svg>
  </div>
</template>
