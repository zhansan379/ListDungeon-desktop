<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { getDatabase } from '@/platform/db';
import {
  createTask,
  completeTask,
  deleteTask as deleteTaskCommand,
  toggleTaskStep as toggleTaskStepCommand,
} from '@/data/commands/taskCommands';
import { readActiveFocus } from '@/data/services/focusService';
import {
  activeElapsedMs,
  activeRemainingMs,
  formatClock,
  formatCountdown,
  isFlowState,
  workOvertimeMs,
  type ActiveFocusTimer,
} from '@/domain/focus';
import { listTaskItems, type TaskListItem } from '@/data/services/taskService';
import { makeCommandContext } from '@/platform/appContext';
import { parseTaskTags } from '@/domain/taskMeta';
import { isTaskStarted } from '@/domain/taskSchedule';
import { getTimeZone } from '@/platform/device';
import { messageOf } from '@/utils/error';
import { storage } from '@/platform/storage';
import { isTauriRuntime } from '@/platform/env';
import {
  FLOATING_WIDGET_MODE_KEY,
  hideFloatingWidget,
  listenFloatingWidgetMode,
  readFloatingWidgetPinned,
  restoreFloatingWidgetPosition,
  setFloatingWidgetPinned,
  trackFloatingWidgetPosition,
  type FloatingWidgetMode,
} from '@/platform/floatingWidget';
import {
  listenQuestsChanged,
  notifyQuestsChanged,
  openFocusPageInMainWindow,
  openTaskInMainWindow,
  startFocusInMainWindow,
} from '@/platform/questSync';

type ThemeId = 'paper' | 'adaptly';

const THEME_KEY = 'listdungeon.theme';
const OPACITY_KEY = 'listdungeon.widgetOpacity';
const CATEGORY_KEY = 'listdungeon.widgetCategory';
const RAIL_AUTO_HIDE_KEY = 'listdungeon.widgetAutoHideRail';
const SHOW_STEPS_KEY = 'listdungeon.widgetShowSteps';
const FOCUS_MINUTES_KEY = 'listdungeon.widgetFocusMinutes';
const FOCUS_RING_KEY = 'listdungeon.widgetFocusRing';
const TASK_COLOR_KEY = 'listdungeon.widgetTaskColors';
const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const ALL_KEY = '@all';
const UNTAGGED_KEY = '@untagged';
const TAG_PREFIX = 'tag:';
const POLL_MS = 8_000;

const TASK_COLORS = [
  { key: 'red', label: '红色' },
  { key: 'orange', label: '橙色' },
  { key: 'yellow', label: '黄色' },
  { key: 'green', label: '绿色' },
  { key: 'blue', label: '蓝色' },
  { key: 'purple', label: '紫色' },
] as const;

const FOCUS_MINUTES = [25, 35, 45] as const;

type TaskColorKey = (typeof TASK_COLORS)[number]['key'];

function readTaskColors(): Record<string, string> {
  const stored = storage.getJson<Record<string, string>>(TASK_COLOR_KEY, {});
  return stored && typeof stored === 'object' && !Array.isArray(stored)
    ? stored
    : {};
}

const tasks = ref<TaskListItem[]>([]);
const loading = ref(true);
const error = ref('');
const draft = ref('');
const adding = ref(false);
const completing = ref<string[]>([]);
const stepBusy = ref<string[]>([]);
const deleting = ref(false);
const inputRef = ref<HTMLInputElement | null>(null);
const settingsSliderRef = ref<HTMLInputElement | null>(null);
const menu = ref<{ task: TaskListItem; x: number; y: number } | null>(null);
const colorTarget = ref<TaskListItem | null>(null);
const deleteTarget = ref<TaskListItem | null>(null);
const taskColors = ref<Record<string, string>>(readTaskColors());

const opacity = ref(
  Math.min(100, Math.max(30, storage.getNumber(OPACITY_KEY, 92))),
);
const theme = ref<ThemeId>(
  storage.get(THEME_KEY) === 'adaptly' ? 'adaptly' : 'paper',
);
const activeTab = ref(storage.get(CATEGORY_KEY) || ALL_KEY);
const autoHideRail = ref(storage.get(RAIL_AUTO_HIDE_KEY) !== '0');
const showSteps = ref(storage.get(SHOW_STEPS_KEY) !== '0');
const showFocusRing = ref(storage.get(FOCUS_RING_KEY) !== '0');
const widgetMode = ref<FloatingWidgetMode>(
  storage.get(FLOATING_WIDGET_MODE_KEY) === 'focus' ? 'focus' : 'tasks',
);
const focusTimer = ref<ActiveFocusTimer | null>(null);
const focusNow = ref(Date.now());
const focusStarting = ref(false);
const focusMinutes = ref(
  Math.max(1, Math.min(180, storage.getNumber(FOCUS_MINUTES_KEY, 25))),
);
const hovering = ref(false);
const railVisible = computed(() => !autoHideRail.value || hovering.value);
const settingsOpen = ref(false);
const pinned = ref(true);

const todayLabel = computed(() => {
  const now = new Date();
  const day = new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
  }).format(now);
  const weekday = new Intl.DateTimeFormat('zh-CN', {
    weekday: 'short',
  }).format(now);
  return `${day} · ${weekday}`;
});

const headerIcon = computed(() =>
  widgetMode.value === 'focus' ? 'play' : 'quest',
);

const headerTitle = computed(() =>
  widgetMode.value === 'focus' ? '专注' : '冒险任务',
);

const focusRunning = computed(
  () => focusTimer.value !== null && focusTimer.value.segmentStart !== null,
);

const focusIsFlow = computed(() =>
  focusTimer.value ? isFlowState(focusTimer.value, focusNow.value) : false,
);

const focusElapsed = computed(() =>
  focusTimer.value ? activeElapsedMs(focusTimer.value, focusNow.value) : 0,
);

const focusRemaining = computed(() =>
  focusTimer.value ? activeRemainingMs(focusTimer.value, focusNow.value) : 0,
);

const focusOvertime = computed(() => {
  const timer = focusTimer.value;
  if (!timer) return 0;
  return workOvertimeMs(focusElapsed.value, timer.mode, timer.plannedMs);
});

