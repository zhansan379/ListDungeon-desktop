<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import NoteCanvas from '@/components/note/NoteCanvas.vue';
import NoteCardMenu from '@/components/note/NoteCardMenu.vue';
import PromptDialog from '@/components/PromptDialog.vue';
import { useNoteStore } from '@/stores/note';
import { useFeatureFlags } from '@/platform/features';
import { confirmModal } from '@/platform/confirm';
import { listenNotesChanged } from '@/platform/noteSync';
import { openNoteWidget } from '@/platform/noteWidget';
import { noteColorSpec } from '@/domain/note';
import { notePreviewInfo, type NotePreviewInfo } from '@/utils/noteHtml';
import type { NoteRow } from '@/data/rows';
import { useDialogFocus } from '@/composables/useDialogFocus';
import { useI18n } from '@/i18n';

const route = useRoute();
const router = useRouter();
const store = useNoteStore();
const { notesEnabled } = useFeatureFlags();
const { t, locale } = useI18n();

defineOptions({ name: 'NotePage' });

/** 未分组在看板里的虚拟分区 key。 */
const UNGROUPED_KEY = '__ungrouped__';
/** 拖拽起手距离，小于它仍然算点击。 */
const DRAG_SLOP = 6;
/** 拖动结束后短时间内吞掉 click/dblclick，避免拖完顺手打开编辑器。 */
const DRAG_CLICK_GUARD = 320;

interface NoteCardView {
  note: NoteRow;
  preview: NotePreviewInfo;
}

interface NoteLane {
  key: string;
  /** null = 未分组 */
  id: string | null;
  name: string;
  cards: NoteCardView[];
}

interface DragState {
  noteId: string;
  fromKey: string;
  pointerId: number;
  startX: number;
  startY: number;
  element: HTMLElement;
  ghost: HTMLElement | null;
  active: boolean;
}

const cardMenu = ref<{
  noteId: string;
  groupId: string | null;
  x: number;
  y: number;
} | null>(null);
const groupMenu = ref<{
  id: string;
  name: string;
  x: number;
  y: number;
} | null>(null);
const groupDialog = ref<'create' | string | null>(null);
const groupDraft = ref('');
const dropTarget = ref<string | null>(null);
const editorOpen = ref(false);
const boardEl = ref<HTMLElement | null>(null);
const editorEl = ref<HTMLElement | null>(null);

let unsubscribeNotes: (() => void) | null = null;
let drag: DragState | null = null;
let lastDragEnd = 0;
let pointerX = 0;
let pointerY = 0;
let scrollFrame = 0;

useDialogFocus(editorOpen, editorEl, () => {
  editorOpen.value = false;
});

const lanes = computed<NoteLane[]>(() => {
  const groupIds = new Set(store.groups.map((group) => group.id));
  const buckets = new Map<string | null, NoteCardView[]>();
  for (const note of store.notes) {
    const groupId =
      note.group_id && groupIds.has(note.group_id) ? note.group_id : null;
    let bucket = buckets.get(groupId);
    if (!bucket) {
      bucket = [];
      buckets.set(groupId, bucket);
    }
    bucket.push({ note, preview: notePreviewInfo(note.content, 160) });
  }

  const result: NoteLane[] = store.groups.map((group) => ({
    key: group.id,
    id: group.id,
    name: group.name,
    cards: buckets.get(group.id) ?? [],
  }));
  result.push({
    key: UNGROUPED_KEY,
    id: null,
    name: store.groups.length === 0 ? t('note.all') : t('common.ungrouped'),
    cards: buckets.get(null) ?? [],
  });
  return result;
});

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

function cardStyle(note: NoteRow): Record<string, string> {
  const spec = noteColorSpec(note.color);
  return { backgroundColor: spec.bg, color: spec.ink };
}

function cardLabel(card: NoteCardView): string {
  if (card.preview.text) return card.preview.text;
  return card.preview.images > 0 ? t('note.imagePreview') : t('note.empty');
}

function openMenu(
  noteId: string,
  groupId: string | null,
  event: MouseEvent,
): void {
  event.preventDefault();
  cardMenu.value = { noteId, groupId, x: event.clientX, y: event.clientY };
}

