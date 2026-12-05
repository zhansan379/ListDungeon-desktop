<script setup lang="ts">
import { computed } from 'vue';
import MiniCalendar from '@/components/quest/MiniCalendar.vue';
import { dueQuickOptions, type DueQuickKey } from '@/ui/taskPickerOptions';
import { weekdayOf } from '@/domain/repeat';
import { localDate, localDateToEpoch, shiftLocalDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import { useI18n } from '@/i18n';

const props = defineProps<{ dueDate: string; label?: string }>();
const emit = defineEmits<{ change: [date: string | null] }>();

const { t } = useI18n();
const zone = getTimeZone();
const today = computed(() => localDate(Date.now(), zone));
const quickOptions = computed(() => dueQuickOptions());
const resolvedLabel = computed(() => props.label || t('quest.editor.dueDate'));

function nextMonday(): string {
  const dow = weekdayOf(localDateToEpoch(today.value, 0, 0), zone);
  const add = (8 - dow) % 7 || 7;
  return shiftLocalDate(today.value, add);
}

function quickDate(key: DueQuickKey): string {
  if (key === 'today') return today.value;
  if (key === 'tomorrow') return shiftLocalDate(today.value, 1);
  return nextMonday();
}

const activeQuick = computed(() => {
  const target = quickOptions.value.find(
    (option) => quickDate(option.key) === props.dueDate,
  );
  return target?.key ?? '';
});

function apply(date: string | null): void {
  emit('change', date);
}
</script>

<template>
  <div class="picker-panel">
    <div class="picker-quick">
      <button
        v-for="option in quickOptions"
        :key="option.key"
        type="button"
        class="quick-chip"
        :class="{ 'is-active': activeQuick === option.key }"
        @click="apply(quickDate(option.key))"
      >
        {{ option.label }}
        <span v-if="option.meta" class="quick-meta">{{ option.meta }}</span>
      </button>
    </div>

    <MiniCalendar :value="dueDate" :today="today" @pick="apply" />

    <button
      v-if="dueDate"
      type="button"
      class="picker-item is-muted"
      @click="apply(null)"
    >
      {{ t('quest.editor.clearDate', { label: resolvedLabel }) }}
    </button>
  </div>
</template>

<style scoped>
.picker-panel {
  display: flex;
  flex-direction: column;
}

.picker-quick {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 4px 4px 6px;
  border-bottom: 1px solid var(--ld-line);
}

.quick-chip.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.quick-meta {
  margin-left: 3px;
  opacity: 0.7;
}

.picker-item {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-10);
  padding: var(--ld-space-8) var(--ld-space-10);
  background: transparent;
  border: 0;
  border-top: 1px solid var(--ld-line);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
  text-align: left;
  cursor: pointer;
}

.picker-item:hover {
  background-color: var(--ld-bg-alt);
}

.picker-item.is-muted {
  color: var(--ld-muted);
}
</style>
