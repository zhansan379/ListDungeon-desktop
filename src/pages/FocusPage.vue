<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import LdToast from '@/components/LdToast.vue';
import FocusStartDialog from '@/components/focus/FocusStartDialog.vue';
import { useFocusStore } from '@/stores/focus';
import { useQuestStore } from '@/stores/quest';
import { useToast } from '@/composables/useToast';
import {
  formatClock,
  formatCountdown,
  formatFocusDuration,
  type FocusMode,
  type FocusTaskOption,
} from '@/domain/focus';
import { parseTaskTags } from '@/domain/taskMeta';
import { getTaskDetail } from '@/data/services/taskService';
import { getDatabase } from '@/platform/db';
import { completeFocusTask } from '@/platform/focusTask';
import { confirmModal } from '@/platform/confirm';
import { openFloatingWidget } from '@/platform/floatingWidget';
import { messageOf } from '@/utils/error';

const focus = useFocusStore();
const quest = useQuestStore();
const router = useRouter();
const { toast, showToast } = useToast();

const {
  active,
  running,
  phase,
  isFlow,
  elapsedMs,
  remainingMs,
  overtimeMs,
  suggestedBreak,
  soundOn,
  lastResult,
  lastBreak,
} = storeToRefs(focus);

const setupOpen = ref(false);
const setupMode = ref<FocusMode>('countdown');
const setupMinutes = ref(25);
const setupTaskId = ref<string | null>(null);
const setupTitle = ref('开始专注');
const setupLabel = ref('');
/** 打开设置弹窗是为了换任务：确认后结算旧任务并重新计时 */
const setupSwitch = ref(false);
const taskDone = ref(false);

type FocusView = 'work' | 'flow' | 'break' | 'done' | 'breakDone' | 'empty';

const view = computed<FocusView>(() => {
  if (active.value) {
    if (phase.value === 'break') return 'break';
    return isFlow.value ? 'flow' : 'work';
  }
  if (lastBreak.value) return 'breakDone';
  if (lastResult.value) return 'done';
  return 'empty';
});

const scene = computed(() => {
  if (active.value) return '/static/focus/witch-tree.jpg';
  return (
    lastBreak.value?.scene ??
    lastResult.value?.scene ??
    '/static/focus/whale-castle.jpg'
  );
});

const modeLabel = computed(() => {
  if (!active.value) {
    if (lastBreak.value) return '休息结束';
    if (lastResult.value) return '本轮结束';
    return '专注';
  }
  if (phase.value === 'break') return '休息';
  if (isFlow.value) return '心流';
  return active.value.mode === 'countdown' ? '倒计时' : '正向计时';
});

const clock = computed(() => {
  const timer = active.value;
  if (!timer) return '00:00';
  if (isFlow.value) return formatClock(overtimeMs.value);
  if (timer.mode === 'countdown') return formatCountdown(remainingMs.value);
  return formatClock(elapsedMs.value);
});

const progress = computed(() => {
  const timer = active.value;
  if (!timer) return 0;
  if (isFlow.value) return 100;
  if (timer.mode !== 'countdown' || timer.plannedMs <= 0) return 0;
  return Math.min(100, Math.round((elapsedMs.value / timer.plannedMs) * 100));
});

const currentTask = computed(
  () =>
    active.value?.taskTitle ||
    lastBreak.value?.taskTitle ||
    lastResult.value?.taskTitle ||
    '自由专注',
);

const statusText = computed(() => {
  if (!active.value) return '';
  if (!running.value) return '已暂停';
  if (phase.value === 'break') return '休息中';
  if (isFlow.value) return '心流中';
  return '进行中';
});

const metaText = computed(() => {
  if (view.value === 'flow') {
    return `本轮已专注 ${formatFocusDuration(elapsedMs.value)} · 心流 ${formatClock(
      overtimeMs.value,
    )}`;
  }
  if (view.value === 'break') {
    return `本次休息 ${formatFocusDuration(active.value?.plannedMs ?? 0)}`;
  }
  return '';
});

