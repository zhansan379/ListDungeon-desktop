<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import WidgetTaskPanel from './WidgetTaskPanel.vue';
import WidgetFocusPanel from './WidgetFocusPanel.vue';
import WidgetSettingsDialog from './WidgetSettingsDialog.vue';
import { useWidgetFocus } from './useWidgetFocus';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import type { TaskListItem } from '@/data/services/taskService';
import { parseTaskTags } from '@/domain/taskMeta';
import { messageOf } from '@/utils/error';
import { storage } from '@/platform/storage';
import {
  WIDGET_SHOW_QUADRANTS_KEY,
  readWidgetShowQuadrants,
} from '@/platform/quadrantPref';
import { useQuadrantEnabled } from '@/composables/useQuadrantEnabled';
import { isTauriRuntime } from '@/platform/env';
import {
  FLOATING_WIDGET_HEIGHT,
  FLOATING_WIDGET_MODE_KEY,
  hideFloatingWidget,
  listenFloatingWidgetMode,
  readFloatingWidgetPinned,
  resizeFloatingWidget,
  restoreFloatingWidgetPosition,
  setFloatingWidgetPinned,
  trackFloatingWidgetPosition,
  type FloatingWidgetMode,
} from '@/platform/floatingWidget';
import {
  openFocusPageInMainWindow,
  openTaskInMainWindow,
} from '@/platform/questSync';
import {
  sendFocusCommand,
  type FocusCommand,
  type FocusCommandOptions,
} from '@/platform/focusSync';

type ThemeId = 'paper' | 'adaptly';

const { t, locale } = useI18n();
const { labels } = useUiMode();

const THEME_KEY = 'listdungeon.theme';
const OPACITY_KEY = 'listdungeon.widgetOpacity';
const RAIL_AUTO_HIDE_KEY = 'listdungeon.widgetAutoHideRail';
const SHOW_STEPS_KEY = 'listdungeon.widgetShowSteps';
const FOCUS_MINUTES_KEY = 'listdungeon.widgetFocusMinutes';
const FOCUS_RING_KEY = 'listdungeon.widgetFocusRing';
const FOCUS_AUTO_HIDE_KEY = 'listdungeon.widgetFocusAutoHide';

const opacity = ref(
  Math.min(100, Math.max(30, storage.getNumber(OPACITY_KEY, 92))),
);
const theme = ref<ThemeId>(
  storage.get(THEME_KEY) === 'adaptly' ? 'adaptly' : 'paper',
);
const autoHideRail = ref(storage.get(RAIL_AUTO_HIDE_KEY) !== '0');
const showSteps = ref(storage.get(SHOW_STEPS_KEY) !== '0');
const showQuadrants = ref(readWidgetShowQuadrants());
const { enabled: quadrantEnabled } = useQuadrantEnabled();
const showFocusRing = ref(storage.get(FOCUS_RING_KEY) !== '0');
const focusAutoHide = ref(storage.get(FOCUS_AUTO_HIDE_KEY) !== '0');
const widgetMode = ref<FloatingWidgetMode>(
  storage.get(FLOATING_WIDGET_MODE_KEY) === 'focus' ? 'focus' : 'tasks',
);
const focusMinutes = ref(
  Math.max(1, Math.min(180, storage.getNumber(FOCUS_MINUTES_KEY, 25))),
);
const hovering = ref(false);
const focusInside = ref(false);
const frameRef = ref<HTMLElement | null>(null);
const railVisible = computed(() => !autoHideRail.value || hovering.value);
const settingsOpen = ref(false);
const pinned = ref(true);
const actionError = ref('');
const focusDialogOpen = ref(false);
/** 专注页默认只留任务名和倒计时，鼠标移入或键盘聚焦后再露出按钮。 */
const focusControlsHidden = computed(
  () =>
    widgetMode.value === 'focus' &&
    focusAutoHide.value &&
    !hovering.value &&
    !focusInside.value &&
    !focusDialogOpen.value &&
    !settingsOpen.value,
);
const focusPanel = ref<{
  openSwitch: () => void;
  requestComplete: (event?: MouseEvent) => Promise<void>;
} | null>(null);

const todayLabel = computed(() => {
  const now = new Date();
  const day = new Intl.DateTimeFormat(locale.value, {
    month: 'long',
    day: 'numeric',
  }).format(now);
  const weekday = new Intl.DateTimeFormat(locale.value, {
    weekday: 'short',
  }).format(now);
  return `${day} · ${weekday}`;
});

const headerIcon = computed(() =>
  widgetMode.value === 'focus' ? 'play' : 'quest',
);

