<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  buildActivityCalendar,
  calendarWeekdays,
  type CalendarCell,
} from '@/domain/activityCalendar';
import type { DailyStat } from '@/domain/types';
import { useRovingFocus } from '@/composables/useRovingFocus';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const props = withDefaults(
  defineProps<{
    days: DailyStat[];
    today: string;
    months?: number;
  }>(),
  { months: 3 },
);

const { t } = useI18n();
const { labels } = useUiMode();
const weekdays = computed(() => calendarWeekdays());

const LABEL_W = 16;
const LABEL_GAP = 6;

const calendar = computed(() =>
  buildActivityCalendar(props.days, {
    today: props.today,
    months: props.months,
  }),
);

/** 一年视图格子更小：随栏宽自适应，最宽 10px，避免两栏布局里溢出。 */
const isYearView = computed(() => (props.months ?? 3) >= 12);
const gapSize = computed(() => (isYearView.value ? 2 : 4));

const hostRef = ref<HTMLElement | null>(null);
const hostWidth = ref(0);
let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  const el = hostRef.value;
  if (!el) return;
  hostWidth.value = el.clientWidth;
  resizeObserver = new ResizeObserver((entries) => {
    hostWidth.value = entries[0]?.contentRect.width ?? el.clientWidth;
  });
  resizeObserver.observe(el);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

const cellSize = computed(() => {
  if (!isYearView.value) return 20;
  const count = Math.max(1, calendar.value.weeks.length);
  const available = (hostWidth.value || 620) - LABEL_W - LABEL_GAP;
  const raw = Math.floor((available - (count - 1) * gapSize.value) / count);
  return Math.max(6, Math.min(10, raw));
});

const gridWidth = computed(() => {
  const count = Math.max(1, calendar.value.weeks.length);
  return (
    LABEL_W + LABEL_GAP + count * cellSize.value + (count - 1) * gapSize.value
  );
});

const flatCells = computed(() =>
  calendar.value.weeks.flatMap((week) => week.cells),
);

const selected = ref<CalendarCell | null>(null);

const todayIndex = computed(() =>
  flatCells.value.findIndex((cell) => cell?.localDate === props.today),
);

function cellLabel(cell: CalendarCell): string {
  return labels.value.calendarInfo(
    cell.localDate.slice(5),
    cell.taskCount,
    cell.reviewCount,
    cell.xpGained,
  );
}

const info = computed(() => {
  const cell = selected.value;
  if (cell) {
    return labels.value.calendarInfo(
      cell.localDate.slice(5),
      cell.taskCount,
      cell.reviewCount,
      cell.xpGained,
    );
  }
  return t('domain.activityDaysActive', { count: calendar.value.activeDays });
});

function pick(cell: CalendarCell | null): void {
  if (!cell) return;
  selected.value = selected.value?.localDate === cell.localDate ? null : cell;
}

const { focusIndex, onKeydown } = useRovingFocus({
  count: () => flatCells.value.length,
  selector: (index) => `[data-cal-index="${index}"]`,
  deltas: { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 },
  isValid: (index) => Boolean(flatCells.value[index]),
  onActivate: (index) => pick(flatCells.value[index] ?? null),
});

watch(
  [flatCells, todayIndex],
  () => {
    if (focusIndex.value >= 0 && flatCells.value[focusIndex.value]) return;
    focusIndex.value = todayIndex.value >= 0 ? todayIndex.value : 0;
  },
  { immediate: true },
);
</script>