const focusClock = computed(() => {
  const timer = focusTimer.value;
  if (!timer) return '00:00';
  if (focusIsFlow.value) return formatClock(focusOvertime.value);
  if (timer.mode === 'countdown') return formatCountdown(focusRemaining.value);
  return formatClock(focusElapsed.value);
});

const focusProgress = computed(() => {
  const timer = focusTimer.value;
  if (!timer) return 0;
  if (focusIsFlow.value) return 0;
  if (timer.mode !== 'countdown' || timer.plannedMs <= 0) return 1;
  return Math.max(0, Math.min(1, 1 - focusElapsed.value / timer.plannedMs));
});

const focusRingOffset = computed(
  () => RING_CIRCUMFERENCE * (1 - focusProgress.value),
);

const focusStatus = computed(() => {
  const timer = focusTimer.value;
  if (!timer) return focusStarting.value ? '开始中' : '等待开始';
  if (timer.phase === 'break') {
    return focusRunning.value ? '休息中' : '休息已暂停';
  }
  if (!focusRunning.value) return '已暂停';
  if (focusIsFlow.value) return '心流中';
  return '进行中';
});

const headerSub = computed(() =>
  widgetMode.value === 'focus' ? focusStatus.value : todayLabel.value,
);

interface CategoryTab {
  key: string;
  label: string;
  count: number;
}

/**
 * 标签是筛选维度而不是归属：一个任务带几个标签，就同时出现在几个分类里。
 * 「全部」只按任务本身列出一次，「无标签」收没有标签的任务。
 */
