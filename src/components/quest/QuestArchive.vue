<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import QuestTaskRow from '@/components/QuestTaskRow.vue';
import type { TaskListItem } from '@/data/services/taskService';
import { localDate, shiftLocalDate } from '@/domain/time';
import {
  MONTH_WEEKDAYS,
  buildMonthGrid,
  monthOf,
  shiftMonth,
  type MonthCell,
} from '@/domain/monthGrid';
import { getTimeZone } from '@/platform/device';

const props = withDefaults(
  defineProps<{
    tasks: TaskListItem[];
    selectedId: string;
    mode: 'list' | 'calendar';
    /** 日历按哪个日期落格：已完成按完成日，待办/未来按截止日。 */
    dateMode?: 'completed' | 'due';
    showQuadrant?: boolean;
    busy?: boolean;
    filtered?: boolean;
  }>(),
  {
    dateMode: 'completed',
    showQuadrant: false,
    busy: false,
    filtered: false,
  },
);

const emit = defineEmits<{
  select: [task: TaskListItem];
  toggle: [task: TaskListItem];
  menu: [task: TaskListItem, event: MouseEvent];
  stepToggle: [stepId: string];
}>();

const zone = getTimeZone();
const today = localDate(Date.now(), zone);

function completedAt(task: TaskListItem): number {
  return task.completed_at ?? task.updated_at;
}

/** 日历落格日期：已完成按完成日，待办/未来按截止日；没有截止日期的任务不进日历。 */
function taskDate(task: TaskListItem): number | null {
  return props.dateMode === 'due' ? task.due_at : completedAt(task);
}

function dateOf(timestamp: number): string {
  return localDate(timestamp, zone);
}

function dateLabel(date: string): string {
  if (date === today) return '今天';
  if (date === shiftLocalDate(today, -1)) return '昨天';
  const [year, month, day] = date.split('-');
  const label = `${Number(month)}月${Number(day)}日`;
  return year === today.slice(0, 4) ? label : `${year}年${label}`;
}

const sortedTasks = computed(() =>
  [...props.tasks].sort((a, b) => (taskDate(b) ?? 0) - (taskDate(a) ?? 0)),
);

const tasksByDate = computed(() => {
  const map = new Map<string, TaskListItem[]>();
  for (const task of sortedTasks.value) {
    const timestamp = taskDate(task);
    if (timestamp === null) continue;
    const date = dateOf(timestamp);
    const list = map.get(date);
    if (list) list.push(task);
    else map.set(date, [task]);
  }
  return map;
});

interface ArchiveGroup {
  date: string;
  label: string;
  tasks: TaskListItem[];
}

const groups = computed<ArchiveGroup[]>(() =>
  [...tasksByDate.value.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, tasks]) => ({ date, label: dateLabel(date), tasks })),
);

const closedDates = ref<string[]>([]);
let collapseInitialized = false;

watch(
  groups,
  (next) => {
    if (!collapseInitialized && next.length > 0) {
      const cutoff = shiftLocalDate(today, -6);
      closedDates.value = next
        .filter((group) => group.date < cutoff)
        .map((group) => group.date);
      collapseInitialized = true;
      return;
    }
    const dates = new Set(next.map((group) => group.date));
    closedDates.value = closedDates.value.filter((date) => dates.has(date));
  },
  { immediate: true },
);

function isOpen(date: string): boolean {
  return !closedDates.value.includes(date);
}

function toggleDate(date: string): void {
  closedDates.value = isOpen(date)
    ? [...closedDates.value, date]
    : closedDates.value.filter((item) => item !== date);
}

interface CalendarDay extends MonthCell {
  tasks: TaskListItem[];
}

const visibleMonth = ref('');
const selectedDate = ref('');

const monthBounds = computed(() => {
  let min = '';
  let max = '';
  for (const date of tasksByDate.value.keys()) {
    const month = monthOf(date);
    if (!min || month < min) min = month;
    if (!max || month > max) max = month;
  }
  return { min, max };
});

function monthsWithTasks(): string[] {
  return [
    ...new Set([...tasksByDate.value.keys()].map((date) => monthOf(date))),
  ].sort();
}

/** 已完成从最近月份开始；待办/未来从当前月或之后最近的有任务月份开始。 */
function initialMonth(): string {
  const months = monthsWithTasks();
  if (months.length === 0) return '';
  if (props.dateMode === 'completed') return months[months.length - 1] ?? '';
  const current = today.slice(0, 7);
  return (
    months.find((month) => month >= current) ?? months[months.length - 1] ?? ''
  );
}

const monthGrid = computed(() =>
  buildMonthGrid(
    visibleMonth.value || monthBounds.value.max || today.slice(0, 7),
  ),
);

const calendarWeeks = computed<CalendarDay[][]>(() =>
  monthGrid.value.weeks.map((week) =>
    week.map((cell) => ({
      ...cell,
      tasks: tasksByDate.value.get(cell.date) ?? [],
    })),
  ),
);

