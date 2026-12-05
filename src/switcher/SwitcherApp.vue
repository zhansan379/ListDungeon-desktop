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
import { reloadTaskTags, useTaskTags } from '@/composables/useTaskTags';
import { useQuadrantEnabled } from '@/composables/useQuadrantEnabled';
import { useFeatureFlags } from '@/platform/features';
import {
  QUADRANTS,
  matchesQuadrantFilter,
  parseQuadrant,
  summarizeQuadrants,
  type Quadrant,
  type QuadrantFilter,
} from '@/domain/quadrant';
import { listTaskItems, type TaskListItem } from '@/data/services/taskService';
import { readActiveFocus } from '@/data/services/focusService';
import {
  completeTask as completeTaskCommand,
  createTask,
  toggleTaskStep,
  updateTask,
  type TaskStepInput,
} from '@/data/commands/taskCommands';
import type { TaskStepRow } from '@/data/rows';
import { makeCommandContext } from '@/platform/appContext';
import { listenFocusChanged, sendFocusCommand } from '@/platform/focusSync';
import { showFloatingWidget } from '@/platform/floatingWidget';
import { listenQuestsChanged, notifyQuestsChanged } from '@/platform/questSync';
import {
  listenNotesChanged,
  notifyNotesChanged,
  openNoteInMainWindow,
  setNoteSyncSource,
} from '@/platform/noteSync';
import { openNoteWidget } from '@/platform/noteWidget';
import { defaultNoteColor, noteColorSpec } from '@/domain/note';
import { notePreviewInfo, type NotePreviewInfo } from '@/utils/noteHtml';
import {
  createNote,
  listNoteGroups,
  listNotes,
  updateNote,
} from '@/data/services/noteService';
import type { NoteGroupRow, NoteRow } from '@/data/rows';
import type { ActiveFocusTimer } from '@/domain/focus';
import { messageOf } from '@/utils/error';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

type ThemeId = 'paper' | 'adaptly';

interface CategoryTab {
  key: string;
  label: string;
  count: number;
  color?: string;
  hint?: string;
  /** 数字直达键；超过 9 个分类后不再显示。 */
  shortcut?: string;
}

const ALL_KEY = '@all';
const UNTAGGED_KEY = '@untagged';
const TAG_PREFIX = 'tag:';
const QUADRANT_PREFIX = 'quad:';
const UNCLASSIFIED_QUADRANT_KEY = `${QUADRANT_PREFIX}unclassified`;
const NOTE_ALL_KEY = '@note-all';
const NOTE_UNGROUPED_KEY = '@note-ungrouped';
const CATEGORY_KEY = 'listdungeon.widgetCategory';
const FOCUS_MINUTES_KEY = 'listdungeon.widgetFocusMinutes';
const THEME_KEY = 'listdungeon.theme';
const SWITCHER_MODE_EVENT = 'listdungeon-switcher-mode';

type SwitcherMode = 'tasks' | 'notes';

