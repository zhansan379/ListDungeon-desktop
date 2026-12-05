<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import QuestTaskRow from '@/components/QuestTaskRow.vue';
import type { TaskListItem } from '@/data/services/taskService';
import { localDate, shiftLocalDate } from '@/domain/time';
import {
  calendarRangeOf,
  calendarStamp,
  isRangeCalendarTask,
  isRecurringCalendarTask,
  occurrenceMatchesCalendarDate,
  rangeTaskMatchesDate,
} from '@/domain/calendarTasks';
import { festivalOf } from '@/domain/festivals';
import { taskColorOf } from '@/domain/taskColor';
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
    /** 详情面板是否展开：跨日任务换一天点击时据此判断是保留还是重新打开。 */
    detailOpen?: boolean;
  }>(),
  {
    dateMode: 'completed',
    showQuadrant: false,
    busy: false,
    filtered: false,
    detailOpen: true,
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

/** 日历落格日期：已完成按完成日，待办/未来按 截止日 ?? 开始日。 */
function taskDate(task: TaskListItem): number | null {
  return calendarStamp(task, props.dateMode);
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
    ? props.tasks.filter((task) => isRecurringCalendarTask(task))
    : [],
);

/** 单次任务跨越多天时画一条连续色块，不按天重复成待办。 */
const rangeTasks = computed(() =>
  props.dateMode === 'due'
    ? props.tasks.filter((task) => isRangeCalendarTask(task, zone))
    : [],
);

const rangeTaskIds = computed(
  () => new Set(rangeTasks.value.map((task) => task.id)),
);

const rangeBounds = computed(() => {
  const map = new Map<string, { start: string; end: string }>();
  for (const task of rangeTasks.value) {
    const range = calendarRangeOf(task, zone);
    if (range) map.set(task.id, range);
  }
  return map;
});

/**
 * 某天是否命中重复期次：基准日为「截止日 ?? 开始日」，
 * 有截止日时按时长反推期次开始日，再判断规则；旧数据锚点退回截止日。
 */
function isOccurrenceOn(task: TaskListItem, date: string): boolean {
  return occurrenceMatchesCalendarDate(task, date, zone);
}

/** 某天的期次：原本落在当天的任务 + 重复投影 + 单次任务的跨日区间。 */
function tasksOnDate(date: string): TaskListItem[] {
  const base = tasksByDate.value.get(date) ?? [];
  if (!date) return base;
  const extras: TaskListItem[] = [];
  for (const task of recurringTasks.value) {
    if (isOccurrenceOn(task, date)) extras.push(task);
  }
  for (const task of rangeTasks.value) {
    if (rangeTaskMatchesDate(task, date, zone)) extras.push(task);
  }
  if (extras.length === 0) return base;

  const result = [...base];
  const seen = new Set(base.map((task) => task.id));
  for (const task of extras) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    result.push(task);
  }
  return result;
}

/** 任务条使用创建时固定的任务色，便于在日历里区分。 */
function taskColorClass(task: TaskListItem): string {
  return `task-color-${taskColorOf(task.color, task.id)}`;
}