const canPrevMonth = computed(
  () =>
    Boolean(monthBounds.value.min) &&
    visibleMonth.value > monthBounds.value.min,
);

const canNextMonth = computed(
  () =>
    Boolean(monthBounds.value.max) &&
    visibleMonth.value < monthBounds.value.max,
);

function latestDateInMonth(month: string): string {
  let latest = '';
  for (const [date, tasks] of tasksByDate.value) {
    if (tasks.length > 0 && monthOf(date) === month && date > latest) {
      latest = date;
    }
  }
  return latest;
}

function defaultDateForMonth(month: string): string {
  if (monthOf(today) === month && tasksByDate.value.has(today)) return today;
  return latestDateInMonth(month);
}

function moveMonth(delta: number): void {
  const next = shiftMonth(visibleMonth.value, delta);
  if (next < monthBounds.value.min || next > monthBounds.value.max) return;
  visibleMonth.value = next;
  selectedDate.value = defaultDateForMonth(next);
}

function selectDay(cell: CalendarDay): void {
  if (cell.tasks.length === 0) return;
  const month = monthOf(cell.date);
  if (month !== visibleMonth.value) {
    if (month < monthBounds.value.min || month > monthBounds.value.max) return;
    visibleMonth.value = month;
  }
  selectedDate.value = cell.date;
}

watch(
  tasksByDate,
  () => {
    const months = monthsWithTasks();
    if (months.length === 0) {
      visibleMonth.value = '';
      selectedDate.value = '';
      return;
    }
    if (
      !visibleMonth.value ||
      !months.includes(visibleMonth.value) ||
      visibleMonth.value < monthBounds.value.min ||
      visibleMonth.value > monthBounds.value.max
    ) {
      visibleMonth.value = initialMonth();
    }
    if (!selectedDate.value || !tasksByDate.value.has(selectedDate.value)) {
      selectedDate.value = defaultDateForMonth(visibleMonth.value);
    }
  },
  { immediate: true },
);

const selectedTasks = computed(
  () => tasksByDate.value.get(selectedDate.value) ?? [],
);

const emptyTitle = computed(() => {
  if (props.dateMode === 'due') {
    return props.filtered ? '没有符合条件的带日期任务' : '没有带日期的任务';
  }
  return props.filtered ? '没有符合条件的完成记录' : '还没有完成记录';
});

const emptyHint = computed(() =>
  props.dateMode === 'due'
    ? '给任务添加截止日期后，会出现在这里。'
    : '完成一条冒险任务后，会在这里按日期归档。',
);

function onRowMenu(task: TaskListItem, event: MouseEvent): void {
  emit('menu', task, event);
}
</script>

<template>
  <div class="quest-archive">
    <div v-if="tasksByDate.size === 0" class="archive-empty">
      <div class="archive-empty-title">{{ emptyTitle }}</div>
      <div v-if="!props.filtered">{{ emptyHint }}</div>
    </div>

    <template v-else-if="props.mode === 'calendar'">
      <div class="archive-calendar">
        <div class="cal-month">
          <button
            type="button"
            class="cal-nav"
            :class="{ 'is-disabled': !canPrevMonth }"
            aria-label="上个月"
            :disabled="!canPrevMonth"
            @click="moveMonth(-1)"
          >
            <PixelIcon name="arrow-left" :size="16" aria-hidden="true" />
          </button>
          <span class="cal-month-label">{{ monthGrid.label }}</span>
          <button
            type="button"
            class="cal-nav"
            :class="{ 'is-disabled': !canNextMonth }"
            aria-label="下个月"
            :disabled="!canNextMonth"
            @click="moveMonth(1)"
          >
            <PixelIcon name="arrow-right" :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="cal-weekdays">
          <span v-for="weekday in MONTH_WEEKDAYS" :key="weekday">{{
            weekday
          }}</span>
        </div>

        <div
          v-for="(week, index) in calendarWeeks"
          :key="index"
          class="cal-week"
        >
          <div
            v-for="cell in week"
            :key="cell.date"
            class="cal-cell"
            :class="{
              'is-outside': !cell.inMonth,
              'is-today': cell.date === today,
              'is-selected': cell.date === selectedDate,
              'has-tasks': cell.tasks.length > 0,
            }"
            :role="cell.tasks.length > 0 ? 'button' : undefined"
            :tabindex="cell.tasks.length > 0 ? 0 : undefined"
            :aria-label="
              cell.tasks.length > 0
                ? props.dateMode === 'due'
                  ? `${cell.date} 有 ${cell.tasks.length} 个任务`
                  : `${cell.date} 完成 ${cell.tasks.length} 项`
                : undefined
            "
            @click="selectDay(cell)"
            @keydown.enter.prevent="selectDay(cell)"
          >
            <span class="cal-day-num">{{ cell.day }}</span>
            <template v-if="cell.tasks.length > 0">
              <span class="cal-pill">
                <span class="cal-pill-text">{{ cell.tasks[0].title }}</span>
                <span v-if="cell.tasks.length > 1" class="cal-pill-more"
                  >+{{ cell.tasks.length - 1 }}</span
                >
              </span>
            </template>
          </div>
        </div>
      </div>

      <div v-if="selectedTasks.length > 0" class="archive-selected">
        <div class="archive-group-head">
          <span class="archive-date">{{ dateLabel(selectedDate) }}</span>
          <span class="archive-count">{{ selectedTasks.length }}</span>
        </div>
        <QuestTaskRow
          v-for="task in selectedTasks"
          :key="task.id"
          :task="task"
          :selected="task.id === selectedId"
          :busy="busy"
          :show-quadrant="showQuadrant"
          @select="emit('select', $event)"
          @toggle="emit('toggle', $event)"
          @menu="onRowMenu"
          @step-toggle="emit('stepToggle', $event)"
        />
      </div>
    </template>

    <template v-else>
      <div v-for="group in groups" :key="group.date" class="archive-group">
        <button
          type="button"
          class="archive-group-head"
          :aria-expanded="isOpen(group.date)"
          @click="toggleDate(group.date)"
        >
          <span class="archive-date">{{ group.label }}</span>
          <span class="archive-count">{{ group.tasks.length }}</span>
          <PixelIcon
            class="archive-caret"
            :name="isOpen(group.date) ? 'chevron-down' : 'chevron-right'"
            :size="14"
            tone="muted"
            aria-hidden="true"
          />
        </button>

        <template v-if="isOpen(group.date)">
          <QuestTaskRow
            v-for="task in group.tasks"
            :key="task.id"
            :task="task"
            :selected="task.id === selectedId"
            :busy="busy"
            :show-quadrant="showQuadrant"
            @select="emit('select', $event)"
            @toggle="emit('toggle', $event)"
            @menu="onRowMenu"
            @step-toggle="emit('stepToggle', $event)"
          />
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.quest-archive {
  padding-bottom: 8px;
}