const headerTitle = computed(() =>
  widgetMode.value === 'focus' ? t('focus.page.focus') : labels.value.questsNav,
);

const {
  timer: focusTimer,
  starting: focusStarting,
  running: focusRunning,
  isFlow: focusIsFlow,
  breakMs: focusBreakMs,
  clock: focusClock,
  status: focusStatus,
  progress: focusProgress,
  refresh: refreshFocus,
  markStarting,
} = useWidgetFocus({ isActive: () => widgetMode.value === 'focus' });

const headerSub = computed(() =>
  widgetMode.value === 'focus' ? focusStatus.value : todayLabel.value,
);

let resizeFrame = 0;
let appliedHeight = 0;

/** 专注页按内容高度收缩窗口；任务列表仍保留固定高度。 */
function scheduleWidgetResize(): void {
  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    const height =
      widgetMode.value === 'focus'
        ? Math.ceil(frameRef.value?.offsetHeight ?? 0)
        : FLOATING_WIDGET_HEIGHT;
    if (height <= 0 || height === appliedHeight) return;
    appliedHeight = height;
    void resizeFloatingWidget(height).catch((errorValue) => {
      console.warn('[ListDungeon] 悬浮窗尺寸调整失败', errorValue);
    });
  });
}

function applyWidgetMode(mode: FloatingWidgetMode): void {
  widgetMode.value = mode;
  actionError.value = '';
  focusDialogOpen.value = false;
  if (mode === 'focus') void refreshFocus();
  scheduleWidgetResize();
}

function setWidgetMode(mode: FloatingWidgetMode): void {
  applyWidgetMode(mode);
  storage.set(FLOATING_WIDGET_MODE_KEY, mode);
}

/** 从任务菜单开始专注：只在背后起计时，不把主窗口和专注页顶到前面。 */
async function startFocus(task: TaskListItem): Promise<void> {
  actionError.value = '';
  markStarting();
  try {
    await sendFocusCommand('start', {
      taskId: task.id,
      taskTitle: task.title,
      tags: parseTaskTags(task.tags),
      minutes: focusMinutes.value,
    });
    setWidgetMode('focus');
  } catch (errorValue) {
    focusStarting.value = false;
    actionError.value = messageOf(errorValue);
  }
}

/**
 * 已经有专注在跑时，任务菜单不再是「开始」：
 * 换成本轮的下一个任务（计时不重置），或直接回到正在运行的专注视图。
 */
async function focusFromMenu(task: TaskListItem): Promise<void> {
  const timer = focusTimer.value;
  if (!timer) {
    await startFocus(task);
    return;
  }
  if (timer.phase === 'work' && timer.taskId !== task.id) {
    actionError.value = '';
    try {
      await sendFocusCommand('switch', {
        taskId: task.id,
        taskTitle: task.title,
        tags: parseTaskTags(task.tags),
      });
    } catch (errorValue) {
      actionError.value = messageOf(errorValue);
    }
  }
  setWidgetMode('focus');
}

async function openTaskPage(task: TaskListItem): Promise<void> {
  actionError.value = '';
  try {
    await openTaskInMainWindow(task.id);
  } catch (errorValue) {
    actionError.value = messageOf(errorValue);
  }
}

async function openFocusPage(): Promise<void> {
  actionError.value = '';
  try {
    await openFocusPageInMainWindow();
  } catch (errorValue) {
    actionError.value = messageOf(errorValue);
  }
}

/** 专注组件上的按钮与键盘命令都交给主窗口执行，悬浮窗只负责显示。 */
function runFocusCommand(
  command: FocusCommand,
  options: FocusCommandOptions = {},
): void {
  actionError.value = '';
  void sendFocusCommand(command, options).catch((errorValue) => {
    actionError.value = messageOf(errorValue);
  });
}

/** 没有进行中的专注时，直接按悬浮窗设置的默认时长开一轮自由专注。 */
function startFreeFocus(): void {
  markStarting();
  runFocusCommand('start', { minutes: focusMinutes.value });
}

async function togglePinned(): Promise<void> {
  const next = !pinned.value;
  try {
    await setFloatingWidgetPinned(next);
    pinned.value = next;
  } catch (errorValue) {
    actionError.value = messageOf(errorValue);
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
  settingsOpen.value = true;
}

function closeSettings(): void {
  settingsOpen.value = false;
}

/**
 * 拖拽区域会 preventDefault 掉 mousedown，浏览器默认的「点别处取消选区」失效。
 * 这里在捕获阶段（早于 Tauri 注册在 document 上的拖拽监听）统一清掉残留选区，
 * 输入框和可编辑区域除外。
 */
function clearTextSelection(): void {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) selection.removeAllRanges();
}