const categoryTabs = computed<CategoryTab[]>(() => {
  const counts = new Map<string, number>();
  let untagged = 0;
  for (const task of tasks.value) {
    const tags = parseTaskTags(task.tags);
    if (tags.length === 0) {
      untagged += 1;
      continue;
    }
    for (const tag of tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  const tabs: CategoryTab[] = [
    { key: ALL_KEY, label: '全部', count: tasks.value.length },
    ...[...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([tag, count]) => ({
        key: `${TAG_PREFIX}${tag}`,
        label: tag,
        count,
      })),
  ];
  if (untagged > 0) {
    tabs.push({ key: UNTAGGED_KEY, label: '无标签', count: untagged });
  }
  return tabs;
});

const activeTabMeta = computed(
  () =>
    categoryTabs.value.find((tab) => tab.key === activeTab.value) ??
    categoryTabs.value[0],
);

const tabTasks = computed(() => {
  if (activeTab.value === ALL_KEY) return tasks.value;
  if (activeTab.value === UNTAGGED_KEY) {
    return tasks.value.filter((task) => parseTaskTags(task.tags).length === 0);
  }
  if (!activeTab.value.startsWith(TAG_PREFIX)) return tasks.value;
  const tag = activeTab.value.slice(TAG_PREFIX.length);
  return tasks.value.filter((task) => parseTaskTags(task.tags).includes(tag));
});

const emptyText = computed(() =>
  activeTab.value === ALL_KEY
    ? '今天没有待办，享受片刻清闲。'
    : '这个分类还没有待办。',
);

function selectTab(key: string): void {
  activeTab.value = key;
}

function taskTagTitle(task: TaskListItem): string {
  return parseTaskTags(task.tags).join(' · ');
}

function colorOf(taskId: string): TaskColorKey | 'none' {
  const value = taskColors.value[taskId];
  const matched = TASK_COLORS.find((color) => color.key === value);
  return matched ? matched.key : 'none';
}

function taskColorClass(taskId: string): string {
  const color = colorOf(taskId);
  return color === 'none' ? '' : `is-color-${color}`;
}

function setTaskColor(taskId: string, color: TaskColorKey | 'none'): void {
  const next = { ...taskColors.value };
  if (color === 'none') delete next[taskId];
  else next[taskId] = color;
  taskColors.value = next;
  storage.setJson(TASK_COLOR_KEY, next);
  colorTarget.value = null;
}

function removeTaskColor(taskId: string): void {
  if (!taskColors.value[taskId]) return;
  const next = { ...taskColors.value };
  delete next[taskId];
  taskColors.value = next;
  storage.setJson(TASK_COLOR_KEY, next);
}

const MENU_WIDTH = 152;
const MENU_HEIGHT = 176;

function openMenu(task: TaskListItem, event: MouseEvent): void {
  const x = Math.max(
    4,
    Math.min(event.clientX, window.innerWidth - MENU_WIDTH - 4),
  );
  const y = Math.max(
    4,
    Math.min(event.clientY, window.innerHeight - MENU_HEIGHT - 4),
  );
  menu.value = { task, x, y };
}

function closeMenu(): void {
  menu.value = null;
}

function closeDialogs(): void {
  settingsOpen.value = false;
  colorTarget.value = null;
  deleteTarget.value = null;
}

function openColor(task: TaskListItem): void {
  closeDialogs();
  closeMenu();
  colorTarget.value = task;
}

function askDelete(task: TaskListItem): void {
  closeDialogs();
  closeMenu();
  deleteTarget.value = task;
}

async function confirmDelete(): Promise<void> {
  const task = deleteTarget.value;
  if (!task || deleting.value) return;
  deleting.value = true;
  error.value = '';
  try {
    const db = await getDatabase();
    await deleteTaskCommand(db, makeCommandContext(), task.id);
    removeTaskColor(task.id);
    deleteTarget.value = null;
    await load();
    void notifyQuestsChanged('widget');
  } catch (errorValue) {
    deleteTarget.value = null;
    error.value = messageOf(errorValue);
  } finally {
    deleting.value = false;
  }
}

async function openTaskPage(task: TaskListItem): Promise<void> {
  closeMenu();
  try {
    await openTaskInMainWindow(task.id);
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  }
}

async function startFocus(task: TaskListItem): Promise<void> {
  closeMenu();
  markFocusStarting();
  try {
    await startFocusInMainWindow({
      taskId: task.id,
      taskTitle: task.title,
      tags: parseTaskTags(task.tags),
      minutes: focusMinutes.value,
    });
    setWidgetMode('focus');
  } catch (errorValue) {
    focusStarting.value = false;
    error.value = messageOf(errorValue);
  }
}

let loadingNow = false;

async function load(): Promise<void> {
  if (loadingNow) return;
  loadingNow = true;
  try {
    const db = await getDatabase();
    const rows = await listTaskItems(db, 'open');
    const tz = getTimeZone();
    const now = Date.now();
    tasks.value = rows.filter((task) => isTaskStarted(task.due_at, now, tz));
    error.value = '';
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  } finally {
    loadingNow = false;
    loading.value = false;
  }
}

let lastFocusReadAt = 0;
let focusStartTimer: ReturnType<typeof setTimeout> | null = null;

function markFocusStarting(): void {
  focusStarting.value = true;
  if (focusStartTimer) clearTimeout(focusStartTimer);
  focusStartTimer = setTimeout(() => {
    focusStarting.value = false;
    focusStartTimer = null;
  }, 5_000);
}

async function refreshFocus(): Promise<void> {
  try {
    const db = await getDatabase();
    focusTimer.value = await readActiveFocus(db);
    if (focusTimer.value) {
      focusStarting.value = false;
      if (focusStartTimer) {
        clearTimeout(focusStartTimer);
        focusStartTimer = null;
      }
    }
  } catch (errorValue) {
    console.warn('[ListDungeon] 专注状态读取失败', errorValue);
  } finally {
    focusNow.value = Date.now();
    lastFocusReadAt = Date.now();
  }
}

function applyWidgetMode(mode: FloatingWidgetMode): void {
  widgetMode.value = mode;
  closeMenu();
  if (mode === 'focus') {
    closeDialogs();
    void refreshFocus();
  }
}

function setWidgetMode(mode: FloatingWidgetMode): void {
  applyWidgetMode(mode);
  storage.set(FLOATING_WIDGET_MODE_KEY, mode);
}

async function openFocusPage(): Promise<void> {
  try {
    await openFocusPageInMainWindow();
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  }
}

/** 在标签页里新增时自动带上当前标签，否则新任务会从当前分类里消失。 */
function tagForActiveTab(): string[] {
  if (!activeTab.value.startsWith(TAG_PREFIX)) return [];
  return [activeTab.value.slice(TAG_PREFIX.length)];
}

async function addTask(): Promise<void> {
  const title = draft.value.trim();
  if (!title || adding.value) return;
  adding.value = true;
  error.value = '';
  try {
    const db = await getDatabase();
    await createTask(db, makeCommandContext(), {
      title,
      difficulty: 'normal',
      tags: tagForActiveTab(),
      quadrant: null,
      dueAt: null,
      repeatRule: 'none',
    });
    draft.value = '';
    await load();
    void notifyQuestsChanged('widget');
    await nextTick();
    inputRef.value?.focus();
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  } finally {
    adding.value = false;
  }
}

async function completeRow(task: TaskListItem): Promise<void> {
  if (completing.value.includes(task.id)) return;
  completing.value = [...completing.value, task.id];
  error.value = '';
  try {
    const db = await getDatabase();
    const result = await completeTask(db, makeCommandContext(), {
      taskId: task.id,
    });
    if (result.status === 'not_due') {
      error.value = '还没到开始日';
      return;
    }
    // 先让勾选动画走完，再从列表里移除
    await new Promise((resolve) => setTimeout(resolve, 460));
    await load();
    void notifyQuestsChanged('widget');
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  } finally {
    completing.value = completing.value.filter((id) => id !== task.id);
  }
}

function completeFromMenu(task: TaskListItem): void {
  closeMenu();
  void completeRow(task);
}

async function toggleStep(stepId: string): Promise<void> {
  if (stepBusy.value.includes(stepId)) return;
  stepBusy.value = [...stepBusy.value, stepId];
  error.value = '';
  try {
    const db = await getDatabase();
    await toggleTaskStepCommand(db, makeCommandContext(), stepId);
    await load();
    void notifyQuestsChanged('widget');
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  } finally {
    stepBusy.value = stepBusy.value.filter((id) => id !== stepId);
  }
}

async function togglePinned(): Promise<void> {
  const next = !pinned.value;
  try {
    await setFloatingWidgetPinned(next);
    pinned.value = next;
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  }
}

async function closeWidget(): Promise<void> {
  if (!isTauriRuntime()) {
    window.close();
    return;
  }
  await hideFloatingWidget();
}

function openSettings(): void {
  closeDialogs();
  closeMenu();
  settingsOpen.value = true;
  void nextTick(() => settingsSliderRef.value?.focus());
}

function closeSettings(): void {
  settingsOpen.value = false;
}

function onStorage(event: StorageEvent): void {
  if (event.key === FLOATING_WIDGET_MODE_KEY) {
    applyWidgetMode(event.newValue === 'focus' ? 'focus' : 'tasks');
    return;
  }
  if (event.key !== THEME_KEY) return;
  theme.value = event.newValue === 'adaptly' ? 'adaptly' : 'paper';
}

function onVisibility(): void {
  if (document.visibilityState !== 'visible') return;
  void load();
  if (widgetMode.value === 'focus') void refreshFocus();
}

function onFocus(): void {
  void load();
  if (widgetMode.value === 'focus') void refreshFocus();
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (menu.value) {
    closeMenu();
    return;
  }
  if (settingsOpen.value) {
    closeSettings();
    return;
  }
  if (colorTarget.value) {
    colorTarget.value = null;
    return;
  }
  if (deleteTarget.value) {
    deleteTarget.value = null;
  }
}

function onGlobalClick(): void {
  closeMenu();
}

watch(opacity, (value) => {
  storage.set(OPACITY_KEY, String(Math.round(value)));
});

watch(activeTab, (value) => {
  storage.set(CATEGORY_KEY, value);
});

watch(autoHideRail, (value) => {
  storage.set(RAIL_AUTO_HIDE_KEY, value ? '1' : '0');
});

watch(showSteps, (value) => {
  storage.set(SHOW_STEPS_KEY, value ? '1' : '0');
});

watch(focusMinutes, (value) => {
  storage.set(FOCUS_MINUTES_KEY, String(Math.round(value)));
});

watch(showFocusRing, (value) => {
  storage.set(FOCUS_RING_KEY, value ? '1' : '0');
});

// 当前分类的任务全部完成后，标签会从侧栏消失，自动回到「全部」。
watch(categoryTabs, (tabs) => {
  if (!tabs.some((tab) => tab.key === activeTab.value)) {
    activeTab.value = ALL_KEY;
  }
});

let unlistenMove: (() => void) | null = null;
let unlistenQuests: (() => void) | null = null;
let unlistenMode: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let focusTickTimer: ReturnType<typeof setInterval> | null = null;

onMounted(async () => {
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('click', onGlobalClick);

  if (isTauriRuntime()) {
    try {
      pinned.value = await readFloatingWidgetPinned();
      await restoreFloatingWidgetPosition();
      unlistenMove = await trackFloatingWidgetPosition();
    } catch (errorValue) {
      console.warn('[ListDungeon] 悬浮窗位置读取失败', errorValue);
    }
    unlistenQuests = await listenQuestsChanged('widget', () => {
      void load();
    });
    unlistenMode = await listenFloatingWidgetMode((mode) => {
      applyWidgetMode(mode);
    });
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
  }

  await load();
  if (widgetMode.value === 'focus') await refreshFocus();
  focusTickTimer = setInterval(() => {
    focusNow.value = Date.now();
    if (widgetMode.value === 'focus' && Date.now() - lastFocusReadAt >= 1000) {
      void refreshFocus();
    }
  }, 500);
  inputRef.value?.focus();
});

onUnmounted(() => {
  window.removeEventListener('storage', onStorage);
  window.removeEventListener('focus', onFocus);
  document.removeEventListener('visibilitychange', onVisibility);
  document.removeEventListener('keydown', onKeydown);
  document.removeEventListener('click', onGlobalClick);
  unlistenMove?.();
  unlistenQuests?.();
  unlistenMode?.();
  if (pollTimer) clearInterval(pollTimer);
  if (focusTickTimer) clearInterval(focusTickTimer);
  if (focusStartTimer) clearTimeout(focusStartTimer);
});
</script>

<template>
  <div class="widget-root" :class="`theme-${theme}`">
    <div
      class="widget-frame"
      :style="{ '--wg-alpha': opacity / 100 }"
      @mouseenter="hovering = true"
      @mouseleave="hovering = false"
    >
      <header class="widget-header">
        <div class="widget-drag" data-tauri-drag-region>
          <span class="widget-mark" aria-hidden="true">
            <PixelIcon :name="headerIcon" :size="15" />
          </span>
          <span class="widget-heading">
            <span class="widget-title">{{ headerTitle }}</span>
            <span class="widget-date">{{ headerSub }}</span>
          </span>
        </div>
        <div class="widget-actions">
          <button
            v-if="widgetMode === 'focus'"
            type="button"
            class="widget-action"
            title="返回任务列表"
            aria-label="返回任务列表"
            @click="setWidgetMode('tasks')"
          >
            <PixelIcon name="list" :size="13" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="widget-action"
            title="显示设置"
            aria-label="显示设置"
            @click="openSettings"
          >
            <PixelIcon name="settings" :size="13" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="widget-action"
            :class="{ 'is-active': pinned }"
            :title="pinned ? '取消置顶' : '置顶窗口'"
            :aria-pressed="pinned"
            @click="togglePinned"
          >
            <PixelIcon name="pin" :size="13" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="widget-action"
            title="收起悬浮窗"
            @click="closeWidget"
          >
            <PixelIcon name="close" :size="13" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div v-if="widgetMode === 'tasks'" class="widget-body">
        <nav
          class="widget-rail"
          :class="{ 'is-hidden': !railVisible }"
          :inert="!railVisible"
          :aria-hidden="!railVisible"
          aria-label="标签分类"
        >
          <div class="widget-rail-inner">
            <button
              v-for="tab in categoryTabs"
              :key="tab.key"
              type="button"
              class="widget-tab"
              :class="{ 'is-active': activeTab === tab.key }"
              :title="`${tab.label} · ${tab.count} 项`"
              :aria-label="`${tab.label}，${tab.count} 项`"
              :aria-pressed="activeTab === tab.key"
              @click="selectTab(tab.key)"
            >
              <span class="widget-tab-label">{{ tab.label }}</span>
            </button>
          </div>
        </nav>

        <div class="widget-content">
          <div class="widget-section-head">
            <span class="widget-section-icon" aria-hidden="true">
              <PixelIcon name="list" :size="12" />
            </span>
            <span class="widget-section-name">{{
              activeTabMeta?.label ?? '全部'
            }}</span>
            <span class="widget-section-count">{{ tabTasks.length }}</span>
          </div>

          <form class="widget-add" @submit.prevent="addTask">
            <span class="widget-add-icon" aria-hidden="true">
              <PixelIcon name="plus" :size="13" />
            </span>
            <input
              ref="inputRef"
              v-model="draft"
              class="widget-add-input"
              type="text"
              maxlength="80"
              placeholder="添加待办，回车保存"
              :disabled="adding"
            />
          </form>

          <div v-if="error" class="widget-error" role="alert">
            {{ error }}
          </div>

          <div class="widget-list" @scroll="closeMenu">
            <div v-if="loading && tasks.length === 0" class="widget-empty">
              正在读取待办…
            </div>
            <ul v-else-if="tabTasks.length > 0" class="widget-tasks">
              <li
                v-for="task in tabTasks"
                :key="task.id"
                class="widget-task"
                :class="[
                  taskColorClass(task.id),
                  {
                    'is-completing': completing.includes(task.id),
                    'is-menu-open': menu?.task.id === task.id,
                  },
                ]"
                :title="taskTagTitle(task)"
                @contextmenu.prevent="openMenu(task, $event)"
              >
                <button
                  type="button"
                  class="widget-check"
                  :class="{
                    'is-checked': completing.includes(task.id),
                  }"
                  role="checkbox"
                  :aria-checked="completing.includes(task.id)"
                  :aria-label="`完成任务：${task.title}`"
                  @click="completeRow(task)"
                >
                  <PixelIcon
                    v-if="completing.includes(task.id)"
                    name="check"
                    :size="10"
                    aria-hidden="true"
                  />
                </button>
                <div class="widget-task-body">
                  <span class="widget-task-title">{{ task.title }}</span>
                  <div
                    v-if="showSteps && task.steps.length > 0"
                    class="widget-steps"
                  >
                    <button
                      v-for="step in task.steps"
                      :key="step.id"
                      type="button"
                      class="widget-step"
                      :class="{
                        'is-done': step.done === 1,
                        'is-busy': stepBusy.includes(step.id),
                      }"
                      role="checkbox"
                      :aria-checked="step.done === 1"
                      :aria-label="
                        step.done === 1
                          ? `撤销完成步骤：${step.title}`
                          : `完成步骤：${step.title}`
                      "
                      @click="toggleStep(step.id)"
                    >
                      <span
                        class="widget-step-check"
                        :class="{ 'is-done': step.done === 1 }"
                      >
                        <PixelIcon
                          v-if="step.done === 1"
                          name="check"
                          :size="8"
                          aria-hidden="true"
                        />
                      </span>
                      <span
                        class="widget-step-title"
                        :class="{ 'is-done': step.done === 1 }"
                      >
                        {{ step.title }}
                      </span>
                    </button>
                  </div>
                </div>
              </li>
            </ul>
            <div v-else class="widget-empty">{{ emptyText }}</div>
          </div>
        </div>
      </div>

      <div v-else class="widget-focus">
        <template v-if="focusTimer">
          <div class="widget-focus-task">
            {{ focusTimer.taskTitle || '自由专注' }}
          </div>
          <div
            class="widget-focus-ring"
            :class="{
              'is-plain': !showFocusRing || focusTimer.mode !== 'countdown',
            }"
          >
            <svg
              v-if="showFocusRing && focusTimer.mode === 'countdown'"
              class="widget-ring"
              viewBox="0 0 120 120"
              aria-hidden="true"
            >
              <circle class="widget-ring-track" cx="60" cy="60" r="52" />
              <circle
                class="widget-ring-progress"
                cx="60"
                cy="60"
                r="52"
                :style="{
                  strokeDasharray: `${RING_CIRCUMFERENCE}`,
                  strokeDashoffset: `${focusRingOffset}`,
                }"
              />
            </svg>
            <span
              class="widget-focus-clock"
              :class="{
                'is-flow': focusIsFlow,
                'is-long': focusClock.length > 5,
              }"
            >
              {{ focusClock }}
            </span>
          </div>
          <div class="widget-focus-status">{{ focusStatus }}</div>
          <button
            type="button"
            class="widget-choice widget-focus-open"
            @click="openFocusPage"
          >
            打开专注页
          </button>
        </template>
        <div v-else class="widget-focus-empty">
          <div class="widget-focus-task">
            {{ focusStarting ? '正在开始专注…' : '当前没有进行中的专注' }}
          </div>
          <button
            type="button"
            class="widget-choice widget-focus-open"
            @click="openFocusPage"
          >
            去专注页
          </button>
        </div>
        <div v-if="error" class="widget-error" role="alert">
          {{ error }}
        </div>
      </div>

      <div
        v-if="menu"
        class="widget-menu"
        role="menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @click.stop
        @contextmenu.prevent
        @mouseleave="closeMenu"
      >
        <button
          type="button"
          class="widget-menu-item"
          role="menuitem"
          @click="completeFromMenu(menu.task)"
        >
          完成
        </button>
        <button
          type="button"
          class="widget-menu-item"
          role="menuitem"
          @click="startFocus(menu.task)"
        >
          开始专注 {{ focusMinutes }} 分钟
        </button>
        <button
          type="button"
          class="widget-menu-item"
          role="menuitem"
          @click="openTaskPage(menu.task)"
        >
          打开页面
        </button>
        <button
          type="button"
          class="widget-menu-item"
          role="menuitem"
          @click="openColor(menu.task)"
        >
          修改背景颜色
        </button>
        <div class="widget-menu-line" />
        <button
          type="button"
          class="widget-menu-item is-danger"
          role="menuitem"
          @click="askDelete(menu.task)"
        >
          删除
        </button>
      </div>

      <div
        v-if="settingsOpen"
        class="widget-overlay"
        @click.self="closeSettings"
      >
        <div
          class="widget-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="widget-settings-title"
        >
          <div class="widget-dialog-head">
            <span id="widget-settings-title">显示设置</span>
            <button
              type="button"
              class="widget-action"
              title="关闭"
              aria-label="关闭设置"
              @click="closeSettings"
            >
              <PixelIcon name="close" :size="12" aria-hidden="true" />
            </button>
          </div>
          <div class="widget-setting-row">
            <span class="widget-setting-label">
              <PixelIcon name="drop" :size="12" aria-hidden="true" />
              <span>透明度</span>
            </span>
            <span class="widget-setting-value">{{ opacity }}%</span>
          </div>
          <input
            ref="settingsSliderRef"
            v-model.number="opacity"
            class="widget-opacity"
            type="range"
            min="30"
            max="100"
            step="1"
            aria-label="调整透明度"
          />
          <div class="widget-setting-divider" />
          <label class="widget-setting-toggle">
            <span class="widget-setting-label">自动隐藏分类栏</span>
            <input
              v-model="autoHideRail"
              class="widget-checkbox"
              type="checkbox"
            />
          </label>
          <label class="widget-setting-toggle">
            <span class="widget-setting-label">显示子任务</span>
            <input
              v-model="showSteps"
              class="widget-checkbox"
              type="checkbox"
            />
          </label>
          <label class="widget-setting-toggle">
            <span class="widget-setting-label">环形倒计时</span>
            <input
              v-model="showFocusRing"
              class="widget-checkbox"
              type="checkbox"
            />
          </label>
          <div class="widget-setting-divider" />
          <div class="widget-setting-row">
            <span class="widget-setting-label">默认专注</span>
            <span class="widget-setting-value">{{ focusMinutes }} 分钟</span>
          </div>
          <div class="widget-duration-row">
            <button
              v-for="minutes in FOCUS_MINUTES"
              :key="minutes"
              type="button"
              class="widget-duration"
              :class="{ 'is-active': focusMinutes === minutes }"
              :aria-pressed="focusMinutes === minutes"
              :title="`${minutes} 分钟`"
              @click="focusMinutes = minutes"
            >
              {{ minutes }}
            </button>
          </div>
        </div>
      </div>

      <div
        v-if="colorTarget"
        class="widget-overlay"
        @click.self="colorTarget = null"
      >
        <div
          class="widget-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="widget-color-title"
        >
          <div class="widget-dialog-head">
            <span id="widget-color-title">背景颜色</span>
            <button
              type="button"
              class="widget-action"
              title="关闭"
              aria-label="关闭颜色选择"
              @click="colorTarget = null"
            >
              <PixelIcon name="close" :size="12" aria-hidden="true" />
            </button>
          </div>
          <div class="widget-color-grid">
            <button
              type="button"
              class="widget-color is-none"
              :class="{
                'is-selected': colorOf(colorTarget.id) === 'none',
              }"
              title="无颜色"
              aria-label="无颜色"
              @click="setTaskColor(colorTarget.id, 'none')"
            >
              <PixelIcon name="close" :size="10" aria-hidden="true" />
            </button>
            <button
              v-for="color in TASK_COLORS"
              :key="color.key"
              type="button"
              class="widget-color"
              :class="[
                `is-${color.key}`,
                {
                  'is-selected': colorOf(colorTarget.id) === color.key,
                },
              ]"
              :title="color.label"
              :aria-label="color.label"
              @click="setTaskColor(colorTarget.id, color.key)"
            />
          </div>
        </div>
      </div>

      <div
        v-if="deleteTarget"
        class="widget-overlay"
        @click.self="deleteTarget = null"
      >
        <div
          class="widget-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="widget-delete-title"
        >
          <div class="widget-dialog-head">
            <span id="widget-delete-title">删除任务</span>
            <button
              type="button"
              class="widget-action"
              title="关闭"
              aria-label="关闭删除确认"
              @click="deleteTarget = null"
            >
              <PixelIcon name="close" :size="12" aria-hidden="true" />
            </button>
          </div>
          <p class="widget-dialog-text">
            「{{ deleteTarget.title }}」会移出列表；历史与经验保留。
          </p>
          <div class="widget-dialog-actions">
            <button
              type="button"
              class="widget-choice"
              @click="deleteTarget = null"
            >
              取消
            </button>
            <button
              type="button"
              class="widget-choice is-danger"
              :disabled="deleting"
              @click="confirmDelete"
            >
              {{ deleting ? '删除中…' : '删除' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.widget-root {
  --wg-accent: #9aae8f;
  --wg-accent-ink: #1b2118;
  --wg-text: rgba(255, 255, 255, 0.94);
  --wg-muted: rgba(255, 255, 255, 0.58);
  --wg-line: rgba(255, 255, 255, 0.12);
  --wg-thumb-ring: rgba(16, 20, 14, 0.82);
  --wg-dialog: #1e231a;
  width: 100%;
  height: 100%;
  font-family:
    'Fusion Pixel', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC',
    sans-serif;
  -webkit-font-smoothing: none;
  text-rendering: geometricPrecision;
  color: var(--wg-text);
}

.widget-root.theme-adaptly {
  --wg-accent: #7c8bff;
  --wg-accent-ink: #10122b;
  --wg-thumb-ring: rgba(10, 12, 32, 0.85);
  --wg-dialog: #141734;
  font-family:
    'Inter', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', system-ui,
    sans-serif;
  -webkit-font-smoothing: auto;
  text-rendering: auto;
}

.widget-frame {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 0;
  background:
    radial-gradient(
      circle at 100% 0,
      rgba(154, 174, 143, 0.22) 0,
      rgba(154, 174, 143, 0) 42%
    ),
    linear-gradient(
      155deg,
      rgba(62, 72, 56, calc(var(--wg-alpha) * 0.94)),
      rgba(24, 29, 22, calc(var(--wg-alpha) * 0.97))
    );
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.widget-root.theme-adaptly .widget-frame {
  background:
    radial-gradient(
      circle at 100% 0,
      rgba(124, 139, 255, 0.28) 0,
      rgba(124, 139, 255, 0) 42%
    ),
    linear-gradient(
      155deg,
      rgba(40, 44, 98, calc(var(--wg-alpha) * 0.94)),
      rgba(18, 20, 46, calc(var(--wg-alpha) * 0.97))
    );
}

.widget-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 11px 10px 9px 13px;
}

.widget-drag {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 9px;
  min-width: 0;
  cursor: grab;
}

.widget-drag:active {
  cursor: grabbing;
}

.widget-mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 0;
  background-color: rgba(255, 255, 255, 0.12);
}

.widget-heading {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.widget-title {
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  letter-spacing: 1px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.widget-date {
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.widget-actions {
  display: flex;
  flex: none;
  gap: 2px;
}

.widget-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  background-color: transparent;
  border: 1px solid transparent;
  border-radius: 0;
  cursor: pointer;
}

.widget-action:hover {
  background-color: rgba(255, 255, 255, 0.12);
}

.widget-action.is-active {
  background-color: rgba(255, 255, 255, 0.16);
  border-color: rgba(255, 255, 255, 0.2);
}

.widget-action.is-active :deep(.pxi) {
  background-color: var(--wg-accent);
}

.widget-frame :deep(.pxi) {
  background-color: rgba(255, 255, 255, 0.86);
}

.widget-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.widget-rail {
  flex: 0 0 88px;
  width: 88px;
  min-height: 0;
  overflow: hidden;
  opacity: 1;
  transition:
    flex-basis var(--ld-dur-move) var(--ld-ease-travel),
    width var(--ld-dur-move) var(--ld-ease-travel),
    opacity var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.widget-rail.is-hidden {
  flex-basis: 0;
  width: 0;
  opacity: 0;
}

.widget-rail-inner {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 88px;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 0 6px;
  background-color: rgba(0, 0, 0, 0.1);
  border-right: 1px solid var(--wg-line);
}

.widget-rail-inner::-webkit-scrollbar {
  width: 6px;
}

.widget-rail-inner::-webkit-scrollbar-thumb {
  background-color: rgba(255, 255, 255, 0.16);
}

.widget-tab {
  display: flex;
  flex: none;
  align-items: center;
  width: 100%;
  padding: 9px 10px;
  background-color: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 0;
  font-size: var(--ld-fs-micro);
  line-height: 1.2;
  text-align: left;
  color: rgba(255, 255, 255, 0.72);
  cursor: pointer;
}

.widget-tab:hover {
  background-color: rgba(255, 255, 255, 0.12);
  border-color: rgba(255, 255, 255, 0.16);
  color: #fff;
}

.widget-tab.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
  font-weight: 700;
}

.widget-tab-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.widget-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.widget-section-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 9px 12px 4px;
}

.widget-section-icon {
  display: inline-flex;
  flex: none;
  opacity: 0.8;
}

.widget-section-name {
  overflow: hidden;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  letter-spacing: 1px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.widget-section-count {
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--wg-muted);
}

.widget-add {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 7px;
  height: 34px;
  margin: 4px 10px 8px;
  padding: 0 9px;
  background-color: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 0;
  transition:
    background-color var(--ld-dur-feedback) var(--ld-ease-feedback),
    border-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.widget-add:focus-within {
  background-color: rgba(255, 255, 255, 0.12);
  border-color: var(--wg-accent);
}

.widget-add-icon {
  display: inline-flex;
  flex: none;
  opacity: 0.72;
}

.widget-add-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  background: transparent;
  border: 0;
  outline: none;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: #fff;
}

.widget-add-input::placeholder {
  color: var(--wg-muted);
}

.widget-error {
  flex-shrink: 0;
  margin: 0 10px 8px;
  padding: 6px 9px;
  background-color: rgba(224, 90, 78, 0.18);
  border: 1px solid rgba(224, 90, 78, 0.45);
  border-radius: 0;
  font-size: var(--ld-fs-micro);
  color: #ffd9d4;
}

.widget-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 10px;
}

.widget-list::-webkit-scrollbar {
  width: 8px;
}

.widget-list::-webkit-scrollbar-thumb {
  background-color: rgba(255, 255, 255, 0.16);
  border: 2px solid transparent;
  background-clip: content-box;
}

.widget-list::-webkit-scrollbar-thumb:hover {
  background-color: rgba(255, 255, 255, 0.28);
}

.widget-tasks {
  margin: 0;
  padding: 0;
  list-style: none;
}

.widget-task {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 7px 8px;
  border-radius: 0;
  transition:
    background-color var(--ld-dur-feedback) var(--ld-ease-feedback),
    opacity var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.widget-task:hover {
  background-color: rgba(255, 255, 255, 0.07);
}

.widget-task.is-color-red {
  background-color: rgba(224, 90, 78, 0.2);
}

.widget-task.is-color-orange {
  background-color: rgba(224, 162, 50, 0.2);
}

.widget-task.is-color-yellow {
  background-color: rgba(219, 195, 58, 0.18);
}

.widget-task.is-color-green {
  background-color: rgba(31, 138, 91, 0.22);
}

.widget-task.is-color-blue {
  background-color: rgba(67, 87, 248, 0.22);
}

.widget-task.is-color-purple {
  background-color: rgba(139, 124, 255, 0.22);
}

.widget-task.is-menu-open {
  outline: 1px solid var(--wg-accent);
  outline-offset: -1px;
}

.widget-task.is-completing {
  opacity: 0.6;
}

.widget-task.is-completing .widget-task-title {
  color: var(--wg-muted);
  text-decoration: line-through;
}

.widget-check {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  padding: 0;
  background-color: transparent;
  border: 1.5px solid rgba(255, 255, 255, 0.55);
  border-radius: 0;
  cursor: pointer;
  transition:
    background-color var(--ld-dur-feedback) var(--ld-ease-feedback),
    border-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.widget-check:hover {
  border-color: var(--wg-accent);
}

.widget-check.is-checked {
  background-color: var(--wg-accent);
  border-color: var(--wg-accent);
}

.widget-check.is-checked :deep(.pxi) {
  background-color: var(--wg-accent-ink);
}

.widget-task-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.widget-task-title {
  font-size: var(--ld-fs-body-sm);
  line-height: 1.45;
  word-break: break-word;
}

.widget-steps {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 3px;
}

.widget-step {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  width: 100%;
  padding: 1px 0;
  background-color: transparent;
  border: 0;
  font: inherit;
  text-align: left;
  color: var(--wg-muted);
  cursor: pointer;
}

.widget-step.is-busy {
  opacity: 0.5;
}

.widget-step-check {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 13px;
  margin-top: 2px;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: 0;
}

.widget-step-check.is-done {
  background-color: var(--wg-accent);
  border-color: var(--wg-accent);
}

.widget-step-check.is-done :deep(.pxi) {
  background-color: var(--wg-accent-ink);
}

.widget-step-title {
  font-size: var(--ld-fs-micro);
  line-height: 1.45;
  word-break: break-word;
}

.widget-step-title.is-done {
  opacity: 0.6;
  text-decoration: line-through;
}

.widget-step:hover .widget-step-title {
  color: var(--wg-text);
}

.widget-empty {
  padding: 36px 16px;
  font-size: var(--ld-fs-caption);
  text-align: center;
  color: var(--wg-muted);
}

.widget-focus {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 0;
  padding: 4px 18px 22px;
}

.widget-focus-task {
  max-width: 100%;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  line-height: 1.5;
  text-align: center;
  word-break: break-word;
  color: var(--wg-text);
}

.widget-focus-ring {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 160px;
  height: 160px;
  margin: 4px 0;
}

.widget-focus-ring.is-plain {
  width: auto;
  height: auto;
  min-height: 64px;
}

.widget-ring {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.widget-ring-track {
  fill: none;
  stroke: rgba(255, 255, 255, 0.12);
  stroke-width: 8;
}

.widget-ring-progress {
  fill: none;
  stroke: var(--wg-accent);
  stroke-width: 8;
  stroke-linecap: butt;
  transition: stroke-dashoffset 0.45s linear;
}

.widget-focus-clock {
  position: relative;
  z-index: 1;
  font-size: var(--ld-fs-timer);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: 1px;
  color: var(--wg-text);
}

.widget-focus-clock.is-flow {
  color: var(--wg-accent);
}

.widget-focus-clock.is-long {
  font-size: var(--ld-fs-hero);
}

.widget-focus-status {
  font-size: var(--ld-fs-caption);
  letter-spacing: 1px;
  color: var(--wg-muted);
}

.widget-choice.widget-focus-open {
  flex: none;
  min-width: 96px;
  min-height: 30px;
  padding: 0 14px;
}

.widget-focus-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  text-align: center;
}

.widget-focus .widget-error {
  width: 100%;
  margin: 2px 0 0;
}

.widget-menu {
  position: absolute;
  z-index: 12;
  width: 152px;
  padding: 4px;
  background-color: var(--wg-dialog);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 0;
}

.widget-menu-item {
  display: block;
  width: 100%;
  padding: 7px 10px;
  background-color: transparent;
  border: 0;
  font-size: var(--ld-fs-caption);
  text-align: left;
  color: var(--wg-text);
  cursor: pointer;
}

.widget-menu-item:hover {
  background-color: rgba(255, 255, 255, 0.1);
}

.widget-menu-item.is-danger {
  color: #ffb4ab;
}

.widget-menu-item.is-danger:hover {
  background-color: rgba(224, 90, 78, 0.2);
}

.widget-menu-line {
  height: 1px;
  margin: 4px 0;
  background-color: rgba(255, 255, 255, 0.12);
}

.widget-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background-color: rgba(0, 0, 0, 0.42);
}

.widget-dialog {
  width: 100%;
  max-width: 250px;
  max-height: calc(100vh - 36px);
  overflow-y: auto;
  padding: 12px 14px 16px;
  background-color: var(--wg-dialog);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 0;
}

.widget-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  letter-spacing: 1px;
}

.widget-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.widget-setting-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
}

