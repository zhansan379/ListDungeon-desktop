<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { TaskListItem } from '@/data/services/taskService';
import { listTaskTags, type TaskTagView } from '@/data/services/tagService';
import { MAX_TASK_TAGS, parseTaskTags } from '@/domain/taskMeta';
import { reloadTaskTags, useTaskTags } from '@/composables/useTaskTags';
import type { Difficulty } from '@/domain/types';
import { firstOccurrence } from '@/domain/repeat';
import { QUADRANTS, parseQuadrant, type Quadrant } from '@/domain/quadrant';
import { localDate, localDateToEpoch } from '@/domain/time';
import {
  updateTask,
  type TaskStepInput,
  type UpdateTaskInput,
} from '@/data/commands/taskCommands';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import { getTimeZone } from '@/platform/device';
import { messageOf } from '@/utils/error';
import { useToast } from '@/composables/useToast';
import { useSegmentedThumb } from '@/composables/useSegmentedThumb';
import { useDragReorder } from '@/composables/useDragReorder';
import { useQuestViewPrefsStore } from '@/stores/questViewPrefs';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PickerMenu from '@/components/PickerMenu.vue';
import DueDatePicker from '@/components/quest/DueDatePicker.vue';
import RepeatPicker from '@/components/quest/RepeatPicker.vue';
import DateTimePicker from '@/components/quest/DateTimePicker.vue';
import {
  reminderQuickOptions,
  type ReminderQuickKey,
} from '@/ui/taskPickerOptions';
import {
  difficultyOf,
  formatDateTime,
  formatDayLabel,
  repeatLabel,
  xpOfDifficulty,
} from '@/ui/display';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const props = defineProps<{
  task: TaskListItem | null;
  busy?: boolean;
  focusActive?: boolean;
  focusIsThis?: boolean;
}>();

const emit = defineEmits<{
  toggle: [task: TaskListItem];
  remove: [task: TaskListItem];
  focus: [task: TaskListItem];
  pin: [task: TaskListItem];
  stepToggle: [stepId: string];
  close: [];
  changed: [];
}>();

const { t } = useI18n();
const { labels, showXp, isAdventure } = useUiMode();
const { showToast } = useToast();
const questView = useQuestViewPrefsStore();
const zone = getTimeZone();

const titleDraft = ref('');
const noteDraft = ref('');
const titleRef = ref<HTMLTextAreaElement | null>(null);
const noteRef = ref<HTMLTextAreaElement | null>(null);
const newStep = ref('');
const addingStep = ref(false);
const newStepRef = ref<HTMLInputElement | null>(null);
const detailScrollRef = ref<HTMLElement | null>(null);
/** 拖动结束后先按新顺序渲染，等父组件刷新回传后再交回 task.steps。 */
const droppedStepOrder = ref<string[] | null>(null);
const picker = ref<
  'start' | 'due' | 'reminder' | 'reminderCustom' | 'repeat' | 'quadrant' | null
>(null);
const remindDraft = ref(0);
const tagUsage = ref<TaskTagView[]>([]);
const { colorOf } = useTaskTags();
const tagDraft = ref('');
const difficultySegRef = ref<HTMLElement | null>(null);
useSegmentedThumb(difficultySegRef);

type TaskPatch = Partial<Omit<UpdateTaskInput, 'taskId' | 'title'>> & {
  title?: string;
};

const done = computed(() => props.task?.status === 'done');
const tags = computed(() => (props.task ? parseTaskTags(props.task.tags) : []));
const difficulty = computed(() =>
  props.task ? difficultyOf(props.task.difficulty) : 'normal',
);
const xp = computed(() =>
  props.task ? xpOfDifficulty(props.task.difficulty) : 0,
);
const quadrant = computed(() => parseQuadrant(props.task?.quadrant));

function quadrantLabelOf(value: Quadrant | null): string {
  return value
    ? t(`domain.quadrant${value.toUpperCase()}`)
    : t('quest.editor.unclassified');
}

const quadrantLabel = computed(() => quadrantLabelOf(quadrant.value));

const quadrantOptions = computed(() =>
  QUADRANTS.map((item) => ({
    key: item.key,
    label: t(`domain.quadrant${item.key.toUpperCase()}`),
    action: t(`domain.quadrant${item.key.toUpperCase()}Action`),
  })),
);

const difficultyOptions = computed(() =>
  (['easy', 'normal', 'hard'] as const).map((value) => ({
    value,
    label: t(
      `quest.editor.difficulty${value.charAt(0).toUpperCase()}${value.slice(1)}`,
    ),
  })),
);

