<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import type { FocusMode, FocusTaskOption } from '@/domain/focus';
import { useI18n } from '@/i18n';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    initialMode?: FocusMode;
    initialMinutes?: number;
    /** 传入待办后显示任务选择；不传则只按外部给定的任务开始 */
    tasks?: FocusTaskOption[];
    initialTaskId?: string | null;
    /** 强制显示任务选择（切换任务时即使没有其他待办也能选「自由专注」） */
    showTaskPicker?: boolean;
    /** 只选任务，不显示计时方式/时长（换任务时用） */
    pickerOnly?: boolean;
    /** 弹窗尺寸；换任务时用宽版 */
    size?: 'md' | 'lg';
    title?: string;
    startLabel?: string;
  }>(),
  {
    initialMode: 'countdown',
    initialMinutes: 25,
    initialTaskId: null,
    showTaskPicker: false,
    pickerOnly: false,
    size: 'md',
    title: '',
    startLabel: '',
  },
);

const { t } = useI18n();

const emit = defineEmits<{
  close: [];
  start: [
    payload: {
      mode: FocusMode;
      minutes: number;
      taskId: string | null;
      taskTitle: string;
      tags: string[];
    },
  ];
}>();

const PRESET_MINUTES = [25, 35, 45];

const mode = ref<FocusMode>('countdown');
const minutes = ref(25);
const customSelected = ref(false);
const customMinutes = ref(45);
const taskId = ref<string | null>(null);
const selectedTags = ref<string[]>([]);

const dialogTitle = computed(() => props.title || t('focus.page.startFocus'));

const taskList = computed(() => props.tasks ?? []);
const showTasks = computed(
  () => props.showTaskPicker || taskList.value.length > 0,
);
const selectedTask = computed(
  () => taskList.value.find((task) => task.id === taskId.value) ?? null,
);

/** 候选任务里出现过的标签，按使用次数、名称排序 */
const availableTags = computed(() => {
  const counts = new Map<string, number>();
  for (const task of taskList.value) {
    for (const tag of task.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
});

const visibleTasks = computed(() => {
  if (selectedTags.value.length === 0) return taskList.value;
  return taskList.value.filter((task) =>
    selectedTags.value.some((tag) => task.tags.includes(tag)),
  );
});

watch(selectedTags, () => {
  // 选中的任务被筛掉时退回自由专注，避免确认到看不见的任务
  if (
    taskId.value !== null &&
    !visibleTasks.value.some((task) => task.id === taskId.value)
  ) {
    taskId.value = null;
  }
});

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    mode.value = props.initialMode;
    const preset = PRESET_MINUTES.includes(props.initialMinutes);
    minutes.value = preset ? props.initialMinutes : 25;
    // 非预设时长直接落到自定义输入，避免「再来一轮」被悄悄改成 25 分钟
    customSelected.value = !preset;
    customMinutes.value = Math.max(
      1,
      Math.min(180, props.initialMinutes || 45),
    );
    selectedTags.value = [];
    taskId.value = taskList.value.some(
      (task) => task.id === props.initialTaskId,
    )
      ? props.initialTaskId
      : null;
  },
);

function toggleTag(tag: string): void {
  selectedTags.value = selectedTags.value.includes(tag)
    ? selectedTags.value.filter((item) => item !== tag)
    : [...selectedTags.value, tag];
}

function clearTags(): void {
  selectedTags.value = [];
}

function chooseMinutes(value: number): void {
  customSelected.value = false;
  minutes.value = value;
}

function chooseCustom(): void {
  customSelected.value = true;
}

function start(): void {
  const value = customSelected.value
    ? Math.max(1, Math.min(180, Math.round(customMinutes.value || 45)))
    : minutes.value;
  const task = selectedTask.value;
  emit('start', {
    mode: mode.value,
    minutes: value,
    taskId: task?.id ?? null,
    taskTitle: task?.title ?? t('focus.page.freeFocus'),
    tags: task?.tags ?? [],
  });
}
</script>