.widget-setting-value {
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--wg-text);
}

.widget-setting-divider {
  height: 1px;
  margin: 12px 0;
  background-color: rgba(255, 255, 255, 0.12);
}

.widget-setting-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
  cursor: pointer;
}

.widget-setting-toggle + .widget-setting-toggle {
  margin-top: 10px;
}

.widget-checkbox {
  position: relative;
  flex: none;
  width: 18px;
  height: 18px;
  margin: 0;
  background-color: transparent;
  border: 1.5px solid rgba(255, 255, 255, 0.55);
  border-radius: 0;
  cursor: pointer;
  appearance: none;
}

.widget-checkbox:checked {
  background-color: var(--wg-accent);
  border-color: var(--wg-accent);
}

.widget-checkbox:checked::after {
  content: '';
  position: absolute;
  top: 1px;
  left: 5px;
  width: 4px;
  height: 9px;
  border-right: 2px solid var(--wg-accent-ink);
  border-bottom: 2px solid var(--wg-accent-ink);
  transform: rotate(45deg);
}

.widget-duration-row {
  display: flex;
  gap: 6px;
}

.widget-duration {
  flex: 1;
  min-height: 26px;
  background-color: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 0;
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
  cursor: pointer;
}

.widget-duration:hover {
  background-color: rgba(255, 255, 255, 0.12);
  color: var(--wg-text);
}

