<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, ApiError, type Version } from '../api.ts';
import { errorText, locale, t, when } from '../i18n.ts';
import { useEditor } from '../stores/editor.ts';
import { useProposal } from '../stores/proposal.ts';

const emit = defineEmits<{ close: [] }>();
const editor = useEditor();
const proposal = useProposal();
const dialog = ref<HTMLDialogElement>();
const list = ref<Version[] | null>(null);
const error = ref<string | null>(null);
const busy = ref(false);

async function doing(work: () => Promise<void>): Promise<void> {
  busy.value = true;
  error.value = null;
  try { await work(); } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } finally { busy.value = false; }
}
async function saved(): Promise<void> {
  await editor.save();
  if (editor.saveState !== 'saved') throw new ApiError(editor.error ?? 'unexpected');
}
const keep = (): Promise<void> => doing(async () => { await saved(); list.value = await api.keepVersion(editor.id); });
const summary = (): Promise<void> => doing(async () => {
  await saved();
  const url = URL.createObjectURL(await api.changeSummary(editor.id, locale.value));
  Object.assign(document.createElement('a'), { href: url, download: `${editor.model?.title ?? 'document'} - ${t('changeSummary')}.pdf` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});
const show = (v: Version): Promise<void> => doing(async () => { proposal.showVersion(v.id, await api.version(editor.id, v.id)); emit('close'); });
onMounted(() => { dialog.value?.showModal(); void doing(async () => { await saved(); list.value = await api.versions(editor.id); }); });
</script>

<template>
  <dialog ref="dialog" class="m-auto w-[min(32rem,94vw)] rounded-lg bg-panel p-5 text-text backdrop:bg-text/40" aria-labelledby="versions-title" @close="emit('close')" @keydown.stop>
    <div class="mb-1 flex items-center gap-2">
      <h2 id="versions-title" class="me-auto text-lg font-bold">{{ t('versions') }}</h2>
      <button class="btn" :disabled="busy" data-test="version-keep" @click="keep">{{ t('versionKeep') }}</button>
      <button class="btn" @click="dialog?.close()">{{ t('close') }}</button>
    </div>
    <p class="mb-3 text-sm text-muted">{{ t('versionsHint') }}</p>
    <button class="btn mb-3" :disabled="busy" data-test="change-summary" @click="summary">{{ t('changeSummary') }} (PDF)</button>
    <p v-if="error" role="alert" class="mb-2 text-sm text-bad">{{ errorText(error) }}</p>
    <p v-if="list && !list.length" class="text-muted">{{ t('versionsNone') }}</p>
    <ul v-else class="max-h-[60vh] divide-y divide-line overflow-y-auto">
      <li v-for="v in list ?? []" :key="v.id" class="flex items-center gap-3 py-2" data-test="version" :data-reason="v.reason">
        <span class="min-w-0 flex-1">{{ when(v.created_at) }}<span class="block text-sm text-muted">{{ t(`version_${v.reason}`) }}</span></span>
        <span v-if="v.revision === editor.revision" class="text-sm text-muted">{{ t('versionCurrent') }}</span>
        <button v-else class="btn" :disabled="busy" data-test="version-show" @click="show(v)">{{ t('versionShow') }}</button>
      </li>
    </ul>
  </dialog>
</template>
