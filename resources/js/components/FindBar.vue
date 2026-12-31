<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { t } from '../i18n.ts';
import { occurrences } from '../logic/operations.ts';
import { useEditor } from '../stores/editor.ts';

const emit = defineEmits<{ close: [] }>();
const store = useEditor();
const find = ref('');
const to = ref('');
const at = ref(0);
const input = ref<HTMLInputElement>();
const found = computed(() => (store.model && find.value.trim() ? occurrences(store.model, find.value.trim()) : []));
const show = (i: number): void => { if (found.value.length) { at.value = (i + found.value.length) % found.value.length; store.picked = null; store.selected = found.value[at.value][0]; } };
watch(find, () => { at.value = 0; if (found.value.length) show(0); });
function one(): void {
  const run = found.value[at.value];
  if (!run || !to.value.trim()) return;
  store.does({ op: 'replace', find: find.value.trim(), to: to.value.trim(), only: run[0] });
  show(Math.min(at.value, found.value.length - 1));
}
const all = (): void => { if (found.value.length && to.value.trim()) store.does({ op: 'replace', find: find.value.trim(), to: to.value.trim() }); };
onMounted(() => input.value?.focus());
</script>

<template>
  <form class="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2 text-sm" role="search" :aria-label="t('findTitle')" data-test="find-bar" @submit.prevent="show(at + 1)" @keydown.escape.stop="emit('close')" @keydown.stop>
    <input ref="input" v-model="find" dir="auto" class="w-52 rounded-md border border-line bg-white px-3 py-1.5" :placeholder="t('findWhat')" :aria-label="t('findWhat')" autocomplete="off" data-test="find">
    <span class="w-20 text-muted tabular-nums" role="status" data-test="find-count"><bdi v-if="find.trim()">{{ found.length ? at + 1 : 0 }} / {{ found.length }}</bdi></span>
    <button class="btn" type="button" :disabled="!found.length" :aria-label="t('findPrevious')" @click="show(at - 1)">↑</button>
    <button class="btn" :disabled="!found.length" :aria-label="t('findNext')">↓</button>
    <input v-model="to" dir="auto" class="w-52 rounded-md border border-line bg-white px-3 py-1.5" :placeholder="t('replaceWith')" :aria-label="t('replaceWith')" autocomplete="off" data-test="replace-with">
    <button class="btn" type="button" :disabled="!found.length || !to.trim()" data-test="replace-one" @click="one">{{ t('replaceOne') }}</button>
    <button class="btn" type="button" :disabled="!found.length || !to.trim()" data-test="replace-all" @click="all">{{ t('replaceAll') }}</button>
    <span class="me-auto text-muted">{{ t('findHint') }}</span>
    <button class="btn" type="button" @click="emit('close')">{{ t('close') }}</button>
  </form>
</template>
