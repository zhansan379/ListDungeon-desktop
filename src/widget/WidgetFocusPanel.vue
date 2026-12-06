<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import WidgetDialog from './WidgetDialog.vue';
import { useI18n } from '@/i18n';
import type { ActiveFocusTimer, FocusTaskOption } from '@/domain/focus';
import {
  getTaskDetail,
  listTaskItems,
  type TaskListItem,
} from '@/data/services/taskService';
import { toggleTaskStep } from '@/data/commands/taskCommands';
import { isTaskStarted } from '@/domain/taskSchedule';
import { parseTaskTags } from '@/domain/taskMeta';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { makeCommandContext } from '@/platform/appContext';
import { listenQuestsChanged, notifyQuestsChanged } from '@/platform/questSync';
import { messageOf } from '@/utils/error';

const props = defineProps<{
  timer: ActiveFocusTimer | null;
  starting: boolean;
  running: boolean;
  isFlow: boolean;
  breakMs: number;
  focusMinutes: number;
  clock: string;
  progress: number;
  showRing: boolean;
  error: string;
  autoHideControls: boolean;
  controlsHidden: boolean;
}>();

const emit = defineEmits<{
  start: [];
  openFocus: [];
  toggle: [];
  break: [];
  finish: [];
  switchTask: [
    target: { taskId: string | null; taskTitle: string; tags: string[] },
  ];
  complete: [];
  dialog: [open: boolean];
}>();

const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const { t } = useI18n();

const ringVisible = computed(
  () => props.showRing && props.timer?.mode === 'countdown',
);
const ringOffset = computed(() => RING_CIRCUMFERENCE * (1 - props.progress));
const breakLabel = computed(() =>
  t('widget.focus.breakLabel', {
    minutes: Math.max(1, Math.round(props.breakMs / 60_000)),
  }),
);
/** 自动隐藏开启时，计时中只保留任务名与倒计时，其余控件等鼠标移入再出现。 */
const compact = computed(() => props.autoHideControls && props.timer !== null);
const confirmFinish = ref(false);
const switchOpen = ref(false);
const switchLoading = ref(false);
const switchError = ref('');
const switchTasks = ref<FocusTaskOption[]>([]);
const confirmComplete = ref(false);
const pendingSteps = ref(0);
const completing = ref(false);
const localError = ref('');
const focusDetail = ref<TaskListItem | null>(null);
const stepBusy = ref(false);
let unlistenQuests: (() => void) | null = null;

const currentStep = computed(
  () => focusDetail.value?.steps.find((step) => step.done !== 1) ?? null,
);

/** 任何内部弹窗打开时，主窗口要暂停 T/C/B/F 快捷键 */
const dialogOpen = computed(
  () => confirmFinish.value || switchOpen.value || confirmComplete.value,
);
watch(dialogOpen, (open) => emit('dialog', open));

/** 点完按钮主动失焦，避免下一次空格被按钮原生激活吃掉。 */
function releaseFocus(event: MouseEvent): void {
  (event.currentTarget as HTMLElement | null)?.blur();
}

function requestToggle(event: MouseEvent): void {
  releaseFocus(event);
  emit('toggle');
}

function requestBreak(event: MouseEvent): void {
  releaseFocus(event);
  emit('break');
}

function requestFinish(event: MouseEvent): void {
  releaseFocus(event);
  confirmFinish.value = true;
}

function confirmFinishNow(): void {
  confirmFinish.value = false;
  emit('finish');
}

function requestSwitch(event: MouseEvent): void {
  releaseFocus(event);
  openSwitch();
}

function openSwitch(): void {
  const timer = props.timer;
  if (!timer || timer.phase !== 'work') return;
  localError.value = '';
  switchOpen.value = true;
  switchLoading.value = true;
  switchError.value = '';
  switchTasks.value = [];
  void loadSwitchTasks();
}

async function loadSwitchTasks(): Promise<void> {
  try {
    const db = await getDatabase();
    const rows = await listTaskItems(db, 'open');
    const tz = getTimeZone();
    const now = Date.now();
    const currentId = props.timer?.taskId ?? null;
    switchTasks.value = rows
      .filter(
        (task) =>
          task.id !== currentId && isTaskStarted(task.start_at, now, tz),
      )
      .map((task) => ({
        id: task.id,
        title: task.title,
        tags: parseTaskTags(task.tags),
      }));
  } catch (errorValue) {
    switchError.value = messageOf(errorValue);
  } finally {
    switchLoading.value = false;
  }
}

