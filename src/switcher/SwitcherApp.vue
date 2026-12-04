<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { storage } from '@/platform/storage';
import { isTauriRuntime } from '@/platform/env';
import { parseTaskTags } from '@/domain/taskMeta';
import { isTaskStarted } from '@/domain/taskSchedule';
import { sortTagCounts, summarizeTaskTags } from '@/domain/tagStats';
import { listTaskItems, type TaskListItem } from '@/data/services/taskService';
import { readActiveFocus } from '@/data/services/focusService';
import { listenFocusChanged, sendFocusCommand } from '@/platform/focusSync';
import { listenQuestsChanged } from '@/platform/questSync';
import type { ActiveFocusTimer } from '@/domain/focus';
import { messageOf } from '@/utils/error';

type ThemeId = 'paper' | 'adaptly';

interface CategoryTab {
  key: string;
  label: string;
  count: number;
}

const ALL_KEY = '@all';
const UNTAGGED_KEY = '@untagged';
const TAG_PREFIX = 'tag:';
const CATEGORY_KEY = 'listdungeon.widgetCategory';
const FOCUS_MINUTES_KEY = 'listdungeon.widgetFocusMinutes';
const THEME_KEY = 'listdungeon.theme';

const tasks = ref<TaskListItem[]>([]);
const activeTimer = ref<ActiveFocusTimer | null>(null);
const query = ref('');
const activeCategory = ref<string>(ALL_KEY);
const selectedIndex = ref(0);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const theme = ref<ThemeId>(
  storage.get(THEME_KEY) === 'adaptly' ? 'adaptly' : 'paper',
);
const focusMinutes = ref(readFocusMinutes());
const searchInput = ref<HTMLInputElement | null>(null);

let unlistenFocus: (() => void) | null = null;
let unlistenQuests: (() => void) | null = null;

function readFocusMinutes(): number {
  const value = storage.getNumber(FOCUS_MINUTES_KEY, 25);
  return Math.max(1, Math.min(180, Math.round(value)));
}

const themeClass = computed(() => `theme-${theme.value}`);

const categoryList = computed<CategoryTab[]>(() => {
  const summary = summarizeTaskTags(tasks.value);
  const tabs: CategoryTab[] = [
    { key: ALL_KEY, label: '全部', count: tasks.value.length },
    ...sortTagCounts(summary.counts).map(({ tag, count }) => ({
      key: `${TAG_PREFIX}${tag}`,
      label: tag,
      count,
    })),
  ];
  if (summary.untagged > 0) {
    tabs.push({ key: UNTAGGED_KEY, label: '无标签', count: summary.untagged });
  }
  return tabs;
});

const categoryTasks = computed(() => {
  if (activeCategory.value === ALL_KEY) return tasks.value;
  if (activeCategory.value === UNTAGGED_KEY) {
    return tasks.value.filter((task) => parseTaskTags(task.tags).length === 0);
  }
  if (!activeCategory.value.startsWith(TAG_PREFIX)) return tasks.value;
  const tag = activeCategory.value.slice(TAG_PREFIX.length);
  return tasks.value.filter((task) => parseTaskTags(task.tags).includes(tag));
});

const filteredTasks = computed(() => {
  const text = query.value.trim().toLowerCase();
  if (!text) return categoryTasks.value;
  return categoryTasks.value.filter((task) => {
    if (task.title.toLowerCase().includes(text)) return true;
    return parseTaskTags(task.tags).some((tag) =>
      tag.toLowerCase().includes(text),
    );
  });
});

const safeSelectedIndex = computed(() =>
  Math.min(selectedIndex.value, Math.max(0, filteredTasks.value.length - 1)),
);

const selectedTask = computed(
  () => filteredTasks.value[safeSelectedIndex.value] ?? null,
);

const currentTaskId = computed(() =>
  activeTimer.value?.phase === 'work' ? activeTimer.value.taskId : null,
);

const isBreak = computed(() => activeTimer.value?.phase === 'break');

function tagsOf(task: TaskListItem): string[] {
  return parseTaskTags(task.tags);
}

function tagText(task: TaskListItem): string {
  return tagsOf(task).join(' · ');
}

function syncCategory(): void {
  const stored = storage.get(CATEGORY_KEY) || ALL_KEY;
  activeCategory.value = categoryList.value.some((tab) => tab.key === stored)
    ? stored
    : ALL_KEY;
}

async function refresh(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const db = await getDatabase();
    const rows = await listTaskItems(db, 'open');
    const tz = getTimeZone();
    const now = Date.now();
    tasks.value = rows.filter((task) => isTaskStarted(task.start_at, now, tz));
    activeTimer.value = await readActiveFocus(db);
    focusMinutes.value = readFocusMinutes();
    theme.value = storage.get(THEME_KEY) === 'adaptly' ? 'adaptly' : 'paper';
    syncCategory();

    const activeId = currentTaskId.value;
    const index = activeId
      ? filteredTasks.value.findIndex((task) => task.id === activeId)
      : -1;
    selectedIndex.value = index >= 0 ? index : 0;
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  } finally {
    loading.value = false;
    await scrollSelectedIntoView();
  }
}

