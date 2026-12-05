<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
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
import { notePreviewInfo } from '@/utils/noteHtml';
import { useI18n } from '@/i18n';

const route = useRoute();
const router = useRouter();
const store = useNoteStore();
const { notesEnabled } = useFeatureFlags();
const { t, locale } = useI18n();

defineOptions({ name: 'NotePage' });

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

let unsubscribeNotes: (() => void) | null = null;

const allCount = computed(() => store.notes.length);
const ungroupedCount = computed(() => store.groupCounts.get(null) ?? 0);
const noteCards = computed(() =>
  store.filteredNotes.map((note) => ({
    note,
    preview: notePreviewInfo(note.content, 120),
  })),
);

function countOf(groupId: string): number {
  return store.groupCounts.get(groupId) ?? 0;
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

function openMenu(
  noteId: string,
  groupId: string | null,
  event: MouseEvent,
): void {
  event.preventDefault();
  cardMenu.value = { noteId, groupId, x: event.clientX, y: event.clientY };
}

function openGroupMenu(id: string, name: string, event: MouseEvent): void {
  event.preventDefault();
  groupMenu.value = {
    id,
    name,
    x: Math.min(event.clientX, Math.max(8, window.innerWidth - 170)),
    y: Math.min(event.clientY, Math.max(8, window.innerHeight - 110)),
  };
}

async function newNote(): Promise<void> {
  await store.createNote();
  cardMenu.value = null;
}

function onCanvasContent(noteId: string, html: string): void {
  store.setContent(noteId, html);
}

function onCanvasColor(color: string): void {
  if (!store.activeNote) return;
  void store.setColor(store.activeNote.id, store.normalizeColor(color));
}

function onCanvasRemove(): void {
  if (!store.activeNote) return;
  void removeNote(store.activeNote.id);
}

function onCanvasFlush(): void {
  void store.flush();
}

async function removeNote(id: string): Promise<void> {
  const ok = await confirmModal({
    title: t('note.deleteTitle'),
    content: t('note.deleteBody'),
    confirmText: t('common.delete'),
    danger: true,
  });
  cardMenu.value = null;
  if (!ok) return;
  await store.flushNote(id);
  await store.removeNote(id);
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
  await store.load();
  unsubscribeNotes = await listenNotesChanged((source) => {
    if (source === 'main') return;
    void store.refresh();
  });
  if (route.query.new === '1') {
    await store.createNote();
    void router.replace({ path: '/notes' });
  }
});

onUnmounted(() => {
  void store.flush();
  unsubscribeNotes?.();
  window.removeEventListener('click', onGlobalPointer);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="notes-page">
    <aside class="note-groups">
      <div class="note-rail-head">
        <span class="note-rail-title">{{ t('note.groups') }}</span>
        <button
          type="button"
          class="note-rail-btn"
          :aria-label="t('note.groupNew')"
          :title="t('note.groupNew')"
          @click="openCreateGroup"
        >
          <PixelIcon name="plus" :size="14" aria-hidden="true" />
        </button>
      </div>

      <div class="note-group-list">
        <button
          type="button"
          class="note-group"
          :class="{ 'is-active': store.groupFilter === 'all' }"
          @click="store.setGroupFilter('all')"
        >
          <span class="note-group-name">{{ t('note.all') }}</span>
          <span class="note-group-count">{{ allCount }}</span>
        </button>
        <button
          v-if="ungroupedCount > 0 || store.groupFilter === null"
          type="button"
          class="note-group"
          :class="{ 'is-active': store.groupFilter === null }"
          @click="store.setGroupFilter(null)"
        >
          <span class="note-group-name">{{ t('common.ungrouped') }}</span>
          <span class="note-group-count">{{ ungroupedCount }}</span>
        </button>
        <button
          v-for="group in store.groups"
          :key="group.id"
          type="button"
          class="note-group"
          :class="{ 'is-active': store.groupFilter === group.id }"
          @click="store.setGroupFilter(group.id)"
          @contextmenu.prevent="openGroupMenu(group.id, group.name, $event)"
        >
          <span class="note-group-name">{{ group.name }}</span>
          <span class="note-group-count">{{ countOf(group.id) }}</span>
        </button>
      </div>

      <button
        type="button"
        class="note-rail-foot"
        :title="t('note.desktop')"
        @click="openDesktopNote"
      >
        <PixelIcon name="float" :size="16" aria-hidden="true" />
        <span>{{ t('note.desktop') }}</span>
      </button>
    </aside>

    <section class="note-list-col">
      <PixelButton
        variant="ghost"
        size="sm"
        block
        class="note-new-btn"
        @click="newNote"
      >
        <PixelIcon name="plus" :size="14" aria-hidden="true" />
        {{ t('note.new') }}
      </PixelButton>

      <div class="note-list page-scroll">
        <p v-if="store.error" class="note-error">{{ store.error }}</p>
        <p v-else-if="store.filteredNotes.length === 0" class="note-empty">
          {{ t('note.emptyList') }}
        </p>
        <button
          v-for="card in noteCards"
          :key="card.note.id"
          type="button"
          class="note-card"
          :class="{ 'is-active': card.note.id === store.activeNoteId }"
          :style="{
            backgroundColor: noteColorSpec(card.note.color).bg,
            color: noteColorSpec(card.note.color).ink,
          }"
          @click="store.selectNote(card.note.id)"
          @contextmenu.prevent="
            openMenu(card.note.id, card.note.group_id, $event)
          "
        >
          <span v-if="card.preview.thumb" class="note-card-thumb-wrap">
            <img
              class="note-card-thumb"
              :src="card.preview.thumb"
              :alt="t('note.imagePreview')"
              loading="lazy"
              decoding="async"
            />
            <span v-if="card.preview.images > 1" class="note-card-image-count">
              {{ card.preview.images }}
            </span>
          </span>
          <span v-else-if="card.preview.text" class="note-card-text">
            {{ card.preview.text }}
          </span>
          <span
            v-else-if="card.preview.images"
            class="note-card-image-placeholder"
          >
            <PixelIcon name="image" :size="14" aria-hidden="true" />
            {{ t('note.imagePreview') }}
          </span>
          <span v-else class="note-card-text">{{ t('note.empty') }}</span>
          <span class="note-card-time">{{
            formatTime(card.note.updated_at)
          }}</span>
        </button>
      </div>
    </section>

    <main class="note-stage">
      <NoteCanvas
        v-if="store.activeNote"
        :note="store.activeNote"
        @content="onCanvasContent"
        @flush="onCanvasFlush"
        @color="onCanvasColor"
        @remove="onCanvasRemove"
      />
      <div v-else class="note-stage-empty">
        <PixelButton @click="newNote">{{ t('note.new') }}</PixelButton>
      </div>
    </main>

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
  flex: 1;
  min-height: 0;
  height: 100%;
}