const difficultyLabel = computed(
  () =>
    difficultyOptions.value.find((option) => option.value === difficulty.value)
      ?.label ?? '',
);

const suggestedTags = computed(() =>
  tagUsage.value.filter((item) => !tags.value.includes(item.name)).slice(0, 5),
);

const reminderOptions = computed(() => reminderQuickOptions());

const startDateValue = computed(() =>
  props.task?.start_at ? localDate(props.task.start_at, zone) : '',
);
const dueDateValue = computed(() =>
  props.task?.due_at ? localDate(props.task.due_at, zone) : '',
);
const repeatRule = computed(() => props.task?.repeat_rule ?? 'none');
const dueText = computed(() => {
  const task = props.task;
  if (!task) return '';
  return task.due_at ? formatDayLabel(task.due_at) : '';
});
const startText = computed(() => {
  const task = props.task;
  if (!task) return '';
  return task.start_at ? formatDayLabel(task.start_at) : '';
});
const repeatText = computed(() => {
  const rule = repeatRule.value;
  if (rule === 'none') return '';
  const anchor = props.task?.start_at ?? props.task?.due_at ?? Date.now();
  return repeatLabel(rule, anchor);
});
const focusText = computed(() => {
  if (!props.focusActive) return t('quest.index.startFocus');
  return props.focusIsThis
    ? t('quest.index.viewFocus')
    : t('quest.index.viewActiveFocus');
});

function growTitle(): void {
  const element = titleRef.value;
  if (!element) return;
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
}

function syncDrafts(): void {
  titleDraft.value = props.task?.title ?? '';
  noteDraft.value = props.task?.note ?? '';
  void nextTick(growTitle);
}

watch(
  () => props.task?.id,
  () => {
    syncDrafts();
    picker.value = null;
    addingStep.value = false;
    newStep.value = '';
    tagDraft.value = '';
    droppedStepOrder.value = null;
  },
  { immediate: true },
);
watch(
  () => props.task?.title,
  (value) => {
    if (document.activeElement === titleRef.value) return;
    titleDraft.value = value ?? '';
    void nextTick(growTitle);
  },
);
watch(
  () => props.task?.note,
  (value) => {
    if (document.activeElement === noteRef.value) return;
    noteDraft.value = value ?? '';
  },
);
watch(titleDraft, () => void nextTick(growTitle));
onMounted(() => {
  void nextTick(growTitle);
  void loadTagUsage();
  window.addEventListener('pointerdown', onDocumentPointerDown);
  window.addEventListener('keydown', onDetailKeydown);
});
onUnmounted(() => {
  picker.value = null;
  window.removeEventListener('pointerdown', onDocumentPointerDown);
  window.removeEventListener('keydown', onDetailKeydown);
});

let patchChain: Promise<boolean> = Promise.resolve(true);

/**
 * 详情面板的改动都是即时保存，排队执行避免连续点选重复规则时后一次覆盖前一次。
 */
function patchTask(patch: TaskPatch): Promise<boolean> {
  const task = props.task;
  if (!task) return Promise.resolve(false);
  const taskId = task.id;

  const run = patchChain.then(async () => {
    const current = props.task;
    if (!current || current.id !== taskId) return false;
    try {
      const database = await getDatabase();
      await updateTask(database, makeCommandContext(), {
        taskId,
        title: titleDraft.value.trim() || current.title,
        ...patch,
      });
      emit('changed');
      return true;
    } catch (errorValue) {
      showToast(messageOf(errorValue));
      return false;
    }
  });
  patchChain = run.catch(() => false);
  return run;
}

async function saveTitle(): Promise<void> {
  const task = props.task;
  if (!task) return;
  const value = titleDraft.value.trim();
  if (!value) {
    titleDraft.value = task.title;
    void nextTick(growTitle);
    return;
  }
  if (value === task.title) return;
  await patchTask({ title: value });
}

async function saveNote(): Promise<void> {
  const task = props.task;
  if (!task) return;
  const value = noteDraft.value.trim();
  if (value === (task.note ?? '').trim()) return;
  await patchTask({ note: value || null });
}

async function loadTagUsage(): Promise<void> {
  try {
    const database = await getDatabase();
    tagUsage.value = await listTaskTags(database);
  } catch {
    tagUsage.value = [];
  }
}

async function setDifficulty(value: Difficulty): Promise<void> {
  if (!props.task || difficulty.value === value) return;
  await patchTask({ difficulty: value });
}