.widget-duration.is-active {
  background-color: var(--wg-accent);
  border-color: var(--wg-accent);
  color: var(--wg-accent-ink);
  font-weight: 700;
}

.widget-dialog-text {
  margin: 0 0 14px;
  font-size: var(--ld-fs-caption);
  line-height: 1.6;
  word-break: break-word;
  color: var(--wg-muted);
}

.widget-dialog-actions {
  display: flex;
  gap: 8px;
}

.widget-choice {
  flex: 1;
  min-height: 30px;
  background-color: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 0;
  font-size: var(--ld-fs-caption);
  color: var(--wg-text);
  cursor: pointer;
}

.widget-choice:hover {
  background-color: rgba(255, 255, 255, 0.14);
}

.widget-choice.is-danger {
  background-color: rgba(224, 90, 78, 0.2);
  border-color: rgba(224, 90, 78, 0.5);
  color: #ffd9d4;
}

.widget-choice.is-danger:hover {
  background-color: rgba(224, 90, 78, 0.3);
}

.widget-choice:disabled {
  opacity: 0.6;
  cursor: default;
}

.widget-color-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.widget-color {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 0;
  cursor: pointer;
}

.widget-color.is-selected {
  box-shadow: inset 0 0 0 2px #fff;
}

.widget-color.is-none {
  background-color: transparent;
  border-style: dashed;
}

