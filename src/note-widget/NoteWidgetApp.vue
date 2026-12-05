<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import NoteCanvas from '@/components/note/NoteCanvas.vue';
import NoteTitleBar from './NoteTitleBar.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import { useNoteStore, type NoteGroupFilter } from '@/stores/note';
import { confirmModal } from '@/platform/confirm';
import { listenNotesChanged, setNoteSyncSource } from '@/platform/noteSync';
import {
  clearNoteWidgetNew,
  currentNoteWidgetLabel,
  isNoteWidgetNew,
  readNoteWidgetInitialNote,
  writeNoteWidgetInitialNote,
} from '@/platform/noteWidget';
import { noteColorSpec } from '@/domain/note';
import { notePreview } from '@/utils/noteHtml';
import { storage } from '@/platform/storage';
import { isTauriRuntime } from '@/platform/env';
import { useI18n } from '@/i18n';
import { useFeatureFlags } from '@/platform/features';

const store = useNoteStore();
const { notesEnabled } = useFeatureFlags();
const { t, locale } = useI18n();

const THEME_KEY = 'listdungeon.theme';
const theme = ref(storage.get(THEME_KEY) === 'adaptly' ? 'adaptly' : 'paper');
const themeClass = computed(() =>
  theme.value === 'adaptly' ? 'theme-adaptly' : 'theme-paper',
);

watch(
  themeClass,
  (value) => {
    document.body.className = value;
  },
  { immediate: true },
);

const listOpen = ref(false);
const listFilter = ref<NoteGroupFilter>('all');
const initialized = ref(false);
const canvasRef = ref<InstanceType<typeof NoteCanvas> | null>(null);

let unsubscribeNotes: (() => void) | null = null;
let unlistenClose: (() => void) | null = null;
let windowLabel = '';

const listNotes = computed(() => {
  const sorted = [...store.notes].sort(
    (a, b) =>
      b.updated_at - a.updated_at ||
      b.created_at - a.created_at ||
      b.id.localeCompare(a.id),
  );
  if (listFilter.value === 'all') return sorted;
  return sorted.filter((note) => note.group_id === listFilter.value);
});

const listCountAll = computed(() => store.notes.length);
const listCountUngrouped = computed(() => store.groupCounts.get(null) ?? 0);

function groupCount(id: string): number {
  return store.groupCounts.get(id) ?? 0;
}

function formatTime(value: number): string {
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

async function newNote(groupId?: string | null): Promise<void> {
  const target =
    groupId !== undefined
      ? groupId
      : listFilter.value === 'all'
        ? null
        : listFilter.value;
  const note = await store.createNote(target);
  if (note) {
    listOpen.value = false;
    void focusCanvas();
  }
}

function openNote(id: string): void {
  store.selectNote(id);
  listOpen.value = false;
  void focusCanvas();
}

async function focusCanvas(): Promise<void> {
  await nextTick();
  canvasRef.value?.focusEditorAtEnd();
}

function onCanvasContent(noteId: string, html: string): void {
  store.setContent(noteId, html);
}

function onCanvasColor(color: string): void {
  if (!store.activeNote) return;
  void store.setColor(store.activeNote.id, store.normalizeColor(color));
}

async function onCanvasRemove(): Promise<void> {
  const note = store.activeNote;
  if (!note) return;
  const ok = await confirmModal({
    title: t('note.deleteTitle'),
    content: t('note.deleteBody'),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  await store.flushNote(note.id);
  await store.removeNote(note.id);
  if (!store.activeNote) listOpen.value = true;
}

function onThemeStorage(event: StorageEvent): void {
  if (event.key !== THEME_KEY) return;
  theme.value = event.newValue === 'adaptly' ? 'adaptly' : 'paper';
}

watch(
  () => store.activeNoteId,
  (id) => {
    if (!windowLabel) return;
    writeNoteWidgetInitialNote(windowLabel, id);
  },
);

async function closeNoteWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().close();
  } catch {
    // 窗口销毁流程由 onCloseRequested 负责，这里失败时忽略。
  }
}

async function revealWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await nextTick();
    // 让 WebView 完成一次布局；隐藏窗口里 rAF 可能被节流，用定时器更稳。
    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    await win.show();
    await win.setFocus();
  } catch {
    // 兜底由 Rust 侧 2 秒后的定时器负责显示
  }
}

