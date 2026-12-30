<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../i18n.ts';
import type { Page } from '../render/types.ts';
import { useEditor } from '../stores/editor.ts';

const props = defineProps<{ page: Page; number: number }>();
const emit = defineEmits<{ area: [box: [number, number, number, number] | null] }>();
const store = useEditor();

/** Measured notes are codes with numbers; anything else is a sentence written by Claude. */
const items = computed(() => (props.page.selfCheck?.remaining ?? []).map((r) => {
  const [kind, ...rest] = r.text.split(' ');
  const n = rest.map(Number);
  const measured = n.length > 0 && n.every(Number.isFinite);
  const element = props.page.elements.find((e) => e.id === r.elementId);
  const tokens = element?.type === 'text' || element?.type === 'cell' ? element.body.lines.flatMap((l) => l.tokens) : [];
  if ((kind === 'missing' || kind === 'extra') && measured && n.length === 4) return { label: t(kind === 'missing' ? 'checkMissing' : 'checkExtra'), area: n as [number, number, number, number], token: null, name: '' };
  const area = element ? [element.box.x, element.box.y, element.box.w, element.box.h] as [number, number, number, number] : null;
  return { label: kind === 'position' && measured ? `${t('checkPosition')} \u2066${rest[0]} mm\u2069` : r.text, area, token: tokens[0]?.id ?? null, name: tokens.map((k) => k.text).join(' ') };
}));
</script>

<template>
  <section class="border-t border-line pt-4 text-sm" data-test="check">
    <h2 class="mb-1 font-bold">{{ t('checkTitle') }} <span v-if="store.pageCount > 1" class="font-normal text-muted">{{ t('page') }} {{ number }}</span></h2>
    <p v-if="!page.selfCheck" class="text-muted">{{ t('checkNone') }}</p>
    <p v-else-if="!items.length" class="text-muted">{{ t('checkClean') }}</p>
    <ul v-else class="flex flex-col gap-1">
      <li v-for="(i, k) in items" :key="k">
        <button class="w-full rounded-md px-2 py-1.5 text-start hover:bg-act-soft" @mouseenter="emit('area', i.area)" @mouseleave="emit('area', null)" @focus="emit('area', i.area)" @blur="emit('area', null)" @click="i.token && (store.selected = i.token)">
          <bdi>{{ i.label }}</bdi><bdi v-if="i.name" class="block truncate text-muted">{{ i.name }}</bdi>
        </button>
      </li>
    </ul>
  </section>
</template>