function chooseSwitch(
  taskId: string | null,
  taskTitle: string,
  tags: string[],
): void {
  switchOpen.value = false;
  emit('switchTask', { taskId, taskTitle, tags });
}

/** 完成任务前先看子步骤；未勾选时交给用户确认，不偷偷替他勾上。 */
async function requestComplete(event?: MouseEvent): Promise<void> {
  if (event) releaseFocus(event);
  const timer = props.timer;
  if (!timer?.taskId || timer.phase !== 'work' || completing.value) return;
  completing.value = true;
  localError.value = '';
  try {
    const db = await getDatabase();
    const detail = await getTaskDetail(db, timer.taskId);
    if (!detail) {
      localError.value = t('widget.focus.taskMissing');
      return;
    }
    const pending = detail.stepCount - detail.stepDone;
    if (pending > 0) {
      pendingSteps.value = pending;
      confirmComplete.value = true;
      return;
    }
    emit('complete');
  } catch (errorValue) {
    localError.value = messageOf(errorValue);
  } finally {
    completing.value = false;
  }
}

function confirmCompleteNow(): void {
  confirmComplete.value = false;
  emit('complete');
}

async function refreshFocusDetail(): Promise<void> {
  const taskId = props.timer?.taskId;
  if (!taskId) {
    focusDetail.value = null;
    return;
  }
  try {
    const db = await getDatabase();
    focusDetail.value = await getTaskDetail(db, taskId);
  } catch {
    focusDetail.value = null;
  }
}

async function completeCurrentStep(): Promise<void> {
  const step = currentStep.value;
  if (!step || stepBusy.value) return;
  stepBusy.value = true;
  localError.value = '';
  try {
    const db = await getDatabase();
    await toggleTaskStep(db, makeCommandContext(), step.id);
    await refreshFocusDetail();
    void notifyQuestsChanged('widget').catch(() => {});
  } catch (errorValue) {
    localError.value = messageOf(errorValue);
  } finally {
    stepBusy.value = false;
  }
}

watch(
  () => props.timer?.taskId,
  () => {
    void refreshFocusDetail();
  },
  { immediate: true },
);

onMounted(async () => {
  unlistenQuests = await listenQuestsChanged('widget', () => {
    void refreshFocusDetail();
  });
});

onUnmounted(() => {
  unlistenQuests?.();
  unlistenQuests = null;
});

defineExpose({ openSwitch, requestComplete });
</script>

