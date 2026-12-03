<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PromptDialog from '@/components/PromptDialog.vue';
import LdToast from '@/components/LdToast.vue';
import DeckTreePane from '@/components/skill/DeckTreePane.vue';
import CardListPane from '@/components/skill/CardListPane.vue';
import CardDetailPanel from '@/components/skill/CardDetailPanel.vue';
import CardEditorPanel from '@/components/skill/CardEditorPanel.vue';
import StudyPoolPanel from '@/components/skill/StudyPoolPanel.vue';
import BuiltinDeckDialog from '@/components/skill/BuiltinDeckDialog.vue';
import SkillContextMenu from '@/components/skill/SkillContextMenu.vue';
import { useSkillStore } from '@/stores/skill';
import type { CardWithState, DeckSummary } from '@/data/services/skillService';
import type { DeckGroupRow } from '@/data/rows';
import { filterCards, type CardFilterKey } from '@/utils/cardFilter';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import { deleteCard, setCardStudyPool } from '@/data/commands/skillCommands';
import { confirmModal } from '@/platform/confirm';
import { useToast } from '@/composables/useToast';

type CardEditorTarget = { mode: 'create' | 'edit'; cardId?: string };

type DialogState =
  | null
  | { kind: 'newDeck' }
  | { kind: 'renameDeck'; deckId: string; value: string }
  | { kind: 'newGroup' }
  | { kind: 'renameGroup'; groupId: string; value: string }
  | { kind: 'newChapter' }
  | { kind: 'renameChapter'; chapterId: string; value: string };

type MenuState =
  | null
  | { kind: 'deck'; deckId: string; x: number; y: number }
  | { kind: 'group'; groupId: string; x: number; y: number };

const DIALOG_TITLES: Record<Exclude<DialogState, null>['kind'], string> = {
  newDeck: '新建技能系',
  renameDeck: '重命名技能系',
  newGroup: '新建分组',
  renameGroup: '重命名分组',
  newChapter: '新建章节',
  renameChapter: '重命名章节',
};

const skill = useSkillStore();
const router = useRouter();
const { toast, showToast } = useToast();

const { decks, groups, deck, deckLevel, deckXP, chapters, cards, error } =
  storeToRefs(skill);

const selectedDeckId = ref('');
const selectedCardId = ref('');
const query = ref('');
const filter = ref<CardFilterKey>('all');
const chapterFilter = ref('all');

const poolOpen = ref(false);
const editor = ref<CardEditorTarget | null>(null);
const showBuiltin = ref(false);
const dialog = ref<DialogState>(null);
const menu = ref<MenuState>(null);

const filteredCards = computed(() =>
  filterCards(cards.value, {
    query: query.value,
    filter: filter.value,
    now: Date.now(),
  }).filter((item) => {
    if (chapterFilter.value === 'all') return true;
    return (item.card.chapter_id ?? '') === chapterFilter.value;
  }),
);

const selectedCard = computed<CardWithState | null>(
  () =>
    cards.value.find((item) => item.card.id === selectedCardId.value) ?? null,
);

const chapterName = computed(() => {
  const item = selectedCard.value;
  if (!item?.card.chapter_id) return '';
  return chapters.value.find((c) => c.id === item.card.chapter_id)?.name ?? '';
});

const totalCards = computed(() =>
  decks.value.reduce((sum, item) => sum + item.cardCount, 0),
);
const totalDue = computed(() =>
  decks.value.reduce((sum, item) => sum + item.dueCount, 0),
);

const editorCard = computed(() =>
  editor.value?.mode === 'edit' ? selectedCard.value : null,
);
const editorOrder = computed(() => {
  if (editor.value?.mode !== 'edit') return cards.value.length + 1;
  const index = cards.value.findIndex(
    (item) => item.card.id === editor.value?.cardId,
  );
  return index >= 0 ? index + 1 : 1;
});
const editorTotal = computed(() =>
  editor.value?.mode === 'edit'
    ? Math.max(1, cards.value.length)
    : cards.value.length + 1,
);
const editorKey = computed(() =>
  editor.value
    ? `${editor.value.mode}:${editor.value.cardId ?? 'new'}`
    : 'closed',
);

