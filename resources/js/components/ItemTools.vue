<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../i18n.ts';
import { isText, isTick } from '../logic/elements.ts';
import { FAMILIES } from '../render/fonts.ts';
import { useEditor } from '../stores/editor.ts';

/** What can be done with the chosen item as a whole. Only the tools that fit its kind are shown. */
const store = useEditor();
const element = computed(() => store.target!.element);
const kind = computed(() => (isTick(element.value) ? 'item_tick' as const : `item_${element.value.type}` as const));
const body = computed(() => (isText(element.value) ? element.value.body : null));
const picture = computed(() => element.value.type === 'image');
const size = computed(() => Math.round((body.value?.style.fontSizePt ?? 0) * 10) / 10);
const aligns = [['start', 'alignStart'], ['center', 'alignCenter'], ['end', 'alignEnd']] as const;
const value = (e: Event): string => (e.target as HTMLInputElement | HTMLSelectElement).value;

function setSize(e: Event): void {
  const v = Number(value(e));
  if (v >= 4 && v <= 144) store.restyle({ fontSizePt: v });
  else (e.target as HTMLInputElement).value = String(size.value);
}
function replace(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void store.replacePicture(file);
}
</script>

<template>
  <section class="flex flex-col gap-3 border-t border-line pt-4 text-sm" :aria-label="t('item')" data-test="item-tools" :data-kind="element.type">
    <div class="flex items-center gap-2">
      <h2 class="me-auto font-bold">{{ t(kind) }}</h2>
      <button v-if="element.type === 'cell'" class="btn btn-small" data-test="whole-table" @click="store.pick(element.tableId)">{{ t('itemWhole') }}</button>
      <button v-else class="btn btn-small" :aria-pressed="element.locked" data-test="lock" @click="store.lock(!element.locked)">{{ t(element.locked ? 'itemUnlock' : 'itemLock') }}</button>
    </div>
    <fieldset class="flex flex-col gap-3" :disabled="element.locked">
      <template v-if="body">
        <label class="flex items-center justify-between gap-2">{{ t('itemFont') }}
          <select class="min-w-0 rounded-md border border-line bg-white px-2 py-1" :value="body.style.fontFamily" data-test="font" @change="store.restyle({ fontFamily: value($event) })">
            <option v-for="(_, name) in FAMILIES" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <div class="flex items-center gap-2">
          <label class="me-auto flex items-center gap-2">{{ t('itemSize') }}<input type="number" min="4" max="144" step="0.5" class="w-20 rounded-md border border-line bg-white px-2 py-1" :value="size" data-test="size" @change="setSize" @keydown.stop></label>
          <button class="btn btn-small" type="button" :aria-pressed="body.style.fontWeight >= 600" :class="body.style.fontWeight >= 600 && 'border-act bg-act-soft'" data-test="bold" @click="store.restyle({ fontWeight: body.style.fontWeight >= 600 ? 400 : 700 })">{{ t('itemBold') }}</button>
          <input type="color" class="h-7 w-9 rounded border border-line" :value="body.style.color.slice(0, 7)" :aria-label="t('itemColor')" data-test="color" @change="store.restyle({ color: value($event) })">
        </div>
        <div class="flex gap-1" role="group" :aria-label="t('itemAlign')">
          <button v-for="[to, label] in aligns" :key="to" class="btn btn-small flex-1 justify-center" type="button" :aria-pressed="body.align === to" :class="body.align === to && 'border-act bg-act-soft'" @click="store.restyle({ align: to })">{{ t(label) }}</button>
        </div>
      </template>
      <label v-if="isTick(element)" class="flex items-center gap-2"><input type="checkbox" class="accent-act" :checked="element.checked" data-test="tick" @change="store.toggleTick()">{{ t('itemTicked') }}</label>
      <label v-if="picture" class="btn cursor-pointer justify-center focus-within:border-act">{{ t('itemReplace') }}<input type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif" class="sr-only" data-test="replace" :disabled="element.locked" @change="replace"></label>
      <div v-if="element.type !== 'cell'" class="flex gap-2">
        <button v-if="element.type !== 'table'" class="btn flex-1 justify-center" type="button" data-test="duplicate" @click="store.duplicate()">{{ t('itemCopy') }}</button>
        <button class="btn flex-1 justify-center text-bad" type="button" data-test="delete" @click="store.remove()">{{ t('itemDelete') }}</button>
      </div>
    </fieldset>
    <p v-if="element.type !== 'cell' && !element.locked" class="text-muted">{{ t('itemMoveHint') }}</p>
  </section>
</template>
