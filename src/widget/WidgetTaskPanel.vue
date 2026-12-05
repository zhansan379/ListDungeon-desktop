<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import WidgetDialog from './WidgetDialog.vue';
import WidgetTaskMenu from './WidgetTaskMenu.vue';
import { useWidgetTasks } from './useWidgetTasks';
import { storage } from '@/platform/storage';
import { parseTaskTags } from '@/domain/taskMeta';
import { useTaskTags } from '@/composables/useTaskTags';
import { useQuadrantEnabled } from '@/composables/useQuadrantEnabled';
import { sortTagCounts, summarizeTaskTags } from '@/domain/tagStats';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import {
  QUADRANTS,
  matchesQuadrantFilter,
  parseQuadrant,
  summarizeQuadrants,
  type Quadrant,
  type QuadrantFilter,
} from '@/domain/quadrant';
import type { TaskListItem } from '@/data/services/taskService';

const props = defineProps<{
  showSteps: boolean;
  showQuadrants: boolean;
  railVisible: boolean;
  focusMinutes: number;
  settingsOpen: boolean;
  externalError: string;
  /** 进行中的专注：决定任务菜单是「开始」还是「切过去 / 回专注视图」。 */
  focusTaskId: string | null;
  focusPhase: 'work' | 'break' | null;
}>();

const emit = defineEmits<{
  focusTask: [task: TaskListItem];
  openTask: [task: TaskListItem];
  clearError: [];
}>();

const { t } = useI18n();
const { labels, showXp } = useUiMode();

const ALL_KEY = '@all';
const UNTAGGED_KEY = '@untagged';
const TAG_PREFIX = 'tag:';
const QUADRANT_PREFIX = 'quad:';
const UNCLASSIFIED_QUADRANT_KEY = `${QUADRANT_PREFIX}unclassified`;
const CATEGORY_KEY = 'listdungeon.widgetCategory';
const TASK_COLOR_KEY = 'listdungeon.widgetTaskColors';
const MENU_WIDTH = 152;
const MENU_HEIGHT = 176;

/** 悬浮窗侧栏窄，象限用动作短语当标签，完整名称放在 title 里。 */
const QUADRANT_DOTS: Record<Quadrant, string> = {
  q1: 'red',
  q2: 'orange',
  q3: 'blue',
  q4: 'green',
};

const TASK_COLORS = [
  { key: 'red' },
  { key: 'orange' },
  { key: 'yellow' },
  { key: 'green' },
  { key: 'blue' },
  { key: 'purple' },
] as const;

type TaskColorKey = (typeof TASK_COLORS)[number]['key'];

const COLOR_LABEL_KEYS: Record<TaskColorKey, string> = {
  red: 'widget.color.red',
  orange: 'widget.color.orange',
  yellow: 'widget.color.yellow',
  green: 'widget.color.green',
  blue: 'widget.color.blue',
  purple: 'widget.color.purple',
};

const QUADRANT_LABEL_KEYS: Record<Quadrant, string> = {
  q1: 'domain.quadrantQ1',
  q2: 'domain.quadrantQ2',
  q3: 'domain.quadrantQ3',
  q4: 'domain.quadrantQ4',
};

const QUADRANT_ACTION_KEYS: Record<Quadrant, string> = {
  q1: 'domain.quadrantQ1Action',
  q2: 'domain.quadrantQ2Action',
  q3: 'domain.quadrantQ3Action',
  q4: 'domain.quadrantQ4Action',
};

function colorLabel(key: TaskColorKey): string {
  return t(COLOR_LABEL_KEYS[key]);
}

interface CategoryTab {
  key: string;
  label: string;
  count: number;
  color?: string;
  /** 悬停提示用；象限标签在窄栏里会缩写成动作短语。 */
  hint?: string;
}

function readTaskColors(): Record<string, string> {
  const stored = storage.getJson<Record<string, string>>(TASK_COLOR_KEY, {});
  return stored && typeof stored === 'object' && !Array.isArray(stored)
    ? stored
    : {};
}

const {
  tasks,
  loading,
  error,
  adding,
  completing,
  stepBusy,
  deleting,
  addTask: addTaskCommand,
  completeRow,
  toggleStep,
  deleteTask,
} = useWidgetTasks();