function onPointerDownCapture(event: PointerEvent): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, [contenteditable="true"]')) return;
  clearTextSelection();
}

function onFrameLeave(): void {
  hovering.value = false;
  clearTextSelection();
}

function onFrameFocusIn(): void {
  focusInside.value = true;
}

function onFrameFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget as Node | null;
  if (!next || !(event.currentTarget as HTMLElement).contains(next)) {
    focusInside.value = false;
  }
}

function onStorage(event: StorageEvent): void {
  if (event.key === FLOATING_WIDGET_MODE_KEY) {
    applyWidgetMode(event.newValue === 'focus' ? 'focus' : 'tasks');
    return;
  }
  if (event.key !== THEME_KEY) return;
  theme.value = event.newValue === 'adaptly' ? 'adaptly' : 'paper';
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (settingsOpen.value) {
      closeSettings();
      return;
    }
    if (widgetMode.value === 'focus') setWidgetMode('tasks');
    return;
  }
  if (
    widgetMode.value !== 'focus' ||
    settingsOpen.value ||
    focusDialogOpen.value
  )
    return;
  if (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey
  ) {
    return;
  }
  const target = event.target as HTMLElement | null;
  if (
    target?.closest(
      'button, a[href], input, select, textarea, [contenteditable="true"]',
    )
  ) {
    return;
  }
  const key = event.key.toLowerCase();
  if (event.key === ' ' || event.code === 'Space') {
    event.preventDefault();
    runFocusCommand('toggle');
    return;
  }
  if (key === 't') {
    event.preventDefault();
    focusPanel.value?.openSwitch();
    return;
  }
  if (key === 'c') {
    event.preventDefault();
    void focusPanel.value?.requestComplete();
    return;
  }
  if (key === 'b' || key === 'f') {
    event.preventDefault();
    runFocusCommand(key === 'b' ? 'break' : 'finish');
  }
}

watch(opacity, (value) => {
  storage.set(OPACITY_KEY, String(Math.round(value)));
});

watch(autoHideRail, (value) => {
  storage.set(RAIL_AUTO_HIDE_KEY, value ? '1' : '0');
});

watch(showSteps, (value) => {
  storage.set(SHOW_STEPS_KEY, value ? '1' : '0');
});

watch(showQuadrants, (value) => {
  storage.set(WIDGET_SHOW_QUADRANTS_KEY, value ? '1' : '0');
});

watch(focusMinutes, (value) => {
  storage.set(FOCUS_MINUTES_KEY, String(Math.round(value)));
});

watch(showFocusRing, (value) => {
  storage.set(FOCUS_RING_KEY, value ? '1' : '0');
});

watch(focusAutoHide, (value) => {
  storage.set(FOCUS_AUTO_HIDE_KEY, value ? '1' : '0');
});

let unlistenMove: (() => void) | null = null;
let unlistenMode: (() => void) | null = null;
let frameObserver: ResizeObserver | null = null;

onMounted(async () => {
  window.addEventListener('storage', onStorage);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointerdown', onPointerDownCapture, true);
  window.addEventListener('blur', clearTextSelection);

  if (typeof ResizeObserver !== 'undefined' && frameRef.value) {
    frameObserver = new ResizeObserver(() => scheduleWidgetResize());
    frameObserver.observe(frameRef.value);
  }
  scheduleWidgetResize();

  if (isTauriRuntime()) {
    try {
      pinned.value = await readFloatingWidgetPinned();
      await restoreFloatingWidgetPosition();
      unlistenMove = await trackFloatingWidgetPosition();
    } catch (errorValue) {
      console.warn('[ListDungeon] 悬浮窗位置读取失败', errorValue);
    }
    unlistenMode = await listenFloatingWidgetMode((mode) => {
      applyWidgetMode(mode);
    });
  }
});

onUnmounted(() => {
  window.removeEventListener('storage', onStorage);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointerdown', onPointerDownCapture, true);
  window.removeEventListener('blur', clearTextSelection);
  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  frameObserver?.disconnect();
  frameObserver = null;
  unlistenMove?.();
  unlistenMode?.();
});
</script>

