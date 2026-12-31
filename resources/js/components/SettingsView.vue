<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, ApiError, type Settings } from '../api.ts';
import { errorText, t } from '../i18n.ts';
import LocaleSwitch from './LocaleSwitch.vue';

const emit = defineEmits<{ leave: [] }>();
const s = ref<Settings | null>(null);
const error = ref<string | null>(null);
const dollars = (micro: number): string => `$${(micro / 1e6).toFixed(2)}`;
onMounted(async () => { try { s.value = await api.settings(); } catch (e) { error.value = e instanceof ApiError ? e.message : 'unexpected'; } });
</script>

<template>
  <main class="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-10">
    <header class="flex items-center gap-4"><h1 class="me-auto text-2xl font-bold">{{ t('settings') }}</h1><LocaleSwitch /><button class="btn" @click="emit('leave')">{{ t('back') }}</button></header>
    <p v-if="error" role="alert" class="rounded-md bg-bad-soft px-4 py-3 text-bad">{{ errorText(error) }}</p>
    <template v-if="s">
      <section>
        <h2 class="mb-2 text-lg font-bold">{{ t('privacy') }}</h2>
        <ul class="list-disc space-y-1.5 ps-5" data-test="privacy">
          <li>{{ t('privacyLocal') }} <bdi class="break-all text-muted">{{ s.folder }}</bdi></li>
          <li>{{ t(s.analyzer === 'claude' ? 'privacyClaude' : 'privacyOcr') }}</li>
          <li v-if="s.analyzer === 'claude'">{{ t('privacyText') }}</li>
          <li>{{ t('privacyLog') }}</li>
        </ul>
      </section>
      <section>
        <h2 class="mb-2 text-lg font-bold">{{ t('reading') }}</h2>
        <dl class="grid grid-cols-[max-content_1fr] gap-x-8 gap-y-1.5">
          <dt class="text-muted">{{ t('readingBy') }}</dt><dd data-test="analyzer">{{ t(s.analyzer === 'claude' ? 'byClaude' : 'byOcr') }}</dd>
          <dt class="text-muted">{{ t('apiKey') }}</dt><dd data-test="key">{{ t(s.has_key ? 'keyThere' : 'keyMissing') }}</dd>
          <template v-if="s.has_key"><dt class="text-muted">{{ t('modelName') }}</dt><dd><bdi>{{ s.model }}</bdi></dd></template>
        </dl>
        <p class="mt-3 text-muted">{{ t('settingsFile') }}</p>
      </section>
      <section>
        <h2 class="mb-2 text-lg font-bold">{{ t('cost') }}</h2>
        <p>{{ t('costTotal') }} <bdi dir="ltr" data-test="cost">{{ dollars(s.cost_micro_usd) }}</bdi></p>
        <p class="mt-1 text-muted">{{ t('costHint') }} <bdi dir="ltr">${{ s.input_price }} / ${{ s.output_price }}</bdi></p>
      </section>
    </template>
  </main>
</template>