const breakOfferText = computed(() =>
  formatFocusDuration(suggestedBreak.value),
);

const resultBreakText = computed(() =>
  formatFocusDuration(
    lastResult.value?.suggestedBreakMs || suggestedBreak.value,
  ),
);

const canCompleteTask = computed(
  () => Boolean(lastResult.value?.taskId) && !taskDone.value,
);

const taskOptions = computed<FocusTaskOption[]>(() =>
  quest.openTasks.map((task) => ({
    id: task.id,
    title: task.title,
    tags: parseTaskTags(task.tags),
  })),
);

/** 换任务时不再列出当前任务；其他待办 + 自由专注可选 */
const setupTasks = computed<FocusTaskOption[]>(() => {
  const currentId = active.value?.taskId;
  if (!setupSwitch.value || !currentId) return taskOptions.value;
  return taskOptions.value.filter((task) => task.id !== currentId);
});

const activeTaskDone = computed(() => {
  const taskId = active.value?.taskId;
  if (!taskId || taskDone.value) return false;
  return quest.tasks.some(
    (task) => task.id === taskId && task.status === 'done',
  );
});

const canSwitchTask = computed(
  () => active.value !== null && phase.value === 'work',
);

const canCompleteActiveTask = computed(
  () =>
    active.value !== null &&
    phase.value === 'work' &&
    Boolean(active.value.taskId) &&
    !activeTaskDone.value,
);

function minuteText(durationMs: number): string {
  if (durationMs <= 0) return '0';
  if (durationMs < 60_000) return '<1';
  return String(Math.floor(durationMs / 60_000));
}

async function prepare(): Promise<void> {
  await focus.init();
  await quest.init({ skipIfFresh: true });
  if (!active.value && !lastResult.value && !lastBreak.value) {
    openSetup();
  }
}

interface SetupOptions {
  taskId?: string | null;
  mode?: FocusMode;
  minutes?: number;
  /** true = 结算当前任务并重新起一轮 */
  switch?: boolean;
  title?: string;
  startLabel?: string;
}

function openSetup(options: SetupOptions = {}): void {
  setupSwitch.value = options.switch ?? false;
  setupMode.value = options.mode ?? 'countdown';
  setupMinutes.value = options.minutes ?? 25;
  setupTaskId.value = options.taskId ?? null;
  setupTitle.value = options.title ?? '开始专注';
  setupLabel.value = options.startLabel ?? '';
  setupOpen.value = true;
}

function openSwitch(): void {
  const timer = active.value;
  if (!timer || timer.phase !== 'work') return;
  openSetup({
    taskId: null,
    switch: true,
    title: '换任务',
    startLabel: '换任务',
  });
}

async function startFromSetup(payload: {
  mode: FocusMode;
  minutes: number;
  taskId: string | null;
  taskTitle: string;
  tags: string[];
}): Promise<void> {
  const taskTitle = payload.taskTitle || '自由专注';
  const started = setupSwitch.value
    ? await focus.switchTask({
        taskId: payload.taskId,
        taskTitle,
        tags: payload.tags,
      })
    : await focus.start({
        taskId: payload.taskId,
        taskTitle,
        tags: payload.tags,
        mode: payload.mode,
        plannedMs: payload.mode === 'countdown' ? payload.minutes * 60_000 : 0,
      });
  if (started) {
    setupOpen.value = false;
    taskDone.value = false;
  } else {
    showToast(setupSwitch.value ? '现在不能换任务' : '已有进行中的专注');
  }
}

function again(): void {
  const result = lastResult.value;
  const context = result ?? lastBreak.value;
  const previousId = context?.taskId ?? null;
  const taskId =
    previousId && taskOptions.value.some((task) => task.id === previousId)
      ? previousId
      : null;
  openSetup({
    taskId,
    mode: result?.mode ?? 'countdown',
    minutes:
      result?.mode === 'countdown' && result.plannedMs > 0
        ? Math.round(result.plannedMs / 60_000)
        : 25,
    title: '再来一轮',
    startLabel: '开始专注',
  });
}