const { enabled: quadrantEnabled } = useQuadrantEnabled();
const quadrantVisible = computed(
  () => quadrantEnabled.value && props.showQuadrants,
);
const storedTab = storage.get(CATEGORY_KEY) || ALL_KEY;
const activeTab = ref(
  storedTab.startsWith(QUADRANT_PREFIX) && !quadrantVisible.value
    ? ALL_KEY
    : storedTab,
);
const draft = ref('');
const inputRef = ref<HTMLInputElement | null>(null);
const menu = ref<{ task: TaskListItem; x: number; y: number } | null>(null);
const colorTarget = ref<TaskListItem | null>(null);
const deleteTarget = ref<TaskListItem | null>(null);
const taskColors = ref<Record<string, string>>(readTaskColors());

const displayError = computed(() => error.value || props.externalError);
const { tags: tagDefinitions, colorOf: tagColorOf } = useTaskTags();

const allTab = computed<CategoryTab>(() => ({
  key: ALL_KEY,
  label: t('common.all'),
  count: tasks.value.length,
}));

/** 四象限筛选与标签并列，但只在主窗口开启该功能时出现。 */
const quadrantTabs = computed<CategoryTab[]>(() => {
  if (!quadrantVisible.value) return [];
  const summary = summarizeQuadrants(tasks.value);
  const tabs: CategoryTab[] = QUADRANTS.map((meta) => ({
    key: `${QUADRANT_PREFIX}${meta.key}`,
    label: t(QUADRANT_ACTION_KEYS[meta.key]),
    count: summary.counts[meta.key],
    color: QUADRANT_DOTS[meta.key],
    hint: t(QUADRANT_LABEL_KEYS[meta.key]),
  }));
  if (summary.unclassified > 0) {
    tabs.push({
      key: UNCLASSIFIED_QUADRANT_KEY,
      label: t('quest.editor.unclassified'),
      count: summary.unclassified,
      hint: t('quest.editor.unclassified'),
    });
  }
  return tabs;
});

/**
 * 标签是筛选维度而不是归属：一个任务带几个标签，就同时出现在几个分类里。
 * 「无标签」收没有标签的任务；已定义但还没有任务的空标签也保留在分类栏里。
 */
const tagTabs = computed<CategoryTab[]>(() => {
  const summary = summarizeTaskTags(tasks.value);
  const counts = new Map(summary.counts);
  for (const definition of tagDefinitions.value) {
    if (!counts.has(definition.name)) counts.set(definition.name, 0);
  }
  const tabs: CategoryTab[] = sortTagCounts(counts).map(({ tag, count }) => ({
    key: `${TAG_PREFIX}${tag}`,
    label: tag,
    count,
    color: tagColorOf(tag),
  }));
  if (summary.untagged > 0) {
    tabs.push({
      key: UNTAGGED_KEY,
      label: t('widget.task.untagged'),
      count: summary.untagged,
    });
  }
  return tabs;
});

const categoryTabs = computed<CategoryTab[]>(() => [
  allTab.value,
  ...quadrantTabs.value,
  ...tagTabs.value,
]);

const activeTabMeta = computed(
  () =>
    categoryTabs.value.find((tab) => tab.key === activeTab.value) ??
    categoryTabs.value[0],
);

function quadrantFilterOfKey(key: string): QuadrantFilter | null {
  if (!key.startsWith(QUADRANT_PREFIX)) return null;
  const value = key.slice(QUADRANT_PREFIX.length);
  if (value === 'unclassified') return 'unclassified';
  return parseQuadrant(value);
}

const tabTasks = computed(() => {
  if (activeTab.value === ALL_KEY) return tasks.value;
  const quadrant = quadrantVisible.value
    ? quadrantFilterOfKey(activeTab.value)
    : null;
  if (quadrant) {
    return tasks.value.filter((task) => matchesQuadrantFilter(task, quadrant));
  }
  if (activeTab.value === UNTAGGED_KEY) {
    return tasks.value.filter((task) => parseTaskTags(task.tags).length === 0);
  }
  if (!activeTab.value.startsWith(TAG_PREFIX)) return tasks.value;
  const tag = activeTab.value.slice(TAG_PREFIX.length);
  return tasks.value.filter((task) => parseTaskTags(task.tags).includes(tag));
});

const emptyText = computed(() =>
  activeTab.value === ALL_KEY
    ? t('widget.task.emptyAll')
    : t('widget.task.emptyCategory'),
);

const recordWord = computed(() =>
  showXp.value ? labels.value.xpLabel : t('common.records'),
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
  colorTarget.value = null;
  deleteTarget.value = null;
}

