<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '../api.ts';
import { useEditor } from '../stores/editor.ts';

const props = defineProps<{ token: string | null }>();
const store = useEditor();
const size = ref<[number, number]>([1, 1]);
/** A little larger than the word, so the outline never crosses its letters. */
const points = computed(() => store.index.get(props.token ?? '')?.token.evidence.region?.map(([x, y], i) => `${x + (i === 0 || i === 3 ? -9 : 9)},${y + (i < 2 ? -9 : 9)}`).join(' ') ?? null);
</script>

<template>
  <div class="relative size-full" dir="ltr">
    <img :src="api.image(store.id)" alt="" class="size-full" @load="size = [($event.target as HTMLImageElement).naturalWidth, ($event.target as HTMLImageElement).naturalHeight]">
    <svg class="absolute inset-0 size-full" :viewBox="`0 0 ${size[0]} ${size[1]}`" aria-hidden="true">
      <polygon v-if="points" :points="points" fill="rgb(11 95 99 / .16)" stroke="#0b5f63" stroke-width="4" data-test="region" />
    </svg>
  </div>
</template>
