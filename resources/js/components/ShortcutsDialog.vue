<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { t } from '../i18n.ts';

const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
const list = [
  ['Tab / Shift+Tab', 'keyTab'], ['Enter', 'keyEnter'], ['Esc', 'keyEscape'], ['← ↑ → ↓', 'keyArrows'], ['Shift + ← ↑ → ↓', 'keyArrowsFar'], ['Delete', 'keyDelete'],
  ['Ctrl+Z', 'undo'], ['Ctrl+Y', 'redo'], ['Ctrl+S', 'keySave'], ['Ctrl+F', 'findTitle'], ['Ctrl+P', 'keyPrint'], ['?', 'shortcuts'],
] as const;
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="m-auto w-[min(28rem,94vw)] rounded-lg bg-panel p-5 text-text backdrop:bg-text/40" aria-labelledby="keys-title" @close="emit('close')" @keydown.stop>
    <div class="mb-3 flex items-center"><h2 id="keys-title" class="me-auto text-lg font-bold">{{ t('shortcuts') }}</h2><button class="btn" @click="dialog?.close()">{{ t('close') }}</button></div>
    <dl class="divide-y divide-line" data-test="shortcuts">
      <div v-for="[k, label] in list" :key="k" class="flex items-center justify-between gap-4 py-1.5"><dt>{{ t(label) }}</dt><dd><kbd class="rounded border border-line bg-white px-2 py-0.5 text-sm" dir="ltr">{{ k }}</kbd></dd></div>
    </dl>
  </dialog>
</template>
