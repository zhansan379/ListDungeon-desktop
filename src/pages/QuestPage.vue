<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import LdToast from '@/components/LdToast.vue';
import FocusStartDialog from '@/components/focus/FocusStartDialog.vue';
import QuestTaskRow from '@/components/QuestTaskRow.vue';
import QuestDetail from '@/components/QuestDetail.vue';
import QuestArchive from '@/components/quest/QuestArchive.vue';
import QuadrantBoard from '@/components/quest/QuadrantBoard.vue';
import QuadrantAssignDialog from '@/components/quest/QuadrantAssignDialog.vue';
import DetailResizer from '@/components/DetailResizer.vue';
import { useQuestStore } from '@/stores/quest';
import { useFocusStore } from '@/stores/focus';
import { useQuestViewPrefsStore } from '@/stores/questViewPrefs';
import { openFloatingWidget } from '@/platform/floatingWidget';
import { parseTaskTags } from '@/domain/taskMeta';
import { countTaskTags } from '@/domain/tagStats';
import { useTaskTags } from '@/composables/useTaskTags';
import { localDate, localDateToEpoch } from '@/domain/time';
import { isRepeatingRule } from '@/domain/repeat';
import { getTimeZone } from '@/platform/device';
import { QUADRANTS, parseQuadrant, type Quadrant } from '@/domain/quadrant';
import type { FocusMode } from '@/domain/focus';
import type { TaskListItem } from '@/data/services/taskService';
import { confirmModal } from '@/platform/confirm';
import { createTask } from '@/data/commands/taskCommands';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import { messageOf } from '@/utils/error';
import { useSegmentedThumb } from '@/composables/useSegmentedThumb';
import { useDragReorder } from '@/composables/useDragReorder';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const { t } = useI18n();
const { showXp } = useUiMode();
const quest = useQuestStore();
const focus = useFocusStore();
const questView = useQuestViewPrefsStore();
const { colorOf: tagColorOf } = useTaskTags();
const route = useRoute();
const router = useRouter();

const { openTasks, futureTasks, doneTasks, loading, busy, error, toast } =
  storeToRefs(quest);
const { active: focusActive } = storeToRefs(focus);

const initialTab = route.query.tab;
const initialView = route.query.view;
const initialViewMode: 'list' | 'calendar' =
  initialView === 'calendar' ? 'calendar' : 'list';
const tab = ref<'open' | 'future' | 'done'>(
  initialTab === 'done'
    ? 'done'
    : initialTab === 'future' && initialViewMode === 'list'
      ? 'future'
      : 'open',
);
const tabSegRef = ref<HTMLElement | null>(null);
useSegmentedThumb(tabSegRef);
const viewSegRef = ref<HTMLElement | null>(null);
useSegmentedThumb(viewSegRef);
const selectedId = ref('');
const detailOpen = ref(true);
const quickTitle = ref('');
const quickBusy = ref(false);
const completingIds = ref<string[]>([]);
const completeTimers = new Map<string, ReturnType<typeof setTimeout>>();
const calendarDate = ref('');
const query = ref('');
type DateSort = 'none' | 'asc' | 'desc';
const dateSort = ref<DateSort>('none');
const activeTags = ref<string[]>([]);
const menu = ref<{ task: TaskListItem; x: number; y: number } | null>(null);
const focusDialog = ref<TaskListItem | null>(null);
const boardView = ref(false);
const viewMode = ref<'list' | 'calendar'>(initialViewMode);
const assignQuadrant = ref<Quadrant | null>(null);

// 页签与视图写进 URL，刷新、前进后退和从详情返回都不会丢。
watch(
  () => [route.query.tab, route.query.view] as const,
  ([nextTab, nextView]) => {
    const viewValue = nextView === 'calendar' ? 'calendar' : 'list';
    const tabValue =
      nextTab === 'done'
        ? 'done'
        : nextTab === 'future' && viewValue === 'list'
          ? 'future'
          : 'open';
    if (tab.value !== tabValue) tab.value = tabValue;
    if (viewMode.value !== viewValue) viewMode.value = viewValue;
  },
);