onMounted(async () => {
  setNoteSyncSource('widget');
  document.title = t('note.title');
  window.addEventListener('storage', onThemeStorage);

  if (isTauriRuntime()) {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      // 无边框便签窗不要系统阴影/白色描边；对已经打开的旧窗口也立即生效。
      await win.setShadow(false).catch(() => {});
      // 关闭前先把未落库的正文刷进去；destroy 不会再次触发 CloseRequested。
      unlistenClose = await win.onCloseRequested(async (event) => {
        event.preventDefault();
        window.dispatchEvent(new Event('listdungeon-note-flush'));
        await store.flush().catch(() => {});
        await win.destroy().catch(() => {});
      });
    } catch {
      // 窗口未就绪时忽略
    }
  }

  windowLabel = await currentNoteWidgetLabel();
  const preferred = readNoteWidgetInitialNote(windowLabel);
  const startNew = isNoteWidgetNew(windowLabel);
  clearNoteWidgetNew(windowLabel);

  await store.load(startNew ? null : preferred);
  if (startNew) {
    await newNote(null);
  } else if (!store.activeNote && store.notes.length > 0) {
    store.selectNote(store.notes[0]?.id ?? null);
  }
  if (store.notes.length === 0) {
    await newNote(null);
  }
  listOpen.value = !store.activeNote;
  initialized.value = true;

  unsubscribeNotes = await listenNotesChanged((source) => {
    if (source === 'widget') return;
    void store.refresh();
  });

  await revealWindow();
  await focusCanvas();
  if (isTauriRuntime()) {
    // WebView2 偶尔在窗口 setFocus 之后才把键盘焦点交回页面，补一次。
    setTimeout(() => {
      const active = document.activeElement;
      if (!active || active === document.body) void focusCanvas();
    }, 80);
  }
});

onUnmounted(() => {
  void store.flush();
  unsubscribeNotes?.();
  unlistenClose?.();
  window.removeEventListener('storage', onThemeStorage);
});
</script>

<template>
  <div class="note-widget" :class="themeClass" :data-locale="locale">
    <NoteTitleBar
      :note-color="
        store.activeNote?.color ?? (initialized ? undefined : 'yellow')
      "
    />
    <div class="note-widget-body">
      <div v-if="!initialized" class="note-widget-loading" />
      <template v-else-if="notesEnabled">
        <NoteCanvas
          v-if="!listOpen && store.activeNote"
          ref="canvasRef"
          :note="store.activeNote"
          @content="onCanvasContent"
          @flush="store.flush()"
          @color="onCanvasColor"
          @remove="onCanvasRemove"
          @open-list="listOpen = true"
          @close="closeNoteWindow"
        />

        <div v-else class="note-widget-list">
          <div class="note-widget-head">
            <div class="note-widget-groups">
              <button
                type="button"
                class="note-widget-chip"
                :class="{ 'is-active': listFilter === 'all' }"
                @click="listFilter = 'all'"
              >
                {{ t('note.all') }}
                <span class="note-widget-count">{{ listCountAll }}</span>
              </button>
              <button
                v-if="listCountUngrouped > 0 || listFilter === null"
                type="button"
                class="note-widget-chip"
                :class="{ 'is-active': listFilter === null }"
                @click="listFilter = null"
              >
                {{ t('common.ungrouped') }}
                <span class="note-widget-count">{{ listCountUngrouped }}</span>
              </button>
              <button
                v-for="group in store.groups"
                :key="group.id"
                type="button"
                class="note-widget-chip"
                :class="{ 'is-active': listFilter === group.id }"
                @click="listFilter = group.id"
              >
                {{ group.name }}
                <span class="note-widget-count">{{
                  groupCount(group.id)
                }}</span>
              </button>
            </div>
            <button
              v-if="store.activeNote"
              type="button"
              class="note-widget-close"
              :aria-label="t('common.back')"
              :title="t('common.back')"
              @click="listOpen = false"
            >
              <PixelIcon name="close" :size="14" aria-hidden="true" />
            </button>
          </div>

          <div class="note-widget-notes page-scroll">
            <p v-if="listNotes.length === 0" class="note-widget-empty">
              {{ t('note.emptyList') }}
            </p>
            <button
              v-for="note in listNotes"
              :key="note.id"
              type="button"
              class="note-widget-card"
              :class="{ 'is-active': note.id === store.activeNoteId }"
              :style="{
                backgroundColor: noteColorSpec(note.color).bg,
                color: noteColorSpec(note.color).ink,
              }"
              @click="openNote(note.id)"
            >
              <span class="note-widget-card-text">
                {{ notePreview(note.content, 160) || t('note.empty') }}
              </span>
              <span class="note-widget-card-time">
                {{ formatTime(note.updated_at) }}
              </span>
            </button>
          </div>

          <button type="button" class="note-widget-new" @click="newNote()">
            <PixelIcon name="plus" :size="14" aria-hidden="true" />
            {{ t('note.new') }}
          </button>
        </div>
      </template>

      <p v-else class="note-widget-disabled">{{ t('note.disabled') }}</p>
    </div>

    <ConfirmDialog />
  </div>