async function setQuadrant(value: Quadrant | null): Promise<void> {
  picker.value = null;
  if (!props.task || quadrant.value === value) return;
  await patchTask({ quadrant: value });
}

async function addTag(value?: string): Promise<void> {
  const task = props.task;
  if (!task) return;
  const tag = (value ?? tagDraft.value).trim().slice(0, 8);
  if (!tag) return;
  if (tags.value.includes(tag)) {
    tagDraft.value = '';
    return;
  }
  if (tags.value.length >= MAX_TASK_TAGS) {
    showToast(t('quest.editor.maxTags', { count: MAX_TASK_TAGS }));
    return;
  }
  const ok = await patchTask({ tags: [...tags.value, tag] });
  if (ok) {
    tagDraft.value = '';
    void reloadTaskTags();
  }
}

async function removeTag(tag: string): Promise<void> {
  await patchTask({ tags: tags.value.filter((item) => item !== tag) });
}

function stepInputs(): TaskStepInput[] {
  return (props.task?.steps ?? []).map((step) => ({
    id: step.id,
    title: step.title,
    done: step.done === 1,
  }));
}

const {
  draggingId,
  order: dragOrder,
  rowStyle,
  onPointerDown,
} = useDragReorder({
  root: () => detailScrollRef.value,
  rowSelector: '.step-item[data-step-id]',
  ids: () => (props.task?.steps ?? []).map((step) => step.id),
  commit: async (orderedIds) => {
    const inputs = stepInputs();
    const byId = new Map(inputs.map((item) => [item.id, item]));
    const next = orderedIds
      .map((id) => byId.get(id))
      .filter((item): item is TaskStepInput => Boolean(item));
    if (next.length !== inputs.length) return;
    droppedStepOrder.value = orderedIds;
    const ok = await patchTask({ steps: next });
    if (!ok) droppedStepOrder.value = null;
  },
  // 只有握把能起拖，输入框、勾选和删除保持原有交互。
  ignoreSelector: '.step-check, .step-input, .step-delete',
  slopPx: 4,
});

/** 拖动中或刚落库时优先用临时顺序，避免父组件刷新前先跳回旧顺序。 */
const displaySteps = computed(() => {
  const steps = props.task?.steps ?? [];
  const ids = dragOrder.value ?? droppedStepOrder.value;
  if (!ids) return steps;
  const byId = new Map(steps.map((step) => [step.id, step]));
  const ordered = ids
    .map((id) => byId.get(id))
    .filter((step): step is TaskListItem['steps'][number] => Boolean(step));
  return ordered.length === steps.length ? ordered : steps;
});

function stepIdsOf(steps: TaskListItem['steps'] | undefined): string[] {
  return (steps ?? []).map((step) => step.id);
}

/** 父组件刷新回来的顺序和落库顺序一致后，收起临时顺序。 */
watch(
  () => props.task?.steps,
  (steps) => {
    const expected = droppedStepOrder.value;
    if (!expected) return;
    const actual = stepIdsOf(steps);
    if (
      actual.length === expected.length &&
      actual.every((id, index) => id === expected[index])
    ) {
      droppedStepOrder.value = null;
    }
  },
);

async function renameStep(
  step: TaskListItem['steps'][number],
  event: Event,
): Promise<void> {
  const input = event.target as HTMLInputElement;
  const value = input.value.trim();
  if (!value) {
    input.value = step.title;
    return;
  }
  if (value === step.title) return;
  await patchTask({
    steps: stepInputs().map((item) =>
      item.id === step.id ? { ...item, title: value } : item,
    ),
  });
}

async function deleteStep(step: TaskListItem['steps'][number]): Promise<void> {
  await patchTask({
    steps: stepInputs().filter((item) => item.id !== step.id),
  });
}

function beginAddStep(): void {
  addingStep.value = true;
  newStep.value = '';
  void nextTick(() => newStepRef.value?.focus());
}

async function commitStep(): Promise<void> {
  if (!addingStep.value) return;
  const title = newStep.value.trim();
  if (!title) {
    addingStep.value = false;
    return;
  }
  const ok = await patchTask({
    steps: [...stepInputs(), { title, done: false }],
  });
  if (ok) {
    newStep.value = '';
    addingStep.value = false;
  }
}

function cancelAddStep(): void {
  addingStep.value = false;
  newStep.value = '';
}

function todayText(): string {
  return localDate(Date.now(), zone);
}