async function scrollSelectedIntoView(): Promise<void> {
  await nextTick();
  document
    .querySelector('.switcher-task.is-selected')
    ?.scrollIntoView({ block: 'nearest' });
}

function focusSearch(): void {
  void nextTick(() => searchInput.value?.focus());
}

function selectCategory(key: string): void {
  if (key !== activeCategory.value) {
    activeCategory.value = key;
    storage.set(CATEGORY_KEY, key);
    selectedIndex.value = 0;
    notice.value = '';
  }
  focusSearch();
}

function moveCategory(step: number): void {
  const tabs = categoryList.value;
  if (tabs.length === 0) return;
  const current = tabs.findIndex((tab) => tab.key === activeCategory.value);
  const next = (current + step + tabs.length) % tabs.length;
  const tab = tabs[next];
  if (tab) selectCategory(tab.key);
}

function moveSelection(step: number): void {
  const list = filteredTasks.value;
  if (list.length === 0) return;
  selectedIndex.value = Math.min(
    list.length - 1,
    Math.max(0, safeSelectedIndex.value + step),
  );
}

async function choose(task: TaskListItem): Promise<void> {
  notice.value = '';
  if (isBreak.value) {
    notice.value = '休息中，结束后再切换任务';
    return;
  }
  const tags = tagsOf(task);
  try {
    if (activeTimer.value) {
      if (activeTimer.value.taskId === task.id) {
        await closeOverlay();
        return;
      }
      await sendFocusCommand('switch', {
        taskId: task.id,
        taskTitle: task.title,
        tags,
      });
    } else {
      await sendFocusCommand('start', {
        minutes: focusMinutes.value,
        taskId: task.id,
        taskTitle: task.title,
        tags,
      });
    }
    await closeOverlay();
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  }
}

async function closeOverlay(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().hide();
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.defaultPrevented) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    void closeOverlay();
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    moveSelection(event.key === 'ArrowDown' ? 1 : -1);
    return;
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    moveCategory(event.key === 'ArrowRight' ? 1 : -1);
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const task = selectedTask.value;
    if (task) void choose(task);
    return;
  }
  if (/^[1-9]$/.test(event.key)) {
    const tab = categoryList.value[Number(event.key) - 1];
    if (tab) {
      event.preventDefault();
      selectCategory(tab.key);
    }
  }
}

function onWindowFocus(): void {
  query.value = '';
  notice.value = '';
  void refresh().then(focusSearch);
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    void refresh().then(focusSearch);
  }
}

watch(query, () => {
  selectedIndex.value = 0;
});

watch(filteredTasks, (list) => {
  if (selectedIndex.value >= list.length) {
    selectedIndex.value = Math.max(0, list.length - 1);
  }
  void scrollSelectedIntoView();
});

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);

  if (isTauriRuntime()) {
    unlistenFocus = await listenFocusChanged(() => {
      void refresh();
    });
    unlistenQuests = await listenQuestsChanged('switcher', () => {
      void refresh();
    });
  }

  await refresh();
  focusSearch();
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('focus', onWindowFocus);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  unlistenFocus?.();
  unlistenQuests?.();
  unlistenFocus = null;
  unlistenQuests = null;
});
</script>