function openGroupMenuAt(id: string, name: string, x: number, y: number): void {
  groupMenu.value = {
    id,
    name,
    x: Math.min(x, Math.max(8, window.innerWidth - 170)),
    y: Math.min(y, Math.max(8, window.innerHeight - 110)),
  };
}

function openGroupMenu(id: string, name: string, event: MouseEvent): void {
  event.preventDefault();
  openGroupMenuAt(id, name, event.clientX, event.clientY);
}

function openGroupMenuFromButton(
  id: string,
  name: string,
  event: MouseEvent,
): void {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  openGroupMenuAt(id, name, rect.left, rect.bottom + 4);
}

function openLaneMenu(lane: NoteLane, event: MouseEvent): void {
  if (!lane.id) return;
  openGroupMenu(lane.id, lane.name, event);
}

async function newNote(groupId: string | null): Promise<void> {
  cardMenu.value = null;
  const note = await store.createNote(groupId);
  if (!note) return;
  store.selectNote(note.id);
  editorOpen.value = true;
}

function onCanvasContent(noteId: string, html: string): void {
  store.setContent(noteId, html);
}

function onCanvasColor(color: string): void {
  if (!store.activeNote) return;
  void store.setColor(store.activeNote.id, store.normalizeColor(color));
}

async function removeNoteById(id: string): Promise<boolean> {
  const ok = await confirmModal({
    title: t('note.deleteTitle'),
    content: t('note.deleteBody'),
    confirmText: t('common.delete'),
    danger: true,
  });
  cardMenu.value = null;
  if (!ok) return false;
  await store.flushNote(id);
  await store.removeNote(id);
  return true;
}

async function removeNote(id: string): Promise<void> {
  await removeNoteById(id);
}

async function onCanvasRemove(): Promise<void> {
  const note = store.activeNote;
  if (!note) return;
  const removed = await removeNoteById(note.id);
  if (removed) editorOpen.value = false;
}

function onCanvasFlush(): void {
  void store.flush();
}

async function moveNote(noteId: string, groupId: string | null): Promise<void> {
  cardMenu.value = null;
  await store.moveNoteGroup(noteId, groupId);
}

function openCreateGroup(): void {
  groupDraft.value = '';
  groupDialog.value = 'create';
  groupMenu.value = null;
}

function openRenameGroup(id: string, name: string): void {
  groupDraft.value = name;
  groupDialog.value = id;
  groupMenu.value = null;
}

async function confirmGroup(value: string): Promise<void> {
  if (groupDialog.value === 'create') {
    await store.createGroup(value);
  } else if (groupDialog.value) {
    await store.renameGroup(groupDialog.value, value);
  }
  groupDialog.value = null;
}