<template>
  <div
    class="widget-focus"
    :class="{
      'is-compact': compact,
      'is-revealed': !controlsHidden,
      'is-empty': !timer,
    }"
    data-tauri-drag-region
  >
    <template v-if="timer">
      <div class="widget-focus-task" data-tauri-drag-region>
        {{ timer.taskTitle || t('shell.freeFocus') }}
      </div>
      <div v-if="currentStep" class="widget-focus-step">
        <button
          type="button"
          class="widget-focus-step-check"
          :disabled="stepBusy"
          :title="t('widget.focus.completeStep', { title: currentStep.title })"
          :aria-label="
            t('widget.focus.completeStep', { title: currentStep.title })
          "
          @click="completeCurrentStep"
        />
        <span class="widget-focus-step-title" :title="currentStep.title">
          {{ currentStep.title }}
        </span>
      </div>
      <div
        class="widget-focus-ring"
        data-tauri-drag-region
        :class="{
          'is-plain': !showRing || timer.mode !== 'countdown',
        }"
      >
        <svg
          v-if="ringVisible"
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
              strokeDashoffset: `${ringOffset}`,
            }"
          />
        </svg>
        <span
          class="widget-focus-clock"
          data-tauri-drag-region
          :class="{
            'is-flow': isFlow,
            'is-long': clock.length > 5,
          }"
        >
          {{ clock }}
        </span>
      </div>
      <div class="widget-focus-controls">
        <div class="widget-focus-actions">
          <button
            type="button"
            class="widget-choice widget-focus-btn is-primary"
            :title="t('widget.focus.toggleTitle')"
            @click="requestToggle"
          >
            {{ running ? t('widget.focus.pause') : t('widget.focus.resume') }}
          </button>
          <button
            v-if="timer.phase === 'work'"
            type="button"
            class="widget-choice widget-focus-btn"
            :title="t('widget.focus.switchTitle')"
            @click="requestSwitch"
          >
            {{ t('focus.page.switchTask') }}
          </button>
          <button
            v-if="timer.phase === 'work' && timer.taskId"
            type="button"
            class="widget-choice widget-focus-btn"
            :title="t('widget.focus.completeTitle')"
            @click="requestComplete"
          >
            {{ t('focus.page.completeTask') }}
          </button>
          <button
            v-if="timer.phase === 'break'"
            type="button"
            class="widget-choice widget-focus-btn"
            :title="t('widget.focus.endBreakTitle')"
            @click="requestBreak"
          >
            {{ t('focus.page.endBreak') }}
          </button>
          <button
            v-else-if="breakMs > 0"
            type="button"
            class="widget-choice widget-focus-btn"
            :title="t('widget.focus.startBreakTitle')"
            @click="requestBreak"
          >
            {{ breakLabel }}
          </button>
          <button
            v-if="timer.phase === 'work'"
            type="button"
            class="widget-choice widget-focus-btn"
            :title="t('widget.focus.finishTitle')"
            @click="requestFinish"
          >
            {{ t('widget.focus.finish') }}
          </button>
        </div>

        <button
          type="button"
          class="widget-focus-link"
          @click="emit('openFocus')"
        >
          {{ t('widget.focus.openPage') }}
        </button>
      </div>
    </template>
    <div v-else class="widget-focus-empty">
      <div class="widget-focus-task" data-tauri-drag-region>
        {{ starting ? t('widget.focus.starting') : t('focus.page.noActive') }}
      </div>
      <button
        type="button"
        class="widget-choice widget-focus-btn is-primary"
        :disabled="starting"
        :title="t('widget.focus.startFree')"
        @click="emit('start')"
      >
        {{ t('widget.focus.startButton', { minutes: focusMinutes }) }}
      </button>
      <button
        type="button"
        class="widget-choice widget-focus-btn is-ghost"
        @click="emit('openFocus')"
      >
        {{ t('widget.focus.openPage') }}
      </button>
    </div>
    <div v-if="error || localError" class="widget-error" role="alert">
      {{ localError || error }}
    </div>

    <WidgetDialog
      v-if="switchOpen"
      :visible="true"
      :title="t('focus.page.switchTitle')"
      :close-label="t('widget.focus.closeSwitch')"
      @close="switchOpen = false"
    >
      <div class="widget-switch-list">
        <button
          type="button"
          class="widget-choice widget-switch-item"
          data-autofocus
          @click="chooseSwitch(null, t('shell.freeFocus'), [])"
        >
          {{ t('shell.freeFocus') }}
        </button>
        <button
          v-for="task in switchTasks"
          :key="task.id"
          type="button"
          class="widget-choice widget-switch-item"
          :title="task.title"
          @click="chooseSwitch(task.id, task.title, task.tags)"
        >
          {{ task.title }}
        </button>
      </div>
      <p v-if="switchLoading" class="widget-dialog-text">
        {{ t('widget.task.loading') }}
      </p>
      <p v-else-if="switchError" class="widget-dialog-text">
        {{ switchError }}
      </p>
      <p v-else-if="switchTasks.length === 0" class="widget-dialog-text">
        {{ t('focus.page.switchEmpty') }}
      </p>
    </WidgetDialog>

    <WidgetDialog
      v-if="confirmComplete"
      :visible="true"
      :title="t('widget.focus.pendingTitle')"
      :close-label="t('widget.focus.closeComplete')"
      @close="confirmComplete = false"
    >
      <p class="widget-dialog-text">
        {{ t('widget.focus.pendingMessage', { count: pendingSteps }) }}
      </p>
      <template #actions>
        <button
          type="button"
          class="widget-choice"
          data-autofocus
          @click="confirmComplete = false"
        >
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="widget-choice" @click="confirmCompleteNow">
          {{ t('widget.focus.completeAnyway') }}
        </button>
      </template>
    </WidgetDialog>

    <WidgetDialog
      v-if="confirmFinish"
      :visible="true"
      :title="t('widget.focus.finishTitle')"
      :close-label="t('widget.focus.closeFinish')"
      @close="confirmFinish = false"
    >
      <p class="widget-dialog-text">
        {{ t('widget.focus.finishMessage') }}
      </p>
      <template #actions>
        <button
          type="button"
          class="widget-choice"
          data-autofocus
          @click="confirmFinish = false"
        >
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="widget-choice" @click="confirmFinishNow">
          {{ t('widget.focus.finish') }}
        </button>
      </template>
    </WidgetDialog>
  </div>
