<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import QuestTaskRow from '@/components/QuestTaskRow.vue';
import type { TaskListItem } from '@/data/services/taskService';
import {
  DAY_MS,
  localDate,
  localDateToEpochInZone,
  shiftLocalDate,
} from '@/domain/time';
import { isRepeatingRule, occursOn } from '@/domain/repeat';
import { festivalOf } from '@/domain/festivals';
import { parseQuadrant } from '@/domain/quadrant';
import {
  buildMonthGrid,
  monthOf,
  monthWeekdays,
  shiftMonth,
  type MonthCell,
} from '@/domain/monthGrid';
import { getTimeZone } from '@/platform/device';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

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
  'update:selectedDate': [date: string];
}>();

const { t } = useI18n();
const { isAdventure } = useUiMode();
const zone = getTimeZone();
const today = localDate(Date.now(), zone);
const weekdays = computed(() => monthWeekdays());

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
  if (date === today) return t('quest.history.today');
  if (date === shiftLocalDate(today, -1)) return t('quest.history.yesterday');
  const [year, month, day] = date.split('-');
  const label = t('quest.history.monthDay', {
    month: Number(month),
    day: Number(day),
  });
  return year === today.slice(0, 4)
    ? label
    : t('quest.history.yearMonth', { year, label });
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

/** 重复任务：从开始日期往后投影，日历里每个命中日期都显示一次。 */
const recurringTasks = computed(() =>
  props.dateMode === 'due'
    ? props.tasks.filter(
        (task) => task.due_at !== null && isRepeatingRule(task.repeat_rule),
      )
    : [],
);

/**
 * 本期截止日是否命中重复规则：先按开始日推出期次，再平移开始→截止的偏移。
 * 旧数据没有开始日期时，锚点退回截止日。
 */
function isOccurrenceDueOn(task: TaskListItem, date: string): boolean {
  if (task.due_at === null) return false;
  const anchor = task.start_at ?? task.due_at;
  const anchorDay = localDate(anchor, zone);
  const dueDay = localDate(task.due_at, zone);
  if (dueDay === date) return false;
  const offsetDays = Math.round(
    (localDateToEpochInZone(dueDay, zone, 12) -
      localDateToEpochInZone(anchorDay, zone, 12)) /
      DAY_MS,
  );
  const startDate = shiftLocalDate(date, -offsetDays);
  return occursOn(
    task.repeat_rule,
    anchor,
    localDateToEpochInZone(startDate, zone, 12),
    zone,
  );
}

/** 某天的期次：原本落在当天的任务 + 重复任务投影到当天的期次。 */
function tasksOnDate(date: string): TaskListItem[] {
  const base = tasksByDate.value.get(date) ?? [];
  if (!date || recurringTasks.value.length === 0) return base;
  const extra = recurringTasks.value.filter((task) =>
    isOccurrenceDueOn(task, date),
  );
  return extra.length > 0 ? [...base, ...extra] : base;
}

/** 任务条按四象限取浅色底，未分类沿用默认样式。 */
function quadrantClass(value: string | null): string {
  const quadrant = parseQuadrant(value);
  return quadrant ? `is-${quadrant}` : '';
}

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
  festival: string | null;
}

const visibleMonth = ref('');
const selectedDate = ref('');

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
  buildMonthGrid(visibleMonth.value || today.slice(0, 7)),
);

const calendarWeeks = computed<CalendarDay[][]>(() => {
  const weeks = monthGrid.value.weeks.map((week) =>
    week.map((cell) => ({
      ...cell,
      tasks: tasksOnDate(cell.date),
      festival: festivalOf(cell.date),
    })),
  );

  // 统计每条任务在本月网格里出现几天：多日重复的排前面，
  // 并列时按列表里的原始顺序，保证同一任务在各天始终处于相同的相对位置。
  const dayCounts = new Map<string, number>();
  for (const week of weeks) {
    for (const cell of week) {
      for (const task of cell.tasks) {
        dayCounts.set(task.id, (dayCounts.get(task.id) ?? 0) + 1);
      }
    }
  }
  const baseOrder = new Map(
    props.tasks.map((task, index) => [task.id, index] as const),
  );
  const compare = (a: TaskListItem, b: TaskListItem): number => {
    const byDays = (dayCounts.get(b.id) ?? 0) - (dayCounts.get(a.id) ?? 0);
    if (byDays !== 0) return byDays;
    return (baseOrder.get(a.id) ?? 0) - (baseOrder.get(b.id) ?? 0);
  };
  for (const week of weeks) {
    for (const cell of week) cell.tasks = [...cell.tasks].sort(compare);
  }
  return weeks;
});

function latestDateInMonth(month: string): string {
  let latest = '';
  for (const week of buildMonthGrid(month).weeks) {
    for (const cell of week) {
      if (!cell.inMonth) continue;
      if (tasksOnDate(cell.date).length > 0 && cell.date > latest) {
        latest = cell.date;
      }
    }
  }
  return latest;
}

function defaultDateForMonth(month: string): string {
  if (monthOf(today) === month && tasksOnDate(today).length > 0) return today;
  return latestDateInMonth(month);
}

function moveMonth(delta: number): void {
  const next = shiftMonth(visibleMonth.value || today.slice(0, 7), delta);
  // 农历/节日数据覆盖 1900–2100，翻月限制在同一范围内。
  if (next < '1900-01' || next > '2100-12') return;
  visibleMonth.value = next;
  selectedDate.value = defaultDateForMonth(next);
}