function closeOverlays(): void {
  closeMenu();
  closeDialogs();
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
  emit('clearError');
  const ok = await deleteTask(task.id);
  deleteTarget.value = null;
  if (ok) removeTaskColor(task.id);
}

function openTaskPage(task: TaskListItem): void {
  closeMenu();
  emit('clearError');
  emit('openTask', task);
}

function focusTask(task: TaskListItem): void {
  closeMenu();
  emit('clearError');
  emit('focusTask', task);
}

function completeFromMenu(task: TaskListItem): void {
  closeMenu();
  emit('clearError');
  void completeRow(task);
}

function onComplete(task: TaskListItem): void {
  emit('clearError');
  void completeRow(task);
}

function onToggleStep(stepId: string): void {
  emit('clearError');
  void toggleStep(stepId);
}

/** 在标签页里新增时自动带上当前标签，否则新任务会从当前分类里消失。 */
function tagForActiveTab(): string[] {
  if (!activeTab.value.startsWith(TAG_PREFIX)) return [];
  return [activeTab.value.slice(TAG_PREFIX.length)];
}

/** 在象限页里新增时直接归入当前象限，「未分类」保持为空。 */
function quadrantForActiveTab(): Quadrant | null {
  if (!quadrantVisible.value) return null;
  const filter = quadrantFilterOfKey(activeTab.value);
  return filter && filter !== 'unclassified' ? filter : null;
}

async function addTask(): Promise<void> {
  const title = draft.value.trim();
  if (!title || adding.value) return;
  emit('clearError');
  const ok = await addTaskCommand(
    title,
    tagForActiveTab(),
    quadrantForActiveTab(),
  );
  if (!ok) return;
  draft.value = '';
  await nextTick();
  inputRef.value?.focus();
}

function onGlobalClick(): void {
  closeMenu();
}

