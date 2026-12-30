<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { t } from '../i18n.ts';
import type { Page } from '../render/types.ts';

/** Redrawn from scratch, or live text over the original artwork. Changing it reads the page again. */
const props = defineProps<{ page: Page }>();
const emit = defineEmits<{ close: []; choose: [mode: Page['renderMode']] }>();
const dialog = ref<HTMLDialogElement>();
const mode = ref(props.page.renderMode);
const modes: Page['renderMode'][] = ['clean', 'layered'];
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="m-auto w-[min(32rem,94vw)] rounded-lg bg-panel p-6 text-text backdrop:bg-text/40" aria-labelledby="mode-title" @close="emit('close')" @keydown.stop>
    <h2 id="mode-title" class="mb-3 text-lg font-bold">{{ t('modeTitle') }}</h2>
    <label v-for="m in modes" :key="m" class="mb-2 flex cursor-pointer gap-3 rounded-md border border-line p-3 has-checked:border-act has-checked:bg-act-soft">
      <input v-model="mode" type="radio" :value="m" class="mt-1 accent-act" :data-test="`mode-${m}`">
      <span><span class="block font-medium">{{ t(`mode_${m}`) }}</span><span class="text-sm text-muted">{{ t(`modeHint_${m}`) }}</span></span>
    </label>
    <p v-if="mode !== page.renderMode" class="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">{{ t('cornersLose') }}</p>
    <div class="mt-5 flex justify-end gap-2">
      <button class="btn" type="button" @click="dialog?.close()">{{ t('cancel') }}</button>
      <button class="btn btn-main" type="button" :disabled="mode === page.renderMode" data-test="mode-apply" @click="emit('choose', mode)">{{ t('modeApply') }}</button>
    </div>
  </dialog>
</template>
