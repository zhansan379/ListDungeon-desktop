<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import QuestTaskRow from '@/components/QuestTaskRow.vue';
import type { TaskListItem } from '@/data/services/taskService';
import { parseTaskTags } from '@/domain/taskMeta';
import { useTaskTags } from '@/composables/useTaskTags';
import {
  QUADRANTS,
  parseQuadrant,
  type Quadrant,
  type QuadrantMeta,
} from '@/domain/quadrant';
import { formatDayLabel } from '@/ui/display';
import { useI18n } from '@/i18n';

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    tasks: TaskListItem[];
    selectedId: string;
    busy?: boolean;
  }>(),
  { busy: false },
);

const emit = defineEmits<{
  select: [task: TaskListItem];
  toggle: [task: TaskListItem];
  menu: [task: TaskListItem, event: MouseEvent];
  stepToggle: [stepId: string];
  assign: [quadrant: Quadrant];
  move: [task: TaskListItem, quadrant: Quadrant];
}>();

interface BoardGroup {
  key: Quadrant;
  meta: QuadrantMeta;
  tasks: TaskListItem[];
}

const groups = computed<BoardGroup[]>(() => {
  const buckets = new Map<Quadrant, TaskListItem[]>(
    QUADRANTS.map((item) => [item.key, []]),
  );
  for (const task of props.tasks) {
    const key = parseQuadrant(task.quadrant);
    if (key) buckets.get(key)?.push(task);
  }
  const order = [...QUADRANTS].sort((a, b) => {
    const rank: Record<Quadrant, number> = { q1: 0, q2: 1, q3: 2, q4: 3 };
    return rank[a.key] - rank[b.key];
  });
  return order.map((meta) => ({
    key: meta.key,
    meta,
    tasks: buckets.get(meta.key) ?? [],
  }));
});

const unclassifiedCount = computed(
  () => props.tasks.filter((task) => !parseQuadrant(task.quadrant)).length,
);

function quadrantLabel(key: Quadrant): string {
  return t(`domain.quadrant${key.toUpperCase()}`);
}

/** 点击象限标题展开单个象限面板（与移动端一致），再次点击收起。 */
const focusedKey = ref<Quadrant | null>(null);

const focusedGroup = computed(
  () => groups.value.find((group) => group.key === focusedKey.value) ?? null,
);

function toggleFocus(key: Quadrant): void {
  focusedKey.value = focusedKey.value === key ? null : key;
}

function onFocusMenu(task: TaskListItem, event: MouseEvent): void {
  emit('menu', task, event);
}

function tagsOf(task: TaskListItem): string[] {
  return parseTaskTags(task.tags).slice(0, 2);
}

const { colorOf } = useTaskTags();

interface DragState {
  task: TaskListItem;
  startX: number;
  startY: number;
  pointerId: number;
  active: boolean;
  over: Quadrant | null;
}

const drag = ref<DragState | null>(null);
const dragOver = ref<Quadrant | null>(null);
let suppressClickUntil = 0;

function stopTracking(): void {
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', onPointerUp);
  document.body.classList.remove('is-reordering');
}

function onPointerMove(event: PointerEvent): void {
  const state = drag.value;
  if (!state || event.pointerId !== state.pointerId) return;
  if (!state.active) {
    const distance = Math.hypot(
      event.clientX - state.startX,
      event.clientY - state.startY,
    );
    if (distance < 6) return;
    state.active = true;
    document.body.classList.add('is-reordering');
  }
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const cell = element?.closest<HTMLElement>('[data-quadrant]');
  const next = (cell?.dataset.quadrant as Quadrant | undefined) ?? null;
  state.over = next;
  dragOver.value = next;
}

function onPointerUp(event: PointerEvent): void {
  const state = drag.value;
  if (!state || event.pointerId !== state.pointerId) return;
  const target = state.over;
  if (state.active && target && target !== parseQuadrant(state.task.quadrant)) {
    suppressClickUntil = Date.now() + 260;
    emit('move', state.task, target);
  }
  drag.value = null;
  dragOver.value = null;
  stopTracking();
}

function onPointerDown(task: TaskListItem, event: PointerEvent): void {
  if (event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('button, input, textarea, a')) return;
  drag.value = {
    task,
    startX: event.clientX,
    startY: event.clientY,
    pointerId: event.pointerId,
    active: false,
    over: null,
  };
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
}

function onCardClick(task: TaskListItem): void {
  if (Date.now() < suppressClickUntil) return;
  emit('select', task);
}

function onContextMenu(task: TaskListItem, event: MouseEvent): void {
  emit('menu', task, event);
}

onBeforeUnmount(stopTracking);
</script>