watch([tab, viewMode], ([nextTab, nextView]) => {
  const currentTab = typeof route.query.tab === 'string' ? route.query.tab : '';
  const currentView =
    typeof route.query.view === 'string' ? route.query.view : '';
  const nextTabQuery = nextTab === 'open' ? '' : nextTab;
  const nextViewQuery = nextView === 'list' ? '' : nextView;
  if (currentTab === nextTabQuery && currentView === nextViewQuery) return;
  const nextQuery = { ...route.query };
  if (nextTabQuery) nextQuery.tab = nextTabQuery;
  else delete nextQuery.tab;
  if (nextViewQuery) nextQuery.view = nextViewQuery;
  else delete nextQuery.view;
  void router.replace({ query: nextQuery });
});

/** 日历模式不显示「未来」页签：待完成 = 已开始 + 未来；列表模式仍保留独立页签。 */
const pendingTasks = computed(() =>
  quest.tasks.filter((task) => task.status !== 'done'),
);

const tabItems = computed(() => {
  const calendarMode = viewMode.value === 'calendar';
  const items: Array<{
    key: 'open' | 'future' | 'done';
    label: string;
    count: number;
  }> = [
    {
      key: 'open',
      label: t('quest.index.pending'),
      count: calendarMode ? pendingTasks.value.length : openTasks.value.length,
    },
  ];
  if (!calendarMode) {
    items.push({
      key: 'future',
      label: t('quest.index.future'),
      count: futureTasks.value.length,
    });
  }
  items.push({
    key: 'done',
    label: t('quest.index.done'),
    count: doneTasks.value.length,
  });
  return items;
});

const quadrantOptions = computed(() =>
  QUADRANTS.map((item) => ({
    key: item.key,
    label: t(`domain.quadrant${item.key.toUpperCase()}`),
  })),
);

const baseList = computed<TaskListItem[]>(() => {
  if (tab.value === 'done') return doneTasks.value;
  if (tab.value === 'future') return futureTasks.value;
  return viewMode.value === 'calendar' ? pendingTasks.value : openTasks.value;
});

function matchesFilters(task: TaskListItem): boolean {
  if (activeTags.value.length > 0) {
    const tags = parseTaskTags(task.tags);
    if (!tags.some((tag) => activeTags.value.includes(tag))) return false;
  }
  const keyword = query.value.trim().toLowerCase();
  if (!keyword) return true;
  return (
    task.title.toLowerCase().includes(keyword) ||
    (task.note ?? '').toLowerCase().includes(keyword) ||
    parseTaskTags(task.tags).some((tag) => tag.toLowerCase().includes(keyword))
  );
}

const filteredList = computed(() =>
  baseList.value.filter((task) => matchesFilters(task)),
);

function clearFilters(): void {
  activeTags.value = [];
  query.value = '';
}

/** 按截止日期排序；没有日期的任务始终排在最后，同级保持手动顺序。 */
const visibleList = computed<TaskListItem[]>(() => {
  if (dateSort.value === 'none') return filteredList.value;
  const direction = dateSort.value === 'asc' ? 1 : -1;
  return [...filteredList.value].sort((a, b) => {
    if (a.due_at === null) return b.due_at === null ? 0 : 1;
    if (b.due_at === null) return -1;
    return (a.due_at - b.due_at) * direction;
  });
});

const sortTitle = computed(() => {
  if (dateSort.value === 'asc') return t('quest.index.sortDateAsc');
  if (dateSort.value === 'desc') return t('quest.index.sortDateDesc');
  return t('quest.index.sortDate');
});

const sortIcon = computed(() => {
  if (dateSort.value === 'asc') return 'sort-asc';
  if (dateSort.value === 'desc') return 'sort-desc';
  return 'sort';
});

function cycleDateSort(): void {
  const next: Record<DateSort, DateSort> = {
    none: 'asc',
    asc: 'desc',
    desc: 'none',
  };
  dateSort.value = next[dateSort.value];
}

function setViewMode(mode: 'list' | 'calendar'): void {
  boardView.value = false;
  viewMode.value = mode;
}

/** 原生窗口在桌面右键菜单之上常驻；浏览器预览退化成独立小窗方便调试。 */
async function toggleWidget(): Promise<void> {
  try {
    await openFloatingWidget('tasks');
  } catch (errorValue) {
    const message = messageOf(errorValue);
    error.value = message;
    quest.showToast(t('quest.index.widgetOpenFailed', { message }));
    console.error('[ListDungeon] open floating widget failed', errorValue);
  }
}

