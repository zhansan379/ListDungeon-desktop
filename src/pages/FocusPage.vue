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
import { openNoteWidget } from '@/platform/noteWidget';
import { useFeatureFlags } from '@/platform/features';
import { messageOf } from '@/utils/error';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const focus = useFocusStore();
const quest = useQuestStore();
const router = useRouter();
const { toast, showToast } = useToast();
const { t } = useI18n();
const { labels, showXp } = useUiMode();
const { notesEnabled } = useFeatureFlags();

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
const setupTitle = ref('');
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
    if (lastBreak.value) return t('focus.page.breakEnded');
    if (lastResult.value) return t('focus.page.roundEnded');
    return t('focus.page.focus');
  }
  if (phase.value === 'break') return t('focus.page.rest');
  if (isFlow.value) return labels.value.flow;
  return active.value.mode === 'countdown'
    ? t('focus.page.countdown')
    : t('focus.page.stopwatch');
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
    t('focus.page.freeFocus'),
);

const statusText = computed(() => {
  if (!active.value) return '';
  if (!running.value) return t('focus.page.paused');
  if (phase.value === 'break') return t('focus.page.onBreak');
  if (isFlow.value) return '';
  return t('focus.page.running');
});

const metaText = computed(() => {
  if (view.value === 'flow') {
    return t('focus.page.focusElapsed', {
      duration: formatFocusDuration(elapsedMs.value),
    });
  }
  if (view.value === 'break') {
    return t('focus.page.breakPlanned', {
      duration: formatFocusDuration(active.value?.plannedMs ?? 0),
    });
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
  setupTitle.value = options.title ?? t('focus.page.startFocus');
  setupLabel.value = options.startLabel ?? '';
  setupOpen.value = true;
}

function openSwitch(): void {
  const timer = active.value;
  if (!timer || timer.phase !== 'work') return;
  openSetup({
    taskId: null,
    switch: true,
    title: t('focus.page.switchTask'),
    startLabel: t('focus.page.switchTask'),
  });
}

async function startFromSetup(payload: {
  mode: FocusMode;
  minutes: number;
  taskId: string | null;
  taskTitle: string;
  tags: string[];
}): Promise<void> {
  const taskTitle = payload.taskTitle || t('focus.page.freeFocus');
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
    showToast(
      setupSwitch.value
        ? t('focus.page.cannotSwitch')
        : t('focus.page.alreadyFocusing'),
    );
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
    title: t('focus.page.again'),
    startLabel: t('focus.page.startFocus'),
  });
}

async function takeBreak(): Promise<void> {
  const started = await focus.startBreak();
  if (!started) showToast(t('focus.page.cannotRestNow'));
}

function togglePause(): void {
  if (!active.value) return;
  if (running.value) focus.pause();
  else focus.resume();
}

async function finishWorkNow(): Promise<void> {
  if (!active.value || phase.value !== 'work') return;
  const ok = await confirmModal({
    title: t('focus.page.endFocusTitle'),
    content: t('focus.page.endFocusContent', {
      duration: formatFocusDuration(elapsedMs.value),
      overtime: '',
    }),
    confirmText: t('focus.page.endRound'),
  });
  if (!ok) return;
  const result = await focus.finishWork('manual');
  if (result) taskDone.value = false;
}