.archive-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 48px 16px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  text-align: center;
}

.archive-empty-title {
  font-size: var(--ld-fs-body);
  color: var(--ld-text-soft);
}

.archive-calendar {
  margin-top: 4px;
  padding: 10px 10px 6px;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
}

.cal-month {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px 6px;
}

.cal-nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: transparent;
  border: 0;
  color: var(--ld-accent);
  cursor: pointer;
}

.cal-nav.is-disabled {
  color: var(--ld-faint);
  cursor: default;
}

.cal-month-label {
  font-size: var(--ld-fs-body);
  font-weight: 600;
  letter-spacing: 0.5px;
  color: var(--ld-accent);
}

.cal-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  padding: 2px 0 4px;
}

.cal-weekdays span {
  font-size: var(--ld-fs-note);
  color: var(--ld-accent);
  text-align: center;
}

.cal-week {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  border-top: 1px solid var(--ld-line);
}

.cal-cell {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 56px;
  padding: 4px 3px 3px;
  border-right: 1px solid var(--ld-line);
}

.cal-cell:last-child {
  border-right: none;
}

.cal-cell.has-tasks {
  cursor: pointer;
}

.cal-cell.has-tasks:hover {
  background-color: var(--ld-bg-alt);
}

.cal-day-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  font-size: var(--ld-fs-caption);
  font-variant-numeric: tabular-nums;
  color: var(--ld-ink);
  border-radius: 50%;
}

.cal-cell.is-outside .cal-day-num {
  color: var(--ld-faint);
}

.cal-cell.is-today .cal-day-num {
  font-weight: 700;
  color: var(--ld-accent);
}

.cal-cell.is-selected .cal-day-num {
  font-weight: 700;
  color: var(--ld-on-accent);
  background-color: var(--ld-accent);
}

.cal-pill {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-top: 2px;
  padding: 1px 3px;
  overflow: hidden;
  background-color: var(--ld-bg-alt);
  border-left: 2px solid var(--ld-accent);
  border-radius: 2px;
}

.cal-pill-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  line-height: 1.3;
  color: var(--ld-text-soft);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cal-pill-more {
  flex-shrink: 0;
  font-size: var(--ld-fs-micro);
  line-height: 1.3;
  color: var(--ld-muted);
  font-variant-numeric: tabular-nums;
}

.archive-selected {
  margin-top: 14px;
}

.archive-group {
  margin-bottom: 12px;
}

.archive-group-head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 2px;
  background: transparent;
  border: 0;
  border-bottom: 1px dashed var(--ld-line);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.archive-group-head:hover .archive-date {
  color: var(--ld-accent-deep);
}

.archive-date {
  flex: 1;
  font-size: var(--ld-fs-caption);
  font-weight: 600;
  color: var(--ld-ink);
}

.archive-count {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  font-variant-numeric: tabular-nums;
}

.archive-caret {
  flex-shrink: 0;
}
</style>