async function removeGroup(id: string, name: string): Promise<void> {
  groupMenu.value = null;
  const ok = await confirmModal({
    title: t('note.groupDeleteTitle', { name }),
    content: t('note.groupDeleteBody'),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  await store.removeGroup(id);
}

async function openDesktopNote(): Promise<void> {
  await openNoteWidget({
    kind: 'open',
    noteId: store.activeNoteId ?? undefined,
  });
}

function onCardPointerDown(
  note: NoteRow,
  laneKey: string,
  event: PointerEvent,
): void {
  if (event.button !== 0 || !event.isPrimary || editorOpen.value) return;
  drag = {
    noteId: note.id,
    fromKey: laneKey,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    element: event.currentTarget as HTMLElement,
    ghost: null,
    active: false,
  };
  pointerX = event.clientX;
  pointerY = event.clientY;
  try {
    drag.element.setPointerCapture(event.pointerId);
  } catch {
    // 合成事件没有指针捕获也能靠 window 监听完成拖拽。
  }
}

function beginDrag(state: DragState): void {
  const rect = state.element.getBoundingClientRect();
  const ghost = state.element.cloneNode(true) as HTMLElement;
  ghost.classList.add('note-card-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.tabIndex = -1;
  ghost.style.left = `${rect.left}px`;
  ghost.style.top = `${rect.top}px`;
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  state.ghost = ghost;
  state.element.classList.add('is-drag-source');
  document.body.classList.add('is-note-dragging');
  startBoardAutoScroll();
}

function moveGhost(state: DragState, x: number, y: number): void {
  if (!state.ghost) return;
  state.ghost.style.transform = `translate3d(${x - state.startX}px, ${
    y - state.startY
  }px, 0)`;
}

function laneKeyAt(x: number, y: number): string | null {
  const hit = document.elementFromPoint(x, y);
  const lane =
    hit instanceof Element ? hit.closest<HTMLElement>('[data-lane-key]') : null;
  return lane?.dataset.laneKey ?? null;
}

function startBoardAutoScroll(): void {
  stopBoardAutoScroll();
  const step = (): void => {
    const state = drag;
    if (!state?.active) return;
    scrollFrame = requestAnimationFrame(step);
    const board = boardEl.value;
    if (!board) return;
    const rect = board.getBoundingClientRect();
    if (pointerX < rect.left - 24 || pointerX > rect.right + 24) return;
    if (pointerY > rect.top && pointerY < rect.top + 48) {
      board.scrollTop -= 12;
    } else if (pointerY < rect.bottom && pointerY > rect.bottom - 48) {
      board.scrollTop += 12;
    }
  };
  scrollFrame = requestAnimationFrame(step);
}

function stopBoardAutoScroll(): void {
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
}

function cleanupDrag(state: DragState): void {
  state.ghost?.remove();
  state.ghost = null;
  state.element.classList.remove('is-drag-source');
  document.body.classList.remove('is-note-dragging');
  dropTarget.value = null;
  stopBoardAutoScroll();
  try {
    if (state.element.hasPointerCapture(state.pointerId)) {
      state.element.releasePointerCapture(state.pointerId);
    }
  } catch {
    // 指针已被浏览器释放时忽略。
  }
}

function onWindowPointerMove(event: PointerEvent): void {
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  pointerX = event.clientX;
  pointerY = event.clientY;

  if (!state.active) {
    const distance = Math.hypot(
      event.clientX - state.startX,
      event.clientY - state.startY,
    );
    if (distance < DRAG_SLOP) return;
    state.active = true;
    beginDrag(state);
  }

  event.preventDefault();
  moveGhost(state, event.clientX, event.clientY);
  const target = laneKeyAt(event.clientX, event.clientY);
  dropTarget.value = target && target !== state.fromKey ? target : null;
}

function onWindowPointerUp(event: PointerEvent): void {
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  drag = null;
  const active = state.active;
  const target = dropTarget.value;
  cleanupDrag(state);
  if (!active) return;
  lastDragEnd = Date.now();
  if (!target) return;
  void store
    .moveNoteGroup(state.noteId, target === UNGROUPED_KEY ? null : target)
    .then(async () => {
      await nextTick();
      // 被移动的便签按更新时间排到车道最前，顺便把横向滚动拉回可见位置。
      boardEl.value
        ?.querySelector<HTMLElement>(
          `[data-lane-key="${target}"] .note-lane-cards`,
        )
        ?.scrollTo({ left: 0 });
    });
}

function onWindowPointerCancel(event: PointerEvent): void {
  const state = drag;
  if (!state || event.pointerId !== state.pointerId) return;
  drag = null;
  cleanupDrag(state);
}

function onCardClick(note: NoteRow): void {
  if (Date.now() - lastDragEnd < DRAG_CLICK_GUARD) return;
  store.selectNote(note.id);
}

function onCardDoubleClick(note: NoteRow): void {
  if (Date.now() - lastDragEnd < DRAG_CLICK_GUARD) return;
  store.selectNote(note.id);
  editorOpen.value = true;
}

function onCardEnter(note: NoteRow): void {
  store.selectNote(note.id);
  editorOpen.value = true;
}

function closeEditor(): void {
  editorOpen.value = false;
}

function onGlobalPointer(event: MouseEvent): void {
  if (groupMenu.value) {
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.note-group-menu')) groupMenu.value = null;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') groupMenu.value = null;
}

onMounted(async () => {
  if (!notesEnabled.value) {
    void router.replace('/quests');
    return;
  }
  window.addEventListener('click', onGlobalPointer);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointermove', onWindowPointerMove);
  window.addEventListener('pointerup', onWindowPointerUp);
  window.addEventListener('pointercancel', onWindowPointerCancel);
  await store.load();
  // 看板一次展示全部分组，旧的单组筛选不再参与页面逻辑，归一到「全部」。
  store.setGroupFilter('all');
  unsubscribeNotes = await listenNotesChanged((source) => {
    if (source === 'main') return;
    void store.refresh();
  });
  if (route.query.new === '1') {
    await newNote(null);
    void router.replace({ path: '/notes' });
    return;
  }
  selectRouteNote();
});

function selectRouteNote(): void {
  const noteId = route.query.note;
  if (typeof noteId !== 'string' || !noteId) return;
  if (!store.notes.some((note) => note.id === noteId)) return;
  store.selectNote(noteId);
  editorOpen.value = true;
  // 清掉查询参数，下一次从切换器打开同一便签时仍能触发选择。
  void router.replace({ path: '/notes' });
}

watch(
  () => route.query.note,
  () => {
    selectRouteNote();
  },
);

onUnmounted(() => {
  drag = null;
  stopBoardAutoScroll();
  void store.flush();
  unsubscribeNotes?.();
  window.removeEventListener('click', onGlobalPointer);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointermove', onWindowPointerMove);
  window.removeEventListener('pointerup', onWindowPointerUp);
  window.removeEventListener('pointercancel', onWindowPointerCancel);
});
</script>

<template>
  <div class="notes-page">
    <div class="notes-toolbar">
      <PixelButton variant="ghost" size="sm" @click="openCreateGroup">
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
        {{ t('note.groupNew') }}
      </PixelButton>
      <PixelButton size="sm" @click="newNote(null)">
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
        {{ t('note.new') }}
      </PixelButton>
      <button
        type="button"
        class="notes-icon-btn"
        :aria-label="t('note.desktop')"
        :title="t('note.desktop')"
        @click="openDesktopNote"
      >
        <PixelIcon name="float" :size="16" aria-hidden="true" />
      </button>
    </div>

    <div
      ref="boardEl"
      class="notes-board page-scroll"
      @click.self="store.selectNote(null)"
    >
      <p v-if="store.error" class="note-error" role="alert">
        {{ store.error }}
      </p>
      <div class="notes-grid">
        <section
          v-for="lane in lanes"
          :key="lane.key"
          class="note-lane"
          :class="{ 'is-drop-target': dropTarget === lane.key }"
          :data-lane-key="lane.key"
        >
          <header class="note-lane-head">
            <h2
              class="note-lane-title"
              :title="lane.name"
              @contextmenu.prevent="openLaneMenu(lane, $event)"
            >
              {{ lane.name }}
            </h2>
            <span class="note-lane-rule" aria-hidden="true" />
            <div class="note-lane-tools">
              <button
                v-if="lane.cards.length > 0"
                type="button"
                class="note-lane-tool"
                :aria-label="t('note.laneAdd', { name: lane.name })"
                :title="t('note.laneAdd', { name: lane.name })"
                @click="newNote(lane.id)"
              >
                <PixelIcon name="plus" :size="14" aria-hidden="true" />
              </button>
              <button
                v-if="lane.id"
                type="button"
                class="note-lane-tool"
                :aria-label="t('note.laneMenu')"
                :title="t('note.laneMenu')"
                @click.stop="
                  openGroupMenuFromButton(lane.id, lane.name, $event)
                "
              >
                <PixelIcon name="more" :size="14" aria-hidden="true" />
              </button>
            </div>
          </header>

          <div class="note-lane-cards">
            <button
              v-for="card in lane.cards"
              :key="card.note.id"
              type="button"
              class="note-card"
              :class="{ 'is-active': card.note.id === store.activeNoteId }"
              :style="cardStyle(card.note)"
              :aria-label="cardLabel(card)"
              :title="cardLabel(card)"
              draggable="false"
              @pointerdown="onCardPointerDown(card.note, lane.key, $event)"
              @click="onCardClick(card.note)"
              @dblclick="onCardDoubleClick(card.note)"
              @keydown.enter.prevent="onCardEnter(card.note)"
              @contextmenu.prevent="
                openMenu(card.note.id, card.note.group_id, $event)
              "
            >
              <span v-if="card.preview.text" class="note-card-text">
                {{ card.preview.text }}
              </span>
              <img
                v-else-if="card.preview.thumb"
                class="note-card-thumb"
                :src="card.preview.thumb"
                :alt="t('note.imagePreview')"
                draggable="false"
                decoding="async"
              />
              <span v-else-if="card.preview.images" class="note-card-image">
                <PixelIcon name="image" :size="16" aria-hidden="true" />
                {{ t('note.imagePreview') }}
              </span>
              <span v-else class="note-card-text is-empty">
                {{ t('note.empty') }}
              </span>
              <span class="note-card-time">{{
                formatTime(card.note.updated_at)
              }}</span>
            </button>

            <button
              v-if="lane.cards.length === 0"
              type="button"
              class="note-lane-add"
              :aria-label="t('note.laneAdd', { name: lane.name })"
              :title="t('note.laneAdd', { name: lane.name })"
              @click="newNote(lane.id)"
            >
              <PixelIcon name="plus" :size="20" aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    </div>

    <div
      v-if="editorOpen && store.activeNote"
      ref="editorEl"
      class="note-editor-layer"
      role="dialog"
      aria-modal="true"
      :aria-label="t('note.editorLabel')"
      @click.self="closeEditor"
    >
      <div class="note-editor-dialog">
        <NoteCanvas
          :note="store.activeNote"
          closable
          @content="onCanvasContent"
          @flush="onCanvasFlush"
          @color="onCanvasColor"
          @remove="onCanvasRemove"
          @close="closeEditor"
        />
      </div>
    </div>

    <NoteCardMenu
      :menu="cardMenu"
      :groups="store.groups"
      @close="cardMenu = null"
      @move="moveNote"
      @remove="removeNote"
    />

    <Teleport to="body">
      <div
        v-if="groupMenu"
        class="ctx-menu note-group-menu"
        :style="{ left: `${groupMenu.x}px`, top: `${groupMenu.y}px` }"
        @mouseleave="groupMenu = null"
        @contextmenu.prevent
      >
        <button
          type="button"
          class="ctx-item"
          @click="openRenameGroup(groupMenu.id, groupMenu.name)"
        >
          {{ t('note.groupRename') }}
        </button>
        <div class="ctx-divider" />
        <button
          type="button"
          class="ctx-item is-danger"
          @click="removeGroup(groupMenu.id, groupMenu.name)"
        >
          {{ t('note.groupDelete') }}
        </button>
      </div>
    </Teleport>

    <PromptDialog
      :visible="groupDialog !== null"
      :title="
        groupDialog === 'create' ? t('note.groupNew') : t('note.groupRename')
      "
      :text-value="groupDraft"
      :placeholder="t('note.groupNamePlaceholder')"
      :confirm-text="t('common.save')"
      @close="groupDialog = null"
      @confirm-text="confirmGroup"
    />
  </div>
</template>

<style scoped>
.notes-page {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  height: 100%;
}

.notes-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: var(--ld-space-8);
  padding: var(--ld-space-12) var(--ld-space-28) 0;
}

.notes-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: var(--ld-text-soft);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.notes-icon-btn:hover {
  color: var(--ld-ink);
  background-color: var(--ld-surface);
  border-color: var(--ld-line);
}

.notes-board {
  padding: var(--ld-space-10) var(--ld-space-28) var(--ld-space-40);
}

.note-error {
  margin: 0 0 var(--ld-space-12);
  font-size: var(--ld-fs-caption);
  color: var(--ld-danger-text);
}

.notes-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(480px, 1fr));
  gap: var(--ld-space-32) var(--ld-space-28);
  align-items: start;
}