async function finishBreakNow(): Promise<void> {
  if (!active.value || phase.value !== 'break') return;
  const ok = await confirmModal({
    title: t('focus.page.endBreakTitle'),
    content: t('focus.page.endBreakContent', {
      duration: formatFocusDuration(elapsedMs.value),
    }),
    confirmText: t('focus.page.endBreak'),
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
      showToast(t('focus.page.taskMissing'));
      return false;
    }
    const pending = detail.stepCount - detail.stepDone;
    if (pending > 0) {
      const ok = await confirmModal({
        title: t('focus.page.pendingStepsTitle'),
        content: t('focus.page.pendingStepsContent', {
          title: detail.title,
          count: pending,
        }),
        confirmText: t('focus.page.completeAnyway'),
      });
      if (!ok) return false;
    }

    const result = await completeFocusTask(taskId);
    if (result.status === 'not_due') {
      showToast(t('focus.page.taskNotStarted'));
      return false;
    }
    if (result.status === 'completed')
      showToast(labels.value.doneToast(result.xp));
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
  showToast(enabled ? t('focus.page.soundOn') : t('focus.page.soundOff'));
}

async function openWidgetFocus(): Promise<void> {
  try {
    await openFloatingWidget('focus');
  } catch (errorValue) {
    showToast(messageOf(errorValue));
  }
}

async function captureNote(): Promise<void> {
  try {
    await openNoteWidget();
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
        {{ t('common.back') }}
      </button>
      <span class="focus-mode">{{ modeLabel }}</span>
      <button
        type="button"
        class="focus-widget"
        :title="t('focus.page.showWidget')"
        :aria-label="t('focus.page.showWidget')"
        @click="openWidgetFocus"
      >
        <PixelIcon name="float" :size="13" aria-hidden="true" />
        {{ t('focus.page.widget') }}
      </button>
      <button
        v-if="notesEnabled"
        type="button"
        class="focus-widget"
        :title="t('note.capture')"
        :aria-label="t('note.capture')"
        @click="captureNote"
      >
        <PixelIcon name="note" :size="13" aria-hidden="true" />
        {{ t('note.capture') }}
      </button>
      <button
        type="button"
        class="focus-sound"
        :class="{ 'is-off': !soundOn }"
        :aria-label="t('focus.page.soundAria')"
        :aria-pressed="soundOn"
        @click="toggleSound"
      >
        {{
          soundOn ? t('focus.page.soundOnShort') : t('focus.page.soundOffShort')
        }}
      </button>
      <span class="focus-hint">
        {{ active ? t('focus.page.hintActive') : t('focus.page.hintIdle') }}
      </span>
    </header>

    <div v-if="view === 'empty'" class="focus-result focus-empty">
      <div class="result-eyebrow">{{ t('focus.page.eyebrowEmpty') }}</div>
      <h1 class="result-title">{{ t('focus.page.noActive') }}</h1>
      <PixelButton @click="openSetup()">
        {{ t('focus.page.startFocus') }}
      </PixelButton>
    </div>

    <div
      v-else-if="view === 'work' || view === 'flow' || view === 'break'"
      class="focus-main"
    >
      <h1 class="focus-task">{{ currentTask }}</h1>
      <div class="focus-clock" :class="{ 'is-flow': view === 'flow' }">
        {{ clock }}
      </div>

      <div v-if="view !== 'flow'" class="focus-progress">
        <div
          class="focus-progress-fill"
          :style="{ transform: `scaleX(${progress / 100})` }"
        />
      </div>

      <div class="focus-status">
        <span v-if="statusText">{{ statusText }}</span>
        <span v-if="metaText" class="focus-meta">{{ metaText }}</span>
      </div>

      <div v-if="activeTaskDone" class="focus-done-hint">
        <span>{{ t('focus.page.taskDone') }}</span>
        <PixelButton size="sm" variant="ghost" @click="endCompletedRound">
          {{ t('focus.page.endRound') }}
        </PixelButton>
      </div>

      <div class="focus-controls">
        <PixelButton
          variant="ghost"
          :title="
            t('focus.page.controlHint', {
              action: running ? t('focus.page.pause') : t('focus.page.resume'),
            })
          "
          @click="togglePause"
        >
          {{ running ? t('focus.page.pause') : t('focus.page.resume') }}
        </PixelButton>
        <PixelButton v-if="canSwitchTask" variant="ghost" @click="openSwitch">
          {{ t('focus.page.switchTask') }}
        </PixelButton>
        <PixelButton
          v-if="canCompleteActiveTask"
          variant="ghost"
          @click="completeActiveTask"
        >
          {{ t('focus.page.completeTask') }}
        </PixelButton>
        <PixelButton
          v-if="view === 'break'"
          variant="ghost"
          @click="finishBreakNow"
        >
          {{ t('focus.page.endBreak') }}
        </PixelButton>
        <PixelButton v-else variant="ghost" @click="finishWorkNow">
          {{ t('focus.page.endRound') }}
        </PixelButton>
        <PixelButton
          v-if="view !== 'break' && suggestedBreak > 0"
          variant="ghost"
          @click="takeBreak"
        >
          {{ t('focus.page.restLabel', { duration: breakOfferText }) }}
        </PixelButton>
      </div>
    </div>

    <div v-else-if="view === 'done' && lastResult" class="focus-result">
      <div class="result-eyebrow">{{ t('focus.page.eyebrowResult') }}</div>
      <h1 class="result-title">{{ t('focus.page.resultDone') }}</h1>
      <div class="result-task">
        {{ lastResult.taskTitle || t('focus.page.freeFocus') }}
      </div>
      <div v-if="lastResult.taskTitles.length > 1" class="result-note">
        {{ t('focus.page.taskCount', { count: lastResult.taskTitles.length }) }}
      </div>

      <div class="result-stats">
        <div class="result-stat">
          <div class="result-num">
            {{ minuteText(lastResult.durationMs) }}
          </div>
          <div class="result-label">{{ t('focus.page.minutesUnit') }}</div>
        </div>
        <div v-if="lastResult.overtimeMs > 0" class="result-stat">
          <div class="result-num">
            {{ formatFocusDuration(lastResult.overtimeMs) }}
          </div>
          <div class="result-label">{{ labels.flowShort }}</div>
        </div>
        <div v-if="showXp" class="result-stat">
          <div class="result-num">{{ lastResult.xp }}</div>
          <div class="result-label">{{ t('common.xp') }}</div>
        </div>
        <div class="result-stat">
          <div class="result-num">
            {{
              lastResult.recorded
                ? t('focus.page.recorded')
                : t('focus.page.unrecorded')
            }}
          </div>
          <div class="result-label">{{ t('focus.page.statusLabel') }}</div>
        </div>
      </div>

      <div class="result-actions">
        <PixelButton v-if="lastResult.suggestedBreakMs > 0" @click="takeBreak">
          {{ t('focus.page.restLabel', { duration: resultBreakText }) }}
        </PixelButton>
        <PixelButton variant="ghost" @click="again">
          {{ t('focus.page.again') }}
        </PixelButton>
        <PixelButton
          v-if="canCompleteTask"
          variant="ghost"
          @click="completeNow"
        >
          {{ t('focus.page.completeTask') }}
        </PixelButton>
        <span v-else-if="taskDone" class="result-note">
          {{ t('focus.page.taskDone') }}
        </span>
        <PixelButton variant="ghost" @click="leave">
          {{ labels.backToTasks }}
        </PixelButton>
      </div>
    </div>

    <div v-else-if="view === 'breakDone' && lastBreak" class="focus-result">
      <div class="result-eyebrow">{{ t('focus.page.eyebrowBreak') }}</div>
      <h1 class="result-title">{{ t('focus.page.breakEnded') }}</h1>
      <div class="result-task">
        {{ lastBreak.taskTitle || t('focus.page.freeFocus') }}
      </div>
      <div class="result-stats">
        <div class="result-stat">
          <div class="result-num">
            {{ minuteText(lastBreak.durationMs) }}
          </div>
          <div class="result-label">{{ t('focus.page.minutesUnit') }}</div>
        </div>
        <div class="result-stat">
          <div class="result-num">
            {{
              lastBreak.completed
                ? t('focus.page.completed')
                : t('focus.page.endedEarly')
            }}
          </div>
          <div class="result-label">{{ t('focus.page.statusLabel') }}</div>
        </div>
      </div>

      <div class="result-actions">
        <PixelButton @click="again">
          {{ t('focus.page.continueFocus') }}
        </PixelButton>
        <PixelButton variant="ghost" @click="leave">
          {{ labels.backToTasks }}
        </PixelButton>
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
  gap: var(--ld-space-14);
  padding: var(--ld-space-16) var(--ld-space-22);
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
  padding: 2px var(--ld-space-10);
  font-size: var(--ld-fs-micro);
  letter-spacing: 1px;
  color: rgba(255, 255, 255, 0.9);
  background-color: rgba(255, 255, 255, 0.12);
  border: 1px solid transparent;
  border-radius: 999px;
}

.focus-sound {
  min-height: 24px;
  padding: 1px var(--ld-space-8);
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
  padding: 1px var(--ld-space-10);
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
  gap: var(--ld-space-14);
  margin: auto;
  padding: var(--ld-space-32);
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
  /* From Uiverse.io by mrhyddenn - https://uiverse.io/mrhyddenn/new-walrus-45
     MIT License, Copyright (c) mrhyddenn */
  color: transparent;
  -webkit-text-fill-color: transparent;
  background-image: conic-gradient(
    from var(--focus-flow-angle),
    #6359f8,
    #9c32e2,
    #f36896,
    #ff0b0b,
    #ff5500,
    #ff9500,
    #ffb700,
    #f5ffab,
    #6359f8
  );
  background-clip: text;
  -webkit-background-clip: text;
  text-shadow: none;
  filter: drop-shadow(0 6px 24px rgba(0, 0, 0, 0.42));
  animation: focus-flow-spin 24s linear infinite;
}

@property --focus-flow-angle {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}

@keyframes focus-flow-spin {
  to {
    --focus-flow-angle: 360deg;
  }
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
  gap: var(--ld-space-10);
  padding: 3px 5px 3px var(--ld-space-12);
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
  gap: var(--ld-space-8);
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
  gap: var(--ld-space-10);
  margin: 4px 0;
  padding: var(--ld-space-12) var(--ld-space-16);
  background-color: rgba(12, 16, 24, 0.42);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--ld-radius);
}

.result-stat {
  min-width: 74px;
  padding: 0 var(--ld-space-8);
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