function dayStart(value: string): number {
  return localDateToEpoch(value, 0, 0);
}

function inMinutes(minutes: number): number {
  const date = new Date(Date.now() + minutes * 60_000);
  date.setSeconds(0, 0);
  return date.getTime();
}

function dayAt(offsetDays: number, hour: number): number {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
}

async function onStartChange(value: string | null): Promise<void> {
  picker.value = null;
  await patchTask({ startAt: value === null ? null : dayStart(value) });
}

async function onDueChange(value: string | null): Promise<void> {
  picker.value = null;
  await patchTask({ dueAt: value === null ? null : dayStart(value) });
}

async function onRepeatChange(payload: {
  rule: string;
  start: string;
}): Promise<void> {
  if (payload.rule === 'none') {
    await patchTask({ repeatRule: 'none' });
    return;
  }

  // 重复以开始日期为锚点；没有开始日期时先补一个（优先用已有截止日，其次今天）。
  const anchorDate = startDateValue.value || dueDateValue.value || todayText();
  const anchor = dayStart(anchorDate);
  const aligned = firstOccurrence(payload.rule, anchor, zone) ?? anchor;
  const patch: TaskPatch = { repeatRule: payload.rule };
  if (!props.task?.start_at) patch.startAt = aligned;
  await patchTask(patch);
}

async function onReminderQuick(key: ReminderQuickKey): Promise<void> {
  if (key === 'custom') {
    openCustomReminder();
    return;
  }
  picker.value = null;
  if (key === 'none') {
    await patchTask({ remindAt: null });
    return;
  }
  const target =
    key === 'tomorrow'
      ? dayAt(1, 9)
      : inMinutes(key === '10m' ? 10 : key === '30m' ? 30 : 60);
  await patchTask({ remindAt: target });
}

function openCustomReminder(): void {
  const current = props.task?.remind_at ?? 0;
  remindDraft.value = current > Date.now() ? current : Date.now();
  picker.value = 'reminderCustom';
}

async function onRemindConfirm(epoch: number): Promise<void> {
  picker.value = null;
  await patchTask({ remindAt: epoch });
}

function togglePicker(
  next: 'start' | 'due' | 'reminder' | 'repeat' | 'quadrant',
): void {
  picker.value = picker.value === next ? null : next;
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!picker.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.detail-row-wrap')) return;
  picker.value = null;
}

function onDetailKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && picker.value) picker.value = null;
}
</script>