const boardTasks = computed(() =>
  openTasks.value.filter((task) => matchesFilters(task)),
);

const unclassifiedBoardTasks = computed(() =>
  boardTasks.value.filter((task) => !parseQuadrant(task.quadrant)),
);

const doneTagCounts = computed(() => countTaskTags(doneTasks.value));

const selectedTask = computed(
  () => quest.tasks.find((task) => task.id === selectedId.value) ?? null,
);

const tagFilters = computed(() =>
  tab.value === 'done' && !boardView.value
    ? doneTagCounts.value.slice(0, 10)
    : quest.tagCounts.slice(0, 10),
);

const focusIsThis = computed(
  () => focusActive.value?.taskId === selectedTask.value?.id,
);

const listScrollRef = ref<HTMLElement | null>(null);
const layoutRef = ref<HTMLElement | null>(null);

function defaultDetailWidth(): number {
  return typeof window === 'undefined'
    ? 380
    : Math.min(440, Math.max(320, Math.round(window.innerWidth * 0.24)));
}

function layoutContainer(): HTMLElement | null {
  return layoutRef.value;
}

const detailWidth = ref(defaultDetailWidth());

const canReorder = computed(
  () =>
    tab.value === 'open' &&
    !boardView.value &&
    viewMode.value === 'list' &&
    dateSort.value === 'none',
);

/**
 * 可见列表的顺序变化要合并回完整 openTasks：
 * 筛选时只重排可见任务的槽位，未显示的任务保持原位。
 */
function commitOrder(visibleOrder: string[]): Promise<void> {
  const full = openTasks.value.map((task) => task.id);
  const visible = new Set(visibleOrder);
  const slots: number[] = [];
  full.forEach((id, index) => {
    if (visible.has(id)) slots.push(index);
  });
  // 拖拽期间列表发生变化（任务开始/完成）时放弃这次提交，避免打乱顺序。
  if (slots.length !== visibleOrder.length) return Promise.resolve();
  const next = [...full];
  slots.forEach((slot, index) => {
    const id = visibleOrder[index];
    if (id) next[slot] = id;
  });
  return quest.reorder(next);
}

const {
  draggingId,
  order: dragOrder,
  rowStyle,
  suppressClick,
  onPointerDown,
} = useDragReorder({
  root: () => listScrollRef.value,
  rowSelector: '.task-row',
  ids: () => (canReorder.value ? visibleList.value.map((task) => task.id) : []),
  commit: commitOrder,
  gap: 6,
  slopPx: 5,
});

/** 拖动中用临时顺序渲染，松手且写库完成后再交回 store 顺序。 */
const displayList = computed<TaskListItem[]>(() => {
  const order = dragOrder.value;
  if (!order) return visibleList.value;
  const byId = new Map(visibleList.value.map((task) => [task.id, task]));
  return order
    .map((id) => byId.get(id))
    .filter((task): task is TaskListItem => Boolean(task));
});

/** 列表首次加载后自动选中第一条；之后清空/删除选中项时不再自动跳转。 */
let autoSelectedFirstTask = false;

watch(visibleList, (list) => {
  // 刚完成的任务会离开当前列表，但仍在 store 里；保留选中，详情面板可以撤销。
  if (quest.tasks.some((task) => task.id === selectedId.value)) return;
  // 选中的任务被删掉时收起选中，不要自动跳到列表第一条：
  // AI 接口或另一窗口删数据时，界面跟着换人很像“自己跳了”。
  if (selectedId.value) {
    selectedId.value = '';
    return;
  }
  if (autoSelectedFirstTask || list.length === 0) return;
  autoSelectedFirstTask = true;
  selectedId.value = detailOpen.value ? (list[0]?.id ?? '') : '';
});

function toggleTag(tag: string): void {
  activeTags.value = activeTags.value.includes(tag)
    ? activeTags.value.filter((item) => item !== tag)
    : [...activeTags.value, tag];
}

function selectTask(task: TaskListItem): void {
  if (suppressClick()) return;
  if (detailOpen.value && selectedId.value === task.id) {
    detailOpen.value = false;
    selectedId.value = '';
    return;
  }
  selectedId.value = task.id;
  detailOpen.value = true;
}

function selectTab(key: 'open' | 'future' | 'done'): void {
  tab.value = key;
}