<template>
  <div
    class="widget-root"
    :class="[`theme-${theme}`, { 'is-autosize': widgetMode === 'focus' }]"
  >
    <div
      ref="frameRef"
      class="widget-frame"
      :class="{ 'is-focus-minimal': focusControlsHidden }"
      :style="{ '--wg-alpha': opacity / 100 }"
      @mouseenter="hovering = true"
      @mouseleave="onFrameLeave"
      @focusin="onFrameFocusIn"
      @focusout="onFrameFocusOut"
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
          <!-- 任务列表始终保留专注入口；运行中额外用强调色和倒计时提示。 -->
          <button
            v-if="widgetMode === 'tasks'"
            type="button"
            class="widget-action"
            :class="{ 'is-running': focusTimer }"
            :title="
              focusTimer
                ? `${t('widget.menu.viewFocus')} · ${focusClock}`
                : t('widget.header.openFocus')
            "
            :aria-label="
              focusTimer
                ? t('widget.menu.viewFocus')
                : t('widget.header.openFocus')
            "
            @click="setWidgetMode('focus')"
          >
            <PixelIcon name="alarm" :size="13" aria-hidden="true" />
          </button>
          <button
            v-if="widgetMode === 'focus'"
            type="button"
            class="widget-action"
            :title="labels.backToTasks"
            :aria-label="labels.backToTasks"
            @click="setWidgetMode('tasks')"
          >
            <PixelIcon name="list" :size="13" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="widget-action"
            :title="t('widget.settings.title')"
            :aria-label="t('widget.settings.title')"
            @click="openSettings"
          >
            <PixelIcon name="settings" :size="13" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="widget-action"
            :class="{ 'is-active': pinned }"
            :title="pinned ? t('widget.header.unpin') : t('widget.header.pin')"
            :aria-label="
              pinned ? t('widget.header.unpin') : t('widget.header.pin')
            "
            :aria-pressed="pinned"
            @click="togglePinned"
          >
            <PixelIcon name="pin" :size="13" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="widget-action"
            :title="t('widget.header.close')"
            :aria-label="t('widget.header.close')"
            @click="closeWidget"
          >
            <PixelIcon name="close" :size="13" aria-hidden="true" />
          </button>
        </div>
      </header>

      <WidgetTaskPanel
        v-if="widgetMode === 'tasks'"
        :show-steps="showSteps"
        :show-quadrants="showQuadrants"
        :rail-visible="railVisible"
        :focus-minutes="focusMinutes"
        :settings-open="settingsOpen"
        :external-error="actionError"
        :focus-task-id="focusTimer?.taskId ?? null"
        :focus-phase="focusTimer?.phase ?? null"
        @focus-task="focusFromMenu"
        @open-task="openTaskPage"
        @clear-error="actionError = ''"
      />

      <WidgetFocusPanel
        v-else
        ref="focusPanel"
        :timer="focusTimer"
        :starting="focusStarting"
        :running="focusRunning"
        :is-flow="focusIsFlow"
        :break-ms="focusBreakMs"
        :focus-minutes="focusMinutes"
        :clock="focusClock"
        :progress="focusProgress"
        :show-ring="showFocusRing"
        :error="actionError"
        :auto-hide-controls="focusAutoHide"
        :controls-hidden="focusControlsHidden"
        @start="startFreeFocus"
        @toggle="runFocusCommand('toggle')"
        @break="runFocusCommand('break')"
        @finish="runFocusCommand('finish')"
        @switch-task="runFocusCommand('switch', $event)"
        @complete="runFocusCommand('complete')"
        @dialog="focusDialogOpen = $event"
        @open-focus="openFocusPage"
      />

      <WidgetSettingsDialog
        v-model:opacity="opacity"
        v-model:auto-hide-rail="autoHideRail"
        v-model:show-steps="showSteps"
        v-model:show-quadrants="showQuadrants"
        v-model:show-focus-ring="showFocusRing"
        v-model:focus-minutes="focusMinutes"
        v-model:focus-auto-hide="focusAutoHide"
        :quadrant-available="quadrantEnabled"
        :visible="settingsOpen"
        @close="closeSettings"
      />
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

/* 专注页由内容撑高，窗口再按这个高度收缩，避免上下留白。 */
.widget-root.is-autosize,
.widget-root.is-autosize .widget-frame {
  height: auto;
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
  padding: var(--ld-space-12) var(--ld-space-10) var(--ld-space-8)
    var(--ld-space-12);
}

.widget-mark,
.widget-heading,
.widget-actions {
  transition: opacity var(--ld-dur-feedback) var(--ld-ease-feedback);
}

/* 紧凑专注视图：顶部整条收起，窗口只剩任务名和倒计时。 */
.widget-frame.is-focus-minimal .widget-header {
  display: none;
}

.widget-drag {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--ld-space-8);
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

.widget-frame :deep(.pxi) {
  background-color: rgba(255, 255, 255, 0.86);
}
</style>