.widget-color.is-red {
  background-color: #e05a4e;
}

.widget-color.is-orange {
  background-color: #e0a232;
}

.widget-color.is-yellow {
  background-color: #dbc33a;
}

.widget-color.is-green {
  background-color: #1f8a5b;
}

.widget-color.is-blue {
  background-color: #4357f8;
}

.widget-color.is-purple {
  background-color: #8b7cff;
}

.widget-color.is-none :deep(.pxi) {
  opacity: 0.6;
}

.widget-opacity {
  display: block;
  width: 100%;
  height: 18px;
  margin: 0;
  background: transparent;
  accent-color: var(--wg-accent);
  cursor: pointer;
  appearance: none;
}

.widget-opacity::-webkit-slider-runnable-track {
  height: 4px;
  background-color: rgba(255, 255, 255, 0.18);
  border-radius: 0;
}

.widget-opacity::-webkit-slider-thumb {
  width: 14px;
  height: 14px;
  margin-top: -5px;
  background-color: var(--wg-accent);
  border: 2px solid var(--wg-thumb-ring);
  border-radius: 0;
  appearance: none;
}

.widget-root button:focus-visible,
.widget-root .widget-opacity:focus-visible,
.widget-root .widget-checkbox:focus-visible {
  outline: 2px solid var(--wg-accent);
  outline-offset: 1px;
}
</style>