<template>
  <div class="quadrant-board">
    <div class="board-head">
      <span class="board-title">{{ t('quest.board.title') }}</span>
      <span v-if="unclassifiedCount > 0" class="board-unclassified">{{
        t('quest.board.unclassifiedCount', { count: unclassifiedCount })
      }}</span>
    </div>

    <div v-if="!focusedGroup" class="quadrant-grid">
      <section
        v-for="group in groups"
        :key="group.key"
        class="quadrant-cell"
        :class="[
          `is-${group.key}`,
          { 'is-drop-target': dragOver === group.key },
        ]"
        :data-quadrant="group.key"
      >
        <header class="cell-head">
          <button
            type="button"
            class="cell-title-btn"
            :aria-expanded="false"
            :aria-label="
              t('quest.board.expand', { label: quadrantLabel(group.key) })
            "
            :title="
              t('quest.board.expand', { label: quadrantLabel(group.key) })
            "
            @click="toggleFocus(group.key)"
          >
            <span class="cell-title">{{ quadrantLabel(group.key) }}</span>
          </button>
          <span class="cell-count">{{ group.tasks.length }}</span>
          <button
            type="button"
            class="cell-add"
            :aria-label="
              t('quest.board.assignInto', { label: quadrantLabel(group.key) })
            "
            :title="
              t('quest.board.assignInto', { label: quadrantLabel(group.key) })
            "
            @click="emit('assign', group.key)"
          >
            <PixelIcon name="plus" :size="14" aria-hidden="true" />
          </button>
        </header>

        <div class="cell-list">
          <div
            v-for="task in group.tasks"
            :key="task.id"
            class="board-task"
            :class="{
              'is-selected': task.id === selectedId,
              'is-dragging': drag?.task.id === task.id && drag?.active,
              'is-busy': busy,
            }"
            :data-task-id="task.id"
            @pointerdown="onPointerDown(task, $event)"
            @contextmenu.prevent="onContextMenu(task, $event)"
          >
            <button
              type="button"
              class="task-check"
              :aria-label="t('quest.board.completeAria', { title: task.title })"
              :title="t('quest.board.completeAria', { title: task.title })"
              @click.stop="emit('toggle', task)"
            />
            <div
              class="task-body"
              role="button"
              tabindex="0"
              :aria-label="t('quest.board.selectAria', { title: task.title })"
              @click="onCardClick(task)"
              @keydown.enter.prevent="onCardClick(task)"
              @keydown.space.prevent="onCardClick(task)"
            >
              <span class="task-title">{{ task.title }}</span>
              <span v-if="task.due_at" class="task-due">{{
                formatDayLabel(task.due_at)
              }}</span>
              <span v-if="tagsOf(task).length" class="task-tags">
                <span v-for="tag in tagsOf(task)" :key="tag" class="task-tag">
                  <span
                    class="tag-dot"
                    :class="`is-${colorOf(tag)}`"
                    aria-hidden="true"
                  />{{ tag }}</span
                >
              </span>
            </div>
          </div>

          <div v-if="group.tasks.length === 0" class="cell-empty">
            {{ t('quest.board.empty') }}
          </div>
        </div>
      </section>
    </div>

    <section
      v-else-if="focusedGroup"
      class="quadrant-focus"
      :class="`is-${focusedGroup.key}`"
      :data-quadrant="focusedGroup.key"
    >
      <header class="cell-head focus-head">
        <button
          type="button"
          class="cell-title-btn"
          aria-expanded="true"
          :aria-label="
            t('quest.board.collapse', {
              label: quadrantLabel(focusedGroup.key),
            })
          "
          :title="t('common.close')"
          @click="toggleFocus(focusedGroup.key)"
        >
          <span class="cell-title">{{ quadrantLabel(focusedGroup.key) }}</span>
        </button>
        <span class="cell-count">{{ focusedGroup.tasks.length }}</span>
        <button
          type="button"
          class="cell-add"
          :aria-label="
            t('quest.board.assignInto', {
              label: quadrantLabel(focusedGroup.key),
            })
          "
          :title="
            t('quest.board.assignInto', {
              label: quadrantLabel(focusedGroup.key),
            })
          "
          @click="emit('assign', focusedGroup.key)"
        >
          <PixelIcon name="plus" :size="14" aria-hidden="true" />
        </button>
      </header>

      <div class="focus-list">
        <QuestTaskRow
          v-for="task in focusedGroup.tasks"
          :key="task.id"
          :task="task"
          :selected="task.id === selectedId"
          :busy="busy"
          @select="emit('select', $event)"
          @toggle="emit('toggle', $event)"
          @menu="onFocusMenu"
          @step-toggle="emit('stepToggle', $event)"
        />

        <div v-if="focusedGroup.tasks.length === 0" class="cell-empty">
          {{ t('quest.board.empty') }}
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.quadrant-board {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.board-head {
  display: flex;
  flex-shrink: 0;
  align-items: baseline;
  gap: var(--ld-space-8);
  padding: 4px 2px var(--ld-space-8);
}

.board-title {
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  letter-spacing: 1px;
  color: var(--ld-text-soft);
}

.board-unclassified {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.quadrant-grid {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  overflow: hidden;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: 0;
}

.quadrant-cell {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-right: 1px solid var(--ld-line);
  border-bottom: 1px solid var(--ld-line);
  transition: background-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.quadrant-cell:nth-child(2n) {
  border-right: none;
}

.quadrant-cell:nth-child(n + 3) {
  border-bottom: none;
}

.quadrant-cell.is-q1,
.quadrant-focus.is-q1 {
  --q-color: var(--ld-q1);
  --q-soft: var(--ld-q1-soft);
}

.quadrant-cell.is-q2,
.quadrant-focus.is-q2 {
  --q-color: var(--ld-q2);
  --q-soft: var(--ld-q2-soft);
}

.quadrant-cell.is-q3,
.quadrant-focus.is-q3 {
  --q-color: var(--ld-q3);
  --q-soft: var(--ld-q3-soft);
}

.quadrant-cell.is-q4,
.quadrant-focus.is-q4 {
  --q-color: var(--ld-q4);
  --q-soft: var(--ld-q4-soft);
}

.quadrant-cell.is-drop-target {
  background-color: var(--q-soft);
  box-shadow: inset 0 0 0 2px var(--q-color);
}

.cell-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: var(--ld-space-8) var(--ld-space-10) 6px;
  background-color: var(--q-soft);
  border-bottom: 1px solid var(--ld-line);
}

.cell-title-btn {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
  padding: 0;
  background: transparent;
  border: 0;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.cell-title-btn:hover .cell-title {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.cell-title-btn:focus-visible {
  outline: 2px solid var(--q-color);
  outline-offset: 2px;
  border-radius: 2px;
}

.cell-title {
  overflow: hidden;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--q-color);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cell-count {
  flex-shrink: 0;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  font-variant-numeric: tabular-nums;
}

.cell-add {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  background: transparent;
  border: 1px solid var(--ld-line);
  border-radius: 999px;
  cursor: pointer;
}

.cell-add:hover {
  border-color: var(--q-color);
}

.cell-add :deep(.pxi) {
  background-color: var(--q-color);
}

.cell-list {
  flex: 1;
  min-height: 0;
  padding: 6px;
  overflow-y: auto;
}

/* 单象限展开面板：标题栏保留，任务行复用列表同款整行。 */
.quadrant-focus {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: 0;
}

.focus-head {
  padding: var(--ld-space-10) var(--ld-space-12);
}

.focus-list {
  flex: 1;
  min-height: 0;
  padding: var(--ld-space-8);
  overflow-y: auto;
}

.board-task {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-bottom: 5px;
  padding: 7px var(--ld-space-8);
  background-color: var(--ld-surface);
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  cursor: pointer;
  user-select: none;
}

.board-task:last-child {
  margin-bottom: 0;
}

.board-task:hover {
  border-color: var(--ld-line);
}

.board-task.is-selected {
  border-color: var(--q-color);
  box-shadow: inset 2px 0 0 var(--q-color);
}

.board-task:has(.task-body:focus-visible) {
  border-color: var(--q-color);
  outline: 2px solid var(--q-color);
  outline-offset: 1px;
}

.task-body:focus-visible {
  outline: none;
}

.board-task.is-dragging {
  opacity: 0.4;
}

.board-task.is-busy {
  opacity: 0.65;
}

.task-check {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  background: transparent;
  border: 2px solid var(--ld-muted);
  border-radius: 999px;
  cursor: pointer;
}

.task-check:hover {
  border-color: var(--q-color);
}

.task-body {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.task-title {
  font-size: var(--ld-fs-body-sm);
  line-height: 1.35;
  color: var(--ld-ink);
  word-break: break-word;
}

.task-due {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.task-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  margin-top: 1px;
}

.task-tag {
  padding: 0 4px;
  font-size: var(--ld-fs-micro);
  line-height: 1.5;
  color: var(--ld-text-soft);
  background-color: var(--ld-bg-alt);
  border-radius: 3px;
}

.task-tag .tag-dot {
  margin-right: 4px;
}

.cell-empty {
  padding: var(--ld-space-18) 6px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-faint);
  text-align: center;
}
</style>