</template>

<style scoped>
.widget-focus {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ld-space-10);
  min-height: 0;
  padding: 4px var(--ld-space-18) var(--ld-space-22);
}

.widget-focus.is-compact {
  padding: var(--ld-space-10) var(--ld-space-16) var(--ld-space-18);
}

/* 空态只有三行内容，上下留白按视觉重心收紧，避免整体偏上、底部空荡。 */
.widget-focus.is-empty {
  gap: var(--ld-space-10);
  padding: var(--ld-space-10) var(--ld-space-18) var(--ld-space-14);
}

.widget-focus-controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ld-space-10);
  width: 100%;
}

.widget-focus.is-compact:not(.is-revealed) .widget-focus-controls {
  display: none;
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

.widget-focus > .widget-focus-task {
  width: 100%;
  text-align: left;
}

.widget-focus-step {
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 6px;
  width: 100%;
  margin-top: -4px;
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--wg-muted);
}

.widget-focus-step-check {
  flex: none;
  width: 13px;
  height: 13px;
  margin-top: 3px;
  padding: 0;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: 2px;
  cursor: pointer;
}

.widget-focus-step-check:hover {
  border-color: var(--wg-accent);
  background-color: rgba(255, 255, 255, 0.12);
}

.widget-focus-step-check:disabled {
  opacity: 0.5;
  cursor: default;
}

.widget-focus-step-title {
  display: -webkit-box;
  min-width: 0;
  overflow: hidden;
  text-align: left;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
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
  pointer-events: none;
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
  /* From Uiverse.io by mrhyddenn - https://uiverse.io/mrhyddenn/new-walrus-45
     MIT License, Copyright (c) mrhyddenn */
  color: transparent;
  -webkit-text-fill-color: transparent;
  background-image: conic-gradient(
    from var(--widget-flow-angle),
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
  filter: drop-shadow(0 3px 12px rgba(0, 0, 0, 0.4));
  animation: widget-flow-spin 24s linear infinite;
}

@property --widget-flow-angle {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}

@keyframes widget-flow-spin {
  to {
    --widget-flow-angle: 360deg;
  }
}

.widget-focus-clock.is-long {
  font-size: var(--ld-fs-hero);
}

.widget-focus-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  width: min(100%, 300px);
  margin-top: 2px;
}

.widget-focus-btn {
  flex: 1 1 0;
  min-width: 74px;
  padding: 0 6px;
  white-space: nowrap;
}

.widget-focus-btn.is-primary {
  background-color: var(--wg-accent);
  border-color: var(--wg-accent);
  font-weight: 700;
  color: var(--wg-accent-ink);
}

.widget-focus-btn.is-primary:hover {
  background-color: var(--wg-accent);
  filter: brightness(1.06);
}

.widget-focus-empty .widget-focus-btn {
  flex: none;
  width: min(100%, 224px);
  min-width: 0;
  padding: 0 var(--ld-space-14);
}

.widget-switch-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.widget-switch-item {
  flex: none;
  width: 100%;
  min-height: 32px;
  padding: 0 var(--ld-space-10);
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}

.widget-focus-link {
  min-height: 24px;
  padding: 2px 4px;
  background: transparent;
  border: 0;
  font-size: var(--ld-fs-micro);
  color: var(--wg-muted);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.widget-focus-link:hover {
  color: var(--wg-text);
}

.widget-focus-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ld-space-12);
  width: 100%;
  text-align: center;
}

.widget-focus-empty .widget-focus-task {
  line-height: 1.4;
}

.widget-focus-btn.is-ghost {
  background-color: transparent;
  border-color: var(--wg-line);
  color: var(--wg-muted);
}

.widget-focus-btn.is-ghost:hover {
  background-color: rgba(255, 255, 255, 0.08);
  border-color: rgba(255, 255, 255, 0.28);
  color: var(--wg-text);
}

.widget-focus .widget-error {
  width: 100%;
  margin: 2px 0 0;
}
</style>