<template>
  <div class="switcher-root" :class="themeClass" @click.self="closeOverlay">
    <section
      class="switcher-panel"
      role="dialog"
      aria-modal="true"
      aria-label="切换任务"
    >
      <header class="switcher-head">
        <div class="switcher-heading">
          <span class="switcher-mark" aria-hidden="true">
            <PixelIcon name="quest" :size="18" tone="on-accent" />
          </span>
          <span class="switcher-title">切换任务</span>
          <span class="switcher-sub">
            <template v-if="activeTimer">
              {{ isBreak ? '休息中' : '当前' }} ·
              {{ activeTimer.taskTitle || '自由专注' }}
            </template>
            <template v-else>没有进行中的专注</template>
          </span>
        </div>
        <button
          type="button"
          class="switcher-close"
          title="关闭（Esc）"
          aria-label="关闭切换器"
          @click="closeOverlay"
        >
          <PixelIcon name="close" :size="16" />
        </button>
      </header>

      <div class="switcher-search">
        <PixelIcon name="search" :size="18" tone="soft" />
        <input
          ref="searchInput"
          v-model="query"
          type="text"
          placeholder="搜索任务或标签"
          spellcheck="false"
          autocomplete="off"
          aria-label="搜索任务或标签"
        />
        <span class="switcher-count">{{ filteredTasks.length }} 个任务</span>
      </div>

      <div class="switcher-body">
        <nav class="switcher-categories" aria-label="分类">
          <button
            v-for="(tab, index) in categoryList"
            :key="tab.key"
            type="button"
            class="switcher-category"
            :class="{ 'is-active': tab.key === activeCategory }"
            :aria-pressed="tab.key === activeCategory"
            @click="selectCategory(tab.key)"
          >
            <span v-if="index < 9" class="switcher-key">{{ index + 1 }}</span>
            <span class="switcher-category-label">{{ tab.label }}</span>
            <span class="switcher-category-count">{{ tab.count }}</span>
          </button>
        </nav>

        <div class="switcher-list" role="listbox" aria-label="任务">
          <button
            v-for="(task, index) in filteredTasks"
            :key="task.id"
            type="button"
            class="switcher-task"
            :class="{
              'is-selected': index === safeSelectedIndex,
              'is-current': task.id === currentTaskId,
            }"
            role="option"
            :aria-selected="index === safeSelectedIndex"
            @mouseenter="selectedIndex = index"
            @click="choose(task)"
          >
            <span class="switcher-task-main">
              <span class="switcher-task-title">{{ task.title }}</span>
              <span
                v-if="tagText(task) || task.stepCount > 0"
                class="switcher-task-meta"
              >
                <span v-if="tagText(task)" class="switcher-task-tags">
                  {{ tagText(task) }}
                </span>
                <span v-if="task.stepCount > 0" class="switcher-task-steps">
                  步骤 {{ task.stepDone }}/{{ task.stepCount }}
                </span>
              </span>
            </span>
            <span v-if="task.id === currentTaskId" class="switcher-current">
              当前
            </span>
          </button>
          <p
            v-if="loading && filteredTasks.length === 0"
            class="switcher-empty"
          >
            正在读取待办…
          </p>
          <p
            v-else-if="!loading && filteredTasks.length === 0"
            class="switcher-empty"
          >
            没有匹配的任务
          </p>
        </div>

        <aside v-if="selectedTask" class="switcher-detail">
          <div class="switcher-detail-label">选中任务</div>
          <div class="switcher-detail-title">{{ selectedTask.title }}</div>
          <div v-if="tagsOf(selectedTask).length" class="switcher-detail-row">
            <span class="switcher-detail-key">标签</span>
            <span class="switcher-detail-tags">
              {{ tagText(selectedTask) }}
            </span>
          </div>
          <div v-if="selectedTask.stepCount > 0" class="switcher-detail-row">
            <span class="switcher-detail-key">子步骤</span>
            <span
              >{{ selectedTask.stepDone }}/{{ selectedTask.stepCount }}</span
            >
          </div>
          <div
            v-if="selectedTask.id === currentTaskId"
            class="switcher-detail-row"
          >
            <span class="switcher-detail-key">状态</span>
            <span>正在进行</span>
          </div>
          <button
            type="button"
            class="switcher-primary"
            :disabled="isBreak || selectedTask.id === currentTaskId"
            @click="choose(selectedTask)"
          >
            <template v-if="selectedTask.id === currentTaskId"
              >当前任务</template
            >
            <template v-else-if="activeTimer">切换到这个任务</template>
            <template v-else>开始专注 {{ focusMinutes }} 分</template>
          </button>
        </aside>
      </div>

      <footer class="switcher-foot">
        <span class="switcher-hint">
          ↑/↓ 选择 · ←/→ 或 1–9 切换分类 · Enter 切换 · Esc 关闭
        </span>
        <span v-if="error" class="switcher-error">{{ error }}</span>
        <span v-else-if="notice" class="switcher-notice">{{ notice }}</span>
        <span v-else-if="!activeTimer" class="switcher-note">
          选中后按 {{ focusMinutes }} 分钟开始专注
        </span>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.switcher-root {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: clamp(24px, 5vh, 64px) clamp(24px, 5vw, 72px);
  box-sizing: border-box;
  background-color: rgba(8, 10, 14, 0.58);
  user-select: none;
}

.switcher-panel {
  display: flex;
  flex-direction: column;
  width: min(1180px, 94vw);
  height: min(760px, 88vh);
  overflow: hidden;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light),
    0 24px 80px rgba(0, 0, 0, 0.45);
}

.switcher-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 20px 14px;
  border-bottom: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-heading {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.switcher-mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  color: var(--ld-on-accent);
  background-color: var(--ld-accent);
  border: var(--ld-stroke-w) solid var(--ld-accent);
  border-radius: var(--ld-radius);
}

.switcher-title {
  flex: none;
  font-size: var(--ld-fs-bar-title);
  font-weight: 700;
  color: var(--ld-ink);
}