async function takeBreak(): Promise<void> {
  const started = await focus.startBreak();
  if (!started) showToast('现在还不能开始休息');
}

function togglePause(): void {
  if (!active.value) return;
  if (running.value) focus.pause();
  else focus.resume();
}

async function finishWorkNow(): Promise<void> {
  if (!active.value || phase.value !== 'work') return;
  const ok = await confirmModal({
    title: '结束本轮专注？',
    content: `本轮已专注 ${formatFocusDuration(
      elapsedMs.value,
    )}，结束后会记录时长。`,
    confirmText: '结束本轮',
  });
  if (!ok) return;
  const result = await focus.finishWork('manual');
  if (result) taskDone.value = false;
}

async function finishBreakNow(): Promise<void> {
  if (!active.value || phase.value !== 'break') return;
  const ok = await confirmModal({
    title: '结束休息？',
    content: `本次已休息 ${formatFocusDuration(elapsedMs.value)}，确定提前结束吗？`,
    confirmText: '结束休息',
  });
  if (!ok) return;
  await focus.skipBreak();
}

/**
 * 完成任务；有未勾选子步骤时先确认，未勾选的步骤保持原状。
 * 返回 false 表示任务还没开始或用户取消，本轮应继续。
 */
async function completeTaskWithCheck(taskId: string): Promise<boolean> {
  try {
    const database = await getDatabase();
    const detail = await getTaskDetail(database, taskId);
    if (!detail) {
      showToast('任务不存在或已删除');
      return false;
    }
    const pending = detail.stepCount - detail.stepDone;
    if (pending > 0) {
      const ok = await confirmModal({
        title: '还有子步骤未完成',
        content: `「${detail.title}」还有 ${pending} 个子步骤未勾选，仍要完成任务吗？`,
        confirmText: '仍要完成',
      });
      if (!ok) return false;
    }

    const result = await completeFocusTask(taskId);
    if (result.status === 'not_due') {
      showToast('任务还没开始');
      return false;
    }
    if (result.status === 'completed') showToast(`+${result.xp} XP`);
    taskDone.value = true;
    void quest.refresh().catch(() => {});
    return true;
  } catch (errorValue) {
    showToast(messageOf(errorValue));
    return false;
  }
}

async function completeNow(): Promise<void> {
  const info = lastResult.value;
  if (!info?.taskId || taskDone.value) return;
  await completeTaskWithCheck(info.taskId);
}

/** 工作态直接完成任务：按实际用时结算，然后进入结果页 */
async function completeActiveTask(): Promise<void> {
  const timer = active.value;
  if (!timer?.taskId || timer.phase !== 'work') return;
  const ok = await completeTaskWithCheck(timer.taskId);
  if (!ok) return;
  await focus.finishWork('manual');
}

/** 任务已在别处完成（如悬浮窗勾选）：结束本轮并直接进结果页 */
async function endCompletedRound(): Promise<void> {
  if (!active.value) return;
  taskDone.value = true;
  await focus.finishWork('manual');
}

function toggleSound(): void {
  const enabled = focus.toggleSound();
  showToast(enabled ? '专注声音已开启' : '专注声音已关闭');
}

async function openWidgetFocus(): Promise<void> {
  try {
    await openFloatingWidget('focus');
  } catch (errorValue) {
    showToast(messageOf(errorValue));
  }
}

/** 返回上一页；直接打开 /focus 时退回任务页。计时不结束，侧栏会继续显示。 */
function leave(): void {
  const canGoBack = Boolean(
    (window.history.state as { back?: string | null } | null)?.back,
  );
  if (canGoBack) router.back();
  else void router.push('/quests');
}