<template>
  <div v-if="!task" class="detail-empty">
    <div class="detail-empty-mark">
      <PixelIcon name="sparkle" :size="32" aria-hidden="true" />
    </div>
    <div class="empty-title">
      {{
        isAdventure
          ? t('quest.editor.detailEmptyTitleAdventure')
          : t('quest.editor.detailEmptyTitle')
      }}
    </div>
    <div>{{ t('quest.editor.detailEmptyHint') }}</div>
  </div>

  <div v-else class="detail">
    <div ref="detailScrollRef" class="detail-scroll">
      <div class="detail-topbar">
        <button
          type="button"
          class="detail-close"
          :aria-label="t('quest.editor.closeDetail')"
          :title="t('common.close')"
          @click="emit('close')"
        >
          <PixelIcon name="close" :size="16" aria-hidden="true" />
        </button>
      </div>

      <div class="detail-title-row">
        <button
          type="button"
          class="detail-complete"
          :class="{ 'is-done': done }"
          role="checkbox"
          :aria-checked="done"
          :aria-label="
            done
              ? t('quest.editor.undoComplete')
              : t('quest.editor.completeTask')
          "
          :disabled="busy"
          @click="emit('toggle', task)"
        >
          <PixelIcon v-if="done" name="check" :size="12" aria-hidden="true" />
        </button>
        <textarea
          ref="titleRef"
          v-model="titleDraft"
          class="detail-title-input"
          rows="1"
          :title="task.title"
          :aria-label="t('quest.editor.taskTitleAria')"
          @input="growTitle"
          @blur="saveTitle"
          @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
        />
        <button
          type="button"
          class="detail-icon-btn"
          :aria-label="t('quest.editor.pin')"
          :title="t('quest.editor.pin')"
          @click="emit('pin', task)"
        >
          <PixelIcon name="pin" :size="18" aria-hidden="true" />
        </button>
      </div>

      <div class="detail-quick">
        <div class="detail-summary">
          <span class="detail-state" :class="{ 'is-done': done }">
            {{
              done
                ? t('quest.editor.statusDone')
                : t('quest.editor.statusActive')
            }}
          </span>
          <span>{{ difficultyLabel }}</span>
          <span v-if="showXp">{{ xp }} XP</span>
          <span v-if="dueText">{{ dueText }}</span>
          <span v-if="questView.quadrantEnabled && quadrant">
            {{ quadrantLabel }}
          </span>
        </div>
        <button
          type="button"
          class="detail-quick-focus"
          :disabled="done"
          @click="emit('focus', task)"
        >
          <PixelIcon name="play" :size="16" aria-hidden="true" />
          {{ focusText }}
        </button>
      </div>

      <div class="step-list">
        <div
          v-for="step in displaySteps"
          :key="step.id"
          class="step-item"
          :data-step-id="step.id"
          :class="{
            'is-done': step.done === 1,
            'is-dragging': draggingId === step.id,
          }"
          :style="rowStyle(step.id)"
        >
          <button
            type="button"
            class="step-check"
            role="checkbox"
            :class="{ 'is-checked': step.done === 1 }"
            :aria-checked="step.done === 1"
            :aria-label="
              step.done === 1
                ? t('quest.editor.stepUndoAria', { title: step.title })
                : t('quest.editor.stepDoneAria', { title: step.title })
            "
            @click="emit('stepToggle', step.id)"
          >
            <PixelIcon
              v-if="step.done === 1"
              name="check"
              :size="10"
              aria-hidden="true"
            />
          </button>
          <textarea
            class="step-input"
            rows="1"
            :value="step.title"
            :aria-label="t('quest.editor.stepLabelAria', { title: step.title })"
            @blur="renameStep(step, $event)"
            @keydown.enter.prevent="
              ($event.target as HTMLTextAreaElement).blur()
            "
          />
          <span
            class="step-handle"
            :title="t('quest.editor.dragStep')"
            aria-hidden="true"
            @pointerdown="onPointerDown(step.id, $event)"
          >
            <PixelIcon name="grip" :size="14" aria-hidden="true" />
          </span>
          <button
            type="button"
            class="step-delete"
            :aria-label="
              t('quest.editor.deleteStepAria', { title: step.title })
            "
            :title="t('quest.editor.deleteStep')"
            @click="deleteStep(step)"
          >
            <PixelIcon name="trash" :size="16" aria-hidden="true" />
          </button>
        </div>

        <div v-if="addingStep" class="step-item">
          <span class="step-check" aria-hidden="true" />
          <input
            ref="newStepRef"
            v-model="newStep"
            class="step-input"
            :placeholder="t('quest.editor.nextStep')"
            :aria-label="t('quest.editor.newStepAria')"
            @blur="commitStep"
            @keydown.enter.prevent="commitStep"
            @keydown.esc.prevent="cancelAddStep"
          />
        </div>
        <button v-else type="button" class="step-add" @click="beginAddStep">
          <PixelIcon
            class="step-add-plus"
            name="plus"
            :size="16"
            aria-hidden="true"
          />
          {{ t('quest.editor.nextStep') }}
        </button>
      </div>

      <div class="detail-card">
        <div class="detail-row-wrap">
          <button
            type="button"
            class="detail-row"
            @click="togglePicker('reminder')"
          >
            <PixelIcon name="alarm" :size="18" aria-hidden="true" />
            <span class="detail-row-label">{{
              t('quest.editor.remindMe')
            }}</span>
            <span v-if="task.remind_at" class="detail-row-value">
              {{ formatDateTime(task.remind_at) }}
            </span>
          </button>
          <PickerMenu
            :open="picker === 'reminder' || picker === 'reminderCustom'"
          >
            <template v-if="picker === 'reminder'">
              <button
                v-for="option in reminderOptions"
                :key="option.key"
                type="button"
                class="picker-item"
                @click="onReminderQuick(option.key)"
              >
                <span>{{ option.label }}</span>
              </button>
            </template>
            <DateTimePicker
              v-else
              :initial="remindDraft"
              @cancel="picker = 'reminder'"
              @confirm="onRemindConfirm"
            />
          </PickerMenu>
        </div>

        <div class="detail-row-wrap">
          <button
            type="button"
            class="detail-row"
            @click="togglePicker('start')"
          >
            <PixelIcon name="play" :size="18" aria-hidden="true" />
            <span class="detail-row-label">{{
              t('quest.editor.addStartDate')
            }}</span>
            <span v-if="startText" class="detail-row-value">{{
              startText
            }}</span>
          </button>
          <PickerMenu :open="picker === 'start'">
            <DueDatePicker
              :due-date="startDateValue"
              :label="t('quest.editor.startDate')"
              @change="onStartChange"
            />
          </PickerMenu>
        </div>

        <div class="detail-row-wrap">
          <button type="button" class="detail-row" @click="togglePicker('due')">
            <PixelIcon name="calendar" :size="18" aria-hidden="true" />
            <span class="detail-row-label">{{
              t('quest.editor.addDueDate')
            }}</span>
            <span v-if="dueText" class="detail-row-value">{{ dueText }}</span>
          </button>
          <PickerMenu :open="picker === 'due'">
            <DueDatePicker :due-date="dueDateValue" @change="onDueChange" />
          </PickerMenu>
        </div>

        <div class="detail-row-wrap">
          <button
            type="button"
            class="detail-row"
            @click="togglePicker('repeat')"
          >
            <PixelIcon name="repeat" :size="18" aria-hidden="true" />
            <span class="detail-row-label">{{
              t('quest.editor.fieldRepeat')
            }}</span>
            <span v-if="task.repeat_rule !== 'none'" class="detail-row-value">
              {{ repeatText }}
            </span>
          </button>
          <PickerMenu :open="picker === 'repeat'">
            <RepeatPicker
              :rule="repeatRule"
              :start-date="startDateValue"
              @change="onRepeatChange"
            />
          </PickerMenu>
        </div>

        <div v-if="questView.quadrantEnabled" class="detail-row-wrap">
          <button
            type="button"
            class="detail-row"
            @click="togglePicker('quadrant')"
          >
            <PixelIcon name="quest" :size="18" aria-hidden="true" />
            <span class="detail-row-label">{{
              t('quest.editor.fieldQuadrant')
            }}</span>
            <span class="detail-row-value">{{ quadrantLabel }}</span>
          </button>
          <PickerMenu :open="picker === 'quadrant'" up>
            <button
              v-for="item in quadrantOptions"
              :key="item.key"
              type="button"
              class="picker-item"
              :class="{ 'is-active': quadrant === item.key }"
              @click="setQuadrant(item.key)"
            >
              <span>{{ item.label }}</span>
              <span class="picker-meta">{{ item.action }}</span>
            </button>
            <button
              type="button"
              class="picker-item is-muted"
              :class="{ 'is-active': quadrant === null }"
              @click="setQuadrant(null)"
            >
              {{ t('quest.editor.unclassified') }}
            </button>
          </PickerMenu>
        </div>

        <div class="detail-attr">
          <span class="detail-attr-label">{{ labels.difficultyLabel }}</span>
          <div ref="difficultySegRef" class="segmented detail-difficulty">
            <button
              v-for="option in difficultyOptions"
              :key="option.value"
              type="button"
              class="segmented-item"
              :class="{ 'is-active': difficulty === option.value }"
              :aria-pressed="difficulty === option.value"
              @click="setDifficulty(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
          <span v-if="showXp" class="detail-attr-note">{{ xp }} XP</span>
        </div>

        <div class="detail-attr is-tags">
          <span class="detail-attr-label">{{
            t('quest.editor.fieldTags')
          }}</span>
          <div class="detail-tag-area">
            <div class="detail-tag-row">
              <span
                v-for="tag in tags"
                :key="tag"
                class="chip is-accent detail-tag"
              >
                <span
                  class="tag-dot"
                  :class="`is-${colorOf(tag)}`"
                  aria-hidden="true"
                />
                {{ tag }}
                <button
                  type="button"
                  class="detail-tag-remove"
                  :aria-label="t('quest.editor.removeTagAria', { tag })"
                  @click="removeTag(tag)"
                >
                  <PixelIcon name="close" :size="10" aria-hidden="true" />
                </button>
              </span>
              <input
                v-if="tags.length < MAX_TASK_TAGS"
                v-model="tagDraft"
                class="detail-tag-input"
                maxlength="8"
                :placeholder="t('quest.editor.tagInputPlaceholder')"
                :aria-label="t('quest.editor.tagInputAria')"
                @keydown.enter.prevent="addTag()"
              />
            </div>
            <div v-if="suggestedTags.length" class="detail-tag-suggest">
              <button
                v-for="item in suggestedTags"
                :key="item.name"
                type="button"
                class="quick-chip"
                @click="addTag(item.name)"
              >
                <span
                  class="tag-dot"
                  :class="`is-${item.color}`"
                  aria-hidden="true"
                />
                {{ item.name }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <textarea
        ref="noteRef"
        v-model="noteDraft"
        class="detail-note-input"
        rows="3"
        :placeholder="t('quest.editor.notePlaceholder')"
        :aria-label="t('quest.editor.noteAria')"
        @blur="saveNote"
      />
    </div>

    <footer class="detail-footer">
      <span class="detail-time">
        {{
          t('quest.editor.createdAt', {
            time: formatDateTime(task.created_at),
          })
        }}
        <template v-if="done && task.completed_at">
          ·
          {{
            t('quest.editor.completedAt', {
              time: formatDateTime(task.completed_at),
            })
          }}
        </template>
      </span>
      <button
        type="button"
        class="detail-delete"
        :aria-label="t('quest.index.deleteTask')"
        :title="t('quest.index.deleteTask')"
        @click="emit('remove', task)"
      >
        <PixelIcon name="trash" :size="18" aria-hidden="true" />
      </button>
    </footer>
  </div>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 0;
}

