<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { errorText, t } from '../i18n.ts';
import { CURRENCIES } from '../logic/operations.ts';
import { useEditor } from '../stores/editor.ts';
import { useProposal } from '../stores/proposal.ts';

const emit = defineEmits<{ restore: [version: number] }>();
const editor = useEditor();
const proposal = useProposal();
const text = ref('');
const input = ref<HTMLInputElement>();
const convert = ref(false);
const rate = ref('');
const per = ref<'new' | 'old'>('new');
const confirm = ref<HTMLButtonElement>();
const money = computed(() => (proposal.asking?.kind === 'currency' ? { from: editor.model?.currency?.code ?? '؟', to: proposal.asking.to } : null));
const units = computed(() => (per.value === 'new' ? [money.value?.to, money.value?.from] : [money.value?.from, money.value?.to]));
const goodRate = computed(() => /^\d+([.,٫]\d+)?$/.test(rate.value.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))) && !/^[0٠.,٫]+$/.test(rate.value.trim()));
const examples = computed(() => [t('example1'), t('example2'), t('example3'), t('example4')]);

watch(() => proposal.asking, () => { convert.value = false; rate.value = ''; });
watch(() => proposal.preview, (p) => { if (p) void nextTick(() => confirm.value?.focus()); });

function changeCurrency(): void {
  if (money.value) proposal.propose([{ op: 'currency', to: money.value.to, rate: convert.value ? rate.value.trim() : null, per: per.value }]);
}
function accept(): void { proposal.accept(); text.value = ''; }
function cancel(): void { proposal.clear(); void nextTick(() => input.value?.focus()); }
function example(s: string): void { text.value = s; void proposal.ask(s); }
</script>

<template>
  <section class="border-b border-line bg-panel px-4 py-2" :aria-label="t('command')" @keydown.escape.stop="cancel">
    <form v-if="!proposal.preview?.version" class="flex items-center gap-2" @submit.prevent="proposal.ask(text)">
      <input ref="input" v-model="text" :dir="text ? 'auto' : undefined" maxlength="500" class="min-w-0 flex-1 rounded-md border border-line bg-white px-3 py-1.5" :placeholder="t('commandHint')" :aria-label="t('command')" autocomplete="off" data-test="command">
      <button class="btn" :disabled="!text.trim() || proposal.thinking" data-test="command-run">{{ t(proposal.thinking ? 'thinking' : 'commandRun') }}</button>
    </form>

    <div v-if="proposal.error" role="alert" class="mt-2 text-sm" data-test="command-error" :data-code="proposal.error">
      <p class="text-bad">{{ errorText(proposal.error) }} <bdi>{{ proposal.message }}</bdi></p>
      <button v-if="proposal.onNewPage" type="button" class="btn btn-small mt-1" data-test="new-page" @click="proposal.propose(proposal.onNewPage)">{{ t('newPage') }}</button>
      <p v-if="proposal.error === 'needs_key'" class="mt-1 flex flex-wrap items-center gap-2 text-muted">
        {{ t('tryThese') }} <button v-for="s in examples" :key="s" type="button" class="btn btn-small" @click="example(s)">{{ s }}</button>
      </p>
    </div>

    <div v-if="proposal.asking" class="mt-2 text-sm" role="group" data-test="question">
      <template v-if="proposal.asking.kind === 'choice'">
        <p class="mb-2 font-medium">{{ t(proposal.asking.question) }}</p>
        <div class="flex flex-wrap gap-2">
          <button v-for="(o, i) in proposal.asking.options" :key="i" class="btn" data-test="option" @click="proposal.propose(o.ops)"><bdi>{{ o.label }}</bdi></button>
          <button class="btn" @click="cancel">{{ t('cancel') }}</button>
        </div>
      </template>
      <p v-else-if="proposal.asking.kind === 'open'" class="font-medium"><bdi>{{ proposal.asking.message }}</bdi></p>
      <form v-else class="flex flex-wrap items-center gap-x-5 gap-y-2" @submit.prevent="changeCurrency">
        <p class="font-medium">{{ t('currencyHow') }} <bdi>{{ money?.from }}</bdi> <span class="inline-block rtl:-scale-x-100" aria-hidden="true">→</span> <bdi>{{ money?.to }}</bdi></p>
        <label class="flex items-center gap-2"><input v-model="convert" type="radio" :value="false" class="accent-act">{{ t('symbolOnly') }}</label>
        <label class="flex items-center gap-2"><input v-model="convert" type="radio" :value="true" class="accent-act" data-test="convert">{{ t('convertValues') }}</label>
        <span v-if="convert" class="flex items-center gap-2" dir="ltr">
          <label for="rate">1 {{ units[0] }} =</label>
          <input id="rate" v-model="rate" inputmode="decimal" class="w-24 rounded-md border border-line bg-white px-2 py-1" autocomplete="off" data-test="rate"> {{ units[1] }}
          <button type="button" class="btn btn-small" :aria-label="t('swapRate')" :title="t('swapRate')" @click="per = per === 'new' ? 'old' : 'new'">⇄</button>
        </span>
        <span class="flex gap-2">
          <button class="btn btn-main" :disabled="(convert && !goodRate) || !CURRENCIES.includes(money?.to ?? '')" data-test="currency-go">{{ t('preview') }}</button>
          <button type="button" class="btn" @click="cancel">{{ t('cancel') }}</button>
        </span>
      </form>
    </div>

    <div v-if="proposal.preview" class="mt-2 flex items-start gap-4 text-sm" role="region" :aria-label="t('preview')" data-test="preview">
      <div class="min-w-0 flex-1">
        <p class="mb-1 font-medium">{{ t(proposal.preview.version ? 'versionPreview' : 'previewTitle') }} <span v-if="!proposal.preview.changes.length">{{ t('versionSame') }}</span></p>
        <ul class="max-h-36 overflow-y-auto pe-2">
          <li v-for="(c, i) in proposal.preview.changes" :key="i" class="flex flex-wrap gap-x-2 border-t border-line py-1 first:border-0" data-test="change">
            <bdi v-if="c.where" class="text-muted">{{ c.where }}:</bdi>
            <span v-if="c.before === null" class="text-act">{{ t('added') }}</span>
            <span v-else-if="c.after === null" class="text-bad">{{ t('removed') }}</span>
            <del v-if="c.before !== null" class="text-muted" :class="{ 'no-underline': c.after !== null }"><bdi>{{ c.before }}</bdi></del>
            <template v-if="c.before !== null && c.after !== null"><span class="rtl:-scale-x-100" aria-hidden="true">→</span></template>
            <ins v-if="c.after !== null" class="font-medium no-underline"><bdi>{{ c.after }}</bdi></ins>
          </li>
        </ul>
      </div>
      <button v-if="proposal.preview.version" ref="confirm" class="btn btn-main" data-test="version-restore" @click="emit('restore', proposal.preview.version)">{{ t('restore') }}</button>
      <button v-else ref="confirm" class="btn btn-main" data-test="preview-apply" @click="accept">{{ t('applyAll') }}</button>
      <button class="btn" data-test="preview-cancel" @click="cancel">{{ t('cancel') }}</button>
    </div>
  </section>
</template>
