<script setup lang="ts">
import { computed } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import type { TaskListItem } from '@/data/services/taskService';
import { parseTaskTags } from '@/domain/taskMeta';
import { useTaskTags } from '@/composables/useTaskTags';
import { parseQuadrant } from '@/domain/quadrant';
import { formatDayLabel, xpOfDifficulty } from '@/ui/display';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const { t } = useI18n();
const { showXp } = useUiMode();

const props = withDefaults(
  defineProps<{
    task: TaskListItem;
    selected?: boolean;
    busy?: boolean;
    sortable?: boolean;
    dragging?: boolean;
    completing?: boolean;
    showQuadrant?: boolean;
  }>(),
  {
    selected: false,
    busy: false,
    sortable: false,
    dragging: false,
    completing: false,
    showQuadrant: false,
  },
);

const emit = defineEmits<{
  select: [task: TaskListItem];
  toggle: [task: TaskListItem];
  menu: [task: TaskListItem, event: MouseEvent];
  stepToggle: [stepId: string];
}>();

const done = computed(() => props.task.status === 'done');
const visuallyDone = computed(() => done.value || props.completing);
const xp = computed(() => xpOfDifficulty(props.task.difficulty));
const tags = computed(() => parseTaskTags(props.task.tags));
const { colorOf } = useTaskTags();
const quadrant = computed(() =>
  props.showQuadrant ? parseQuadrant(props.task.quadrant) : null,
);
const note = computed(() => (props.task.note ?? '').trim());
const dueLabel = computed(() =>
  !visuallyDone.value && props.task.due_at
    ? formatDayLabel(props.task.due_at)
    : '',
);
const steps = computed(() => props.task.steps.slice(0, 3));
const moreSteps = computed(() =>
  Math.max(0, props.task.steps.length - steps.value.length),
);

function onCheck(event: MouseEvent): void {
  event.stopPropagation();
  emit('toggle', props.task);
}

function onRowClick(): void {
  emit('select', props.task);
}

function onMenu(event: MouseEvent): void {
  event.stopPropagation();
  emit('menu', props.task, event);
}
</script>

<template>
  <div
    class="task-row"
    :class="[
      quadrant ? `is-${quadrant}` : null,
      {
        'is-selected': selected,
        'is-done': visuallyDone,
        'is-completing': completing,
        'is-dragging': dragging,
        'is-sortable': sortable,
      },
    ]"
    @click="onRowClick"
    @contextmenu.prevent="onMenu"
  >
    <span
      v-if="quadrant"
      class="quadrant-bar"
      :class="`is-${quadrant}`"
      aria-hidden="true"
    />
    <button
      type="button"
      class="check"
      :class="{ 'is-checked': visuallyDone }"
      role="checkbox"
      :aria-checked="visuallyDone"
      :aria-label="
        completing
          ? t('quest.taskRow.completing')
          : done
            ? t('quest.taskRow.undoComplete')
            : t('quest.taskRow.complete')
      "
      :title="
        completing
          ? t('quest.taskRow.completingTitle')
          : done
            ? t('quest.taskRow.undoComplete')
            : t('quest.taskRow.complete')
      "
      :disabled="completing"
      @click="onCheck"
      @dblclick.stop
    >
      <PixelIcon
        v-if="visuallyDone"
        name="check"
        :size="14"
        aria-hidden="true"
      />
    </button>

    <div class="task-body">
      <div
        class="task-main"
        role="button"
        tabindex="0"
        :aria-label="t('quest.taskRow.selectAria', { title: task.title })"
        @keydown.enter.prevent="emit('select', task)"
        @keydown.space.prevent="emit('select', task)"
      >
        <div class="task-head">
          <div class="task-title">{{ task.title }}</div>
          <span v-if="dueLabel" class="task-due">{{ dueLabel }}</span>
        </div>
        <div v-if="tags.length" class="task-meta">
          <span v-for="tag in tags" :key="tag" class="chip">
            <span
              class="tag-dot"
              :class="`is-${colorOf(tag)}`"
              aria-hidden="true"
            />
            {{ tag }}
          </span>
        </div>
        <p v-if="note" class="task-note">{{ note }}</p>
      </div>

      <div v-if="steps.length" class="task-steps">
        <button
          v-for="step in steps"
          :key="step.id"
          type="button"
          class="task-step"
          :aria-label="
            step.done === 1
              ? t('quest.taskRow.stepUndoAria', { title: step.title })
              : t('quest.taskRow.stepDoneAria', { title: step.title })
          "
          @click.stop="emit('stepToggle', step.id)"
        >
          <span class="step-check" :class="{ 'is-done': step.done === 1 }">
            <PixelIcon
              v-if="step.done === 1"
              name="check"
              :size="8"
              aria-hidden="true"
            />
          </span>
          <span class="step-title" :class="{ 'is-done': step.done === 1 }">
            {{ step.title }}
          </span>
        </button>
        <span v-if="moreSteps > 0" class="step-more">
          {{ t('quest.taskRow.moreSteps', { count: moreSteps }) }}
        </span>
      </div>
    </div>

    <span v-if="showXp && completing" class="task-xp is-float">+{{ xp }}</span>
    <span v-else-if="done" class="task-xp">{{ t('quest.index.done') }}</span>
  </div>
