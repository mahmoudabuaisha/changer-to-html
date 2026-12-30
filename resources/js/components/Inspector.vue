<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { t } from '../i18n.ts';
import { useEditor } from '../stores/editor.ts';

const store = useEditor();
const text = ref('');
const pageSize = ref<[number, number]>([1, 1]);
const token = computed(() => store.current?.token ?? null);
const open = computed(() => token.value?.evidence.review === 'doubtful' || token.value?.evidence.review === 'unreadable');
const candidates = computed(() => (token.value?.value?.type === 'date' && token.value.value.iso === null ? token.value.value.candidates : []));
const fit = computed(() => store.current?.element.body.fit);

/** The original around the selected word, magnified. */
const crop = computed(() => {
  const q = token.value?.evidence.region;
  if (!q) return null;
  const pad = (q[2][1] - q[0][1]) * 0.9;
  return `${q[0][0] - pad * 2} ${q[0][1] - pad} ${q[1][0] - q[0][0] + pad * 4} ${q[2][1] - q[0][1] + pad * 2}`;
});
watch(token, (v) => { text.value = v?.text ?? ''; }, { immediate: true });
const src = computed(() => (store.current ? store.cleanImage(store.current.page) : null));
const img = new Image();
img.onload = () => { pageSize.value = [img.naturalWidth, img.naturalHeight]; };
watch(src, (v) => { if (v) img.src = v; }, { immediate: true });
</script>

<template>
  <aside class="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-s border-line bg-panel p-4">
    <button v-if="store.doubts.length" class="btn justify-between border-warn bg-warn-soft text-warn" data-test="next-doubt" @click="store.nextDoubt()">
      <span>{{ store.doubts.length }} {{ t('doubtCount') }}</span><span class="font-bold">{{ t('next') }}</span>
    </button>
    <p v-if="!token" class="text-sm text-muted">{{ t('pick') }}</p>
    <template v-else>
      <figure v-if="crop">
        <figcaption class="mb-1 text-sm text-muted">{{ t('original') }}</figcaption>
        <svg :viewBox="crop" class="h-20 w-full rounded border border-line bg-white" direction="ltr"><image :href="src!" :width="pageSize[0]" :height="pageSize[1]" /></svg>
      </figure>
      <form class="flex flex-col gap-2" @submit.prevent="store.setText(token.id, text)">
        <label class="text-sm text-muted" for="token-text">{{ t('text') }}</label>
        <input id="token-text" v-model="text" :dir="token.direction" class="rounded-md border border-line bg-white px-3 py-2 text-lg" autocomplete="off" @keydown.stop>
        <button class="btn btn-main justify-center" :disabled="text.trim() === token.text || !text.trim()">{{ t('apply') }}</button>
      </form>
      <p v-if="token.evidence.originalText !== token.text" class="text-sm text-muted">{{ t('was') }}: <bdi class="text-text">{{ token.evidence.originalText }}</bdi></p>
      <div v-if="open" class="flex flex-col gap-2 rounded-md bg-warn-soft p-3 text-sm text-warn">
        <template v-if="candidates.length">
          <p>{{ t('ambiguousDate') }}</p>
          <button v-for="c in candidates" :key="c" class="btn justify-center" dir="ltr" @click="store.chooseDate(token.id, c)">{{ c }}</button>
        </template>
        <template v-else>
          <p>{{ t(token.kind === 'placeholder' ? 'unreadable' : 'doubtful') }}</p>
          <button v-if="token.kind !== 'placeholder'" class="btn justify-center" data-test="accept" @click="store.accept(token.id)">{{ t('confirm') }}</button>
        </template>
        <template v-if="token.evidence.alternatives.length">
          <p>{{ t('alternatives') }}</p>
          <button v-for="a in token.evidence.alternatives" :key="a" class="btn justify-center" @click="store.setText(token.id, a)"><bdi>{{ a }}</bdi></button>
        </template>
      </div>
      <p v-if="fit?.overflow" role="alert" class="rounded-md bg-bad-soft p-3 text-sm text-bad" data-test="overflow">{{ t('overflow') }}</p>
      <p v-else-if="fit && fit.scale < 1" class="text-sm text-muted">{{ t('shrunk') }} <bdi>{{ Math.round(fit.scale * 100) }}%</bdi></p>
    </template>
    <slot />
  </aside>
</template>