.note-groups {
  display: flex;
  flex-direction: column;
  flex: none;
  width: 184px;
  min-height: 0;
  border-right: var(--ld-stroke-w) solid var(--ld-stroke);
}

.note-rail-head {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  padding: var(--ld-space-12) var(--ld-space-12) var(--ld-space-8);
}

.note-rail-title {
  flex: 1;
  font-size: var(--ld-fs-caption);
  font-weight: 700;
  color: var(--ld-text-soft);
}

.note-rail-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  color: var(--ld-text-soft);
  cursor: pointer;
}

.note-rail-btn :deep(.pxi) {
  background-color: currentColor;
}

.note-rail-btn:hover {
  border-color: var(--ld-line);
  color: var(--ld-ink);
}

.note-group-list {
  flex: 1;
  min-height: 0;
  padding: 0 var(--ld-space-8);
  overflow-y: auto;
}

.note-group {
  display: flex;
  align-items: center;
  gap: var(--ld-space-8);
  width: 100%;
  padding: 7px var(--ld-space-8);
  margin-bottom: 2px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--ld-radius);
  font: inherit;
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
  text-align: left;
  cursor: pointer;
}

.note-group:hover {
  background-color: var(--ld-hover);
}

.note-group.is-active {
  background-color: var(--ld-accent-soft);
  border-color: var(--ld-accent);
  color: var(--ld-ink);
}

.note-group-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-group-count {
  flex: none;
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  font-variant-numeric: tabular-nums;
}

.note-rail-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--ld-space-10) var(--ld-space-14);
  background: transparent;
  border: none;
  border-top: 1px solid var(--ld-line);
  font: inherit;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
  text-align: left;
  cursor: pointer;
}

.note-rail-foot :deep(.pxi) {
  background-color: currentColor;
}

.note-rail-foot:hover {
  color: var(--ld-ink);
}

.note-list-col {
  display: flex;
  flex-direction: column;
  flex: none;
  width: 248px;
  min-height: 0;
  padding: var(--ld-space-12) var(--ld-space-12) 0;
  border-right: var(--ld-stroke-w) solid var(--ld-stroke);
}

.note-new-btn {
  margin-bottom: var(--ld-space-10);
}

.note-list {
  flex: 1;
  min-height: 0;
  padding-bottom: var(--ld-space-12);
}

.note-empty {
  margin: var(--ld-space-18) 6px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-text-soft);
}

.note-error {
  margin: var(--ld-space-8) 6px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-danger-text);
}

.note-card {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-8);
  width: 100%;
  padding: var(--ld-space-10) var(--ld-space-12);
  margin-bottom: var(--ld-space-8);
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: var(--ld-radius);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: filter var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.note-card:hover {
  filter: brightness(0.985);
}

.note-card.is-active {
  border-color: transparent;
  box-shadow: inset 0 0 0 2px var(--ld-accent);
}

.note-card-text {
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
}

.note-card-thumb-wrap {
  position: relative;
  display: block;
}

.note-card-thumb {
  display: block;
  width: 100%;
  max-height: 104px;
  object-fit: contain;
  background-color: rgba(255, 253, 247, 0.36);
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 3px;
}

.note-card-image-count {
  position: absolute;
  right: 4px;
  bottom: 4px;
  min-width: 18px;
  padding: 0 4px;
  font-size: var(--ld-fs-micro);
  line-height: 1.6;
  text-align: center;
  color: var(--ld-ink);
  background-color: rgba(255, 253, 247, 0.92);
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 3px;
}

.note-card-image-placeholder {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--ld-fs-body-sm);
  line-height: 1.5;
  opacity: 0.8;
}

.note-card-image-placeholder :deep(.pxi) {
  background-color: currentColor;
}

.note-card-time {
  font-size: var(--ld-fs-micro);
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}

.note-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: var(--ld-space-16);
}

.note-stage-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
}

.note-group-menu {
  position: fixed;
  z-index: 460;
  min-width: 150px;
}
</style>