/** 日历模式没有「未来」页签：切换过去时回落到「待完成」。 */
watch(viewMode, (mode) => {
  if (mode === 'calendar' && tab.value === 'future') tab.value = 'open';
});

function toggleBoardView(): void {
  boardView.value = !boardView.value;
  if (boardView.value) {
    tab.value = 'open';
  }
}

watch(
  () => questView.quadrantEnabled,
  (enabled) => {
    if (!enabled) boardView.value = false;
  },
);

/** 日历视图下，底部快速添加默认落到当前选中的日期（已完成的日历不参与）。 */
const quickAddDueDate = computed(() =>
  !boardView.value && viewMode.value === 'calendar' && tab.value !== 'done'
    ? calendarDate.value
    : '',
);

const quickAddPlaceholder = computed(() => {
  const date = quickAddDueDate.value;
  if (!date) return t('quest.index.quickAddPlaceholder');
  const [, month = 1, day = 1] = date.split('-').map(Number);
  return t('quest.index.quickAddPlaceholderDate', { month, day });
});

async function quickAddTask(): Promise<void> {
  const title = quickTitle.value.trim();
  if (!title || quickBusy.value) return;
  const dueDate = quickAddDueDate.value;
  quickBusy.value = true;
  error.value = '';
  try {
    const database = await getDatabase();
    const row = await createTask(database, makeCommandContext(), {
      title,
      difficulty: 'normal',
      tags: [],
      quadrant: null,
      dueAt: dueDate ? localDateToEpoch(dueDate, 0, 0) : null,
      repeatRule: 'none',
    });
    quickTitle.value = '';
    tab.value = 'open';
    activeTags.value = [];
    query.value = '';
    await quest.refresh();
    if (detailOpen.value) selectedId.value = row.id;
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  } finally {
    quickBusy.value = false;
  }
}

async function onDetailChanged(): Promise<void> {
  await quest.refresh();
}

async function toggleTask(task: TaskListItem): Promise<void> {
  // 日历里投影到未来日期的重复任务只是预览：完成动作仍只作用于当前这一期。
  const todayDate = localDate(Date.now(), getTimeZone());
  if (
    !boardView.value &&
    viewMode.value === 'calendar' &&
    tab.value !== 'done' &&
    isRepeatingRule(task.repeat_rule) &&
    calendarDate.value > todayDate
  ) {
    quest.showToast(t('quest.calendar.repeatCurrentOnly'));
    return;
  }
  await quest.toggleTask(task);
}

/** 列表里的完成动作先亮 260ms 勾选，再写库让行退出；其它视图保持即时。 */
async function toggleListTask(task: TaskListItem): Promise<void> {
  if (task.status === 'done' || completingIds.value.includes(task.id)) return;
  if (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    await quest.toggleTask(task);
    return;
  }
  completingIds.value = [...completingIds.value, task.id];
  const timer = setTimeout(async () => {
    completeTimers.delete(task.id);
    try {
      await quest.toggleTask(task);
    } finally {
      completingIds.value = completingIds.value.filter((id) => id !== task.id);
    }
  }, 260);
  completeTimers.set(task.id, timer);
}