.detail-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--ld-space-16) var(--ld-space-18) var(--ld-space-20);
}

.detail-footer {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-10);
  padding: var(--ld-space-12) var(--ld-space-18) var(--ld-space-16);
  border-top: var(--ld-stroke-w) solid var(--ld-stroke);
}

.detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ld-space-8);
  height: 100%;
  min-height: 320px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.detail-empty-mark {
  color: var(--ld-faint);
}

.detail-empty-mark :deep(.pxi),
.detail-complete :deep(.pxi),
.step-check :deep(.pxi) {
  background-color: currentColor;
}

.detail-topbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.detail-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  margin-left: auto;
  background: transparent;
  border: 0;
  color: var(--ld-muted);
  cursor: pointer;
}

.detail-close:hover {
  color: var(--ld-ink);
}

.detail-title-row {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-8);
  margin-top: var(--ld-space-10);
}

.detail-complete {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-top: 3px;
  background: transparent;
  border: 2px solid var(--ld-muted);
  border-radius: 999px;
  color: var(--ld-on-accent);
  cursor: pointer;
}

.detail-complete.is-done {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.detail-title-input {
  flex: 1;
  min-width: 0;
  min-height: 30px;
  max-height: calc(1.35em * 4);
  padding: 0 2px;
  overflow-x: hidden;
  overflow-y: auto;
  background: transparent;
  border: 0;
  outline: none;
  resize: none;
  font: inherit;
  font-size: var(--ld-fs-number);
  font-weight: 700;
  line-height: 1.35;
  color: var(--ld-ink);
}

.detail-title-input:hover {
  background-color: var(--ld-bg-alt);
}

.detail-title-input:focus {
  max-height: none;
  overflow-y: hidden;
  background-color: var(--ld-surface);
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.detail-quick {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-8);
  margin-top: var(--ld-space-10);
  padding: var(--ld-space-8) var(--ld-space-10);
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
}

.detail-summary {
  display: flex;
  flex: 1 1 150px;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px var(--ld-space-8);
  min-width: 0;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.detail-summary > span + span::before {
  margin-right: 6px;
  color: var(--ld-line);
  content: '·';
}

.detail-state {
  font-weight: 700;
  color: var(--ld-accent-deep);
}

.detail-state.is-done {
  color: var(--ld-success);
}

.detail-quick-focus {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 0 var(--ld-space-8);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  font: inherit;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--ld-accent-deep);
  cursor: pointer;
}

.detail-quick-focus:hover {
  border-color: var(--ld-accent);
}

.detail-quick-focus:disabled {
  opacity: 0.5;
  cursor: default;
}

.detail-quick-focus :deep(.pxi) {
  background-color: currentColor;
}

.detail-icon-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: transparent;
  border: 0;
  color: var(--ld-muted);
  cursor: pointer;
}