const QUADRANT_DOTS: Record<Quadrant, string> = {
  q1: 'red',
  q2: 'orange',
  q3: 'blue',
  q4: 'green',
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

const { t, locale } = useI18n();
const { labels, showXp } = useUiMode();
const { notesEnabled } = useFeatureFlags();

const tasks = ref<TaskListItem[]>([]);
const { tags, colorOf } = useTaskTags();
const { visible: quadrantVisible } = useQuadrantEnabled();
const activeTimer = ref<ActiveFocusTimer | null>(null);
const mode = ref<SwitcherMode>('tasks');
const notes = ref<NoteRow[]>([]);
const noteGroups = ref<NoteGroupRow[]>([]);
const noteQuery = ref('');
const activeNoteGroup = ref<string>(NOTE_ALL_KEY);
const noteSelectedIndex = ref(0);
const noteLoading = ref(false);
const noteError = ref('');
const noteNewOpen = ref(false);
const noteNewTitle = ref('');
const noteNewInput = ref<HTMLInputElement | null>(null);
const noteSearchInput = ref<HTMLInputElement | null>(null);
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
const busy = ref(false);
const armedTaskId = ref<string | null>(null);
const editorTaskId = ref<string | null>(null);
const newTaskOpen = ref(false);
const newTaskTitle = ref('');
const newTaskInput = ref<HTMLInputElement | null>(null);
const editingTaskTitle = ref(false);
const taskTitleDraft = ref('');
const taskTitleInput = ref<HTMLInputElement | null>(null);
const newStepOpen = ref(false);
const newStepTitle = ref('');
const newStepInput = ref<HTMLInputElement | null>(null);
const editingStepId = ref<string | null>(null);
const stepTitleDraft = ref('');

let unlistenFocus: (() => void) | null = null;
let unlistenQuests: (() => void) | null = null;
let unlistenNotes: (() => void) | null = null;
let unlistenMode: (() => void) | null = null;

function readFocusMinutes(): number {
  const value = storage.getNumber(FOCUS_MINUTES_KEY, 25);
  return Math.max(1, Math.min(180, Math.round(value)));
}

const themeClass = computed(() => `theme-${theme.value}`);

const allCategory = computed<CategoryTab>(() => ({
  key: ALL_KEY,
  label: t('common.all'),
  count: tasks.value.length,
  shortcut: '1',
}));

/** 四象限筛选与标签并列；由主窗口开关和 Windows 组件自己的开关共同控制。 */
const quadrantCategories = computed<CategoryTab[]>(() => {
  if (!quadrantVisible.value) return [];
  const summary = summarizeQuadrants(tasks.value);
  const tabs: CategoryTab[] = QUADRANTS.map((meta, index) => ({
    key: `${QUADRANT_PREFIX}${meta.key}`,
    label: t(QUADRANT_LABEL_KEYS[meta.key]),
    count: summary.counts[meta.key],
    color: QUADRANT_DOTS[meta.key],
    hint: t(QUADRANT_ACTION_KEYS[meta.key]),
    shortcut: String(index + 2),
  }));
  if (summary.unclassified > 0) {
    tabs.push({
      key: UNCLASSIFIED_QUADRANT_KEY,
      label: t('quest.editor.unclassified'),
      count: summary.unclassified,
      shortcut: String(tabs.length + 2),
    });
  }
  return tabs;
});

const tagCategories = computed<CategoryTab[]>(() => {
  const summary = summarizeTaskTags(tasks.value);
  const counts = new Map(summary.counts);
  for (const definition of tags.value) {
    if (!counts.has(definition.name)) counts.set(definition.name, 0);
  }
  const start = 1 + quadrantCategories.value.length;
  const tabs: CategoryTab[] = sortTagCounts(counts).map(
    ({ tag, count }, index) => {
      const position = start + index;
      return {
        key: `${TAG_PREFIX}${tag}`,
        label: tag,
        count,
        color: colorOf(tag),
        shortcut: position < 9 ? String(position + 1) : undefined,
      };
    },
  );
  if (summary.untagged > 0) {
    const position = start + tabs.length;
    tabs.push({
      key: UNTAGGED_KEY,
      label: t('widget.task.untagged'),
      count: summary.untagged,
      shortcut: position < 9 ? String(position + 1) : undefined,
    });
  }
  return tabs;
});

const categoryList = computed<CategoryTab[]>(() => [
  allCategory.value,
  ...quadrantCategories.value,
  ...tagCategories.value,
]);

function quadrantFilterOfKey(key: string): QuadrantFilter | null {
  if (!key.startsWith(QUADRANT_PREFIX)) return null;
  const value = key.slice(QUADRANT_PREFIX.length);
  if (value === 'unclassified') return 'unclassified';
  return parseQuadrant(value);
}

const categoryTasks = computed(() => {
  if (activeCategory.value === ALL_KEY) return tasks.value;
  const quadrant = quadrantVisible.value
    ? quadrantFilterOfKey(activeCategory.value)
    : null;
  if (quadrant) {
    return tasks.value.filter((task) => matchesQuadrantFilter(task, quadrant));
  }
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

const currentCategoryTag = computed(() =>
  activeCategory.value.startsWith(TAG_PREFIX)
    ? activeCategory.value.slice(TAG_PREFIX.length)
    : null,
);

const currentQuadrant = computed<Quadrant | null>(() => {
  if (!quadrantVisible.value) return null;
  const filter = quadrantFilterOfKey(activeCategory.value);
  return filter && filter !== 'unclassified' ? filter : null;
});

const inlineEditing = computed(
  () =>
    newTaskOpen.value ||
    editingTaskTitle.value ||
    newStepOpen.value ||
    editingStepId.value !== null,
);

/** 底部快捷键提示；四象限开启时补上象限直达键。 */
const hintLine = computed(() => {
  const parts = [t('widget.switcher.hintNav')];
  if (quadrantVisible.value) parts.push(t('widget.switcher.hintQuadrants'));
  parts.push(t('widget.switcher.hintKeys'));
  parts.push(t('widget.switcher.hintMode'));
  return parts.join(' · ');
});

const noteHintLine = computed(() => t('widget.switcher.noteHint'));

const noteCategoryList = computed<CategoryTab[]>(() => {
  const ungrouped = notes.value.filter((note) => !note.group_id).length;
  const groups = noteGroups.value.map((group) => ({
    key: group.id,
    label: group.name,
    count: notes.value.filter((note) => note.group_id === group.id).length,
  }));
  return [
    { key: NOTE_ALL_KEY, label: t('note.all'), count: notes.value.length },
    {
      key: NOTE_UNGROUPED_KEY,
      label: t('common.ungrouped'),
      count: ungrouped,
    },
    ...groups,
  ];
});

function noteGroupName(groupId: string | null): string {
  if (!groupId) return t('common.ungrouped');
  return (
    noteGroups.value.find((group) => group.id === groupId)?.name ??
    t('common.ungrouped')
  );
}

const noteCards = computed(() => {
  const keyword = noteQuery.value.trim().toLowerCase();
  return notes.value
    .filter((note) => {
      if (activeNoteGroup.value === NOTE_ALL_KEY) return true;
      if (activeNoteGroup.value === NOTE_UNGROUPED_KEY) return !note.group_id;
      return note.group_id === activeNoteGroup.value;
    })
    .map((note) => {
      const preview = notePreviewInfo(note.content, 160);
      const groupName = noteGroupName(note.group_id);
      return { note, preview, groupName };
    })
    .filter((card) => {
      if (!keyword) return true;
      return (
        card.preview.text.toLowerCase().includes(keyword) ||
        card.groupName.toLowerCase().includes(keyword)
      );
    });
});

const safeNoteIndex = computed(() =>
  Math.min(
    Math.max(0, noteSelectedIndex.value),
    Math.max(0, noteCards.value.length - 1),
  ),
);

const selectedNoteCard = computed(
  () => noteCards.value[safeNoteIndex.value] ?? null,
);

const currentNoteGroupId = computed<string | null>(() =>
  activeNoteGroup.value.startsWith('@') ? null : activeNoteGroup.value,
);

const currentNoteGroupName = computed(() =>
  noteGroupName(currentNoteGroupId.value),
);

function noteLabel(card: { preview: NotePreviewInfo; note: NoteRow }): string {
  if (card.preview.text) return card.preview.text;
  if (card.preview.images > 0) return t('note.imagePreview');
  return t('note.empty');
}

function formatNoteTime(value: number): string {
  const date = new Date(value);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return new Intl.DateTimeFormat(
    locale.value,
    sameDay
      ? { hour: '2-digit', minute: '2-digit' }
      : { month: 'numeric', day: 'numeric' },
  ).format(date);
}

function tagsOf(task: TaskListItem): string[] {
  return parseTaskTags(task.tags);
}

function tagText(task: TaskListItem): string {
  return tagsOf(task).join(' · ');
}

function toStepInput(step: TaskStepRow): TaskStepInput {
  return { id: step.id, title: step.title, done: step.done === 1 };
}

function focusInput(get: () => HTMLInputElement | null): void {
  void nextTick(() => {
    const input = get();
    input?.focus();
    input?.select();
  });
}

function focusStepEditor(): void {
  void nextTick(() => {
    const input = document.querySelector<HTMLInputElement>(
      '.switcher-step-input',
    );
    input?.focus();
    input?.select();
  });
}

function closeEditors(): void {
  newTaskOpen.value = false;
  newTaskTitle.value = '';
  editingTaskTitle.value = false;
  taskTitleDraft.value = '';
  newStepOpen.value = false;
  newStepTitle.value = '';
  editingStepId.value = null;
  stepTitleDraft.value = '';
  editorTaskId.value = null;
}

function editorTask(): TaskListItem | null {
  const id = editorTaskId.value;
  return id ? (tasks.value.find((task) => task.id === id) ?? null) : null;
}

function finishEditing(): void {
  closeEditors();
  focusSearch();
}

function broadcastQuestChange(): void {
  void notifyQuestsChanged('switcher').catch(() => {});
}

async function afterMutation(taskId?: string): Promise<void> {
  broadcastQuestChange();
  await refresh(taskId);
}

function syncCategory(): void {
  const stored = storage.get(CATEGORY_KEY) || ALL_KEY;
  activeCategory.value = categoryList.value.some((tab) => tab.key === stored)
    ? stored
    : ALL_KEY;
}

async function refresh(selectTaskId?: string): Promise<void> {
  const previousSelectedId = selectedTask.value?.id ?? null;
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

    // 后台广播刷新时优先保持当前选中任务；其次退回计时中的任务；
    // 都找不到才回到列表第一项。避免完成/编辑后焦点无故跳到第一条。
    const candidates = [selectTaskId, previousSelectedId, currentTaskId.value];
    let index = -1;
    for (const taskId of candidates) {
      if (!taskId) continue;
      const found = filteredTasks.value.findIndex((task) => task.id === taskId);
      if (found >= 0) {
        index = found;
        break;
      }
    }
    selectedIndex.value = index >= 0 ? index : 0;
  } catch (errorValue) {
    error.value = messageOf(errorValue);
  } finally {
    loading.value = false;
    await scrollSelectedIntoView();
    await scrollCategoryIntoView(activeCategory.value);
  }
}

async function loadNotes(): Promise<void> {
  if (!notesEnabled.value) {
    notes.value = [];
    noteGroups.value = [];
    noteLoading.value = false;
    noteError.value = t('note.disabled');
    return;
  }
  noteLoading.value = true;
  noteError.value = '';
  try {
    const db = await getDatabase();
    const [rows, groups] = await Promise.all([
      listNotes(db),
      listNoteGroups(db),
    ]);
    notes.value = [...rows].sort(
      (a, b) =>
        b.updated_at - a.updated_at ||
        b.created_at - a.created_at ||
        b.id.localeCompare(a.id),
    );
    noteGroups.value = groups;
    if (
      !noteCategoryList.value.some((tab) => tab.key === activeNoteGroup.value)
    ) {
      activeNoteGroup.value = NOTE_ALL_KEY;
    }
    if (noteSelectedIndex.value >= noteCards.value.length) {
      noteSelectedIndex.value = Math.max(0, noteCards.value.length - 1);
    }
  } catch (errorValue) {
    noteError.value = messageOf(errorValue);
  } finally {
    noteLoading.value = false;
    await scrollNoteSelectedIntoView();
  }
}

async function scrollNoteSelectedIntoView(): Promise<void> {
  await nextTick();
  document
    .querySelector('.switcher-note-item.is-selected')
    ?.scrollIntoView({ block: 'nearest' });
}

function focusNoteSearch(): void {
  void nextTick(() => noteSearchInput.value?.focus());
}

function selectNoteCategory(key: string): void {
  if (noteNewOpen.value) return;
  if (key !== activeNoteGroup.value) {
    activeNoteGroup.value = key;
    noteSelectedIndex.value = 0;
    notice.value = '';
  }
  focusNoteSearch();
}

function moveNoteCategory(step: number): void {
  const tabs = noteCategoryList.value;
  if (tabs.length === 0) return;
  const current = tabs.findIndex((tab) => tab.key === activeNoteGroup.value);
  const next = (current + step + tabs.length) % tabs.length;
  const tab = tabs[next];
  if (tab) selectNoteCategory(tab.key);
}

function moveNoteSelection(step: number): void {
  const list = noteCards.value;
  if (list.length === 0) return;
  noteSelectedIndex.value = Math.min(
    list.length - 1,
    Math.max(0, safeNoteIndex.value + step),
  );
}

function chooseNoteCard(index: number): void {
  noteSelectedIndex.value = index;
  void openSelectedNote(false);
}

async function switchMode(next: SwitcherMode, syncRust = true): Promise<void> {
  if (next === mode.value) {
    if (next === 'notes') focusNoteSearch();
    else focusSearch();
    return;
  }
  closeEditors();
  noteNewOpen.value = false;
  noteNewTitle.value = '';
  mode.value = next;
  selectedIndex.value = 0;
  noteSelectedIndex.value = 0;
  notice.value = '';
  noteError.value = '';
  if (syncRust && isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('set_switcher_mode', { mode: next });
    } catch {
      // 浏览器预览或命令不可用时忽略
    }
  }
  if (next === 'notes') {
    await loadNotes();
    focusNoteSearch();
  } else {
    await refresh();
    focusSearch();
  }
}

async function openSelectedNote(openInMain: boolean): Promise<void> {
  const card = selectedNoteCard.value;
  if (!card || busy.value) return;
  if (!notesEnabled.value) {
    notice.value = t('note.disabled');
    return;
  }
  busy.value = true;
  try {
    await closeOverlay();
    if (openInMain) await openNoteInMainWindow(card.note.id);
    else await openNoteWidget({ kind: 'open', noteId: card.note.id });
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

function openNewNote(): void {
  if (busy.value) return;
  if (!notesEnabled.value) {
    notice.value = t('note.disabled');
    return;
  }
  closeEditors();
  noteNewOpen.value = true;
  noteNewTitle.value = '';
  notice.value = '';
  focusInput(() => noteNewInput.value);
}

function cancelNoteNew(): void {
  noteNewOpen.value = false;
  noteNewTitle.value = '';
  focusNoteSearch();
}

function escapeNoteText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function createNoteFromForm(openInMain: boolean): Promise<void> {
  if (busy.value) return;
  if (!notesEnabled.value) {
    notice.value = t('note.disabled');
    return;
  }
  const firstLine = noteNewTitle.value.trim();
  if (!firstLine) {
    notice.value = t('widget.switcher.noteTitleRequired');
    return;
  }
  busy.value = true;
  try {
    const db = await getDatabase();
    const now = Date.now();
    const row = await createNote(
      db,
      currentNoteGroupId.value,
      defaultNoteColor(),
      now,
    );
    await updateNote(db, row.id, { content: escapeNoteText(firstLine) }, now);
    await notifyNotesChanged().catch(() => {});
    noteNewOpen.value = false;
    noteNewTitle.value = '';
    await closeOverlay();
    if (openInMain) await openNoteInMainWindow(row.id);
    else await openNoteWidget({ kind: 'open', noteId: row.id });
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

function onNewNoteEnter(event: KeyboardEvent): void {
  void createNoteFromForm(event.shiftKey);
}

async function scrollSelectedIntoView(): Promise<void> {
  await nextTick();
  document
    .querySelector('.switcher-task.is-selected')
    ?.scrollIntoView({ block: 'nearest' });
}

/** 分类栏也可能滚动：快捷键切到下面的标签时，把当前分类带进视野。 */
async function scrollCategoryIntoView(key: string): Promise<void> {
  await nextTick();
  const target = Array.from(
    document.querySelectorAll<HTMLElement>('.switcher-category'),
  ).find((element) => element.dataset.category === key);
  target?.scrollIntoView({ block: 'nearest' });
}

function focusSearch(): void {
  void nextTick(() => searchInput.value?.focus());
}

function selectCategory(key: string): void {
  if (inlineEditing.value) return;
  if (key !== activeCategory.value) {
    activeCategory.value = key;
    storage.set(CATEGORY_KEY, key);
    selectedIndex.value = 0;
    notice.value = '';
    armedTaskId.value = null;
  }
  void scrollCategoryIntoView(key);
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
  if (inlineEditing.value) return;
  notice.value = '';
  if (isBreak.value) {
    notice.value = t('widget.switcher.breakBlocked');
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
    // Enter 进入专注后顺手弹出桌面专注组件；打开失败不影响已经开始的本轮。
    await showFloatingWidget('focus').catch((errorValue) => {
      console.warn('[ListDungeon] 桌面专注组件打开失败', errorValue);
    });
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  }
}

async function closeOverlay(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().hide();
}

function openNewTask(): void {
  if (busy.value) return;
  closeEditors();
  newTaskOpen.value = true;
  newTaskTitle.value = '';
  notice.value = '';
  focusInput(() => newTaskInput.value);
}

function cancelNewTask(): void {
  finishEditing();
}

async function createTaskFromForm(): Promise<void> {
  if (busy.value) return;
  const title = newTaskTitle.value.trim();
  if (!title) {
    notice.value = t('widget.switcher.titleRequired');
    return;
  }
  const tag = currentCategoryTag.value;
  busy.value = true;
  try {
    const db = await getDatabase();
    const row = await createTask(db, makeCommandContext(), {
      title,
      tags: tag ? [tag] : [],
      difficulty: 'normal',
      quadrant: currentQuadrant.value,
      dueAt: null,
      repeatRule: 'none',
    });
    closeEditors();
    query.value = '';
    notice.value = tag
      ? t('widget.switcher.createdWithTag', { title, tag })
      : t('widget.switcher.created', { title });
    await afterMutation(row.id);
    focusSearch();
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

function startEditTaskTitle(): void {
  const task = selectedTask.value;
  if (!task || busy.value) return;
  closeEditors();
  editorTaskId.value = task.id;
  editingTaskTitle.value = true;
  taskTitleDraft.value = task.title;
  notice.value = '';
  focusInput(() => taskTitleInput.value);
}

function cancelTaskTitle(): void {
  finishEditing();
}

async function saveTaskTitle(): Promise<void> {
  const task = editorTask();
  const title = taskTitleDraft.value.trim();
  if (!task || busy.value) return;
  if (!title) {
    notice.value = t('widget.switcher.titleEmpty');
    return;
  }
  if (title === task.title) {
    finishEditing();
    return;
  }
  busy.value = true;
  try {
    const db = await getDatabase();
    await updateTask(db, makeCommandContext(), { taskId: task.id, title });
    closeEditors();
    notice.value = t('widget.switcher.renamed');
    await afterMutation(task.id);
    focusSearch();
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

function openNewStep(): void {
  const task = selectedTask.value;
  if (!task || busy.value) return;
  closeEditors();
  editorTaskId.value = task.id;
  newStepOpen.value = true;
  newStepTitle.value = '';
  notice.value = '';
  focusInput(() => newStepInput.value);
}

function cancelNewStep(): void {
  finishEditing();
}

async function saveNewStep(): Promise<void> {
  const task = editorTask();
  const title = newStepTitle.value.trim();
  if (!task || busy.value) return;
  if (!title) {
    notice.value = t('widget.switcher.stepTitleRequired');
    return;
  }
  busy.value = true;
  try {
    const db = await getDatabase();
    const steps: TaskStepInput[] = [
      ...task.steps.map(toStepInput),
      { title, done: false },
    ];
    await updateTask(db, makeCommandContext(), {
      taskId: task.id,
      title: task.title,
      steps,
    });
    closeEditors();
    notice.value = t('widget.switcher.stepAdded');
    await afterMutation(task.id);
    focusSearch();
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

async function toggleStep(step: TaskStepRow): Promise<void> {
  const task = selectedTask.value;
  if (!task || busy.value || inlineEditing.value) return;
  const becomingDone = step.done !== 1;
  busy.value = true;
  try {
    const db = await getDatabase();
    await toggleTaskStep(db, makeCommandContext(), step.id);
    notice.value = becomingDone
      ? t('widget.switcher.stepDoneNotice', { title: step.title })
      : t('widget.switcher.stepUndoneNotice', { title: step.title });
    await afterMutation(task.id);
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

function startEditStep(step: TaskStepRow): void {
  if (busy.value) return;
  const task = selectedTask.value;
  if (!task) return;
  closeEditors();
  editorTaskId.value = task.id;
  editingStepId.value = step.id;
  stepTitleDraft.value = step.title;
  notice.value = '';
  focusStepEditor();
}

function cancelStepEdit(): void {
  finishEditing();
}

async function saveStepTitle(step: TaskStepRow): Promise<void> {
  const task = editorTask();
  const current = task?.steps.find((item) => item.id === step.id) ?? null;
  const title = stepTitleDraft.value.trim();
  if (!task || !current || busy.value) return;
  if (!title) {
    notice.value = t('widget.switcher.stepTitleEmpty');
    return;
  }
  if (title === current.title) {
    finishEditing();
    return;
  }
  busy.value = true;
  try {
    const db = await getDatabase();
    const steps = task.steps.map((item) =>
      item.id === step.id ? { ...toStepInput(item), title } : toStepInput(item),
    );
    await updateTask(db, makeCommandContext(), {
      taskId: task.id,
      title: task.title,
      steps,
    });
    closeEditors();
    notice.value = t('widget.switcher.stepRenamed');
    await afterMutation(task.id);
    focusSearch();
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

async function completeNextStep(): Promise<void> {
  const task = selectedTask.value;
  if (!task || busy.value || inlineEditing.value) return;
  const next = task.steps.find((step) => step.done !== 1);
  if (!next) {
    notice.value =
      task.steps.length > 0
        ? t('widget.switcher.allStepsDone')
        : t('widget.switcher.noStepsOnTask');
    return;
  }
  busy.value = true;
  try {
    const db = await getDatabase();
    await toggleTaskStep(db, makeCommandContext(), next.id);
    notice.value = t('widget.switcher.stepDoneNotice', { title: next.title });
    await afterMutation(task.id);
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

async function completeSelectedTask(): Promise<void> {
  const task = selectedTask.value;
  if (!task || busy.value || inlineEditing.value) return;
  const pending = task.stepCount - task.stepDone;
  if (pending > 0 && armedTaskId.value !== task.id) {
    armedTaskId.value = task.id;
    notice.value = t('widget.switcher.armed', {
      title: task.title,
      count: pending,
    });
    return;
  }
  armedTaskId.value = null;
  const wasCurrent = task.id === currentTaskId.value;

  busy.value = true;
  try {
    const db = await getDatabase();
    const result = await completeTaskCommand(db, makeCommandContext(), {
      taskId: task.id,
    });
    if (result.status === 'not_due') {
      notice.value = t('focus.page.taskNotStarted');
      return;
    }
    // 完成任务走本地数据命令；如果它正是计时中的任务，再让主窗口结束本轮，
    // 避免两套完成逻辑对 taskId 的时序依赖。
    if (wasCurrent) await sendFocusCommand('finish');
    closeEditors();
    notice.value =
      result.status === 'already'
        ? t('widget.switcher.alreadyDone')
        : showXp.value && result.xp > 0
          ? t('widget.switcher.taskDoneXp', { xp: result.xp })
          : t('focus.page.taskDone');
    await afterMutation();
    focusSearch();
  } catch (errorValue) {
    notice.value = messageOf(errorValue);
  } finally {
    busy.value = false;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.defaultPrevented) return;

  if (event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'Tab') {
    event.preventDefault();
    void switchMode(mode.value === 'tasks' ? 'notes' : 'tasks');
    return;
  }

  if (event.key === 'Escape') {
    if (mode.value === 'tasks' && inlineEditing.value) return;
    if (mode.value === 'notes' && noteNewOpen.value) return;
    event.preventDefault();
    void closeOverlay();
    return;
  }

  if (mode.value === 'notes') {
    if (noteNewOpen.value) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      if (key === 'n') {
        event.preventDefault();
        openNewNote();
      }
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveNoteSelection(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      moveNoteCategory(event.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void openSelectedNote(event.shiftKey);
      return;
    }
    if (/^[1-9]$/.test(event.key)) {
      const tab = noteCategoryList.value[Number(event.key) - 1];
      if (tab) {
        event.preventDefault();
        selectNoteCategory(tab.key);
      }
    }
    return;
  }

  if (inlineEditing.value) return;

  const key = event.key.toLowerCase();
  if (event.ctrlKey && !event.altKey && !event.metaKey) {
    if (key === 'enter') {
      event.preventDefault();
      if (event.shiftKey) void completeNextStep();
      else void completeSelectedTask();
      return;
    }
    if (key === 'n') {
      event.preventDefault();
      if (event.shiftKey) openNewStep();
      else openNewTask();
      return;
    }
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    if (!event.shiftKey) {
      if (event.key === '0') {
        event.preventDefault();
        selectCategory(ALL_KEY);
        return;
      }
      if (quadrantVisible.value && /^[1-5]$/.test(event.key)) {
        const key =
          event.key === '5'
            ? UNCLASSIFIED_QUADRANT_KEY
            : `${QUADRANT_PREFIX}q${event.key}`;
        if (categoryList.value.some((tab) => tab.key === key)) {
          event.preventDefault();
          selectCategory(key);
        }
        return;
      }
    }
    return;
  }
  if (event.key === 'F2' && !event.ctrlKey && !event.altKey && !event.metaKey) {
    event.preventDefault();
    startEditTaskTitle();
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
  closeEditors();
  noteNewOpen.value = false;
  noteNewTitle.value = '';
  armedTaskId.value = null;
  query.value = '';
  noteQuery.value = '';
  notice.value = '';
  noteError.value = '';
  if (mode.value === 'notes') {
    void loadNotes().then(focusNoteSearch);
  } else {
    void refresh().then(focusSearch);
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState !== 'visible') return;
  if (mode.value === 'notes') {
    void loadNotes().then(focusNoteSearch);
  } else {
    void refresh().then(focusSearch);
  }
}

watch(query, () => {
  selectedIndex.value = 0;
});

watch(noteQuery, () => {
  noteSelectedIndex.value = 0;
});

watch(noteCards, (list) => {
  if (noteSelectedIndex.value >= list.length) {
    noteSelectedIndex.value = Math.max(0, list.length - 1);
  }
  void scrollNoteSelectedIntoView();
});

watch(safeNoteIndex, () => {
  void scrollNoteSelectedIntoView();
});

watch(filteredTasks, (list) => {
  if (selectedIndex.value >= list.length) {
    selectedIndex.value = Math.max(0, list.length - 1);
  }
  void scrollSelectedIntoView();
});

// ↑/↓ 只改 selectedIndex，filteredTasks 不变，需要单独跟踪。
watch(safeSelectedIndex, () => {
  void scrollSelectedIntoView();
});

watch(
  () => selectedTask.value?.id ?? null,
  () => {
    if (armedTaskId.value !== null) {
      armedTaskId.value = null;
      notice.value = '';
    }
  },
);

watch([query, activeCategory], () => {
  if (armedTaskId.value !== null) {
    armedTaskId.value = null;
    notice.value = '';
  }
});

// 关闭四象限或隐藏象限筛选后，当前选中的象限分类会消失，退回「全部」。
watch(categoryList, (list) => {
  if (list.some((tab) => tab.key === activeCategory.value)) return;
  activeCategory.value = ALL_KEY;
  storage.set(CATEGORY_KEY, ALL_KEY);
});

onMounted(async () => {
  setNoteSyncSource('switcher');
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const initial = await invoke<string>('get_switcher_mode');
      mode.value = initial === 'notes' ? 'notes' : 'tasks';
    } catch {
      // 浏览器预览没有该命令，默认任务模式
    }
    const { listen } = await import('@tauri-apps/api/event');
    unlistenMode = await listen<{ mode?: string }>(
      SWITCHER_MODE_EVENT,
      (event) => {
        const next = event.payload?.mode === 'notes' ? 'notes' : 'tasks';
        void switchMode(next, false);
      },
    );
    unlistenFocus = await listenFocusChanged(() => {
      if (mode.value === 'tasks') void refresh();
    });
    unlistenQuests = await listenQuestsChanged('switcher', () => {
      if (mode.value !== 'tasks') return;
      void refresh();
      void reloadTaskTags();
    });
    unlistenNotes = await listenNotesChanged((source) => {
      if (source === 'switcher') return;
      if (mode.value === 'notes') void loadNotes();
    });
  }

  if (mode.value === 'notes') {
    await loadNotes();
    focusNoteSearch();
  } else {
    await refresh();
    focusSearch();
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('focus', onWindowFocus);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  unlistenFocus?.();
  unlistenQuests?.();
  unlistenNotes?.();
  unlistenMode?.();
  unlistenFocus = null;
  unlistenQuests = null;
  unlistenNotes = null;
  unlistenMode = null;
});
</script>

<template>
  <div class="switcher-root" :class="themeClass" @click.self="closeOverlay">
    <section
      class="switcher-panel"
      role="dialog"
      aria-modal="true"
      :aria-label="
        mode === 'notes' ? t('note.title') : t('widget.switcher.title')
      "
    >
      <header class="switcher-head">
        <div class="switcher-heading">
          <span class="switcher-mark" aria-hidden="true">
            <PixelIcon
              :name="mode === 'notes' ? 'note' : 'quest'"
              :size="18"
              tone="on-accent"
            />
          </span>
          <span class="switcher-title">{{
            mode === 'notes' ? t('note.title') : t('widget.switcher.title')
          }}</span>
          <span v-if="mode === 'notes'" class="switcher-sub">
            {{ t('widget.switcher.noteCount', { count: notes.length }) }}
          </span>
          <span v-else class="switcher-sub">
            <template v-if="activeTimer">
              {{
                isBreak ? t('focus.page.onBreak') : t('widget.switcher.current')
              }}
              · {{ activeTimer.taskTitle || t('shell.freeFocus') }}
            </template>
            <template v-else>{{ t('focus.page.noActive') }}</template>
          </span>
        </div>
        <div class="switcher-head-actions">
          <div
            class="switcher-modes"
            role="tablist"
            :aria-label="t('widget.switcher.modes')"
          >
            <button
              type="button"
              role="tab"
              class="switcher-mode"
              :class="{ 'is-active': mode === 'tasks' }"
              :aria-selected="mode === 'tasks'"
              @click="switchMode('tasks')"
            >
              {{ t('widget.switcher.modeTasks') }}
            </button>
            <button
              type="button"
              role="tab"
              class="switcher-mode"
              :class="{ 'is-active': mode === 'notes' }"
              :aria-selected="mode === 'notes'"
              @click="switchMode('notes')"
            >
              {{ t('widget.switcher.modeNotes') }}
            </button>
          </div>
          <button
            type="button"
            class="switcher-close"
            :title="t('widget.switcher.closeTitle')"
            :aria-label="t('widget.switcher.close')"
            @click="closeOverlay"
          >
            <PixelIcon name="close" :size="16" />
          </button>
        </div>
      </header>

      <div class="switcher-search">
        <PixelIcon name="search" :size="18" tone="soft" />
        <input
          v-if="mode === 'tasks'"
          ref="searchInput"
          v-model="query"
          type="text"
          :placeholder="t('widget.switcher.search')"
          spellcheck="false"
          autocomplete="off"
          :aria-label="t('widget.switcher.search')"
        />
        <input
          v-else
          ref="noteSearchInput"
          v-model="noteQuery"
          type="text"
          :placeholder="t('widget.switcher.searchNotes')"
          spellcheck="false"
          autocomplete="off"
          :aria-label="t('widget.switcher.searchNotes')"
        />
        <span class="switcher-count">
          {{
            mode === 'notes'
              ? t('widget.switcher.noteCountShort', {
                  count: noteCards.length,
                })
              : t('widget.switcher.count', { count: filteredTasks.length })
          }}
        </span>
      </div>

      <div v-if="newTaskOpen" class="switcher-inline switcher-new-task">
        <input
          ref="newTaskInput"
          v-model="newTaskTitle"
          class="switcher-inline-input"
          type="text"
          :placeholder="t('widget.switcher.newTask')"
          spellcheck="false"
          autocomplete="off"
          :aria-label="t('widget.switcher.newTask')"
          @keydown.enter.prevent.stop="createTaskFromForm"
          @keydown.esc.prevent.stop="cancelNewTask"
        />
        <span v-if="currentCategoryTag" class="switcher-tag-chip">
          {{ currentCategoryTag }}
        </span>
        <button
          type="button"
          class="switcher-inline-btn"
          :disabled="busy"
          @click="createTaskFromForm"
        >
          {{ t('widget.switcher.create') }}
        </button>
        <button
          type="button"
          class="switcher-inline-btn is-ghost"
          @click="cancelNewTask"
        >
          {{ t('common.cancel') }}
        </button>
      </div>

      <div
        v-if="mode === 'notes' && noteNewOpen"
        class="switcher-inline switcher-new-note"
      >
        <input
          ref="noteNewInput"
          v-model="noteNewTitle"
          class="switcher-inline-input"
          type="text"
          :placeholder="t('widget.switcher.noteFirstLine')"
          spellcheck="false"
          autocomplete="off"
          :aria-label="t('widget.switcher.noteFirstLine')"
          @keydown.enter.prevent.stop="onNewNoteEnter"
          @keydown.esc.prevent.stop="cancelNoteNew"
        />
        <span class="switcher-tag-chip">{{ currentNoteGroupName }}</span>
        <button
          type="button"
          class="switcher-inline-btn"
          :disabled="busy"
          @click="createNoteFromForm(false)"
        >
          {{ t('widget.switcher.create') }}
        </button>
        <button
          type="button"
          class="switcher-inline-btn is-ghost"
          @click="cancelNoteNew"
        >
          {{ t('common.cancel') }}
        </button>
      </div>

      <div class="switcher-body">
        <nav
          v-if="mode === 'tasks'"
          class="switcher-categories"
          :aria-label="t('widget.switcher.categories')"
        >
          <button
            type="button"
            class="switcher-category"
            :class="{ 'is-active': allCategory.key === activeCategory }"
            :data-category="allCategory.key"
            :aria-pressed="allCategory.key === activeCategory"
            @click="selectCategory(allCategory.key)"
          >
            <span class="switcher-key">{{ allCategory.shortcut }}</span>
            <span class="switcher-category-label">{{ allCategory.label }}</span>
            <span class="switcher-category-count">{{ allCategory.count }}</span>
          </button>

          <button
            v-for="tab in quadrantCategories"
            :key="tab.key"
            type="button"
            class="switcher-category"
            :class="{ 'is-active': tab.key === activeCategory }"
            :data-category="tab.key"
            :title="tab.hint ? `${tab.label} · ${tab.hint}` : tab.label"
            :aria-pressed="tab.key === activeCategory"
            @click="selectCategory(tab.key)"
          >
            <span v-if="tab.shortcut" class="switcher-key">{{
              tab.shortcut
            }}</span>
            <span
              v-if="tab.color"
              class="tag-dot"
              :class="`is-${tab.color}`"
              aria-hidden="true"
            />
            <span class="switcher-category-label">{{ tab.label }}</span>
            <span class="switcher-category-count">{{ tab.count }}</span>
          </button>

          <div
            v-if="quadrantCategories.length > 0 && tagCategories.length > 0"
            class="switcher-category-divider"
            role="separator"
          />

          <button
            v-for="tab in tagCategories"
            :key="tab.key"
            type="button"
            class="switcher-category"
            :class="{ 'is-active': tab.key === activeCategory }"
            :data-category="tab.key"
            :aria-pressed="tab.key === activeCategory"
            @click="selectCategory(tab.key)"
          >
            <span v-if="tab.shortcut" class="switcher-key">{{
              tab.shortcut
            }}</span>
            <span
              v-if="tab.color"
              class="tag-dot"
              :class="`is-${tab.color}`"
              aria-hidden="true"
            />
            <span class="switcher-category-label">{{ tab.label }}</span>
            <span class="switcher-category-count">{{ tab.count }}</span>
          </button>
        </nav>

        <nav v-else class="switcher-categories" :aria-label="t('note.groups')">
          <button
            v-for="(tab, index) in noteCategoryList"
            :key="tab.key"
            type="button"
            class="switcher-category"
            :class="{ 'is-active': tab.key === activeNoteGroup }"
            :aria-pressed="tab.key === activeNoteGroup"
            @click="selectNoteCategory(tab.key)"
          >
            <span v-if="index < 9" class="switcher-key">{{ index + 1 }}</span>
            <span class="switcher-category-label">{{ tab.label }}</span>
            <span class="switcher-category-count">{{ tab.count }}</span>
          </button>
        </nav>

        <div
          v-if="mode === 'tasks'"
          class="switcher-list"
          role="listbox"
          :aria-label="labels.taskSection"
        >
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
            @mouseenter="
              !inlineEditing && !armedTaskId && (selectedIndex = index)
            "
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
                  {{
                    t('widget.switcher.stepCount', {
                      done: task.stepDone,
                      count: task.stepCount,
                    })
                  }}
                </span>
              </span>
            </span>
            <span v-if="task.id === currentTaskId" class="switcher-current">
              {{ t('widget.switcher.current') }}
            </span>
          </button>
          <p
            v-if="loading && filteredTasks.length === 0"
            class="switcher-empty"
          >
            {{ t('widget.task.loading') }}
          </p>
          <p
            v-else-if="!loading && filteredTasks.length === 0"
            class="switcher-empty"
          >
            {{ t('widget.switcher.noMatch') }}
          </p>
        </div>

        <div
          v-else
          class="switcher-list"
          role="listbox"
          :aria-label="t('note.list')"
        >
          <button
            v-for="(card, index) in noteCards"
            :key="card.note.id"
            type="button"
            class="switcher-note-item"
            :class="{ 'is-selected': index === safeNoteIndex }"
            role="option"
            :aria-selected="index === safeNoteIndex"
            @mouseenter="noteSelectedIndex = index"
            @click="chooseNoteCard(index)"
          >
            <span
              class="switcher-note-dot"
              :style="{ backgroundColor: noteColorSpec(card.note.color).bg }"
              aria-hidden="true"
            />
            <span class="switcher-task-main">
              <span class="switcher-note-title">{{ noteLabel(card) }}</span>
              <span class="switcher-note-meta">
                {{ card.groupName }} ·
                {{ formatNoteTime(card.note.updated_at) }}
              </span>
            </span>
          </button>
          <p
            v-if="noteLoading && noteCards.length === 0"
            class="switcher-empty"
          >
            {{ t('widget.task.loading') }}
          </p>
          <p
            v-else-if="!noteLoading && noteCards.length === 0"
            class="switcher-empty"
          >
            {{ noteError || t('widget.switcher.noNotes') }}
          </p>
        </div>

        <aside v-if="mode === 'tasks' && selectedTask" class="switcher-detail">
          <div class="switcher-detail-label">
            {{ t('widget.switcher.selected') }}
          </div>
          <div
            v-if="editingTaskTitle"
            class="switcher-inline switcher-detail-edit"
          >
            <input
              ref="taskTitleInput"
              v-model="taskTitleDraft"
              class="switcher-inline-input"
              type="text"
              :aria-label="t('widget.switcher.taskTitle')"
              spellcheck="false"
              autocomplete="off"
              @keydown.enter.prevent.stop="saveTaskTitle"
              @keydown.esc.prevent.stop="cancelTaskTitle"
            />
            <button
              type="button"
              class="switcher-inline-btn"
              :disabled="busy"
              @click="saveTaskTitle"
            >
              {{ t('common.save') }}
            </button>
            <button
              type="button"
              class="switcher-inline-btn is-ghost"
              @click="cancelTaskTitle"
            >
              {{ t('common.cancel') }}
            </button>
          </div>
          <div
            v-else
            class="switcher-detail-title"
            :title="t('widget.switcher.renameHint')"
            @dblclick="startEditTaskTitle"
          >
            {{ selectedTask.title }}
          </div>
          <div v-if="tagsOf(selectedTask).length" class="switcher-detail-row">
            <span class="switcher-detail-key">{{
              t('quest.editor.fieldTags')
            }}</span>
            <span class="switcher-detail-tags">
              {{ tagText(selectedTask) }}
            </span>
          </div>
          <div class="switcher-detail-row switcher-steps-head">
            <span class="switcher-detail-key">{{
              t('widget.switcher.steps')
            }}</span>
            <span
              >{{ selectedTask.stepDone }}/{{ selectedTask.stepCount }}</span
            >
            <button
              type="button"
              class="switcher-step-add"
              :title="t('widget.switcher.addStepTitle')"
              :aria-label="t('widget.switcher.addStep')"
              @click="openNewStep"
            >
              <PixelIcon name="plus" :size="12" tone="muted" />
            </button>
          </div>
          <div v-if="selectedTask.steps.length" class="switcher-steps">
            <div
              v-for="step in selectedTask.steps"
              :key="step.id"
              class="switcher-step"
              :class="{ 'is-done': step.done === 1 }"
            >
              <button
                type="button"
                class="switcher-step-check"
                :class="{ 'is-done': step.done === 1 }"
                :aria-pressed="step.done === 1"
                :title="
                  step.done === 1
                    ? t('widget.switcher.stepUndo')
                    : t('widget.switcher.stepDone')
                "
                @click="toggleStep(step)"
              >
                <PixelIcon
                  v-if="step.done === 1"
                  name="check"
                  :size="11"
                  tone="on-accent"
                />
              </button>
              <input
                v-if="editingStepId === step.id"
                v-model="stepTitleDraft"
                class="switcher-inline-input switcher-step-input"
                type="text"
                :aria-label="t('widget.switcher.stepTitle')"
                spellcheck="false"
                autocomplete="off"
                @keydown.enter.prevent.stop="saveStepTitle(step)"
                @keydown.esc.prevent.stop="cancelStepEdit"
              />
              <span
                v-else
                class="switcher-step-title"
                :title="t('widget.switcher.editHint')"
                @dblclick="startEditStep(step)"
              >
                {{ step.title }}
              </span>
              <button
                v-if="editingStepId !== step.id"
                type="button"
                class="switcher-step-edit"
                :title="t('widget.switcher.editStep')"
                :aria-label="t('widget.switcher.editStep')"
                @click="startEditStep(step)"
              >
                <PixelIcon name="edit" :size="12" tone="muted" />
              </button>
            </div>
          </div>
          <p v-else class="switcher-steps-empty">
            {{ t('widget.switcher.noSteps') }}
          </p>
          <div v-if="newStepOpen" class="switcher-inline switcher-new-step">
            <input
              ref="newStepInput"
              v-model="newStepTitle"
              class="switcher-inline-input"
              type="text"
              :placeholder="t('widget.switcher.newStep')"
              spellcheck="false"
              autocomplete="off"
              :aria-label="t('widget.switcher.newStep')"
              @keydown.enter.prevent.stop="saveNewStep"
              @keydown.esc.prevent.stop="cancelNewStep"
            />
            <button
              type="button"
              class="switcher-inline-btn"
              :disabled="busy"
              @click="saveNewStep"
            >
              {{ t('common.add') }}
            </button>
            <button
              type="button"
              class="switcher-inline-btn is-ghost"
              @click="cancelNewStep"
            >
              {{ t('common.cancel') }}
            </button>
          </div>
          <div
            v-if="selectedTask.id === currentTaskId"
            class="switcher-detail-row"
          >
            <span class="switcher-detail-key">{{
              t('widget.switcher.status')
            }}</span>
            <span>{{ t('focus.page.running') }}</span>
          </div>
          <button
            type="button"
            class="switcher-primary"
            :disabled="
              isBreak || inlineEditing || selectedTask.id === currentTaskId
            "
            @click="choose(selectedTask)"
          >
            <template v-if="selectedTask.id === currentTaskId">{{
              t('widget.switcher.currentTask')
            }}</template>
            <template v-else-if="activeTimer">{{
              t('widget.menu.switchTask')
            }}</template>
            <template v-else>{{
              t('widget.focus.startButton', { minutes: focusMinutes })
            }}</template>
          </button>
        </aside>

        <aside
          v-else-if="mode === 'notes' && selectedNoteCard"
          class="switcher-detail"
        >
          <div class="switcher-detail-label">
            {{ t('widget.switcher.selectedNote') }}
          </div>
          <div
            class="switcher-note-preview"
            :style="{
              backgroundColor: noteColorSpec(selectedNoteCard.note.color).bg,
              color: noteColorSpec(selectedNoteCard.note.color).ink,
            }"
          >
            <img
              v-if="selectedNoteCard.preview.thumb"
              class="switcher-note-thumb"
              :src="selectedNoteCard.preview.thumb"
              alt=""
              loading="lazy"
            />
            <span v-else class="switcher-note-copy">{{
              noteLabel(selectedNoteCard)
            }}</span>
          </div>
          <div class="switcher-detail-row">
            <span class="switcher-detail-key">{{ t('note.groups') }}</span>
            <span>{{ selectedNoteCard.groupName }}</span>
          </div>
          <div class="switcher-detail-row">
            <span class="switcher-detail-key">{{
              t('widget.switcher.updated')
            }}</span>
            <span>{{ formatNoteTime(selectedNoteCard.note.updated_at) }}</span>
          </div>
          <button
            type="button"
            class="switcher-primary"
            :disabled="busy"
            @click="openSelectedNote(false)"
          >
            {{ t('widget.switcher.openNoteWidget') }}
          </button>
          <button
            type="button"
            class="switcher-secondary"
            :disabled="busy"
            @click="openSelectedNote(true)"
          >
            {{ t('widget.switcher.openNoteMain') }}
          </button>
        </aside>
      </div>

      <footer class="switcher-foot">
        <span v-if="mode === 'tasks'" class="switcher-hint">
          {{ hintLine }}<br />
          {{ t('widget.switcher.hintEdit') }}
        </span>
        <span v-else class="switcher-hint">{{ noteHintLine }}</span>
        <span v-if="mode === 'tasks' && error" class="switcher-error">{{
          error
        }}</span>
        <span
          v-else-if="mode === 'notes' && noteError"
          class="switcher-error"
          >{{ noteError }}</span
        >
        <span v-else-if="notice" class="switcher-notice">{{ notice }}</span>
        <span
          v-else-if="mode === 'tasks' && !activeTimer"
          class="switcher-note"
        >
          {{ t('widget.switcher.startNote', { minutes: focusMinutes }) }}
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
  padding: clamp(var(--ld-space-24), 5vh, var(--ld-space-64))
    clamp(var(--ld-space-24), 5vw, var(--ld-space-72));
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
  gap: var(--ld-space-16);
  padding: var(--ld-space-16) var(--ld-space-20) var(--ld-space-14);
  border-bottom: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-heading {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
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

.switcher-head-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--ld-space-10);
}

.switcher-modes {
  display: flex;
  gap: 2px;
  padding: 2px;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.switcher-mode {
  min-height: 26px;
  padding: 0 var(--ld-space-10);
  background: transparent;
  border: 0;
  border-radius: calc(var(--ld-radius) / 2);
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.switcher-mode:hover {
  color: var(--ld-ink);
}

.switcher-mode.is-active {
  background-color: var(--ld-accent);
  color: var(--ld-on-accent);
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
  gap: var(--ld-space-8);
  margin: var(--ld-space-12) var(--ld-space-20) 0;
  padding: 0 var(--ld-space-10);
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

.switcher-inline {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  margin: var(--ld-space-10) var(--ld-space-20) 0;
  padding: 6px var(--ld-space-8);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
}

.switcher-inline-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 var(--ld-space-8);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
  outline: none;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
  caret-color: var(--ld-accent);
  user-select: text;
}

.switcher-inline-input:focus {
  border-color: var(--ld-accent);
}

.switcher-inline-btn {
  flex: none;
  min-height: 30px;
  padding: 0 var(--ld-space-12);
  background-color: var(--ld-accent);
  border: var(--ld-stroke-w) solid var(--ld-accent);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--ld-on-accent);
  cursor: pointer;
}

.switcher-inline-btn.is-ghost {
  background-color: transparent;
  border-color: var(--ld-line);
  font-weight: 400;
  color: var(--ld-text-soft);
}

.switcher-inline-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.switcher-tag-chip {
  flex: none;
  max-width: 120px;
  overflow: hidden;
  padding: 1px var(--ld-space-8);
  background-color: var(--ld-hover);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: 999px;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-body {
  display: flex;
  flex: 1;
  min-height: 0;
  margin-top: var(--ld-space-12);
  border-top: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-categories {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 2px;
  width: 190px;
  padding: var(--ld-space-10);
  overflow-y: auto;
  border-right: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-category {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  min-height: 34px;
  padding: 0 var(--ld-space-8);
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

.switcher-category-divider {
  flex: none;
  height: 1px;
  margin: 6px var(--ld-space-8);
  background-color: var(--ld-line);
}

.switcher-category .tag-dot {
  margin-right: 2px;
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
  padding: var(--ld-space-10);
  overflow-y: auto;
}

.switcher-task {
  display: flex;
  align-items: center;
  gap: var(--ld-space-12);
  width: 100%;
  min-height: 52px;
  padding: var(--ld-space-8) var(--ld-space-12);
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
  gap: var(--ld-space-10);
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

.switcher-note-item {
  display: flex;
  align-items: flex-start;
  gap: var(--ld-space-10);
  width: 100%;
  min-height: 58px;
  padding: var(--ld-space-8) var(--ld-space-12);
  background: transparent;
  border: var(--ld-stroke-w) solid transparent;
  border-radius: var(--ld-radius);
  font: inherit;
  text-align: left;
  color: var(--ld-ink);
  cursor: pointer;
}

.switcher-note-item:hover,
.switcher-note-item.is-selected {
  background-color: var(--ld-hover);
  border-color: var(--ld-line);
}

.switcher-note-item.is-selected {
  box-shadow: inset 0 0 0 1px var(--ld-accent);
}

.switcher-note-dot {
  flex: none;
  width: 10px;
  height: 10px;
  margin-top: 6px;
  border: 1px solid rgba(0, 0, 0, 0.16);
  border-radius: 50%;
}

.switcher-note-title {
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 600;
  line-height: 1.45;
  color: var(--ld-ink);
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.switcher-note-meta {
  display: block;
  overflow: hidden;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-note-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 96px;
  max-height: 220px;
  padding: var(--ld-space-12);
  overflow: hidden;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: var(--ld-radius);
}

.switcher-note-thumb {
  max-width: 100%;
  max-height: 196px;
  object-fit: contain;
}

.switcher-note-copy {
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.6;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 8;
}

.switcher-secondary {
  min-height: 36px;
  padding: 0 var(--ld-space-14);
  background-color: transparent;
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.switcher-secondary:hover {
  color: var(--ld-ink);
  border-color: var(--ld-ink);
}

.switcher-secondary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.switcher-empty {
  margin: var(--ld-space-24) var(--ld-space-12);
  font-size: var(--ld-fs-caption);
  color: var(--ld-muted);
}

.switcher-detail {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--ld-space-12);
  width: 300px;
  padding: var(--ld-space-18);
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

.switcher-detail-edit {
  flex-wrap: wrap;
  margin: 0;
  padding: 0;
  background: transparent;
  border: 0;
}

.switcher-detail-edit .switcher-inline-input {
  flex-basis: 100%;
}

.switcher-detail-row {
  display: flex;
  gap: var(--ld-space-10);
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

.switcher-steps-head {
  align-items: center;
}

.switcher-steps-head > span:nth-child(2) {
  flex: 1;
}

.switcher-step-add,
.switcher-step-edit {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: transparent;
  border: var(--ld-stroke-w) solid transparent;
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.switcher-step-add:hover,
.switcher-step-edit:hover {
  background-color: var(--ld-hover);
  border-color: var(--ld-line);
}

.switcher-steps {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: -4px;
}

.switcher-step {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
}

.switcher-step-check {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: 2px;
  cursor: pointer;
}

.switcher-step-check.is-done {
  background-color: var(--ld-accent);
  border-color: var(--ld-accent);
}

.switcher-step-title {
  flex: 1;
  min-width: 0;
  font-size: var(--ld-fs-caption);
  line-height: 1.5;
  color: var(--ld-text-soft);
  word-break: break-word;
}

.switcher-step.is-done .switcher-step-title {
  color: var(--ld-muted);
  text-decoration: line-through;
}

.switcher-step-input {
  flex: 1;
  height: 24px;
  font-size: var(--ld-fs-caption);
}

.switcher-steps-empty {
  margin: -2px 0 0 var(--ld-space-56);
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.switcher-new-step {
  margin: 4px 0 0;
}

.switcher-primary {
  min-height: 38px;
  margin-top: auto;
  padding: 0 var(--ld-space-14);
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
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--ld-space-8) var(--ld-space-16);
  padding: var(--ld-space-10) var(--ld-space-20);
  border-top: var(--ld-stroke-w) solid var(--ld-line);
}

.switcher-hint,
.switcher-note {
  font-size: var(--ld-fs-micro);
  line-height: 1.6;
  color: var(--ld-muted);
}

.switcher-notice {
  font-size: var(--ld-fs-micro);
  color: var(--ld-accent-dark);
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
    padding: var(--ld-space-12);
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