/** 任务条左侧的象限色条：红 / 蓝 / 黄 / 灰。 */
function quadrantBarClass(task: TaskListItem): string {
  if (!props.showQuadrant) return '';
  const quadrant = parseQuadrant(task.quadrant);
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

interface CalendarRangeSegment {
  task: TaskListItem;
  showLabel: boolean;
  isStart: boolean;
  isEnd: boolean;
}

interface CalendarDay extends MonthCell {
  tasks: TaskListItem[];
  ranges: CalendarRangeSegment[];
  taskCount: number;
  festival: string | null;
}

const visibleMonth = ref('');
const selectedDate = ref('');

function monthsWithTasks(): string[] {
  const months = new Set(
    [...tasksByDate.value.keys()].map((date) => monthOf(date)),
  );
  // 跨月的单次任务在区间覆盖的每个月都可以翻到。
  for (const task of rangeTasks.value) {
    const range = calendarRangeOf(task, zone);
    if (!range) continue;
    const end = monthOf(range.end);
    let month = monthOf(range.start);
    while (month <= end) {
      months.add(month);
      month = shiftMonth(month, 1);
    }
  }
  return [...months].sort();
}

/** 已完成从最近月份开始；待办/未来从当前月或之后最近的有任务月份开始。 */
function initialMonth(): string {
  const months = monthsWithTasks();
  if (months.length === 0) return '';
  if (props.dateMode === 'completed') return months[months.length - 1] ?? '';
  const current = today.slice(0, 7);
  // 重复投影可能让“本月”有期次，但基准日仍在过去，优先按今天判断。
  if (tasksOnDate(today).length > 0) return current;
  return (
    months.find((month) => month >= current) ?? months[months.length - 1] ?? ''
  );
}

const monthGrid = computed(() =>
  buildMonthGrid(visibleMonth.value || today.slice(0, 7)),
);

const calendarWeeks = computed<CalendarDay[][]>(() => {
  const grid = monthGrid.value;
  const gridStart = grid.weeks[0]?.[0]?.date ?? '';
  const lastWeek = grid.weeks[grid.weeks.length - 1] ?? [];
  const gridEnd = lastWeek[lastWeek.length - 1]?.date ?? '';

  const weeks = grid.weeks.map((week) =>
    week.map((cell) => {
      const all = tasksOnDate(cell.date);
      const ranges: CalendarRangeSegment[] = [];
      for (const task of rangeTasks.value) {
        const bounds = rangeBounds.value.get(task.id);
        if (!bounds || cell.date < bounds.start || cell.date > bounds.end) {
          continue;
        }
        // 区间被月份网格裁掉时，第一段可见色块负责标题和左侧圆角。
        const visibleStart =
          bounds.start < gridStart ? gridStart : bounds.start;
        const visibleEnd = bounds.end > gridEnd ? gridEnd : bounds.end;
        ranges.push({
          task,
          showLabel: cell.date === visibleStart,
          isStart: cell.date === visibleStart,
          isEnd: cell.date === visibleEnd,
        });
      }
      return {
        ...cell,
        tasks: all.filter((task) => !rangeTaskIds.value.has(task.id)),
        ranges,
        taskCount: all.length,
        festival: festivalOf(cell.date),
      };
    }),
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

/** 待办日历即使没有任务也保留日历本体，空态只作为日历下方的说明。 */
const showEmptyCalendar = computed(
  () => props.mode === 'calendar' && props.dateMode === 'due',
);

function defaultDateForMonth(month: string): string {
  if (monthOf(today) === month && tasksOnDate(today).length > 0) return today;
  const latest = latestDateInMonth(month);
  if (latest) return latest;
  return showEmptyCalendar.value && monthOf(today) === month ? today : '';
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
  // 跨日/重复任务在每一天都有一段，先记住点击前是不是同一个实例。
  const sameTask = task.id === props.selectedId;
  const sameDate = cell.date === selectedDate.value;
  selectDay(cell);
  // 同任务换一天只是换了实例，不该被页面当成「再点一次」把详情收起来。
  if (sameTask && !sameDate && props.detailOpen) return;
  emit('select', task);
}

watch(
  tasksByDate,
  () => {
    const months = monthsWithTasks();
    if (months.length === 0) {
      // 待办日历无数据时停在当前月并选中今天，方便直接往当天快速添加。
      if (showEmptyCalendar.value) {
        if (!visibleMonth.value) visibleMonth.value = today.slice(0, 7);
        if (!selectedDate.value) selectedDate.value = today;
        return;
      }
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
    <div
      v-if="tasksByDate.size === 0 && !showEmptyCalendar"
      class="archive-empty"
    >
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
                  cell.taskCount > 0
                    ? props.dateMode === 'due'
                      ? t('quest.history.cellDueAria', {
                          date: cell.date,
                          count: cell.taskCount,
                        })
                      : t('quest.history.cellDoneAria', {
                          date: cell.date,
                          count: cell.taskCount,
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
              v-for="segment in cell.ranges"
              :key="`range-${segment.task.id}`"
              type="button"
              class="cal-pill cal-range"
              :class="[
                taskColorClass(segment.task),
                {
                  'is-range-start': segment.isStart,
                  'is-range-end': segment.isEnd,
                  'is-selected':
                    cell.date === selectedDate &&
                    segment.task.id === selectedId,
                },
              ]"
              :title="segment.task.title"
              :aria-label="segment.task.title"
              @click.stop="selectTaskAt(cell, segment.task)"
            >
              <span
                v-if="segment.isStart && quadrantBarClass(segment.task)"
                class="cal-pill-bar"
                :class="quadrantBarClass(segment.task)"
              />
              <span v-if="segment.showLabel" class="cal-pill-text">
                {{ segment.task.title }}
              </span>
            </button>
            <button
              v-for="task in cell.tasks"
              :key="task.id"
              type="button"
              class="cal-pill"
              :class="[
                taskColorClass(task),
                {
                  'is-selected':
                    cell.date === selectedDate && task.id === selectedId,
                },
              ]"
              :title="task.title"
              @click.stop="selectTaskAt(cell, task)"
            >
              <span
                v-if="quadrantBarClass(task)"
                class="cal-pill-bar"
                :class="quadrantBarClass(task)"
              />
              <span class="cal-pill-text">{{ task.title }}</span>
            </button>
          </div>
        </div>
      </div>

      <div v-if="tasksByDate.size === 0" class="archive-empty is-inline">
        <div class="archive-empty-title">{{ emptyTitle }}</div>
        <div v-if="!props.filtered">{{ emptyHint }}</div>
      </div>

      <div v-else-if="selectedTasks.length > 0" class="archive-selected">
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
  padding-bottom: var(--ld-space-8);
}

.archive-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: var(--ld-space-48) var(--ld-space-16);
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  text-align: center;
}

.archive-empty-title {
  font-size: var(--ld-fs-body);
  color: var(--ld-text-soft);
}

/* 日历下方保留空态说明，不再用空白页替换整块日历。 */
.archive-empty.is-inline {
  padding: var(--ld-space-16) var(--ld-space-12) var(--ld-space-8);
}

.archive-calendar {
  margin-top: 4px;
  padding: var(--ld-space-10) var(--ld-space-10) 6px;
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

/* 任务条左侧的象限色条：红 / 蓝 / 黄 / 灰 */
.cal-pill-bar {
  flex: none;
  align-self: stretch;
  width: 3px;
  min-height: 10px;
  background-color: var(--ld-q4);
  border-radius: 1px;
}

.cal-pill-bar.is-q1 {
  background-color: var(--ld-q1);
}

.cal-pill-bar.is-q2 {
  background-color: var(--ld-q2);
}

.cal-pill-bar.is-q3 {
  background-color: var(--ld-q3);
}

.cal-pill-bar.is-q4 {
  background-color: var(--ld-q4);
}

/* 任务色：创建时随机分配，日历里用于区分任务 */
.cal-pill.task-color-c1 {
  background-color: var(--ld-task-c1);
}

.cal-pill.task-color-c2 {
  background-color: var(--ld-task-c2);
}

.cal-pill.task-color-c3 {
  background-color: var(--ld-task-c3);
}

.cal-pill.task-color-c4 {
  background-color: var(--ld-task-c4);
}

.cal-pill.task-color-c5 {
  background-color: var(--ld-task-c5);
}

.cal-pill.task-color-c6 {
  background-color: var(--ld-task-c6);
}

.cal-pill.task-color-c7 {
  background-color: var(--ld-task-c7);
}

.cal-pill.task-color-c8 {
  background-color: var(--ld-task-c8);
}

/* 单次跨日任务：同一任务在区间内每天画一段，横向拼成一条连续色块。 */
.cal-pill.cal-range {
  position: relative;
  z-index: 1;
  flex: 0 0 auto;
  width: calc(100% + 12px);
  min-height: 16px;
  margin-right: -6px;
  margin-left: -6px;
  padding: 1px 3px;
  border-radius: 0;
  background-color: var(--ld-accent-soft);
}

/* 任务色覆盖跨日色块的默认底色；选择器写在 cal-range 之后 */
.cal-pill.cal-range.task-color-c1 {
  background-color: var(--ld-task-c1);
}

.cal-pill.cal-range.task-color-c2 {
  background-color: var(--ld-task-c2);
}

.cal-pill.cal-range.task-color-c3 {
  background-color: var(--ld-task-c3);
}

.cal-pill.cal-range.task-color-c4 {
  background-color: var(--ld-task-c4);
}

.cal-pill.cal-range.task-color-c5 {
  background-color: var(--ld-task-c5);
}

.cal-pill.cal-range.task-color-c6 {
  background-color: var(--ld-task-c6);
}

.cal-pill.cal-range.task-color-c7 {
  background-color: var(--ld-task-c7);
}

.cal-pill.cal-range.task-color-c8 {
  background-color: var(--ld-task-c8);
}

.cal-pill.cal-range.is-range-start {
  width: calc(100% + 9px);
  margin-right: -6px;
  margin-left: -3px;
  padding-left: 6px;
  border-top-left-radius: 3px;
  border-bottom-left-radius: 3px;
}

.cal-pill.cal-range.is-range-end {
  width: calc(100% + 9px);
  margin-right: -3px;
  margin-left: -6px;
  padding-right: 6px;
  border-top-right-radius: 3px;
  border-bottom-right-radius: 3px;
}

.cal-pill.cal-range:hover {
  box-shadow: none;
  filter: brightness(0.96);
}

.cal-pill.cal-range.is-selected {
  box-shadow: inset 0 0 0 1px var(--ld-accent-deep);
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
  margin-top: var(--ld-space-14);
}

.archive-group {
  margin-bottom: var(--ld-space-12);
}

.archive-group-head {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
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
