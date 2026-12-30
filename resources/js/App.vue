<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import EditorView from './components/EditorView.vue';
import LibraryView from './components/LibraryView.vue';
import TemplateView from './components/TemplateView.vue';
import { locale, setLocale } from './i18n.ts';

interface Place { view: 'documents' | 'templates'; id: number }
function read(): Place | null {
  const m = /^\/(documents|templates)\/(\d+)$/.exec(location.pathname);
  return m ? { view: m[1] as Place['view'], id: Number(m[2]) } : null;
}
const place = ref(read());
const sync = (): void => { place.value = read(); };
function go(path: string): void {
  history.pushState(null, '', path);
  sync();
}
onMounted(() => { setLocale(locale.value); addEventListener('popstate', sync); });
onUnmounted(() => removeEventListener('popstate', sync));
</script>

<template>
  <EditorView v-if="place?.view === 'documents'" :key="place.id" :doc-id="place.id" @leave="go('/')" @template="go(`/templates/${$event}`)" />
  <TemplateView v-else-if="place" :key="`t${place.id}`" :template-id="place.id" @leave="go('/')" @made="go(`/documents/${$event}`)" />
  <LibraryView v-else @open="go(`/documents/${$event}`)" @fill="go(`/templates/${$event}`)" />
</template>