.detail-icon-btn:hover {
  color: var(--ld-accent);
}

.step-list {
  margin-top: var(--ld-space-8);
}

.step-item {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-8);
  padding: 5px 2px;
  border-bottom: 1px solid var(--ld-line);
}

.step-check {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: var(--ld-fs-step);
  height: var(--ld-fs-step);
  margin-top: 6px;
  background: transparent;
  border: 2px solid var(--ld-muted);
  border-radius: 999px;
  color: var(--ld-on-accent);
  cursor: pointer;
}

.step-check.is-checked {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.step-input {
  flex: 1;
  min-width: 0;
  min-height: 26px;
  padding: 2px 4px;
  overflow: hidden;
  background: transparent;
  border: 0;
  outline: none;
  resize: none;
  field-sizing: content;
  font: inherit;
  font-size: var(--ld-fs-step);
  line-height: 1.5;
  color: var(--ld-ink);
}

.step-input:focus {
  background-color: var(--ld-surface);
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.step-item.is-done .step-input {
  color: var(--ld-muted);
  text-decoration: line-through;
}

.step-item.is-dragging {
  position: relative;
  z-index: 20;
  background-color: var(--ld-surface);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.step-handle {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  color: var(--ld-faint);
  cursor: grab;
  touch-action: none;
}

.step-handle:hover {
  color: var(--ld-ink);
}

.step-handle:active {
  cursor: grabbing;
}

.step-handle :deep(.pxi) {
  background-color: currentColor;
}

.step-delete {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  background: transparent;
  border: 0;
  color: var(--ld-faint);
  cursor: pointer;
}

.step-delete:hover {
  color: var(--ld-danger);
}

.step-add {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 6px;
  background: transparent;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-accent);
  cursor: pointer;
}

.step-add-plus {
  background-color: currentColor;
}

.detail-card {
  margin-top: var(--ld-space-14);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
}

.detail-row-wrap + .detail-row-wrap {
  border-top: 1px solid var(--ld-line);
}

.detail-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: var(--ld-space-10);
  padding: var(--ld-space-10) var(--ld-space-12);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
  text-align: left;
  cursor: pointer;
}

.detail-row-label {
  flex: 1;
  min-width: 0;
}

.detail-row-value {
  flex-shrink: 0;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.detail-row:hover {
  background-color: var(--ld-bg-alt);
}

.detail-row:disabled {
  cursor: default;
  opacity: 0.5;
}

.detail-row-wrap {
  position: relative;
}

.detail-attr {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ld-space-10);
  row-gap: 6px;
  padding: var(--ld-space-8) var(--ld-space-12);
  border-top: 1px solid var(--ld-line);
  font-size: var(--ld-fs-body-sm);
}

.detail-attr.is-tags {
  align-items: flex-start;
}

.detail-attr-label {
  flex-shrink: 0;
  color: var(--ld-muted);
}

.detail-difficulty .segmented-item {
  min-height: 24px;
  padding: 0 var(--ld-space-10);
  font-size: var(--ld-fs-micro);
}

.detail-attr-note {
  flex-shrink: 0;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.detail-tag-area {
  flex: 1;
  min-width: 0;
}

.detail-tag-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-height: 24px;
}

.detail-tag {
  margin: 0;
}

.detail-tag-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: 3px;
  padding: 0;
  background: transparent;
  border: 0;
  line-height: 1;
  color: inherit;
  cursor: pointer;
}