async function removeTask(task: TaskListItem): Promise<void> {
  menu.value = null;
  const ok = await confirmModal({
    title: t('quest.index.deleteTask'),
    content: t('quest.index.deleteTaskMessage', {
      title: task.title,
      record: showXp.value ? t('common.xp') : t('common.records'),
    }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  await quest.removeTask(task.id);
}

async function pinTask(task: TaskListItem): Promise<void> {
  menu.value = null;
  await quest.pinTask(task.id);
}

async function moveQuadrant(
  task: TaskListItem,
  quadrant: Quadrant | null,
): Promise<void> {
  menu.value = null;
  await quest.setQuadrant(task.id, quadrant);
}

function openAssign(quadrant: Quadrant): void {
  assignQuadrant.value = quadrant;
}

function closeAssign(): void {
  assignQuadrant.value = null;
}

function openMenu(task: TaskListItem, event: MouseEvent): void {
  menu.value = { task, x: event.clientX, y: event.clientY };
}

/** 鼠标移出菜单即关闭，不用再点一下空白处。 */
function closeMenu(): void {
  menu.value = null;
}

function openFocus(task: TaskListItem): void {
  menu.value = null;
  if (focusActive.value) {
    void router.push('/focus');
    return;
  }
  focusDialog.value = task;
}

async function beginFocus(payload: {
  mode: FocusMode;
  minutes: number;
}): Promise<void> {
  const task = focusDialog.value;
  if (!task) return;
  focusDialog.value = null;
  const started = await focus.start({
    taskId: task.id,
    taskTitle: task.title,
    tags: parseTaskTags(task.tags),
    mode: payload.mode,
    plannedMs: payload.mode === 'countdown' ? payload.minutes * 60_000 : 0,
  });
  if (started) void router.push('/focus');
}

function onGlobalClick(event: MouseEvent): void {
  if (!menu.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.ctx-menu')) return;
  menu.value = null;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (menu.value) menu.value = null;
}

onMounted(async () => {
  window.addEventListener('click', onGlobalClick);
  window.addEventListener('keydown', onKeydown);
  await quest.init();
  const taskId = route.query.task;
  if (typeof taskId === 'string' && taskId) {
    selectedId.value = taskId;
    detailOpen.value = true;
  }
});

onUnmounted(() => {
  window.removeEventListener('click', onGlobalClick);
  window.removeEventListener('keydown', onKeydown);
  completeTimers.forEach((timer) => clearTimeout(timer));
  completeTimers.clear();
});

watch(
  () => route.query.task,
  (taskId) => {
    if (typeof taskId === 'string' && taskId) {
      selectedId.value = taskId;
      detailOpen.value = true;
    }
  },
);

/* 已完成 Tab 默认加载全部历史记录。 */
</script>

<template>
  <div class="quest-page">
    <div
      ref="layoutRef"
      class="quest-layout"
      :style="{ '--detail-w': `${detailWidth}px` }"
    >
      <section class="list-pane" :class="{ 'is-wide': !detailOpen }">
        <div class="list-toolbar" :class="{ 'is-board': boardView }">
          <div v-if="!boardView" ref="tabSegRef" class="segmented tab-seg">
            <button
              v-for="item in tabItems"
              :key="item.key"
              type="button"
              class="segmented-item"
              :class="{ 'is-active': tab === item.key }"
              @click="selectTab(item.key)"
            >
              {{ item.label }}
              <span class="seg-count">{{ item.count }}</span>
            </button>
          </div>
          <div class="search-field">
            <input
              v-model="query"
              class="text-input search-input"
              type="search"
              :placeholder="t('quest.index.searchPlaceholder')"
              :aria-label="t('quest.index.searchAria')"
              autocomplete="off"
              spellcheck="false"
            />
            <button
              v-if="!boardView && viewMode === 'list' && tab !== 'done'"
              type="button"
              class="tool-btn sort-btn"
              :class="{ 'is-active': dateSort !== 'none' }"
              :title="sortTitle"
              :aria-label="sortTitle"
              :aria-pressed="dateSort !== 'none'"
              @click="cycleDateSort"
            >
              <PixelIcon
                :name="sortIcon"
                :size="16"
                :tone="dateSort === 'none' ? 'soft' : 'accent'"
                aria-hidden="true"
              />
            </button>
          </div>
          <div
            ref="viewSegRef"
            class="segmented view-seg"
            role="group"
            :aria-label="t('quest.index.taskView')"
          >
            <button
              type="button"
              class="segmented-item"
              :class="{ 'is-active': !boardView && viewMode === 'list' }"
              :aria-pressed="!boardView && viewMode === 'list'"
              :title="t('quest.index.listView')"
              :aria-label="t('quest.index.listView')"
              @click="setViewMode('list')"
            >
              <PixelIcon name="list" :size="16" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="segmented-item"
              :class="{ 'is-active': !boardView && viewMode === 'calendar' }"
              :aria-pressed="!boardView && viewMode === 'calendar'"
              :title="t('quest.index.calendarView')"
              :aria-label="t('quest.index.calendarView')"
              @click="setViewMode('calendar')"
            >
              <PixelIcon name="calendar" :size="16" aria-hidden="true" />
            </button>
            <button
              v-if="questView.quadrantEnabled"
              type="button"
              class="segmented-item"
              :class="{ 'is-active': boardView }"
              :aria-pressed="boardView"
              :title="t('quest.index.boardView')"
              :aria-label="t('quest.index.boardView')"
              @click="toggleBoardView"
            >
              <PixelIcon name="board" :size="16" aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            class="tool-btn widget-btn"
            :title="t('quest.index.openWidget')"
            :aria-label="t('quest.index.openWidget')"
            @click="toggleWidget"
          >
            <PixelIcon name="float" :size="16" aria-hidden="true" />
          </button>
        </div>

        <div v-if="tagFilters.length" class="tag-filter">
          <button
            v-for="item in tagFilters"
            :key="item.tag"
            type="button"
            class="filter-chip"
            :class="{ 'is-active': activeTags.includes(item.tag) }"
            @click="toggleTag(item.tag)"
          >
            <span
              class="tag-dot"
              :class="`is-${tagColorOf(item.tag)}`"
              aria-hidden="true"
            />
            {{ item.tag }}
            <span class="filter-count">{{ item.count }}</span>
          </button>
          <button
            v-if="activeTags.length > 0"
            type="button"
            class="filter-chip is-clear"
            :aria-label="t('quest.index.clearTagFilter')"
            @click="activeTags = []"
          >
            {{ t('quest.index.clearTagCount', { count: activeTags.length }) }}
          </button>
        </div>

        <div ref="listScrollRef" class="list-scroll">
          <div v-if="error" class="list-error" role="alert">
            {{ error }}
            <button type="button" class="link-btn" @click="quest.init()">
              {{ t('common.retry') }}
            </button>
          </div>

          <div
            v-if="loading && quest.tasks.length === 0"
            class="empty"
            role="status"
          >
            {{ t('common.loadingDb') }}
          </div>

          <QuadrantBoard
            v-else-if="boardView"
            :tasks="boardTasks"
            :selected-id="selectedId"
            :busy="busy"
            @select="selectTask"
            @toggle="toggleTask"
            @menu="openMenu"
            @step-toggle="quest.toggleStep"
            @assign="openAssign"
            @move="moveQuadrant"
          />

          <QuestArchive
            v-else-if="viewMode === 'calendar' || tab === 'done'"
            :tasks="filteredList"
            :selected-id="selectedId"
            :mode="viewMode"
            :date-mode="tab === 'done' ? 'completed' : 'due'"
            :show-quadrant="questView.quadrantEnabled"
            :busy="busy"
            :filtered="activeTags.length > 0 || Boolean(query.trim())"
            :detail-open="detailOpen"
            @select="selectTask"
            @toggle="toggleTask"
            @menu="openMenu"
            @step-toggle="quest.toggleStep"
            @update:selected-date="calendarDate = $event"
          />

          <template v-else>
            <!--
              拖拽期间必须换掉 move 类：TransitionGroup 的 FLIP 会在每次更新后
              直接改写行的 inline transform，把 useDragReorder 跟手的位置清掉，
              表现为拖到下方后自己弹回去。换成一个没有 transform 过渡的类，
              让 hasCSSTransform() 判定为不可移动，排序动画只由 useDragReorder 负责。
            -->
            <TransitionGroup
              name="task"
              tag="div"
              class="task-list"
              :class="{
                'is-reordering': Boolean(draggingId) || Boolean(dragOrder),
              }"
              :move-class="
                draggingId || dragOrder ? 'task-move-off' : 'task-move'
              "
            >
              <QuestTaskRow
                v-for="task in displayList"
                :key="task.id"
                :task="task"
                :selected="task.id === selectedId"
                :sortable="canReorder"
                :dragging="draggingId === task.id"
                :completing="completingIds.includes(task.id)"
                :show-quadrant="questView.quadrantEnabled"
                :style="rowStyle(task.id)"
                @select="selectTask"
                @toggle="toggleListTask"
                @menu="openMenu"
                @step-toggle="quest.toggleStep"
                @pointerdown="onPointerDown(task.id, $event)"
              />
            </TransitionGroup>

            <div v-if="filteredList.length === 0" class="empty">
              <div class="empty-title">
                {{
                  activeTags.length > 0 || query.trim()
                    ? t('quest.index.emptyFiltered')
                    : tab === 'future'
                      ? t('quest.index.emptyFuture')
                      : t('quest.index.emptyOpen')
                }}
              </div>
              <template v-if="activeTags.length > 0 || query.trim()">
                <div>{{ t('quest.index.emptyFilterHint') }}</div>
                <button type="button" class="link-btn" @click="clearFilters">
                  {{ t('quest.index.clearFilters') }}
                </button>
              </template>
              <div v-else-if="tab === 'open'">
                {{ t('quest.index.emptyOpenHint') }}
              </div>
            </div>
          </template>
        </div>

        <div v-if="!boardView" class="quick-add">
          <PixelIcon
            class="quick-add-plus"
            name="plus"
            :size="18"
            aria-hidden="true"
          />
          <input
            v-model="quickTitle"
            class="quick-add-input"
            type="text"
            maxlength="80"
            :placeholder="quickAddPlaceholder"
            :aria-label="quickAddPlaceholder"
            autocomplete="off"
            :disabled="quickBusy"
            @keydown.enter.prevent="quickAddTask"
          />
          <button
            v-if="quickTitle.trim()"
            type="button"
            class="quick-add-btn"
            :disabled="quickBusy"
            @click="quickAddTask"
          >
            {{ quickBusy ? t('quest.index.addingTask') : t('common.add') }}
          </button>
        </div>
      </section>

      <template v-if="detailOpen">
        <DetailResizer
          :container="layoutContainer"
          storage-key="listdungeon.detailWidth"
          :default-width="defaultDetailWidth"
          :min-width="320"
          :max-width="620"
          :reserved-width="389"
          :label="t('quest.index.resizeDetail')"
          controls="quest-detail-pane"
          @update:width="detailWidth = $event"
        />

        <section id="quest-detail-pane" class="detail-pane page-scroll">
          <QuestDetail
            :task="selectedTask"
            :busy="busy"
            :focus-active="Boolean(focusActive)"
            :focus-is-this="focusIsThis"
            @toggle="toggleTask"
            @remove="removeTask"
            @focus="openFocus"
            @pin="pinTask"
            @step-toggle="quest.toggleStep"
            @close="detailOpen = false"
            @changed="onDetailChanged"
          />
        </section>
      </template>
    </div>

    <Teleport to="body">
      <div
        v-if="menu"
        class="ctx-menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @mouseleave="closeMenu"
      >
        <button
          v-if="menu.task.status !== 'done'"
          type="button"
          class="ctx-item"
          @click="pinTask(menu.task)"
        >
          {{ t('quest.index.pinTask') }}
        </button>
        <button
          v-if="menu.task.status !== 'done'"
          type="button"
          class="ctx-item"
          @click="openFocus(menu.task)"
        >
          {{ t('quest.index.startFocus') }}
        </button>
        <template
          v-if="questView.quadrantEnabled && menu.task.status !== 'done'"
        >
          <div class="ctx-divider" />
          <button
            v-for="item in quadrantOptions"
            :key="item.key"
            type="button"
            class="ctx-item"
            @click="moveQuadrant(menu.task, item.key)"
          >
            {{ t('quest.index.moveInto', { label: item.label }) }}
          </button>
          <button
            v-if="parseQuadrant(menu.task.quadrant)"
            type="button"
            class="ctx-item"
            @click="moveQuadrant(menu.task, null)"
          >
            {{ t('quest.index.removeFromBoard') }}
          </button>
        </template>
        <div class="ctx-divider" />
        <button
          type="button"
          class="ctx-item is-danger"
          @click="removeTask(menu.task)"
        >
          {{ t('quest.index.deleteTask') }}
        </button>
      </div>
    </Teleport>

    <FocusStartDialog
      :visible="focusDialog !== null"
      @close="focusDialog = null"
      @start="beginFocus"
    />

    <QuadrantAssignDialog
      :visible="assignQuadrant !== null"
      :quadrant="assignQuadrant"
      :tasks="unclassifiedBoardTasks"
      @close="closeAssign"
    />

    <LdToast v-if="toast" :text="toast.text" />
  </div>
</template>

<style scoped>
.quest-page {
  display: flex;
  flex-direction: column;
  height: 100%;
}

:global(body.is-reordering) {
  cursor: grabbing;
  user-select: none;
}

.quest-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.list-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  min-height: 0;
  /* 工具栏按列表栏自身宽度换行，详情栏拖宽时也能跟着收。 */
  container: quest-list / inline-size;
}

.list-pane.is-wide {
  flex: 1 1 auto;
  width: auto;
}

.list-toolbar {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  padding: var(--ld-space-12) var(--ld-page-gutter) var(--ld-space-8);
}

.search-input {
  height: 30px;
  min-width: 0;
  flex: 1;
  font-size: var(--ld-fs-caption);
}

/* 宽窗口下拆掉包装层，输入框和排序按钮仍在工具栏同一行里排。 */
.search-field {
  display: contents;
}

.tool-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  cursor: pointer;
  transition:
    background-color var(--ld-dur-feedback) var(--ld-ease-feedback),
    border-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.tool-btn:hover {
  border-color: var(--ld-accent);
}

.tool-btn.is-active {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.view-seg {
  flex: none;
}

.view-seg .segmented-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  min-height: 26px;
  padding: 0;
}

/* 列表栏被详情栏挤窄时排成两行：页签和视图按钮在上，搜索和排序在下。
   用网格固定两行，页签再长也只在自己那一格内横向滚动，不会把按钮挤到下下行。
   放在 .search-input 之后，保证行内样式覆盖上面的一行写法。 */
@container quest-list (max-width: 600px) {
  .list-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    row-gap: 6px;
  }

  .tab-seg {
    grid-row: 1;
    grid-column: 1;
    justify-self: start;
    max-width: 100%;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tab-seg::-webkit-scrollbar {
    display: none;
  }

  .view-seg {
    grid-row: 1;
    grid-column: 2;
    justify-self: end;
  }

  .widget-btn {
    grid-row: 1;
    grid-column: 3;
  }

  /* 搜索和排序整体占一行，输入框吃满剩余宽度。 */
  .search-field {
    display: flex;
    grid-row: 2;
    grid-column: 1 / -1;
    align-items: center;
    gap: var(--ld-space-8);
  }

  .sort-btn {
    flex: none;
  }

  /* 四象限没有页签和排序按钮，搜索直接和视图按钮挤一行。 */
  .list-toolbar.is-board .search-field {
    grid-row: 1;
    grid-column: 1;
  }
}

.seg-count {
  margin-left: 4px;
  font-size: var(--ld-fs-micro);
  opacity: 0.75;
  font-variant-numeric: tabular-nums;
}

.tag-filter {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: var(--ld-space-4) var(--ld-page-gutter) var(--ld-space-8);
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 24px;
  padding: 1px var(--ld-space-8);
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: 999px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.filter-chip:hover {
  border-color: var(--ld-accent);
}

.filter-chip.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-stroke);
  color: var(--ld-on-accent);
}

.filter-chip.is-clear {
  background-color: transparent;
  border-style: dashed;
  color: var(--ld-danger-text);
}

.filter-chip.is-clear:hover {
  border-color: var(--ld-danger);
}

.filter-count {
  opacity: 0.7;
}

.link-btn {
  padding: 0;
  background: transparent;
  border: none;
  font-size: var(--ld-fs-caption);
  color: var(--ld-accent-deep);
  text-decoration: underline;
  cursor: pointer;
}

.list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--ld-space-4) var(--ld-page-gutter) var(--ld-space-24);
}