function selectDay(cell: CalendarDay): void {
  const month = monthOf(cell.date);
  if (month !== visibleMonth.value) visibleMonth.value = month;
  selectedDate.value = cell.date;
}

/** 点日历里的任务标签：选中该日期，同时打开任务详情。 */
function selectTaskAt(cell: CalendarDay, task: TaskListItem): void {
  selectDay(cell);
  emit('select', task);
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
    // 翻月是用户操作：只在首次进入时定位到有任务的月份，之后保持当前月。
    if (!visibleMonth.value) visibleMonth.value = initialMonth();
    if (!selectedDate.value || tasksOnDate(selectedDate.value).length === 0) {
      selectedDate.value = defaultDateForMonth(visibleMonth.value);
    }
  },
  { immediate: true },
);

/** 选中的日期同步给页面：底部快速添加会以它作为截止日期。 */
watch(selectedDate, (date) => emit('update:selectedDate', date), {
  immediate: true,
});

const selectedTasks = computed(() => tasksOnDate(selectedDate.value));

const emptyTitle = computed(() => {
  if (props.dateMode === 'due') {
    return props.filtered
      ? t('quest.history.emptyDueFiltered')
      : t('quest.history.emptyDue');
  }
  return props.filtered
    ? t('quest.history.emptyDoneFiltered')
    : t('quest.history.noRecords');
});

const emptyHint = computed(() => {
  if (props.dateMode === 'due') return t('quest.history.emptyHintDue');
  return isAdventure.value
    ? t('quest.history.emptyHintDoneAdventure')
    : t('quest.history.emptyHintDone');
});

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
            :aria-label="t('quest.history.prevMonth')"
            @click="moveMonth(-1)"
          >
            <PixelIcon name="arrow-left" :size="16" aria-hidden="true" />
          </button>
          <span class="cal-month-label">{{ monthGrid.label }}</span>
          <button
            type="button"
            class="cal-nav"
            :aria-label="t('quest.history.nextMonth')"
            @click="moveMonth(1)"
          >
            <PixelIcon name="arrow-right" :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="cal-weekdays">
          <span v-for="weekday in weekdays" :key="weekday">{{ weekday }}</span>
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
            }"
            @click="selectDay(cell)"
          >
            <div class="cal-day-head">
              <button
                type="button"
                class="cal-day-num"
                :aria-label="
                  cell.tasks.length > 0
                    ? props.dateMode === 'due'
                      ? t('quest.history.cellDueAria', {
                          date: cell.date,
                          count: cell.tasks.length,
                        })
                      : t('quest.history.cellDoneAria', {
                          date: cell.date,
                          count: cell.tasks.length,
                        })
                    : cell.date
                "
                @click.stop="selectDay(cell)"
              >
                {{ cell.day }}
              </button>
              <span
                v-if="cell.date === today"
                class="cal-today-tag"
                :aria-label="t('common.today')"
                >{{ t('quest.history.todayMark') }}</span
              >
              <span v-if="cell.festival" class="cal-festival">
                {{ cell.festival }}
              </span>
            </div>
            <button
              v-for="task in cell.tasks"
              :key="task.id"
              type="button"
              class="cal-pill"
              :class="[
                quadrantClass(task.quadrant),
                {
                  'is-selected':
                    cell.date === selectedDate && task.id === selectedId,
                },
              ]"
              :title="task.title"
              @click.stop="selectTaskAt(cell, task)"
            >
              <span class="cal-pill-text">{{ task.title }}</span>
            </button>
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
  min-height: 112px;
  padding: 4px 3px 3px;
  border-right: 1px solid var(--ld-line);
  cursor: pointer;
}

.cal-cell:last-child {
  border-right: none;
}

.cal-cell:hover {
  background-color: var(--ld-bg-alt);
}

.cal-day-head {
  display: flex;
  align-items: center;
  gap: 4px;
}

.cal-today-tag {
  padding: 0 4px;
  font-size: var(--ld-fs-micro);
  line-height: 16px;
  color: var(--ld-on-accent);
  background-color: var(--ld-accent);
  border-radius: 3px;
}

.cal-festival {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cal-day-num {
  display: inline-flex;
  flex-shrink: 0;
  align-self: flex-start;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  background: transparent;
  border: 0;
  font-family: inherit;
  font-size: var(--ld-fs-caption);
  font-variant-numeric: tabular-nums;
  color: var(--ld-ink);
  border-radius: 50%;
  cursor: pointer;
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
  width: 100%;
  margin-top: 2px;
  padding: 1px 3px;
  overflow: hidden;
  background-color: transparent;
  border: 0;
  border-radius: 2px;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.cal-pill:hover,
.cal-pill.is-selected {
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.cal-pill.is-q1 {
  background-color: var(--ld-q1-soft);
}

.cal-pill.is-q2 {
  background-color: var(--ld-q2-soft);
}

.cal-pill.is-q3 {
  background-color: var(--ld-q3-soft);
}

.cal-pill.is-q4 {
  background-color: var(--ld-q4-soft);
}

.cal-pill.is-selected .cal-pill-text {
  color: var(--ld-ink);
  font-weight: 600;
}

.cal-pill-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  line-height: 1.3;
  color: var(--ld-ink);
  white-space: nowrap;
  text-overflow: ellipsis;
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
