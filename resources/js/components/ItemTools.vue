<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api } from '../api.ts';
import { t } from '../i18n.ts';
import { isText, isTick } from '../logic/elements.ts';
import { canMoveRow } from '../logic/grid.ts';
import { FAMILIES } from '../render/fonts.ts';
import { useEditor } from '../stores/editor.ts';
import CropDialog from './CropDialog.vue';

/** What can be done with the chosen item as a whole. Only the tools that fit its kind are shown. */
const store = useEditor();
const element = computed(() => store.target!.element);
const kind = computed(() => (isTick(element.value) ? 'item_tick' as const : `item_${element.value.type}` as const));
const body = computed(() => (isText(element.value) ? element.value.body : null));
const picture = computed(() => element.value.type === 'image');
const size = computed(() => Math.round((body.value?.style.fontSizePt ?? 0) * 10) / 10);
const aligns = [['start', 'alignStart'], ['center', 'alignCenter'], ['end', 'alignEnd']] as const;
const value = (e: Event): string => (e.target as HTMLInputElement | HTMLSelectElement).value;

const cropping = ref(false);
/** Where a table cell stands, for the buttons that change its row or column. */
const place = computed(() => {
  const { element: e, page } = store.target!;
  if (e.type !== 'cell') return null;
  const table = page.elements.find((x) => x.id === e.tableId);
  if (table?.type !== 'table') return null;
  return { table, row: e.rowId, column: e.columnId, at: table.columns.findIndex((c) => c.id === e.columnId) };
});
const empty = computed(() => (body.value && !body.value.lines.some((l) => l.tokens.length) ? element.value.id : null));
const text = ref('');
watch(empty, () => { text.value = ''; });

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
    <form v-if="empty" class="flex flex-col gap-2" @submit.prevent="text.trim() && store.fill(empty, text)">
      <label class="text-muted" for="empty-text">{{ t('emptyCell') }}</label>
      <input id="empty-text" v-model="text" dir="auto" class="rounded-md border border-line bg-white px-3 py-2 text-lg" autocomplete="off" data-test="empty-text" @keydown.stop>
      <button class="btn btn-main justify-center" :disabled="!text.trim()" data-test="empty-apply">{{ t('apply') }}</button>
    </form>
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
      <button v-if="'asset' in element" class="btn justify-center" type="button" data-test="crop" @click="cropping = true">{{ t('crop') }}</button>
      <template v-if="place">
        <div class="flex flex-wrap items-center gap-1" role="group" :aria-label="t('tableRow')">
          <span class="me-auto">{{ t('tableRow') }}</span>
          <button class="btn btn-small" type="button" data-test="row-add" @click="store.addRow(place.table.id, place.row)">{{ t('insertAfter') }}</button>
          <button class="btn btn-small" type="button" :disabled="!canMoveRow(place.table, place.row, -1)" :aria-label="t('moveUp')" :title="t('moveUp')" data-test="row-up" @click="store.moveRow(place.row, -1)">↑</button>
          <button class="btn btn-small" type="button" :disabled="!canMoveRow(place.table, place.row, 1)" :aria-label="t('moveDown')" :title="t('moveDown')" data-test="row-down" @click="store.moveRow(place.row, 1)">↓</button>
          <button class="btn btn-small text-bad" type="button" data-test="row-delete" @click="store.deleteRow(place.row)">{{ t('itemDelete') }}</button>
        </div>
        <div class="flex flex-wrap items-center gap-1" role="group" :aria-label="t('tableColumn')">
          <span class="me-auto">{{ t('tableColumn') }}</span>
          <button class="btn btn-small" type="button" data-test="column-add" @click="store.addColumn(place.table.id, place.column)">{{ t('insertAfter') }}</button>
          <button class="btn btn-small" type="button" :disabled="place.at === (place.table.direction === 'rtl' ? 0 : place.table.columns.length - 1)" :aria-label="t('moveRight')" :title="t('moveRight')" data-test="column-right" @click="store.moveColumn(place.table.id, place.column, place.table.direction === 'rtl' ? -1 : 1)">→</button>
          <button class="btn btn-small" type="button" :disabled="place.at === (place.table.direction === 'rtl' ? place.table.columns.length - 1 : 0)" :aria-label="t('moveLeft')" :title="t('moveLeft')" data-test="column-left" @click="store.moveColumn(place.table.id, place.column, place.table.direction === 'rtl' ? 1 : -1)">←</button>
          <button class="btn btn-small text-bad" type="button" data-test="column-delete" @click="store.deleteColumn(place.table.id, place.column)">{{ t('itemDelete') }}</button>
        </div>
      </template>
      <div v-if="element.type !== 'cell'" class="flex gap-2">
        <button v-if="element.type !== 'table'" class="btn flex-1 justify-center" type="button" data-test="duplicate" @click="store.duplicate()">{{ t('itemCopy') }}</button>
        <button class="btn flex-1 justify-center text-bad" type="button" data-test="delete" @click="store.remove()">{{ t('itemDelete') }}</button>
      </div>
    </fieldset>
    <p v-if="element.type !== 'cell' && !element.locked" class="text-muted">{{ t('itemMoveHint') }}</p>
    <CropDialog v-if="cropping && 'asset' in element" :element="element" :src="api.asset(store.id)(element.asset)" @close="cropping = false" @crop="store.crop" />
  </section>
</template>
