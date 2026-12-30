<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import EditorView from './components/EditorView.vue';
import LibraryView from './components/LibraryView.vue';
import { locale, setLocale } from './i18n.ts';

const read = (): number | null => Number(/^\/documents\/(\d+)$/.exec(location.pathname)?.[1]) || null;
const docId = ref(read());
const sync = (): void => { docId.value = read(); };
function go(id: number | null): void {
  history.pushState(null, '', id ? `/documents/${id}` : '/');
  sync();
}
onMounted(() => { setLocale(locale.value); addEventListener('popstate', sync); });
onUnmounted(() => removeEventListener('popstate', sync));
</script>

<template>
  <EditorView v-if="docId" :key="docId" :doc-id="docId" @leave="go(null)" />
  <LibraryView v-else @open="go" />
</template>
