<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import LdToast from '@/components/LdToast.vue';
import FocusStartDialog from '@/components/focus/FocusStartDialog.vue';
import { useFocusStore } from '@/stores/focus';
import { useToast } from '@/composables/useToast';
import {
  formatClock,
  formatCountdown,
  formatFocusDuration,
  type FocusMode,
} from '@/domain/focus';
import { completeTask } from '@/data/commands/taskCommands';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import { confirmModal } from '@/platform/confirm';
import { openFloatingWidget } from '@/platform/floatingWidget';
import { notifyQuestsChanged } from '@/platform/questSync';
import { messageOf } from '@/utils/error';

const focus = useFocusStore();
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

function minuteText(durationMs: number): string {
  if (durationMs <= 0) return '0';
  if (durationMs < 60_000) return '<1';
  return String(Math.floor(durationMs / 60_000));
}

async function prepare(): Promise<void> {
  await focus.init();
  if (!active.value && !lastResult.value && !lastBreak.value) {
    openSetup();
  }
}

function openSetup(): void {
  setupMode.value = 'countdown';
  setupMinutes.value = 25;
  setupOpen.value = true;
}

async function startFromSetup(payload: {
  mode: FocusMode;
  minutes: number;
}): Promise<void> {
  const context = lastResult.value ?? lastBreak.value;
  const started = await focus.start({
    taskId: context?.taskId ?? null,
    taskTitle: context?.taskTitle || '自由专注',
    tags: context?.tags ?? [],
    mode: payload.mode,
    plannedMs: payload.mode === 'countdown' ? payload.minutes * 60_000 : 0,
  });
  if (started) {
    setupOpen.value = false;
    taskDone.value = false;
  } else {
    showToast('已有进行中的专注');
  }
}

function again(): void {
  openSetup();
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

async function completeNow(): Promise<void> {
  const info = lastResult.value;
  if (!info?.taskId || taskDone.value) return;
  try {
    const database = await getDatabase();
    const result = await completeTask(database, makeCommandContext(), {
      taskId: info.taskId,
    });
    if (result.status === 'completed') {
      taskDone.value = true;
      showToast(`+${result.xp} XP`);
      void notifyQuestsChanged('main').catch(() => {});
    } else if (result.status === 'already') {
      taskDone.value = true;
    } else if (result.status === 'not_due') {
      showToast('任务还没开始');
    }
  } catch (errorValue) {
    showToast(messageOf(errorValue));
  }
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

function leave(): void {
  void router.push('/quests');
}

async function stopAndLeave(): Promise<void> {
  if (!active.value) {
    leave();
    return;
  }
  const ok = await confirmModal({
    title: phase.value === 'break' ? '结束休息？' : '结束本轮专注？',
    content:
      phase.value === 'break'
        ? '休息时间会记录，确定结束并返回吗？'
        : '已完成的时间会照常计入专注记录。',
    confirmText: '结束并返回',
  });
  if (!ok) return;
  if (phase.value === 'break') await focus.skipBreak();
  else await focus.finishWork('manual');
  leave();
}

function onKeydown(event: KeyboardEvent): void {
  if (setupOpen.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (lastResult.value || lastBreak.value) leave();
    else void stopAndLeave();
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
      <button type="button" class="focus-back" @click="stopAndLeave">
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
        {{ active ? '空格暂停 / 继续 · Esc 返回' : 'Esc 返回' }}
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

      <div class="focus-controls">
        <PixelButton variant="ghost" @click="togglePause">
          {{ running ? '暂停' : '继续' }}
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