</template>

<style scoped>
/* 焦点环画在整张卡片上，而不是只圈住中间的文字区。 */
.task-row:has(.task-main:focus-visible) {
  outline: 2px solid var(--ld-ink);
  outline-offset: 2px;
}

.task-main:focus-visible {
  outline: none;
}

.task-body {
  flex: 1;
  min-width: 0;
}

/* 任务条左侧的象限色条：红 / 蓝 / 黄 / 灰 */
.quadrant-bar {
  flex-shrink: 0;
  width: 3px;
  height: 18px;
  margin-top: 2px;
  background-color: var(--ld-q4);
  border-radius: 999px;
}

.quadrant-bar.is-q1 {
  background-color: var(--ld-q1);
}

.quadrant-bar.is-q2 {
  background-color: var(--ld-q2);
}

.quadrant-bar.is-q3 {
  background-color: var(--ld-q3);
}

.quadrant-bar.is-q4 {
  background-color: var(--ld-q4);
}

.task-main {
  width: 100%;
}

.task-head {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-10);
}

.task-head .task-title {
  flex: 1;
  min-width: 0;
}

.task-due {
  flex-shrink: 0;
  margin-top: 2px;
  font-size: var(--ld-fs-micro);
  line-height: 1.45;
  color: var(--ld-accent-deep);
}

.task-note {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  margin-top: 4px;
  font-size: var(--ld-fs-note);
  line-height: 1.45;
  color: var(--ld-muted);
  word-break: break-word;
}

.task-steps {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-top: 4px;
}

.task-step {
  display: flex;
  align-self: flex-start;
  max-width: 100%;
  align-items: flex-start;
  gap: 6px;
  padding: 1px 0;
  background: transparent;
  border: 0;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.step-check {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: var(--ld-fs-step);
  height: var(--ld-fs-step);
  margin-top: 3px;
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-muted);
  border-radius: 999px;
  color: var(--ld-on-accent);
}

.step-check.is-done {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.step-check :deep(.pxi) {
  background-color: currentColor;
}

.step-title {
  flex: 1;
  min-width: 0;
  font-size: var(--ld-fs-note);
  line-height: 1.45;
  color: var(--ld-text-soft);
  word-break: break-word;
}

.step-title.is-done {
  color: var(--ld-muted);
  text-decoration: line-through;
}

.step-more {
  padding-left: calc(var(--ld-fs-step) + 6px);
  font-size: var(--ld-fs-micro);
  color: var(--ld-faint);
}

/* 注意：:global() 必须包住整条选择器，否则编译后只保留括号内的部分。 */
:global(.theme-adaptly.ld-page .task-row.is-done .task-note),
:global(.theme-adaptly.ld-page .task-row.is-done .task-due),
:global(.theme-adaptly.ld-page .task-row.is-done .step-title) {
  color: rgba(255, 255, 255, 0.9);
}

:global(.theme-adaptly.ld-page .task-row.is-done .step-check) {
  border-color: rgba(255, 255, 255, 0.72);
  background-color: rgba(255, 255, 255, 0.18);
}

/* 已完成行内的子任务勾选：白底上要画蓝勾，否则白勾叠白底看不见。 */
:global(.theme-adaptly.ld-page .task-row.is-done .step-check.is-done) {
  background-color: #ffffff;
  color: #4357f8;
}

.task-row.is-dragging {
  position: relative;
  z-index: 20;
  background-color: var(--ld-surface);
  border-color: var(--ld-accent);
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

.task-row.is-sortable {
  cursor: grab;
}

.task-row.is-sortable.is-dragging {
  cursor: grabbing;
}

.task-row.is-completing {
  opacity: 1;
}

.task-row.is-completing .check :deep(.pxi) {
  animation: task-check-pop 180ms var(--ld-ease-arrive) both;
}

.task-xp.is-float {
  position: absolute;
  top: 10px;
  right: 12px;
  font-weight: 700;
  color: var(--ld-accent);
  pointer-events: none;
  animation: task-xp-float 700ms var(--ld-ease-arrive) both;
}

@keyframes task-check-pop {
  0% {
    opacity: 0;
    transform: scale(0.5);
  }
  60% {
    opacity: 1;
    transform: scale(1.08);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes task-xp-float {
  0% {
    opacity: 0;
    transform: translateY(4px);
  }
  20% {
    opacity: 1;
    transform: translateY(0);
  }
  70% {
    opacity: 1;
    transform: translateY(-2px);
  }
  100% {
    opacity: 0;
    transform: translateY(-16px);
  }
}

.check :deep(.pxi) {
  background-color: currentColor;
}
</style>
