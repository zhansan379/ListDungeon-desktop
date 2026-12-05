<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue';
import { useRovingFocus } from '@/composables/useRovingFocus';

const props = defineProps<{
  modelValue: number;
  values: number[];
  label: string;
}>();

const emit = defineEmits<{ 'update:modelValue': [value: number] }>();

const ITEM_HEIGHT = 28;
const uid = useId();
const listRef = ref<HTMLElement | null>(null);

const selectedIndex = computed(() =>
  Math.max(0, props.values.indexOf(props.modelValue)),
);

const { focusIndex, onKeydown, tabIndexFor } = useRovingFocus({
  count: () => props.values.length,
  selector: (index) => `[data-time-cell="${uid}-${index}"]`,
  deltas: { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5 },
  homeEnd: true,
  onActivate: (index) => select(index),
});

function select(index: number): void {
  const value = props.values[index];
  if (value !== undefined) emit('update:modelValue', value);
}

function centerSelected(): void {
  const element = listRef.value;
  if (!element) return;
  element.scrollTop = selectedIndex.value * ITEM_HEIGHT;
}

onMounted(() => {
  focusIndex.value = selectedIndex.value;
  void nextTick(centerSelected);
});

watch(
  () => props.modelValue,
  () => {
    focusIndex.value = selectedIndex.value;
    void nextTick(centerSelected);
  },
);
</script>

<template>
  <div class="time-col">
    <span class="time-label">{{ label }}</span>
    <div ref="listRef" class="time-list" role="listbox" :aria-label="label">
      <button
        v-for="(value, index) in values"
        :key="value"
        type="button"
        class="time-cell"
        :class="{ 'is-active': value === modelValue }"
        role="option"
        :aria-selected="value === modelValue"
        :tabindex="tabIndexFor(index)"
        :data-time-cell="`${uid}-${index}`"
        @click="select(index)"
        @keydown="onKeydown($event, index)"
      >
        {{ String(value).padStart(2, '0') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.time-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 44px;
}

.time-label {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  text-align: center;
}

.time-list {
  height: 196px;
  padding-block: var(--ld-space-80);
  overflow-y: auto;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  scrollbar-width: none;
}

.time-list::-webkit-scrollbar {
  display: none;
}

.time-cell {
  display: block;
  width: 100%;
  height: 28px;
  padding: 0;
  background: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-caption);
  font-variant-numeric: tabular-nums;
  color: var(--ld-text-soft);
  cursor: pointer;
}

.time-cell:hover {
  color: var(--ld-ink);
}

.time-cell.is-active {
  background-color: var(--ld-accent);
  color: var(--ld-on-accent);
  font-weight: 700;
}
</style>