const dialogTitle = computed(() =>
  dialog.value ? DIALOG_TITLES[dialog.value.kind] : '',
);
const dialogValue = computed(() =>
  dialog.value && 'value' in dialog.value ? dialog.value.value : '',
);

const menuDeckSummary = computed<DeckSummary | null>(() => {
  const current = menu.value;
  if (!current || current.kind !== 'deck') return null;
  return decks.value.find((item) => item.deck.id === current.deckId) ?? null;
});

const menuGroup = computed<DeckGroupRow | null>(() => {
  const current = menu.value;
  if (!current || current.kind !== 'group') return null;
  return groups.value.find((item) => item.id === current.groupId) ?? null;
});

/** 菜单指向的条目已被删除时不再渲染，避免弹出空菜单。 */
const contextMenu = computed(() => {
  const current = menu.value;
  if (!current) return null;
  if (current.kind === 'deck' && !menuDeckSummary.value) return null;
  if (current.kind === 'group' && !menuGroup.value) return null;
  return { kind: current.kind, x: current.x, y: current.y };
});

async function selectDeck(deckId: string): Promise<void> {
  selectedDeckId.value = deckId;
  selectedCardId.value = '';
  editor.value = null;
  poolOpen.value = false;
  chapterFilter.value = 'all';
  filter.value = 'all';
  query.value = '';
  await skill.loadDeck(deckId);
  selectedCardId.value = cards.value[0]?.card.id ?? '';
}

function selectCard(item: CardWithState): void {
  selectedCardId.value = item.card.id;
  editor.value = null;
  poolOpen.value = false;
}

function openPool(): void {
  poolOpen.value = true;
  editor.value = null;
}

function closePool(): void {
  poolOpen.value = false;
}

function startCreateCard(): void {
  if (!deck.value) return;
  poolOpen.value = false;
  editor.value = { mode: 'create' };
}

function startEditCard(): void {
  const item = selectedCard.value;
  if (!item) return;
  poolOpen.value = false;
  editor.value = { mode: 'edit', cardId: item.card.id };
}

async function onCardSaved(): Promise<void> {
  editor.value = null;
  // 新建卡片时 store.addCard 已刷新列表，这里只需保证当前技能系详情是最新的。
  await skill.loadDeck(selectedDeckId.value);
}