.detail-tag-remove:hover {
  color: var(--ld-danger);
}

.detail-tag-remove :deep(.pxi) {
  background-color: currentColor;
}

.detail-tag-input {
  flex: 1;
  min-width: 96px;
  height: 24px;
  padding: 0 2px;
  background: transparent;
  border: 0;
  outline: none;
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-ink);
}

.detail-tag-input::placeholder {
  color: var(--ld-muted);
}

.detail-tag-input:focus-visible {
  outline: 2px solid var(--ld-ink);
  outline-offset: 2px;
}

.detail-tag-suggest {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
}

.picker-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-10);
  padding: var(--ld-space-8) var(--ld-space-10);
  background: transparent;
  border: 0;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
  text-align: left;
  cursor: pointer;
}

.picker-item:hover {
  background-color: var(--ld-bg-alt);
}

.picker-item.is-muted {
  color: var(--ld-muted);
}

.picker-item.is-active {
  background-color: var(--ld-bg-alt);
  box-shadow: inset 3px 0 0 var(--ld-accent);
  color: var(--ld-accent-deep);
  font-weight: 700;
}

.picker-meta {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.detail-note-input {
  width: 100%;
  min-height: 92px;
  margin-top: var(--ld-space-14);
  padding: var(--ld-space-10) var(--ld-space-12);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  outline: none;
  resize: vertical;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.7;
  color: var(--ld-ink);
}

.detail-note-input:focus {
  border-color: var(--ld-accent);
}

.detail-note-input::placeholder {
  color: var(--ld-muted);
}

.detail-time {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.detail-delete {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  background: transparent;
  border: 0;
  color: var(--ld-muted);
  cursor: pointer;
}

.detail-delete:hover {
  color: var(--ld-danger);
}
</style>
