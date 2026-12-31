<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import EditorView from './components/EditorView.vue';
import LibraryView from './components/LibraryView.vue';
import SettingsView from './components/SettingsView.vue';
import TemplateView from './components/TemplateView.vue';
import { locale, setLocale } from './i18n.ts';

interface Place { view: 'documents' | 'templates' | 'settings'; id: number }
function read(): Place | null {
  if (location.pathname === '/settings') return { view: 'settings', id: 0 };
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
  <SettingsView v-else-if="place?.view === 'settings'" @leave="go('/')" />
  <TemplateView v-else-if="place" :key="`t${place.id}`" :template-id="place.id" @leave="go('/')" @made="go(`/documents/${$event}`)" />
  <LibraryView v-else @open="go(`/documents/${$event}`)" @fill="go(`/templates/${$event}`)" @settings="go('/settings')" />
</template>