async function removeCard(): Promise<void> {
  const item = selectedCard.value;
  if (!item) return;
  const ok = await confirmModal({
    title: '删除卡片',
    content: '卡片会从技能系中删除，历史复习记录保留。',
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  const db = await getDatabase();
  await deleteCard(db, makeCommandContext(), item.card.id);
  await skill.loadDeck(selectedDeckId.value);
  await skill.loadDecks();
  selectedCardId.value = cards.value[0]?.card.id ?? '';
}

async function togglePool(): Promise<void> {
  const item = selectedCard.value;
  if (!item) return;
  const db = await getDatabase();
  const wasInPool = item.state.in_study_pool === 1;
  await setCardStudyPool(db, makeCommandContext(), item.card.id, !wasInPool);
  await skill.loadDeck(selectedDeckId.value);
  showToast(wasInPool ? '已移出学习' : '已加入学习');
}

async function toggleFavorite(): Promise<void> {
  const item = selectedCard.value;
  if (!item) return;
  await skill.toggleFavorite(item.card.id);
}

function openDeckMenu(deckId: string, event: MouseEvent): void {
  event.stopPropagation();
  menu.value = { kind: 'deck', deckId, x: event.clientX, y: event.clientY };
}

function openGroupMenu(groupId: string, event: MouseEvent): void {
  event.stopPropagation();
  menu.value = { kind: 'group', groupId, x: event.clientX, y: event.clientY };
}

function openRenameDeck(): void {
  const item = menuDeckSummary.value;
  if (!item) return;
  dialog.value = {
    kind: 'renameDeck',
    deckId: item.deck.id,
    value: item.deck.name,
  };
  menu.value = null;
}

async function deleteDeck(): Promise<void> {
  const item = menuDeckSummary.value;
  if (!item) return;
  menu.value = null;
  const ok = await confirmModal({
    title: '删除技能系',
    content: `「${item.deck.name}」及其中 ${item.cardCount} 张卡片会一起删除。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  await skill.removeDeckById(item.deck.id);
  if (selectedDeckId.value === item.deck.id) {
    selectedDeckId.value = decks.value[0]?.deck.id ?? '';
    if (selectedDeckId.value) await skill.loadDeck(selectedDeckId.value);
  }
}

async function moveDeckTo(groupId: string | null): Promise<void> {
  const summary = menuDeckSummary.value;
  if (!summary) return;
  menu.value = null;
  await skill.moveDeckIntoGroup(summary.deck.id, groupId);
}

function openRenameGroup(): void {
  const group = menuGroup.value;
  if (!group) return;
  dialog.value = { kind: 'renameGroup', groupId: group.id, value: group.name };
  menu.value = null;
}

async function deleteGroup(): Promise<void> {
  const group = menuGroup.value;
  if (!group) return;
  menu.value = null;
  const ok = await confirmModal({
    title: '删除分组',
    content: `「${group.name}」里的技能系会回到未分组，不会被删除。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  await skill.removeGroup(group.id);
}

async function onDialogConfirm(value: string): Promise<void> {
  if (!value) return;
  const current = dialog.value;
  dialog.value = null;
  if (!current) return;
  if (current.kind === 'newDeck') {
    const id = await skill.createEmptyDeck(value);
    if (id) await selectDeck(id);
  } else if (current.kind === 'renameDeck') {
    await skill.renameDeckById(current.deckId, value);
  } else if (current.kind === 'newGroup') {
    await skill.addGroup(value);
  } else if (current.kind === 'renameGroup') {
    await skill.renameGroup(current.groupId, value);
  } else if (current.kind === 'newChapter') {
    await skill.addChapter(value);
  } else if (current.kind === 'renameChapter') {
    await skill.renameChapter(current.chapterId, value);
  }
}

function openNewChapter(): void {
  dialog.value = { kind: 'newChapter' };
}

function openChapterRename(): void {
  const item = chapters.value.find((c) => c.id === chapterFilter.value);
  if (!item) return;
  dialog.value = {
    kind: 'renameChapter',
    chapterId: item.id,
    value: item.name,
  };
}

async function removeCurrentChapter(): Promise<void> {
  const item = chapters.value.find((c) => c.id === chapterFilter.value);
  if (!item) return;
  const ok = await confirmModal({
    title: '删除章节',
    content: `「${item.name}」下的卡片会回到未分章。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  await skill.removeChapter(item.id);
  chapterFilter.value = 'all';
}

async function onBuiltinPick(deckId: string): Promise<void> {
  showBuiltin.value = false;
  await selectDeck(deckId);
}

function startReview(): void {
  if (!deck.value) return;
  void router.push({
    path: '/review',
    query: { deckId: deck.value.id, name: deck.value.name },
  });
}

function onGlobalClick(event: MouseEvent): void {
  if (!menu.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.ctx-menu')) return;
  if (target?.closest('.deck-menu-btn')) return;
  menu.value = null;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && menu.value) menu.value = null;
}

onMounted(async () => {
  window.addEventListener('click', onGlobalClick);
  window.addEventListener('keydown', onKeydown);
  await skill.loadDecks();
  const first = decks.value[0]?.deck.id ?? '';
  if (first) await selectDeck(first);
});

onUnmounted(() => {
  window.removeEventListener('click', onGlobalClick);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="skill-page">
    <header class="page-header">
      <div class="page-header-main">
        <div class="page-eyebrow">SKILL TREE</div>
        <h1 class="page-title">技能书</h1>
        <div class="page-sub">
          {{ decks.length }} 个技能系 · {{ totalCards }} 张卡 ·
          {{ totalDue }} 张到期
        </div>
      </div>
      <div class="page-header-actions">
        <PixelButton variant="ghost" @click="showBuiltin = true">
          内置题库
        </PixelButton>
        <PixelButton @click="dialog = { kind: 'newDeck' }">
          <PixelIcon
            name="plus"
            :size="16"
            tone="on-accent"
            aria-hidden="true"
          />
          新建技能系
        </PixelButton>
      </div>
    </header>

    <div class="skill-layout">
      <DeckTreePane
        :decks="decks"
        :groups="groups"
        :selected-deck-id="selectedDeckId"
        @select="selectDeck"
        @deck-menu="openDeckMenu"
        @group-menu="openGroupMenu"
        @new-group="dialog = { kind: 'newGroup' }"
      />

      <CardListPane
        v-model:query="query"
        v-model:filter="filter"
        v-model:chapter-filter="chapterFilter"
        :deck="deck"
        :deck-level="deckLevel"
        :deck-xp="deckXP"
        :card-count="cards.length"
        :items="filteredCards"
        :chapters="chapters"
        :selected-card-id="selectedCardId"
        @select="selectCard"
        @create="startCreateCard"
        @open-pool="openPool"
        @start-review="startReview"
        @add-chapter="openNewChapter"
        @rename-chapter="openChapterRename"
        @remove-chapter="removeCurrentChapter"
      />

      <section class="detail-pane page-scroll">
        <StudyPoolPanel v-if="poolOpen" :cards="cards" @close="closePool" />

        <CardEditorPanel
          v-else-if="editor"
          :key="editorKey"
          :mode="editor.mode"
          :card="editorCard"
          :chapters="chapters"
          :default-chapter-id="chapterFilter === 'all' ? '' : chapterFilter"
          :order="editorOrder"
          :total="editorTotal"
          @close="editor = null"
          @saved="onCardSaved"
        />

        <CardDetailPanel
          v-else-if="selectedCard"
          :item="selectedCard"
          :chapter-name="chapterName"
          @favorite="toggleFavorite"
          @toggle-pool="togglePool"
          @edit="startEditCard"
          @remove="removeCard"
        />

        <div v-else class="empty">
          <div class="empty-title">从中间选择一张卡片</div>
          <div>或者点击「卡片」新建。</div>
        </div>
      </section>
    </div>

    <BuiltinDeckDialog
      :visible="showBuiltin"
      @close="showBuiltin = false"
      @pick="onBuiltinPick"
    />

    <PromptDialog
      :visible="dialog !== null"
      :title="dialogTitle"
      :text-value="dialogValue"
      placeholder="名称"
      confirm-text="保存"
      @close="dialog = null"
      @confirm-text="onDialogConfirm"
    />

    <SkillContextMenu
      :menu="contextMenu"
      :groups="groups"
      @rename-deck="openRenameDeck"
      @delete-deck="deleteDeck"
      @move-deck="moveDeckTo"
      @rename-group="openRenameGroup"
      @delete-group="deleteGroup"
    />

    <LdToast v-if="toast" :text="toast.text" />
    <div v-if="error" class="global-error" role="alert">{{ error }}</div>
  </div>
</template>

<style scoped>
.skill-page {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.skill-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.detail-pane {
  flex: 1;
  min-width: 0;
}

.global-error {
  position: fixed;
  bottom: 16px;
  left: 50%;
  z-index: 200;
  padding: 8px 14px;
  font-size: var(--ld-fs-caption);
  color: var(--ld-on-danger);
  background-color: var(--ld-danger);
  transform: translateX(-50%);
}
</style>