function onKeydown(event: KeyboardEvent): void {
  if (setupOpen.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    leave();
    return;
  }
  if (event.key !== ' ') return;
  const target = event.target as HTMLElement | null;
  if (
    target?.closest(
      'button, a[href], input, select, textarea, [contenteditable="true"]',
    )
  ) {
    return;
  }
  event.preventDefault();
  if (lastResult.value || lastBreak.value || !active.value) return;
  togglePause();
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  void prepare();
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="focus-page">
    <div class="focus-bg" :style="{ backgroundImage: `url(${scene})` }" />
    <div class="focus-shade" />

    <header class="focus-top">
      <button type="button" class="focus-back" @click="leave">
        <PixelIcon name="arrow-left" :size="16" aria-hidden="true" />
        返回
      </button>
      <span class="focus-mode">{{ modeLabel }}</span>
      <button
        type="button"
        class="focus-widget"
        title="显示桌面专注组件"
        aria-label="显示桌面专注组件"
        @click="openWidgetFocus"
      >
        <PixelIcon name="float" :size="13" aria-hidden="true" />
        桌面组件
      </button>
      <button
        type="button"
        class="focus-sound"
        :class="{ 'is-off': !soundOn }"
        :aria-pressed="soundOn"
        @click="toggleSound"
      >
        {{ soundOn ? '声音开' : '声音关' }}
      </button>
      <span class="focus-hint">
        {{ active ? '空格 / Ctrl+Alt+P 暂停 · Esc 返回' : 'Esc 返回' }}
      </span>
    </header>

    <div v-if="view === 'empty'" class="focus-result focus-empty">
      <div class="result-eyebrow">NO ACTIVE SESSION</div>
      <h1 class="result-title">现在没有进行中的专注</h1>
      <PixelButton @click="openSetup()">开始专注</PixelButton>
    </div>

    <div
      v-else-if="view === 'work' || view === 'flow' || view === 'break'"
      class="focus-main"
    >
      <h1 class="focus-task">{{ currentTask }}</h1>
      <div class="focus-clock" :class="{ 'is-flow': view === 'flow' }">
        {{ clock }}
      </div>

      <div v-if="view === 'flow'" class="focus-flow-label">心流</div>

      <div v-else class="focus-progress">
        <div
          class="focus-progress-fill"
          :style="{ transform: `scaleX(${progress / 100})` }"
        />
      </div>

      <div class="focus-status">
        <span>{{ statusText }}</span>
        <span v-if="metaText" class="focus-meta">{{ metaText }}</span>
      </div>

      <div v-if="activeTaskDone" class="focus-done-hint">
        <span>任务已完成</span>
        <PixelButton size="sm" variant="ghost" @click="endCompletedRound">
          结束本轮
        </PixelButton>
      </div>

      <div class="focus-controls">
        <PixelButton
          variant="ghost"
          :title="`${running ? '暂停' : '继续'}（空格；Ctrl+Alt+P 全局）`"
          @click="togglePause"
        >
          {{ running ? '暂停' : '继续' }}
        </PixelButton>
        <PixelButton v-if="canSwitchTask" variant="ghost" @click="openSwitch">
          换任务
        </PixelButton>
        <PixelButton
          v-if="canCompleteActiveTask"
          variant="ghost"
          @click="completeActiveTask"
        >
          完成任务
        </PixelButton>
        <PixelButton
          v-if="view === 'break'"
          variant="ghost"
          @click="finishBreakNow"
        >
          结束休息
        </PixelButton>
        <PixelButton v-else variant="ghost" @click="finishWorkNow">
          结束本轮
        </PixelButton>
        <PixelButton
          v-if="view !== 'break' && suggestedBreak > 0"
          variant="ghost"
          @click="takeBreak"
        >
          休息 {{ breakOfferText }}
        </PixelButton>
      </div>
    </div>

    <div v-else-if="view === 'done' && lastResult" class="focus-result">
      <div class="result-eyebrow">SESSION COMPLETE</div>
      <h1 class="result-title">这一轮结束了</h1>
      <div class="result-task">{{ lastResult.taskTitle || '自由专注' }}</div>
      <div v-if="lastResult.taskTitles.length > 1" class="result-note">
        本轮共 {{ lastResult.taskTitles.length }} 个任务
      </div>

      <div class="result-stats">
        <div class="result-stat">
          <div class="result-num">
            {{ minuteText(lastResult.durationMs) }}
          </div>
          <div class="result-label">分钟</div>
        </div>
        <div v-if="lastResult.overtimeMs > 0" class="result-stat">
          <div class="result-num">
            {{ formatFocusDuration(lastResult.overtimeMs) }}
          </div>
          <div class="result-label">心流</div>
        </div>
        <div class="result-stat">
          <div class="result-num">{{ lastResult.xp }}</div>
          <div class="result-label">XP</div>
        </div>
        <div class="result-stat">
          <div class="result-num">
            {{ lastResult.recorded ? '已记录' : '未记录' }}
          </div>
          <div class="result-label">状态</div>
        </div>
      </div>

      <div class="result-actions">
        <PixelButton v-if="lastResult.suggestedBreakMs > 0" @click="takeBreak">
          休息 {{ resultBreakText }}
        </PixelButton>
        <PixelButton variant="ghost" @click="again">再来一轮</PixelButton>
        <PixelButton
          v-if="canCompleteTask"
          variant="ghost"
          @click="completeNow"
        >
          完成任务
        </PixelButton>
        <span v-else-if="taskDone" class="result-note">任务已完成</span>
        <PixelButton variant="ghost" @click="leave">返回冒险任务</PixelButton>
      </div>
    </div>

    <div v-else-if="view === 'breakDone' && lastBreak" class="focus-result">
      <div class="result-eyebrow">BREAK COMPLETE</div>
      <h1 class="result-title">休息结束</h1>
      <div class="result-task">{{ lastBreak.taskTitle || '自由专注' }}</div>
      <div class="result-stats">
        <div class="result-stat">
          <div class="result-num">
            {{ minuteText(lastBreak.durationMs) }}
          </div>
          <div class="result-label">分钟</div>
        </div>
        <div class="result-stat">
          <div class="result-num">
            {{ lastBreak.completed ? '完成' : '提前结束' }}
          </div>
          <div class="result-label">状态</div>
        </div>
      </div>

      <div class="result-actions">
        <PixelButton @click="again">继续专注</PixelButton>
        <PixelButton variant="ghost" @click="leave">返回冒险任务</PixelButton>
      </div>
    </div>

    <FocusStartDialog
      :visible="setupOpen"
      :initial-mode="setupMode"
      :initial-minutes="setupMinutes"
      :tasks="setupTasks"
      :initial-task-id="setupTaskId"
      :show-task-picker="setupSwitch"
      :picker-only="setupSwitch"
      :size="setupSwitch ? 'lg' : 'md'"
      :title="setupTitle"
      :start-label="setupLabel"
      @close="setupOpen = false"
      @start="startFromSetup"
    />

    <LdToast v-if="toast" :text="toast.text" />
  </div>
</template>

<style scoped>
.focus-page {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  color: #fff;
}

.focus-bg {
  position: absolute;
  inset: 0;
  background-size: cover;
  background-position: center;
  transform: scale(1.04);
}

.focus-shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(
      180deg,
      rgba(0, 0, 0, 0.55),
      rgba(0, 0, 0, 0.35) 45%,
      rgba(0, 0, 0, 0.7)
    ),
    radial-gradient(
      circle at 50% 42%,
      rgba(0, 0, 0, 0) 0%,
      rgba(0, 0, 0, 0.45) 100%
    );
}