.switcher-sub {
  min-width: 0;
  overflow: hidden;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: transparent;
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
  color: var(--ld-muted);
  cursor: pointer;
}

.switcher-close:hover {
  color: var(--ld-ink);
  border-color: var(--ld-ink);
}

.switcher-search {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  margin: 12px 20px 0;
  padding: 0 10px;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
  transition:
    border-color var(--ld-dur-tap) var(--ld-ease-feedback),
    box-shadow var(--ld-dur-tap) var(--ld-ease-feedback);
}

.switcher-search:focus-within {
  border-color: var(--ld-accent);
  box-shadow: 0 0 0 3px var(--ld-focus-halo);
}

.switcher-root button:focus-visible {
  outline: 2px solid var(--ld-accent);
  outline-offset: 2px;
}

.switcher-search input:focus-visible {
  outline: none;
}

.switcher-search input {
  flex: 1;
  min-width: 0;
  height: 38px;
  padding: 0;
  background: transparent;
  border: 0;
  outline: none;
  font: inherit;
  font-size: var(--ld-fs-body);
  color: var(--ld-ink);
  caret-color: var(--ld-accent);
  user-select: text;
}

.switcher-search input::placeholder {
  color: var(--ld-muted);
}

.switcher-count {
  flex: none;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.switcher-body {
  display: flex;
  flex: 1;
  min-height: 0;
  margin-top: 12px;
  border-top: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-categories {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 2px;
  width: 190px;
  padding: 10px;
  overflow-y: auto;
  border-right: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-category {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 0 8px;
  background: transparent;
  border: 0;
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  text-align: left;
  color: var(--ld-text-soft);
  cursor: pointer;
}

.switcher-category:hover {
  background-color: var(--ld-hover);
  color: var(--ld-ink);
}

.switcher-category.is-active {
  background-color: var(--ld-accent);
  color: var(--ld-on-accent);
}

.switcher-key {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  font-size: var(--ld-fs-micro);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: 2px;
}

.switcher-category.is-active .switcher-key {
  color: var(--ld-on-accent);
  background-color: transparent;
  border-color: var(--ld-on-accent);
}

.switcher-category-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-category-count {
  flex: none;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.switcher-category.is-active .switcher-category-count {
  color: var(--ld-on-accent);
}

.switcher-list {
  flex: 1;
  min-width: 0;
  padding: 10px;
  overflow-y: auto;
}

.switcher-task {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 8px 12px;
  background: transparent;
  border: var(--ld-stroke-w) solid transparent;
  border-radius: var(--ld-radius);
  font: inherit;
  text-align: left;
  color: var(--ld-ink);
  cursor: pointer;
}

.switcher-task:hover,
.switcher-task.is-selected {
  background-color: var(--ld-hover);
  border-color: var(--ld-line);
}

.switcher-task.is-selected {
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.switcher-task-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.switcher-task-title {
  overflow: hidden;
  font-size: var(--ld-fs-body);
  font-weight: 600;
  color: var(--ld-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-task-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.switcher-task-tags {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-task-steps {
  flex: none;
}

.switcher-current {
  flex: none;
  padding: 1px 7px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-on-accent);
  background-color: var(--ld-accent);
  border-radius: 999px;
}

.switcher-empty {
  margin: 24px 12px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.switcher-detail {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 12px;
  width: 300px;
  padding: 18px;
  overflow-y: auto;
  border-left: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-detail-label {
  font-size: var(--ld-fs-micro);
  letter-spacing: 1px;
  color: var(--ld-muted);
}

.switcher-detail-title {
  font-size: var(--ld-fs-section);
  font-weight: 700;
  line-height: 1.5;
  color: var(--ld-ink);
  word-break: break-word;
}

.switcher-detail-row {
  display: flex;
  gap: 10px;
  font-size: var(--ld-fs-caption);
  line-height: 1.6;
  color: var(--ld-text-soft);
}

.switcher-detail-key {
  flex: none;
  width: 44px;
  color: var(--ld-muted);
}

.switcher-detail-tags {
  min-width: 0;
  word-break: break-word;
}

.switcher-primary {
  min-height: 38px;
  margin-top: auto;
  padding: 0 14px;
  background-color: var(--ld-accent);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body);
  font-weight: 700;
  color: var(--ld-on-accent);
  cursor: pointer;
}

.switcher-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.switcher-foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 20px;
  border-top: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-hint,
.switcher-note {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.switcher-notice {
  font-size: var(--ld-fs-micro);
  color: var(--ld-danger);
}

.switcher-error {
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  color: var(--ld-danger);
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 900px) {
  .switcher-root {
    padding: 12px;
  }

  .switcher-panel {
    width: 100%;
    height: 100%;
  }

  .switcher-detail {
    display: none;
  }

  .switcher-categories {
    width: 150px;
  }
}
</style>