function onStorage(event: StorageEvent): void {
  if (event.key !== CATEGORY_KEY) return;
  const next = event.newValue || ALL_KEY;
  if (categoryTabs.value.some((tab) => tab.key === next)) {
    activeTab.value = next;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (menu.value) {
    closeMenu();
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

watch(activeTab, (value) => {
  storage.set(CATEGORY_KEY, value);
});

// 当前分类的任务全部完成后，标签会从侧栏消失，自动回到「全部」。
watch(categoryTabs, (tabs) => {
  if (!tabs.some((tab) => tab.key === activeTab.value)) {
    activeTab.value = ALL_KEY;
  }
});

watch(
  () => props.settingsOpen,
  (open) => {
    if (open) closeOverlays();
  },
);

onMounted(() => {
  window.addEventListener('click', onGlobalClick);
  window.addEventListener('storage', onStorage);
  document.addEventListener('keydown', onKeydown);
  inputRef.value?.focus();
});

onUnmounted(() => {
  window.removeEventListener('click', onGlobalClick);
  window.removeEventListener('storage', onStorage);
  document.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="widget-body">
    <nav
      class="widget-rail"
      :class="{ 'is-hidden': !railVisible }"
      :inert="!railVisible"
      :aria-hidden="!railVisible"
      :aria-label="t('widget.task.railLabel')"
    >
      <div class="widget-rail-inner">
        <button
          type="button"
          class="widget-tab"
          :class="{ 'is-active': activeTab === allTab.key }"
          :title="
            t('widget.task.tabCount', {
              label: allTab.label,
              count: allTab.count,
            })
          "
          :aria-label="
            t('widget.task.tabCount', {
              label: allTab.label,
              count: allTab.count,
            })
          "
          :aria-pressed="activeTab === allTab.key"
          @click="selectTab(allTab.key)"
        >
          <span class="widget-tab-label">{{ allTab.label }}</span>
        </button>

        <button
          v-for="tab in quadrantTabs"
          :key="tab.key"
          type="button"
          class="widget-tab"
          :class="{ 'is-active': activeTab === tab.key }"
          :title="
            t('widget.task.tabCount', {
              label: tab.hint ?? tab.label,
              count: tab.count,
            })
          "
          :aria-label="
            t('widget.task.tabCount', {
              label: tab.hint ?? tab.label,
              count: tab.count,
            })
          "
          :aria-pressed="activeTab === tab.key"
          @click="selectTab(tab.key)"
        >
          <span
            v-if="tab.color"
            class="tag-dot"
            :class="`is-${tab.color}`"
            aria-hidden="true"
          />
          <span class="widget-tab-label">{{ tab.label }}</span>
        </button>

        <div
          v-if="quadrantTabs.length > 0 && tagTabs.length > 0"
          class="widget-rail-divider"
          role="separator"
        />

        <button
          v-for="tab in tagTabs"
          :key="tab.key"
          type="button"
          class="widget-tab"
          :class="{ 'is-active': activeTab === tab.key }"
          :title="
            t('widget.task.tabCount', {
              label: tab.hint ?? tab.label,
              count: tab.count,
            })
          "
          :aria-label="
            t('widget.task.tabCount', {
              label: tab.hint ?? tab.label,
              count: tab.count,
            })
          "
          :aria-pressed="activeTab === tab.key"
          @click="selectTab(tab.key)"
        >
          <span
            v-if="tab.color"
            class="tag-dot"
            :class="`is-${tab.color}`"
            aria-hidden="true"
          />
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
          activeTabMeta?.label ?? t('common.all')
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
          :placeholder="t('widget.task.addPlaceholder')"
          :aria-label="t('widget.task.addLabel')"
          autocomplete="off"
          :disabled="adding"
        />
      </form>

      <div v-if="displayError" class="widget-error" role="alert">
        {{ displayError }}
      </div>

      <div class="widget-list" @scroll="closeMenu">
        <div v-if="loading && tasks.length === 0" class="widget-empty">
          {{ t('widget.task.loading') }}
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
              :aria-label="t('widget.task.completeAria', { title: task.title })"
              @click="onComplete(task)"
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
                      ? t('widget.task.stepUndoAria', { title: step.title })
                      : t('widget.task.stepDoneAria', { title: step.title })
                  "
                  @click="onToggleStep(step.id)"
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

    <WidgetTaskMenu
      :menu="menu"
      :focus-minutes="focusMinutes"
      :focus-task-id="focusTaskId"
      :focus-phase="focusPhase"
      @close="closeMenu"
      @complete="completeFromMenu"
      @focus-task="focusTask"
      @open-task="openTaskPage"
      @open-color="openColor"
      @delete="askDelete"
    />

    <WidgetDialog
      v-if="colorTarget"
      :visible="true"
      :title="t('widget.color.title')"
      :close-label="t('widget.color.close')"
      @close="colorTarget = null"
    >
      <div class="widget-color-grid">
        <button
          type="button"
          class="widget-color is-none"
          :class="{
            'is-selected': colorOf(colorTarget.id) === 'none',
          }"
          :title="t('widget.color.none')"
          :aria-label="t('widget.color.none')"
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
          :title="colorLabel(color.key)"
          :aria-label="colorLabel(color.key)"
          @click="setTaskColor(colorTarget.id, color.key)"
        />
      </div>
    </WidgetDialog>

    <WidgetDialog
      v-if="deleteTarget"
      :visible="true"
      :title="t('widget.delete.title')"
      :close-label="t('widget.delete.close')"
      @close="deleteTarget = null"
    >
      <p class="widget-dialog-text">
        {{
          t('widget.delete.message', {
            title: deleteTarget.title,
            record: recordWord,
          })
        }}
      </p>
      <template #actions>
        <button
          type="button"
          class="widget-choice"
          data-autofocus
          @click="deleteTarget = null"
        >
          {{ t('common.cancel') }}
        </button>
        <button
          type="button"
          class="widget-choice is-danger"
          :disabled="deleting"
          @click="confirmDelete"
        >
          {{ deleting ? t('widget.delete.deleting') : t('common.delete') }}
        </button>
      </template>
    </WidgetDialog>
  </div>
</template>

<style scoped>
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
  padding: var(--ld-space-8) var(--ld-space-10);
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

.widget-tab .tag-dot {
  margin-right: 6px;
}

.widget-rail-divider {
  flex: none;
  height: 1px;
  margin: 3px 6px;
  background-color: var(--wg-line);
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
  padding: var(--ld-space-8) var(--ld-space-12) 4px;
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
  margin: 4px var(--ld-space-10) var(--ld-space-8);
  padding: 0 var(--ld-space-8);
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

.widget-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 var(--ld-space-8) var(--ld-space-10);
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
  gap: var(--ld-space-8);
  padding: 7px var(--ld-space-8);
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
  padding: var(--ld-space-36) var(--ld-space-16);
  font-size: var(--ld-fs-caption);
  text-align: center;
  color: var(--wg-muted);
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
</style>