<template>
  <div class="ld-panel cal-panel">
    <div ref="hostRef" class="cal-host">
      <div
        class="cal"
        role="grid"
        :aria-label="t('domain.activityCalendar')"
        :style="{ width: `${gridWidth}px` }"
      >
        <div
          class="cal-months"
          aria-hidden="true"
          :style="{
            paddingLeft: `${LABEL_W + LABEL_GAP}px`,
            gap: `${gapSize}px`,
          }"
        >
          <div
            v-for="week in calendar.weeks"
            :key="`month-${week.key}`"
            class="cal-month"
            :style="{ width: `${cellSize}px` }"
          >
            <span v-if="week.monthLabel" class="cal-month-text">
              {{ week.monthLabel }}
            </span>
          </div>
        </div>

        <div class="cal-body">
          <div
            class="cal-weekdays"
            aria-hidden="true"
            :style="{ width: `${LABEL_W}px`, gap: `${gapSize}px` }"
          >
            <div
              v-for="(label, index) in weekdays"
              :key="label"
              class="cal-weekday"
              :style="{ height: `${cellSize}px` }"
            >
              <span v-if="index % 2 === 0" class="cal-weekday-text">
                {{ label }}
              </span>
            </div>
          </div>

          <div
            class="cal-weeks"
            role="rowgroup"
            :style="{ marginLeft: `${LABEL_GAP}px`, gap: `${gapSize}px` }"
          >
            <div
              v-for="(week, weekIndex) in calendar.weeks"
              :key="week.key"
              class="cal-week"
              role="row"
              :style="{ gap: `${gapSize}px` }"
            >
              <div
                v-for="(cell, index) in week.cells"
                :key="`${week.key}-${index}`"
                class="cal-cell"
                :class="[
                  cell ? `is-level-${cell.level}` : 'is-blank',
                  {
                    'is-picked':
                      !!cell && selected?.localDate === cell.localDate,
                  },
                ]"
                :role="cell ? 'gridcell' : 'presentation'"
                :tabindex="
                  cell
                    ? weekIndex * 7 + index === focusIndex
                      ? 0
                      : -1
                    : undefined
                "
                :aria-label="cell ? cellLabel(cell) : undefined"
                :title="cell ? cellLabel(cell) : undefined"
                :aria-selected="
                  cell ? selected?.localDate === cell.localDate : undefined
                "
                :data-cal-index="weekIndex * 7 + index"
                :style="{ width: `${cellSize}px`, height: `${cellSize}px` }"
                @click="pick(cell)"
                @keydown="onKeydown($event, weekIndex * 7 + index)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="cal-foot">
      <span class="cal-info">{{ info }}</span>
      <div class="cal-legend">
        <span class="cal-legend-text">{{ t('domain.activityLess') }}</span>
        <div
          v-for="level in 5"
          :key="level"
          class="cal-swatch"
          :class="`is-level-${level - 1}`"
        />
        <span class="cal-legend-text">{{ t('domain.activityMore') }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cal-panel {
  margin-top: var(--ld-space-10);
  padding: var(--ld-space-12) var(--ld-space-14) var(--ld-space-10);
}

.cal-host {
  width: 100%;
}

.cal {
  margin: 0 auto;
}

.cal-months {
  display: flex;
  height: 14px;
}

.cal-month {
  flex: 0 0 auto;
}

.cal-month-text {
  display: block;
  font-size: var(--ld-fs-micro);
  line-height: 14px;
  white-space: nowrap;
  color: var(--ld-muted);
}

.cal-body {
  display: flex;
  align-items: flex-start;
}

.cal-weekdays {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
}

.cal-weekday {
  display: flex;
  align-items: center;
}

.cal-weekday-text {
  font-size: var(--ld-fs-micro);
  line-height: 1;
  color: var(--ld-muted);
}

.cal-weeks {
  display: flex;
  align-items: flex-start;
}

.cal-week {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
}

.cal-cell {
  flex: 0 0 auto;
  border-radius: var(--ld-cal-radius);
  background-color: var(--ld-cal-0);
}

.cal-cell.is-blank {
  background-color: transparent;
}

.cal-cell.is-picked {
  box-shadow: 0 0 0 2px var(--ld-ink);
}

.cal-swatch {
  width: 8px;
  height: 8px;
  border-radius: var(--ld-cal-radius);
  background-color: var(--ld-cal-0);
}

.is-level-1 {
  background-color: var(--ld-cal-1);
}

.is-level-2 {
  background-color: var(--ld-cal-2);
}

.is-level-3 {
  background-color: var(--ld-cal-3);
}

.is-level-4 {
  background-color: var(--ld-cal-4);
}

.cal-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: var(--ld-space-10);
}

.cal-info {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.cal-legend {
  display: flex;
  align-items: center;
}

.cal-legend-text {
  margin: 0 4px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.cal-swatch + .cal-swatch {
  margin-left: 3px;
}
</style>