.focus-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 22px;
}

.focus-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 24px;
  background: transparent;
  border: none;
  font-size: var(--ld-fs-caption);
  color: rgba(255, 255, 255, 0.85);
  cursor: pointer;
}

.focus-back :deep(.pxi) {
  background-color: currentColor;
}

.focus-mode {
  padding: 2px 10px;
  font-size: var(--ld-fs-micro);
  letter-spacing: 1px;
  color: rgba(255, 255, 255, 0.9);
  background-color: rgba(255, 255, 255, 0.12);
  border: 1px solid transparent;
  border-radius: 999px;
}

.focus-sound {
  min-height: 24px;
  padding: 1px 9px;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 999px;
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: rgba(255, 255, 255, 0.85);
  cursor: pointer;
}

.focus-widget {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 24px;
  padding: 1px 10px;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 999px;
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: rgba(255, 255, 255, 0.85);
  cursor: pointer;
}

.focus-widget :deep(.pxi) {
  background-color: currentColor;
}

.focus-widget:hover {
  border-color: rgba(255, 255, 255, 0.6);
}

.focus-sound.is-off {
  color: rgba(255, 255, 255, 0.5);
  border-color: rgba(255, 255, 255, 0.16);
}

.focus-hint {
  margin-left: auto;
  font-size: var(--ld-fs-micro);
  color: rgba(255, 255, 255, 0.6);
}