.quick-add {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--ld-space-8);
  margin: 0 var(--ld-page-gutter) var(--ld-space-14);
  padding: 0 var(--ld-space-12);
  min-height: 44px;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
}

.quick-add:focus-within {
  border-color: var(--ld-accent);
}

.quick-add-plus {
  flex-shrink: 0;
  background-color: var(--ld-accent);
}

.quick-add-input {
  flex: 1;
  min-width: 0;
  height: 42px;
  padding: 0;
  background: transparent;
  border: 0;
  outline: none;
  font: inherit;
  font-size: var(--ld-fs-body);
  color: var(--ld-ink);
}

.quick-add-input::placeholder {
  color: var(--ld-muted);
}

.quick-add-btn {
  flex-shrink: 0;
  padding: 5px var(--ld-space-10);
  background-color: var(--ld-accent);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  font: inherit;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--ld-on-accent);
  cursor: pointer;
}

.list-error {
  margin-bottom: var(--ld-space-10);
  padding: var(--ld-space-8);
  font-size: var(--ld-fs-caption);
  color: var(--ld-danger-deep);
  background-color: var(--ld-danger-soft);
  border: 1px solid var(--ld-danger);
}

.detail-pane {
  flex: 0 0 var(--detail-w);
  width: var(--detail-w);
  min-width: 0;
}
</style>
