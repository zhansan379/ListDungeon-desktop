<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  dayOfMonth,
  encodeRepeatSpec,
  parseRepeatSpec,
  weekdayOf,
  type RepeatMode,
  type RepeatSpec,
} from '@/domain/repeat';
import { localDate, localDateToEpoch } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import {
  MONTH_DAY_OPTIONS,
  repeatModeOptions,
  weekdayOptions,
} from '@/ui/taskPickerOptions';
import { useSegmentedThumb } from '@/composables/useSegmentedThumb';
import { useI18n } from '@/i18n';

const props = defineProps<{
  /** 编码后的重复规则，和 task.repeat_rule 同格式 */
  rule: string;
  /** 当前开始日期（YYYY-MM-DD），决定每周/每月默认落在哪天 */
  startDate: string;
}>();

interface RepeatChange {
  rule: string;
  start: string;
}

const emit = defineEmits<{ change: [payload: RepeatChange] }>();

const { t } = useI18n();
const modeOptions = computed(() => repeatModeOptions());
const dayOptions = computed(() => weekdayOptions());
const mode = ref<RepeatMode>('none');
const days = ref<number[]>([]);
const modeSegRef = ref<HTMLElement | null>(null);
useSegmentedThumb(modeSegRef);

let lastEmitted = '';

function anchorEpoch(): number {
  const zone = getTimeZone();
  if (props.startDate) return localDateToEpoch(props.startDate, 0, 0);
  return localDateToEpoch(localDate(Date.now(), zone), 0, 0);
}

function defaultDays(value: RepeatMode): number[] {
  const anchor = anchorEpoch();
  const zone = getTimeZone();
  if (value === 'weekly') return [weekdayOf(anchor, zone)];
  if (value === 'monthly') return [dayOfMonth(anchor, zone)];
  return [];
}

function modeUnit(value: RepeatMode): 'day' | 'week' | 'month' {
  if (value === 'weekly') return 'week';
  if (value === 'monthly') return 'month';
  return 'day';
}

/** 历史 custom 规则没有 days 时，用锚点日期补一个可编辑的默认值。 */
function toEditableSpec(
  spec: RepeatSpec | null,
  anchor: number,
  zone: string,
): RepeatSpec | null {
  if (!spec || spec.mode !== 'custom') return spec;

  if (spec.unit === 'week') {
    return {
      ...spec,
      mode: 'weekly',
      unit: 'week',
      interval: 1,
      days: spec.days.length ? spec.days : [weekdayOf(anchor, zone)],
    };
  }
  if (spec.unit === 'month' || spec.unit === 'year') {
    return {
      ...spec,
      mode: 'monthly',
      unit: 'month',
      interval: 1,
      days: spec.days.length ? spec.days : [dayOfMonth(anchor, zone)],
    };
  }
  return { ...spec, mode: 'daily', unit: 'day', interval: 1, days: [] };
}

function applyRule(rule: string): void {
  const zone = getTimeZone();
  const anchor = anchorEpoch();
  const parsed = parseRepeatSpec(
    rule === 'custom' ? 'custom:1:day' : rule,
    anchor,
    zone,
  );
  const spec = toEditableSpec(parsed, anchor, zone);

  // 日期范围已从重复选项移除；旧数据进面板时按「不重复」展示，选中新模式后覆盖。
  if (spec && spec.mode !== 'range') {
    mode.value = spec.mode;
    days.value = spec.days;
  } else {
    mode.value = 'none';
    days.value = [];
  }
}

function encodeRule(): string {
  return encodeRepeatSpec({
    mode: mode.value,
    unit: modeUnit(mode.value),
    interval: 1,
    days: days.value,
    start: '',
    end: '',
  });
}

function emitChange(): void {
  const rule = encodeRule();
  lastEmitted = rule;
  emit('change', { rule, start: props.startDate });
}

function selectMode(value: RepeatMode): void {
  if (value !== mode.value) days.value = defaultDays(value);
  mode.value = value;
  emitChange();
}

function toggleDay(day: number): void {
  const has = days.value.includes(day);
  // 至少保留一天；想换日子时先加新的，再取消旧的。
  if (has && days.value.length === 1) return;
  days.value = has
    ? days.value.filter((item) => item !== day)
    : [...days.value, day].sort((a, b) => a - b);
  emitChange();
}

watch(
  () => props.rule,
  (value) => {
    if (value === lastEmitted) return;
    applyRule(value);
  },
);

applyRule(props.rule);
</script>

<template>
  <div class="repeat-panel">
    <div ref="modeSegRef" class="segmented repeat-modes">
      <button
        v-for="option in modeOptions"
        :key="option.key"
        type="button"
        class="segmented-item"
        :class="{ 'is-active': mode === option.key }"
        @click="selectMode(option.key)"
      >
        {{ option.label }}
      </button>
    </div>

    <div v-if="mode === 'weekly'" class="repeat-days">
      <button
        v-for="day in dayOptions"
        :key="day.value"
        type="button"
        class="repeat-day"
        :class="{ 'is-active': days.includes(day.value) }"
        :aria-pressed="days.includes(day.value)"
        :aria-label="day.fullLabel"
        @click="toggleDay(day.value)"
      >
        {{ day.label }}
      </button>
    </div>

    <div v-if="mode === 'monthly'" class="repeat-month">
      <button
        v-for="day in MONTH_DAY_OPTIONS"
        :key="day"
        type="button"
        class="repeat-day"
        :class="{ 'is-active': days.includes(day) }"
        :aria-pressed="days.includes(day)"
        :aria-label="t('quest.repeat.monthDayAria', { day })"
        @click="toggleDay(day)"
      >
        {{ day }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.repeat-panel {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-8);
  padding: var(--ld-space-8) var(--ld-space-8) 4px;
}

.repeat-modes {
  display: flex;
  width: 100%;
}

.repeat-modes .segmented-item {
  flex: 1;
  min-width: 0;
  padding: 0 2px;
  font-size: var(--ld-fs-micro);
  white-space: nowrap;
}

.repeat-days {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 3px;
}

.repeat-month {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 3px;
}

.repeat-day {
  min-width: 0;
  height: 28px;
  padding: 0;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-text-soft);
  cursor: pointer;
}

.repeat-day:hover {
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.repeat-day.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
}
</style>