.focus-main,
.focus-result {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  margin: auto;
  padding: 32px;
  text-align: center;
}

.focus-main {
  min-width: min(560px, 76vw);
}

.focus-task {
  max-width: 760px;
  margin: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: var(--ld-fs-section);
  font-weight: 400;
  line-height: 1.6;
  letter-spacing: 1px;
  color: rgba(255, 255, 255, 0.85);
}

.focus-clock {
  font-size: var(--ld-fs-timer);
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  letter-spacing: 2px;
  text-shadow: 0 6px 30px rgba(0, 0, 0, 0.35);
}

.focus-clock.is-flow {
  color: #f5ffab;
}

.focus-flow-label {
  margin-top: -6px;
  font-size: var(--ld-fs-caption);
  letter-spacing: 4px;
  color: #f5ffab;
}

.focus-progress {
  width: min(420px, 64vw);
  height: 4px;
  overflow: hidden;
  background-color: rgba(255, 255, 255, 0.2);
  border-radius: 999px;
}

.focus-progress-fill {
  width: 100%;
  height: 100%;
  background-color: #fff;
  transform-origin: left center;
  transition: transform 0.5s linear;
}

.focus-status {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: var(--ld-fs-caption);
  color: rgba(255, 255, 255, 0.75);
}

.focus-meta {
  font-size: var(--ld-fs-micro);
  color: rgba(255, 255, 255, 0.55);
}

.focus-done-hint {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 3px 5px 3px 12px;
  background-color: rgba(12, 16, 24, 0.42);
  border: 1px solid rgba(245, 255, 171, 0.35);
  border-radius: 999px;
  font-size: var(--ld-fs-caption);
  color: #f5ffab;
}

.focus-controls,
.result-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 6px;
}

.focus-page :deep(.pixel-btn.is-ghost) {
  background-color: rgba(16, 20, 30, 0.35);
  border-color: rgba(255, 255, 255, 0.28);
  color: #fff;
}

.focus-page :deep(.pixel-btn.is-primary) {
  border-color: rgba(255, 255, 255, 0.5);
}

.result-eyebrow {
  font-size: var(--ld-fs-micro);
  letter-spacing: 3px;
  color: rgba(255, 255, 255, 0.55);
}

.result-title {
  margin: 0;
  font-size: var(--ld-fs-section);
  font-weight: 700;
  letter-spacing: 1px;
}

.result-task {
  max-width: 680px;
  font-size: var(--ld-fs-body);
  line-height: 1.6;
  color: rgba(255, 255, 255, 0.72);
}

.result-stats {
  display: flex;
  align-items: stretch;
  gap: 10px;
  margin: 4px 0;
  padding: 12px 16px;
  background-color: rgba(12, 16, 24, 0.42);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--ld-radius);
}

.result-stat {
  min-width: 74px;
  padding: 0 8px;
}

.result-num {
  font-size: var(--ld-fs-number);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.result-label {
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  color: rgba(255, 255, 255, 0.55);
}

.result-note {
  font-size: var(--ld-fs-caption);
  color: rgba(255, 255, 255, 0.55);
}

.focus-empty {
  align-items: center;
}
</style>
