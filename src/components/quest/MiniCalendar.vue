<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import {
  buildMonthGrid,
  monthLabel,
  monthOf,
  monthWeekdays,
  shiftMonth,
  type MonthCell,
} from '@/domain/monthGrid';
import { localDate } from '@/domain/time';
import { getTimeZone } from '@/platform/device';
import { useRovingFocus } from '@/composables/useRovingFocus';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useI18n } from '@/i18n';

const props = withDefaults(
  defineProps<{
    mode?: 'single' | 'range';
    /** 单选值，YYYY-MM-DD */
    value?: string;
    /** 日期范围，YYYY-MM-DD */
    rangeStart?: string;
    rangeEnd?: string;
    /** 便于测试固定「今天」 */
    today?: string;
  }>(),
  { mode: 'single', value: '', rangeStart: '', rangeEnd: '' },
);

const emit = defineEmits<{
  pick: [date: string];
  'pick-range': [start: string, end: string];
}>();

const { t } = useI18n();
const uid = useId();
const weekdays = computed(() => monthWeekdays());
const today = computed(
  () => props.today || localDate(Date.now(), getTimeZone()),
);
const initialDate = computed(
  () => props.value || props.rangeStart || props.rangeEnd || today.value,
);
const viewMonth = ref(monthOf(initialDate.value));
const grid = computed(() => buildMonthGrid(viewMonth.value));
const cells = computed(() => grid.value.weeks.flat());

/** 范围选择第一次点击落下的起点，第二次点击收尾。 */
const anchor = ref('');

const selectedStart = computed(() =>
  props.mode === 'range' ? anchor.value || props.rangeStart : props.value,
);
const selectedEnd = computed(() =>
  props.mode === 'range' ? (anchor.value ? '' : props.rangeEnd) : '',
);

function isInRange(date: string): boolean {
  if (props.mode !== 'range' || !props.rangeStart || !props.rangeEnd) {
    return false;
  }
  return date > props.rangeStart && date < props.rangeEnd;
}

function stateOf(date: string): {
  selected: boolean;
  inRange: boolean;
  today: boolean;
  outside: boolean;
} {
  return {
    selected: date === selectedStart.value || date === selectedEnd.value,
    inRange: isInRange(date),
    today: date === today.value,
    outside: monthOf(date) !== viewMonth.value,
  };
}

function pick(cell: MonthCell): void {
  const date = cell.date;
  viewMonth.value = monthOf(date);
  if (props.mode !== 'range') {
    emit('pick', date);
    return;
  }
  if (!anchor.value) {
    anchor.value = date;
    emit('pick-range', date, date);
    return;
  }
  const start = anchor.value < date ? anchor.value : date;
  const end = anchor.value < date ? date : anchor.value;
  anchor.value = '';
  emit('pick-range', start, end);
}

function moveMonth(delta: number): void {
  viewMonth.value = shiftMonth(viewMonth.value, delta);
}

watch(initialDate, (date) => {
  if (!date) return;
  if (monthOf(date) !== viewMonth.value) viewMonth.value = monthOf(date);
});

const focusKey = computed(() =>
  cells.value.findIndex((cell) => cell.date === initialDate.value),
);
const resolvedFocus = computed(() =>
  focusKey.value >= 0 ? focusKey.value : 0,
);

const { focusIndex, onKeydown, tabIndexFor } = useRovingFocus({
  count: () => cells.value.length,
  selector: (index) => `[data-cal-cell="${uid}-${index}"]`,
  deltas: { ArrowUp: -7, ArrowDown: 7, ArrowLeft: -1, ArrowRight: 1 },
  homeEnd: true,
  onActivate: (index) => {
    const cell = cells.value[index];
    if (cell) pick(cell);
  },
});

watch(
  [grid, resolvedFocus],
  () => {
    if (focusIndex.value < 0) focusIndex.value = resolvedFocus.value;
  },
  { immediate: true },
);
</script>

<template>
  <div class="mini-cal">
    <div class="mini-cal-head">
      <button
        type="button"
        class="mini-cal-nav"
        :aria-label="t('quest.history.prevMonth')"
        @click="moveMonth(-1)"
      >
        <PixelIcon
          name="arrow-right"
          :size="14"
          tone="muted"
          class="mini-cal-back"
          aria-hidden="true"
        />
      </button>
      <span class="mini-cal-title">{{ monthLabel(grid.month) }}</span>
      <button
        type="button"
        class="mini-cal-nav"
        :aria-label="t('quest.history.nextMonth')"
        @click="moveMonth(1)"
      >
        <PixelIcon
          name="arrow-right"
          :size="14"
          tone="muted"
          aria-hidden="true"
        />
      </button>
    </div>

    <div class="mini-cal-weekdays" aria-hidden="true">
      <span v-for="label in weekdays" :key="label">{{ label }}</span>
    </div>

    <div class="mini-cal-grid" role="grid" :aria-label="grid.label">
      <button
        v-for="(cell, index) in cells"
        :key="cell.date"
        type="button"
        class="mini-cal-cell"
        :class="{
          'is-selected': stateOf(cell.date).selected,
          'is-in-range': stateOf(cell.date).inRange,
          'is-today': stateOf(cell.date).today,
          'is-outside': stateOf(cell.date).outside,
        }"
        role="gridcell"
        :aria-label="cell.date"
        :aria-selected="stateOf(cell.date).selected || undefined"
        :tabindex="tabIndexFor(index)"
        :data-cal-cell="`${uid}-${index}`"
        @click="pick(cell)"
        @keydown="onKeydown($event, index)"
      >
        {{ cell.day }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.mini-cal {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 2px 2px;
}

.mini-cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-8);
}

.mini-cal-title {
  font-size: var(--ld-fs-caption);
  font-weight: 600;
  color: var(--ld-ink);
}

.mini-cal-nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.mini-cal-nav:hover {
  border-color: var(--ld-line);
  background-color: var(--ld-bg-alt);
}

.mini-cal-back {
  transform: rotate(180deg);
}

.mini-cal-weekdays,
.mini-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}

.mini-cal-weekdays span {
  padding-bottom: 2px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  text-align: center;
}

.mini-cal-cell {
  min-width: 0;
  height: 28px;
  padding: 0;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-ink);
  cursor: pointer;
}

.mini-cal-cell:hover {
  border-color: var(--ld-accent);
}

.mini-cal-cell.is-outside {
  color: var(--ld-faint);
}

.mini-cal-cell.is-today {
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.mini-cal-cell.is-in-range {
  background-color: var(--ld-accent-soft);
}

.mini-cal-cell.is-selected {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
  font-weight: 700;
}
</style>