.note-lane {
  min-width: 0;
  padding: var(--ld-space-6) var(--ld-space-6) var(--ld-space-10);
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  transition:
    background-color var(--ld-dur-feedback) var(--ld-ease-feedback),
    border-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-lane.is-drop-target {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.note-lane-head {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  min-height: var(--ld-space-24);
  padding: 0 var(--ld-space-2);
}

.note-lane-title {
  flex: none;
  max-width: 60%;
  margin: 0;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  font-weight: 700;
  line-height: 1.4;
  color: var(--ld-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-lane-rule {
  position: relative;
  flex: 1;
  height: 1px;
  background-color: var(--ld-line);
}

.note-lane-rule::after {
  position: absolute;
  top: 50%;
  right: 0;
  width: 0;
  height: 0;
  content: '';
  border-top: 3px solid transparent;
  border-bottom: 3px solid transparent;
  border-left: 5px solid var(--ld-line);
  transform: translateY(-50%);
}

.note-lane-tools {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--ld-space-2);
  opacity: 0;
  transition: opacity var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-lane:hover .note-lane-tools,
.note-lane:focus-within .note-lane-tools,
.note-lane.is-drop-target .note-lane-tools {
  opacity: 1;
}

.note-lane-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  color: var(--ld-text-soft);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.note-lane-tool:hover {
  color: var(--ld-ink);
  background-color: var(--ld-hover);
}

.note-lane-cards {
  display: flex;
  align-items: stretch;
  gap: var(--ld-space-10);
  min-height: 168px;
  margin-top: var(--ld-space-10);
  padding: var(--ld-space-2) var(--ld-space-2) var(--ld-space-8);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-color: var(--ld-line) transparent;
  scrollbar-width: thin;
}

.note-lane-cards::-webkit-scrollbar {
  height: 6px;
}

.note-lane-cards::-webkit-scrollbar-thumb {
  background-color: var(--ld-line);
  border-radius: 3px;
}

.note-lane-cards::-webkit-scrollbar-track {
  background: transparent;
}

.note-card {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  width: 152px;
  height: 152px;
  padding: var(--ld-space-12);
  margin: 0;
  overflow: hidden;
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  text-align: left;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: var(--ld-radius);
  box-shadow: 0 2px 6px var(--ld-shadow);
  cursor: grab;
  user-select: none;
  transition:
    transform var(--ld-dur-feedback) var(--ld-ease-feedback),
    box-shadow var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 14px var(--ld-shadow);
}

.note-card.is-active {
  box-shadow:
    inset 0 0 0 2px var(--ld-ink),
    0 2px 6px var(--ld-shadow);
}

.note-card:focus-visible {
  outline: 2px solid var(--ld-ink);
  outline-offset: -2px;
}

.note-card.is-drag-source {
  opacity: 0.3;
}

.note-card-text {
  display: -webkit-box;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  line-height: 1.55;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
}

.note-card-text.is-empty {
  opacity: 0.55;
}

.note-card-thumb {
  flex: 1;
  width: 100%;
  min-height: 0;
  object-fit: cover;
  background-color: rgba(255, 253, 247, 0.36);
  border-radius: 2px;
}

.note-card-image {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 6px;
  opacity: 0.72;
}

.note-card-image :deep(.pxi) {
  background-color: currentColor;
}

.note-card-time {
  flex: none;
  margin-top: var(--ld-space-6);
  font-size: var(--ld-fs-micro);
  line-height: 1.4;
  text-align: right;
  opacity: 0.55;
  font-variant-numeric: tabular-nums;
}

.note-lane-add {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 152px;
  height: 152px;
  padding: 0;
  color: var(--ld-text-soft);
  background: transparent;
  border: 1px dashed var(--ld-line);
  border-radius: var(--ld-radius);
  cursor: pointer;
}

.note-lane-add:hover {
  color: var(--ld-accent-deep);
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
}

.note-lane-add:focus-visible {
  outline-offset: -3px;
}

.note-card-ghost {
  position: fixed;
  z-index: 520;
  margin: 0;
  pointer-events: none;
  cursor: grabbing;
  box-shadow: var(--ld-drag-shadow);
  will-change: transform;
}

:global(body.is-note-dragging),
:global(body.is-note-dragging *) {
  cursor: grabbing !important;
}

.note-editor-layer {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--ld-space-40) var(--ld-space-24);
  background-color: var(--ld-mask);
  animation: note-layer-in 160ms var(--ld-ease-arrive) both;
}

.note-editor-dialog {
  position: relative;
  width: min(860px, 100%);
  height: min(680px, 100%);
  animation: note-dialog-in 180ms var(--ld-ease-arrive) both;
}

.note-group-menu {
  position: fixed;
  z-index: 460;
  min-width: 150px;
}

@keyframes note-layer-in {
  from {
    opacity: 0;
  }
}

@keyframes note-dialog-in {
  from {
    opacity: 0;
    transform: translateY(-8px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .note-editor-layer,
  .note-editor-dialog {
    animation: none;
  }

  .note-card {
    transition: none;
  }
}
</style>
