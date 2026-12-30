<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { t } from '../i18n.ts';
import { coded, signed } from '../logic/elements.ts';
import { useEditor } from '../stores/editor.ts';
import ItemTools from './ItemTools.vue';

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
const input = ref<HTMLInputElement>();
watch(token, (v) => { text.value = v?.text ?? ''; }, { immediate: true });
watch([() => store.selected, () => store.reviewing], () => { if (store.reviewing) void nextTick(() => { input.value?.focus(); input.value?.select(); }); });

/** Enter: a changed text is applied, an unchanged doubtful reading is confirmed. */
function enter(): void {
  const v = token.value;
  if (!v) return;
  if (text.value.trim() !== v.text) store.answer(() => store.setText(v.id, text.value));
  else if (open.value && !candidates.value.length) store.answer(() => store.accept(v.id));
}
function leave(): void { store.reviewing = false; store.selected = null; }
const src = computed(() => (store.current ? store.cleanImage(store.current.page) : null));
const changed = computed(() => (store.model?.contentChanged ? store.model : null));
const img = new Image();
img.onload = () => { pageSize.value = [img.naturalWidth, img.naturalHeight]; };
watch(src, (v) => { if (v) img.src = v; }, { immediate: true });
</script>

<template>
  <aside class="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-s border-line bg-panel p-4">
    <button v-if="store.doubts.length" class="btn justify-between border-warn bg-warn-soft text-warn" data-test="next-doubt" @click="store.nextDoubt()">
      <span>{{ store.doubts.length }} {{ t('doubtCount') }}</span><span class="font-bold">{{ t(store.reviewing ? 'next' : 'startReview') }}</span>
    </button>
    <p v-if="store.reviewing" class="text-sm text-muted">{{ t('reviewHint') }}</p>
    <div v-if="store.corrected" class="flex flex-col gap-2 rounded-md bg-act-soft p-3 text-sm" role="status" data-test="corrected">
      <p>{{ t('readingCorrected') }}</p>
      <button class="btn justify-center" data-test="update-totals" @click="store.updateTotals()">{{ t('updateTotals') }}</button>
    </div>
    <p v-if="changed && signed(changed)" class="rounded-md border border-line p-3 text-sm" role="note" data-test="signature-out">{{ t('signatureOut') }}</p>
    <p v-if="changed && coded(changed)" class="rounded-md border border-line p-3 text-sm" role="note" data-test="qr-old">{{ t('qrOld') }}</p>
    <p v-if="!store.target" class="text-sm text-muted">{{ t('pick') }}</p>
    <template v-if="token">
      <figure v-if="crop">
        <figcaption class="mb-1 text-sm text-muted">{{ t('original') }}</figcaption>
        <svg :viewBox="crop" class="h-20 w-full rounded border border-line bg-white" direction="ltr"><image :href="src!" :width="pageSize[0]" :height="pageSize[1]" /></svg>
      </figure>
      <form class="flex flex-col gap-2" @submit.prevent="enter">
        <label class="text-sm text-muted" for="token-text">{{ t('text') }}</label>
        <input id="token-text" ref="input" v-model="text" :dir="token.direction" class="rounded-md border border-line bg-white px-3 py-2 text-lg" autocomplete="off" @keydown.stop @keydown.escape="leave">
        <button class="btn btn-main justify-center" :data-test="open && text.trim() === token.text ? 'accept' : 'apply'" :disabled="!text.trim() || (text.trim() === token.text && (!open || candidates.length > 0 || token.kind === 'placeholder'))">{{ t(open && text.trim() === token.text ? 'confirm' : 'apply') }}</button>
      </form>
      <p v-if="token.evidence.originalText !== null && token.evidence.originalText !== token.text" class="text-sm text-muted">{{ t('was') }}: <bdi class="text-text">{{ token.evidence.originalText }}</bdi></p>
      <div v-if="open" class="flex flex-col gap-2 rounded-md bg-warn-soft p-3 text-sm text-warn">
        <template v-if="candidates.length">
          <p>{{ t('ambiguousDate') }}</p>
          <button v-for="c in candidates" :key="c" class="btn justify-center" dir="ltr" @click="store.answer(() => store.chooseDate(token!.id, c))">{{ c }}</button>
        </template>
        <template v-else>
          <p>{{ t(token.kind === 'placeholder' ? 'unreadable' : 'doubtful') }}</p>
        </template>
        <template v-if="token.evidence.alternatives.length">
          <p>{{ t('alternatives') }}</p>
          <button v-for="a in token.evidence.alternatives" :key="a" class="btn justify-center" @click="store.answer(() => store.setText(token!.id, a))"><bdi>{{ a }}</bdi></button>
        </template>
      </div>
      <div v-if="store.formula?.overridden" class="flex flex-col gap-2 rounded-md border border-line p-3 text-sm" data-test="overridden">
        <p>{{ t('overridden') }}</p>
        <button class="btn justify-center" data-test="use-computed" @click="store.useComputed(store.formula)">{{ t('useComputed') }}</button>
      </div>
      <p v-else-if="store.formula" class="text-sm text-muted">{{ t(store.model?.recalculation === 'on' ? 'computed' : 'computedOff') }}</p>
      <div v-if="fit?.overflow" role="alert" class="flex flex-col gap-2 rounded-md bg-bad-soft p-3 text-sm text-bad" data-test="overflow">
        <p>{{ t('overflow') }}</p>
        <button class="btn justify-center" data-test="wrap" @click="store.wrap()">{{ t('wrapText') }}</button>
        <button v-if="store.current?.element.type === 'text'" class="btn justify-center" data-test="widen" @click="store.widen()">{{ t('widenBox') }}</button>
      </div>
      <p v-else-if="fit && fit.scale < 1" class="text-sm text-muted">{{ t('shrunk') }} <bdi>{{ Math.round(fit.scale * 100) }}%</bdi></p>
    </template>
    <ItemTools v-if="store.target && !store.reviewing" />
    <slot />
  </aside>
</template>