<template>
  <PixelModal
    :visible="visible"
    :title="dialogTitle"
    :size="size"
    @close="emit('close')"
  >
    <div class="focus-setup" :class="{ 'is-picker-only': pickerOnly }">
      <template v-if="showTasks">
        <div class="setup-label">{{ t('focus.setup.task') }}</div>
        <div
          v-if="availableTags.length > 0"
          class="setup-filters"
          role="group"
          :aria-label="t('focus.setup.filterByTag')"
        >
          <button
            type="button"
            class="setup-filter"
            :class="{ 'is-active': selectedTags.length === 0 }"
            :aria-pressed="selectedTags.length === 0"
            @click="clearTags"
          >
            {{ t('common.all') }}
          </button>
          <button
            v-for="tag in availableTags"
            :key="tag"
            type="button"
            class="setup-filter"
            :class="{ 'is-active': selectedTags.includes(tag) }"
            :aria-pressed="selectedTags.includes(tag)"
            @click="toggleTag(tag)"
          >
            {{ tag }}
          </button>
        </div>
        <div
          class="setup-tasks"
          role="listbox"
          :aria-label="t('focus.setup.chooseTask')"
        >
          <button
            type="button"
            class="setup-task"
            role="option"
            :aria-selected="taskId === null"
            :class="{ 'is-active': taskId === null }"
            @click="taskId = null"
          >
            <span class="setup-task-title">{{
              t('focus.page.freeFocus')
            }}</span>
          </button>
          <button
            v-for="item in visibleTasks"
            :key="item.id"
            type="button"
            class="setup-task"
            role="option"
            :aria-selected="taskId === item.id"
            :class="{ 'is-active': taskId === item.id }"
            :title="item.title"
            @click="taskId = item.id"
          >
            <span class="setup-task-title">{{ item.title }}</span>
          </button>
          <div v-if="visibleTasks.length === 0" class="setup-empty">
            {{ t('focus.setup.noMatch') }}
          </div>
        </div>
      </template>
      <template v-if="!pickerOnly">
        <div class="setup-label">{{ t('focus.setup.method') }}</div>
        <div class="setup-modes">
          <button
            type="button"
            class="setup-mode"
            :class="{ 'is-active': mode === 'countdown' }"
            :aria-pressed="mode === 'countdown'"
            @click="mode = 'countdown'"
          >
            <span class="setup-mode-title">{{
              t('focus.setup.countdown')
            }}</span>
            <span class="setup-mode-sub">{{ t('focus.setup.pomodoro') }}</span>
          </button>
          <button
            type="button"
            class="setup-mode"
            :class="{ 'is-active': mode === 'stopwatch' }"
            :aria-pressed="mode === 'stopwatch'"
            @click="mode = 'stopwatch'"
          >
            <span class="setup-mode-title">{{
              t('focus.setup.stopwatch')
            }}</span>
            <span class="setup-mode-sub">
              {{ t('focus.setup.stopwatchSub') }}
            </span>
          </button>
        </div>

        <template v-if="mode === 'countdown'">
          <div class="setup-label">{{ t('focus.setup.duration') }}</div>
          <div class="setup-minutes">
            <button
              v-for="value in PRESET_MINUTES"
              :key="value"
              type="button"
              class="setup-minute"
              :class="{ 'is-active': !customSelected && minutes === value }"
              @click="chooseMinutes(value)"
            >
              <span class="setup-minute-value">
                {{ value
                }}<span class="setup-minute-unit">
                  {{ t('focus.setup.minutes') }}</span
                >
              </span>
            </button>
            <button
              type="button"
              class="setup-minute is-custom"
              :class="{ 'is-active': customSelected }"
              @click="chooseCustom"
            >
              {{ t('focus.setup.custom') }}
            </button>
          </div>

          <label v-if="customSelected" class="setup-custom">
            <span>{{ t('focus.setup.minutes') }}</span>
            <input
              v-model.number="customMinutes"
              type="number"
              min="1"
              max="180"
              class="setup-custom-input"
              :aria-label="t('focus.setup.customMinutesAria')"
            />
          </label>
        </template>
      </template>

      <PixelButton block @click="start">
        {{
          startLabel ||
          (mode === 'countdown'
            ? t('focus.setup.start')
            : t('focus.setup.startStopwatch'))
        }}
      </PixelButton>
    </div>
  </PixelModal>
</template>

<style scoped>
.focus-setup {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-10);
}

.setup-label {
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  letter-spacing: 1px;
  color: var(--ld-muted);
}

.setup-modes,
.setup-minutes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.setup-tasks {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 148px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.focus-setup.is-picker-only {
  height: 420px;
}

.focus-setup.is-picker-only .setup-tasks {
  flex: 1;
  min-height: 0;
  max-height: none;
}

.setup-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.setup-filter {
  min-height: 26px;
  padding: 0 var(--ld-space-10);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: 999px;
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.setup-filter.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.setup-empty {
  padding: var(--ld-space-10) 2px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.setup-task {
  display: flex;
  align-items: center;
  min-height: 34px;
  padding: 0 var(--ld-space-10);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  text-align: left;
  color: var(--ld-ink);
  cursor: pointer;
}

.setup-task.is-active {
  border-color: var(--ld-accent);
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.setup-task-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.setup-mode {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--ld-space-8) var(--ld-space-10);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.setup-mode.is-active {
  border-color: var(--ld-accent);
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.setup-mode-title {
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  color: var(--ld-ink);
}

.setup-mode-sub {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.setup-minute {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 42px;
  padding: 0 var(--ld-space-8);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-number);
  font-weight: 700;
  line-height: 1;
  text-align: center;
  color: var(--ld-ink);
  cursor: pointer;
}

.setup-minute-value {
  display: inline-flex;
  align-items: baseline;
  justify-content: center;
  gap: 3px;
}

.setup-minute-unit {
  font-size: var(--ld-fs-micro);
  font-weight: 400;
  color: var(--ld-muted);
}

.setup-minute.is-custom {
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
}

.setup-minute.is-active {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.setup-minute.is-active .setup-minute-unit {
  color: var(--ld-on-accent);
}

.setup-custom {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}

.setup-custom-input {
  width: 80px;
  height: 32px;
  padding: 0 var(--ld-space-8);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
}

.setup-custom-input:focus {
  border-color: var(--ld-accent);
}

.setup-custom-input:focus-visible {
  outline: 2px solid var(--ld-ink);
  outline-offset: 2px;
}
</style>