</template>

<style scoped>
.note-widget {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100vh;
  min-height: 0;
  background-color: var(--ld-bg);
}

/* 无系统装饰后补一圈细边，既保留窗口范围又不抢便签颜色。 */
.note-widget::after {
  content: '';
  position: fixed;
  inset: 0;
  z-index: 60;
  pointer-events: none;
  border: 1px solid rgba(0, 0, 0, 0.16);
}

.note-widget-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.note-widget-loading {
  flex: 1;
  min-height: 0;
  background-color: #fdf2b8;
}

/* 桌面便签窗：便签纸铺满客户区，去掉页面里的浮卡阴影和外边距。 */
.note-widget :deep(.note-sheet) {
  border-radius: 0;
  box-shadow: none;
}

.note-widget :deep(.note-toolbar) {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

.note-widget-list {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  margin: var(--ld-space-10);
  background-color: var(--ld-panel);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
}

.note-widget-head {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: var(--ld-space-8);
  border-bottom: 1px solid var(--ld-line);
}

.note-widget-groups {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.note-widget-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 3px var(--ld-space-8);
  background: transparent;
  border: 1px solid var(--ld-line);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.note-widget-chip.is-active {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.note-widget-count {
  font-variant-numeric: tabular-nums;
  opacity: 0.7;
}

.note-widget-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 22px;
  height: 22px;
  background: transparent;
  border: none;
  color: var(--ld-text-soft);
  cursor: pointer;
}

.note-widget-close :deep(.pxi) {
  background-color: currentColor;
}

.note-widget-notes {
  flex: 1;
  min-height: 0;
  padding: var(--ld-space-8);
}

.note-widget-empty {
  margin: var(--ld-space-16) 6px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}

.note-widget-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: var(--ld-space-8) var(--ld-space-12);
  margin-bottom: 7px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 0;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.note-widget-card.is-active {
  border-color: transparent;
  box-shadow: inset 0 0 0 2px var(--ld-accent);
}

.note-widget-card-text {
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
}

.note-widget-card-time {
  font-size: var(--ld-fs-micro);
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}

.note-widget-new {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: var(--ld-space-8);
  padding: var(--ld-space-8);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  color: var(--ld-ink);
  cursor: pointer;
}

.note-widget-new :deep(.pxi) {
  background-color: currentColor;
}

.note-widget-new:hover {
  background-color: var(--ld-hover);
}

.note-widget-disabled {
  margin: auto;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}
</style>
