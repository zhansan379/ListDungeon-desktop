<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { storeToRefs } from 'pinia';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PromptDialog from '@/components/PromptDialog.vue';
import LdToast from '@/components/LdToast.vue';
import DeckTreePane from '@/components/deck/DeckTreePane.vue';
import CardListPane from '@/components/deck/CardListPane.vue';
import CardDetailPanel from '@/components/deck/CardDetailPanel.vue';
import CardEditorPanel from '@/components/deck/CardEditorPanel.vue';
import DeckContextMenu from '@/components/deck/DeckContextMenu.vue';
import FavoritesPane from '@/components/deck/FavoritesPane.vue';
import BuiltinDecksPane from '@/components/deck/BuiltinDecksPane.vue';
import DetailResizer from '@/components/DetailResizer.vue';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { useDeckStore } from '@/stores/deck';
import { useFavoriteStore } from '@/stores/favorite';
import type { CardWithState, DeckSummary } from '@/data/services/deckService';
import type { FavoriteCard } from '@/data/services/favoriteService';
import type { DeckGroupRow, DeckRow } from '@/data/rows';
import { filterCards } from '@/utils/cardFilter';
import {
  plainFlashcardText,
  splitAnswerLineText,
} from '@/utils/flashcardMarkdown';
import { copyText } from '@/platform/clipboard';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import { deleteCard, setCardStudyPool } from '@/data/commands';
import { confirmModal } from '@/platform/confirm';
import { storage } from '@/platform/storage';
import { useToast } from '@/composables/useToast';

type CardEditorTarget = { mode: 'create' | 'edit'; cardId?: string };
type CardViewMode = 'list' | 'mindmap' | 'town';

const CARD_VIEW_KEY = 'listdungeon.deckCardView';
const DETAIL_WIDTH_KEY = 'listdungeon.deckDetailWidth';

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
  | { kind: 'group'; groupId: string; x: number; y: number }
  | { kind: 'chapter'; chapterId: string; x: number; y: number }
  | { kind: 'card'; item: CardWithState; x: number; y: number };

const deckStore = useDeckStore();
const favorite = useFavoriteStore();
const route = useRoute();
const { toast, showToast } = useToast();
const { t } = useI18n();
const { labels, isAdventure } = useUiMode();

const { decks, groups, deck, chapters, cards, error } = storeToRefs(deckStore);

const selectedDeckId = ref('');
const selectedCardId = ref('');
const query = ref('');
/** 右侧面板：卡组卡片列表 / 收藏 / 内置题库。 */
const pane = ref<'deck' | 'favorites' | 'builtin'>('deck');
const storedView = storage.get(CARD_VIEW_KEY);
const viewMode = ref<CardViewMode>(
  storedView === 'mindmap' || storedView === 'preview'
    ? 'mindmap'
    : storedView === 'town' && isAdventure.value
      ? 'town'
      : 'list',
);

const editor = ref<CardEditorTarget | null>(null);
const dialog = ref<DialogState>(null);
const menu = ref<MenuState>(null);
const activeChapterId = ref('');
const chapterJump = ref<{ chapterId: string; nonce: number } | null>(null);
let chapterJumpNonce = 0;

function setViewMode(value: CardViewMode): void {
  viewMode.value = value;
  storage.set(CARD_VIEW_KEY, value);
}

// 关掉冒险模式后城镇视图不存在，回到列表，避免停在看不见的视图里。
watch(isAdventure, (value) => {
  if (!value && viewMode.value === 'town') setViewMode('list');
});

// 没有卡组时城镇也没有内容，退回列表（列表会显示空状态）。
watch(
  () => decks.value.length,
  (length) => {
    if (length === 0 && viewMode.value === 'town') setViewMode('list');
  },
);

// 详情默认收起，点卡片 / 新建 / 编辑时才展开。
const detailOpen = ref(false);
const layoutRef = ref<HTMLElement | null>(null);

/** 首次打开时保持原来的「详情占剩余宽度」观感；用户拖动后以偏好为准。 */
function defaultDetailWidth(): number {
  if (typeof window === 'undefined') return 440;
  const narrow = window.innerWidth <= 1180;
  const sidebar =
    storage.get('listdungeon.sidebarCollapsed') === '1'
      ? 56
      : narrow
        ? 196
        : 216;
  const subnav = narrow ? 176 : 208;
  const card = narrow ? 292 : 340;
  return Math.max(320, window.innerWidth - sidebar - subnav - card - 9);
}

function layoutContainer(): HTMLElement | null {
  return layoutRef.value;
}

const detailWidth = ref(defaultDetailWidth());
const filteredCards = computed(() =>
  filterCards(cards.value, {
    query: query.value,
    now: Date.now(),
  }),
);

const selectedCard = computed<CardWithState | null>(
  () =>
    cards.value.find((item) => item.card.id === selectedCardId.value) ?? null,
);

/** 收藏面板里选中的卡片，右侧详情直接展示，不再跳回卡组。 */
const favoriteCardId = ref('');
const favoriteCard = computed<FavoriteCard | null>(
  () =>
    favorite.items.find((entry) => entry.card.id === favoriteCardId.value) ??
    null,
);
const favoriteChapterName = computed(
  () => favoriteCard.value?.chapterName || t('deck.ungroupedChapter'),
);

/** 取消收藏或删除后卡片已不在列表里，详情跟着收起。 */
watch(
  () => favorite.items,
  (items) => {
    if (!favoriteCardId.value) return;
    if (!items.some((entry) => entry.card.id === favoriteCardId.value)) {
      favoriteCardId.value = '';
    }
  },
);

const selectedChapterName = computed(() => {
  const chapterId = selectedCard.value?.card.chapter_id;
  if (!chapterId) return t('deck.ungroupedChapter');
  return (
    chapters.value.find((chapter) => chapter.id === chapterId)?.name ??
    t('deck.ungroupedChapter')
  );
});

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

const dialogTitle = computed(() => {
  const current = dialog.value;
  if (!current) return '';
  if (current.kind === 'newDeck') return labels.value.newDeck;
  if (current.kind === 'renameDeck') return labels.value.renameDeck;
  if (current.kind === 'newGroup') return t('deck.index.newGroupTitle');
  if (current.kind === 'newChapter') {
    return t('deck.manage.create', { entity: t('deck.chapters.entity') });
  }
  if (current.kind === 'renameGroup') {
    return t('deck.manage.renameTitle', { entity: t('deck.groups.entity') });
  }
  return t('deck.chapters.renameTitle');
});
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

const menuChapter = computed<DeckRow | null>(() => {
  const current = menu.value;
  if (!current || current.kind !== 'chapter') return null;
  return chapters.value.find((item) => item.id === current.chapterId) ?? null;
});

const menuCard = computed<CardWithState | null>(() =>
  menu.value?.kind === 'card' ? menu.value.item : null,
);

/** 菜单指向的条目已被删除时不再渲染，避免弹出空菜单。 */
const contextMenu = computed(() => {
  const current = menu.value;
  if (!current) return null;
  if (current.kind === 'deck' && !menuDeckSummary.value) return null;
  if (current.kind === 'group' && !menuGroup.value) return null;
  if (current.kind === 'chapter' && !menuChapter.value) return null;
  if (current.kind === 'card' && !menuCard.value) return null;
  return { kind: current.kind, x: current.x, y: current.y };
});

async function selectDeck(
  deckId: string,
  options: { keepView?: boolean } = {},
): Promise<void> {
  if (!options.keepView && viewMode.value === 'town') setViewMode('list');
  pane.value = 'deck';
  selectedDeckId.value = deckId;
  selectedCardId.value = '';
  activeChapterId.value = '';
  chapterJump.value = null;
  editor.value = null;
  query.value = '';
  await deckStore.loadDeck(deckId);
}

/** 左侧章节属于卡组视图，点击时从收藏/内置题库返回。 */
async function jumpToChapter(deckId: string, chapterId: string): Promise<void> {
  if (selectedDeckId.value !== deckId) {
    await selectDeck(deckId);
  } else {
    pane.value = 'deck';
    query.value = '';
  }
  activeChapterId.value = chapterId;
  await nextTick();
  chapterJumpNonce += 1;
  chapterJump.value = { chapterId, nonce: chapterJumpNonce };
}

function setPane(next: 'deck' | 'favorites' | 'builtin'): void {
  pane.value = next;
  menu.value = null;
}

/** 收藏面板打开卡片：回到卡组视图并选中对应卡片。 */
async function openFavoriteCard(deckId: string, cardId: string): Promise<void> {
  if (selectedDeckId.value !== deckId) {
    await selectDeck(deckId);
  } else {
    pane.value = 'deck';
    query.value = '';
  }
  const item = cards.value.find((entry) => entry.card.id === cardId);
  if (item) selectCard(item);
}

/** 内置题库添加/打开后回到卡组视图。 */
async function openBuiltinDeck(deckId: string): Promise<void> {
  await selectDeck(deckId);
}

/** 收藏面板当前打开的卡片：右侧详情内联展示，不跳回卡组。 */
function selectFavoriteCard(item: FavoriteCard): void {
  favoriteCardId.value = item.card.id;
}

function closeFavoriteDetail(): void {
  favoriteCardId.value = '';
}

async function toggleFavoriteDetail(): Promise<void> {
  const item = favoriteCard.value;
  if (!item) return;
  const wasFavorite = item.card.is_favorite === 1;
  await deckStore.toggleFavorite(item.card.id);
  await favorite.load();
  showToast(wasFavorite ? t('deck.card.unfavorite') : t('deck.card.favorite'));
}

async function togglePoolDetail(): Promise<void> {
  const item = favoriteCard.value;
  if (!item) return;
  const db = await getDatabase();
  const wasInPool = item.state.in_study_pool === 1;
  await setCardStudyPool(db, makeCommandContext(), item.card.id, !wasInPool);
  await favorite.load();
  showToast(
    wasInPool ? t('deck.preview.removedStudy') : t('deck.preview.addedToStudy'),
  );
}

/** 编辑要在所属卡组里完成（章节、顺序都跟着卡组），保存后停在卡组视图。 */
async function editFavoriteCard(): Promise<void> {
  const item = favoriteCard.value;
  if (!item) return;
  await openFavoriteCard(item.card.deck_id, item.card.id);
  startEditCard();
}

/** 收藏列表双击：先定位这张卡，再复用详情里的编辑流程。 */
async function editFavoriteFromList(item: FavoriteCard): Promise<void> {
  favoriteCardId.value = item.card.id;
  await editFavoriteCard();
}

async function removeFavoriteCard(): Promise<void> {
  const item = favoriteCard.value;
  if (!item) return;
  const ok = await confirmModal({
    title: t('deck.card.deleteTitle'),
    content: t('deck.card.deleteContent', { deck: labels.value.deck }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  const db = await getDatabase();
  await deleteCard(db, makeCommandContext(), item.card.id);
  favoriteCardId.value = '';
  await favorite.load();
  await deckStore.loadDecks();
  if (selectedCardId.value === item.card.id) selectedCardId.value = '';
  if (deck.value?.id === item.card.deck_id) {
    await deckStore.loadDeck(item.card.deck_id);
  }
}

function selectCard(item: CardWithState): void {
  selectedCardId.value = item.card.id;
  detailOpen.value = true;
  editor.value = null;
}

function closeDetail(): void {
  detailOpen.value = false;
}

/** 双击进入编辑前可能已经产生原生文本选择，清掉它避免整页发蓝。 */
function clearTextSelection(): void {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) selection.removeAllRanges();
}

function startCreateCard(): void {
  if (!deck.value) return;
  clearTextSelection();
  detailOpen.value = true;
  editor.value = { mode: 'create' };
}

function startEditCard(): void {
  const item = selectedCard.value;
  if (!item) return;
  clearTextSelection();
  detailOpen.value = true;
  editor.value = { mode: 'edit', cardId: item.card.id };
}

/** 卡组列表双击：先选中再直接进入编辑。 */
function editListCard(item: CardWithState): void {
  selectCard(item);
  startEditCard();
}

async function onCardSaved(): Promise<void> {
  const created = editor.value?.mode === 'create';
  editor.value = null;
  detailOpen.value = true;
  // 新建卡片时 store.addCard 已刷新列表，这里只需保证当前卡组详情是最新的。
  await deckStore.loadDeck(selectedDeckId.value);
  // 新建完成后直接打开这张卡；编辑则保持原来选中的卡片不动。
  if (created) {
    selectedCardId.value = cards.value[cards.value.length - 1]?.card.id ?? '';
  }
}

async function removeCard(): Promise<void> {
  const item = selectedCard.value;
  if (!item) return;
  await removeCardItem(item);
}

async function removeCardItem(item: CardWithState): Promise<void> {
  const ok = await confirmModal({
    title: t('deck.card.deleteTitle'),
    content: t('deck.card.deleteContent', { deck: labels.value.deck }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  const db = await getDatabase();
  await deleteCard(db, makeCommandContext(), item.card.id);
  await deckStore.loadDeck(selectedDeckId.value);
  await deckStore.loadDecks();
  if (selectedCardId.value === item.card.id) selectedCardId.value = '';
}

async function togglePool(): Promise<void> {
  const item = selectedCard.value;
  if (!item) return;
  await togglePoolItem(item);
}

async function togglePoolItem(item: CardWithState): Promise<void> {
  const db = await getDatabase();
  const wasInPool = item.state.in_study_pool === 1;
  await setCardStudyPool(db, makeCommandContext(), item.card.id, !wasInPool);
  await deckStore.loadDeck(selectedDeckId.value);
  showToast(
    wasInPool ? t('deck.preview.removedStudy') : t('deck.preview.addedToStudy'),
  );
}

async function toggleFavorite(): Promise<void> {
  const item = selectedCard.value;
  if (!item) return;
  await deckStore.toggleFavorite(item.card.id);
}

function openDeckMenu(deckId: string, event: MouseEvent): void {
  event.stopPropagation();
  menu.value = { kind: 'deck', deckId, x: event.clientX, y: event.clientY };
}

/** 右击卡片：先选中并展开详情，再按坐标弹出常用操作。 */
function openCardMenu(item: CardWithState, event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  selectedCardId.value = item.card.id;
  detailOpen.value = true;
  editor.value = null;
  menu.value = {
    kind: 'card',
    item,
    x: event.clientX,
    y: event.clientY,
  };
}

function editMenuCard(): void {
  const item = menuCard.value;
  if (!item) return;
  menu.value = null;
  selectCard(item);
  startEditCard();
}

async function copyMenuCardTitle(): Promise<void> {
  const item = menuCard.value;
  if (!item) return;
  menu.value = null;
  const split = splitAnswerLineText(item.card.front);
  const title = plainFlashcardText(split ? split.question : item.card.front);
  const ok = await copyText(title);
  showToast(
    ok
      ? t('deck.preview.copiedCardTitle')
      : t('deck.preview.copyCardTitleFailed'),
  );
}

async function toggleFavoriteMenuCard(): Promise<void> {
  const item = menuCard.value;
  if (!item) return;
  menu.value = null;
  await deckStore.toggleFavorite(item.card.id);
}

async function togglePoolMenuCard(): Promise<void> {
  const item = menuCard.value;
  if (!item) return;
  menu.value = null;
  await togglePoolItem(item);
}

async function deleteMenuCard(): Promise<void> {
  const item = menuCard.value;
  if (!item) return;
  menu.value = null;
  await removeCardItem(item);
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
    title: labels.value.deleteDeck,
    content: labels.value.deleteDeckMessage(item.deck.name, item.cardCount),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  await deckStore.removeDeckById(item.deck.id);
  if (selectedDeckId.value === item.deck.id) {
    selectedDeckId.value = decks.value[0]?.deck.id ?? '';
    selectedCardId.value = '';
    if (selectedDeckId.value) await deckStore.loadDeck(selectedDeckId.value);
  }
}

async function moveDeckTo(groupId: string | null): Promise<void> {
  const summary = menuDeckSummary.value;
  if (!summary) return;
  menu.value = null;
  await deckStore.moveDeckIntoGroup(summary.deck.id, groupId);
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
    title: t('deck.groups.deleteTitle'),
    content: labels.value.groupDeleteMessage(group.name),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  await deckStore.removeGroup(group.id);
}

async function onDialogConfirm(value: string): Promise<void> {
  if (!value) return;
  const current = dialog.value;
  dialog.value = null;
  if (!current) return;
  if (current.kind === 'newDeck') {
    const id = await deckStore.createEmptyDeck(value);
    if (id) await selectDeck(id);
  } else if (current.kind === 'renameDeck') {
    await deckStore.renameDeckById(current.deckId, value);
  } else if (current.kind === 'newGroup') {
    await deckStore.addGroup(value);
  } else if (current.kind === 'newChapter') {
    await deckStore.addChapter(value);
  } else if (current.kind === 'renameGroup') {
    await deckStore.renameGroup(current.groupId, value);
  } else if (current.kind === 'renameChapter') {
    await deckStore.renameChapter(current.chapterId, value);
  }
}

function openChapterMenu(chapterId: string, event: MouseEvent): void {
  event.stopPropagation();
  menu.value = {
    kind: 'chapter',
    chapterId,
    x: event.clientX,
    y: event.clientY,
  };
}

function openChapterRename(): void {
  const item = menuChapter.value;
  if (!item) return;
  dialog.value = {
    kind: 'renameChapter',
    chapterId: item.id,
    value: item.name,
  };
  menu.value = null;
}

async function deleteChapter(): Promise<void> {
  const item = menuChapter.value;
  if (!item) return;
  menu.value = null;
  const ok = await confirmModal({
    title: t('deck.chapters.deleteTitle'),
    content: t('deck.chapters.deleteContent', {
      name: item.name,
      record: t('common.records'),
    }),
    confirmText: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  await deckStore.removeChapter(item.id);
  if (activeChapterId.value === item.id) activeChapterId.value = '';
  if (chapterJump.value?.chapterId === item.id) chapterJump.value = null;
}

function queryString(key: string): string {
  const value = route.query[key];
  return typeof value === 'string' ? value : '';
}

async function openFromQuery(): Promise<void> {
  const requestedDeckId = queryString('deckId');
  const targetDeckId = decks.value.some(
    (item) => item.deck.id === requestedDeckId,
  )
    ? requestedDeckId
    : (decks.value[0]?.deck.id ?? '');
  if (!targetDeckId) return;
  await selectDeck(targetDeckId, { keepView: !queryString('deckId') });

  const requestedCardId = queryString('cardId');
  if (!requestedCardId) return;
  const item = cards.value.find((card) => card.card.id === requestedCardId);
  if (item) selectCard(item);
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
  await deckStore.loadDecks();
  await openFromQuery();
});

onUnmounted(() => {
  window.removeEventListener('click', onGlobalClick);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="deck-page">
    <aside class="deck-subnav">
      <DeckTreePane
        :decks="decks"
        :groups="groups"
        :selected-deck-id="selectedDeckId"
        :active-chapter-id="activeChapterId"
        :active-pane="pane"
        @select="selectDeck"
        @select-chapter="jumpToChapter"
        @deck-menu="openDeckMenu"
        @group-menu="openGroupMenu"
        @new-group="dialog = { kind: 'newGroup' }"
        @new-deck="dialog = { kind: 'newDeck' }"
        @pane-change="setPane"
      />
    </aside>

    <div class="deck-main">
      <div
        v-if="pane === 'deck'"
        ref="layoutRef"
        class="deck-body"
        :style="{ '--detail-w': `${detailWidth}px` }"
      >
        <CardListPane
          v-model:query="query"
          :class="{ 'is-wide': !detailOpen }"
          :deck="deck"
          :items="filteredCards"
          :chapters="chapters"
          :selected-card-id="selectedCardId"
          :view-mode="viewMode"
          :chapter-jump="chapterJump"
          @update:view-mode="setViewMode"
          @select="selectCard"
          @edit="editListCard"
          @menu="openCardMenu"
          @open-deck="selectDeck"
          @create="startCreateCard"
          @create-chapter="dialog = { kind: 'newChapter' }"
          @chapter-menu="openChapterMenu"
        />

        <template v-if="detailOpen">
          <DetailResizer
            :container="layoutContainer"
            :storage-key="DETAIL_WIDTH_KEY"
            :default-width="defaultDetailWidth"
            :min-width="320"
            :max-width="1600"
            :reserved-width="301"
            :label="t('deck.detail.resizeLabel')"
            controls="deck-detail-pane"
            @update:width="detailWidth = $event"
          />

          <section id="deck-detail-pane" class="detail-pane">
            <div class="detail-pane-body page-scroll">
              <CardEditorPanel
                v-if="editor"
                :key="editorKey"
                :mode="editor.mode"
                :card="editorCard"
                :chapters="chapters"
                :default-chapter-id="selectedCard?.card.chapter_id ?? ''"
                :order="editorOrder"
                :total="editorTotal"
                @close="editor = null"
                @saved="onCardSaved"
              />

              <CardDetailPanel
                v-else-if="selectedCard"
                :item="selectedCard"
                :chapter-name="selectedChapterName"
                @favorite="toggleFavorite"
                @toggle-pool="togglePool"
                @edit="startEditCard"
                @remove="removeCard"
                @close="closeDetail"
              />

              <div v-else class="detail-empty">
                <button
                  type="button"
                  class="detail-close detail-empty-close"
                  :aria-label="t('deck.detail.close')"
                  :title="t('deck.detail.close')"
                  @click="closeDetail"
                >
                  <PixelIcon name="close" :size="16" aria-hidden="true" />
                </button>
                <div class="detail-empty-mark">
                  <PixelIcon
                    :name="deck ? 'cards' : 'deck'"
                    :size="30"
                    tone="accent"
                    aria-hidden="true"
                  />
                </div>
                <div class="detail-empty-title">
                  {{
                    deck
                      ? t('deck.detail.pickCard')
                      : t('deck.detail.pickDeck', { deck: labels.deck })
                  }}
                </div>
                <p class="detail-empty-text">
                  {{
                    deck
                      ? t('deck.detail.pickCardHint')
                      : t('deck.detail.pickDeckHint', { deck: labels.deck })
                  }}
                </p>
                <div class="detail-empty-actions">
                  <template v-if="deck">
                    <PixelButton @click="startCreateCard">{{
                      t('deck.editor.newCard')
                    }}</PixelButton>
                  </template>
                  <template v-else>
                    <PixelButton @click="dialog = { kind: 'newDeck' }">
                      {{ labels.newDeck }}
                    </PixelButton>
                    <PixelButton variant="ghost" @click="setPane('builtin')">
                      {{ t('deck.index.builtinLibrary') }}
                    </PixelButton>
                  </template>
                </div>
              </div>
            </div>
          </section>
        </template>
      </div>

      <div
        v-else-if="pane === 'favorites'"
        ref="layoutRef"
        class="deck-body"
        :style="{ '--detail-w': `${detailWidth}px` }"
      >
        <FavoritesPane
          :selected-id="favoriteCardId"
          @select="selectFavoriteCard"
          @edit="editFavoriteFromList"
          @browse="setPane('deck')"
        />

        <template v-if="favoriteCard">
          <DetailResizer
            :container="layoutContainer"
            :storage-key="DETAIL_WIDTH_KEY"
            :default-width="defaultDetailWidth"
            :min-width="320"
            :max-width="1600"
            :reserved-width="320"
            :label="t('deck.detail.resizeLabel')"
            controls="deck-favorite-detail-pane"
            @update:width="detailWidth = $event"
          />

          <section id="deck-favorite-detail-pane" class="detail-pane">
            <div class="detail-pane-body page-scroll">
              <CardDetailPanel
                :item="favoriteCard"
                :chapter-name="favoriteChapterName"
                @favorite="toggleFavoriteDetail"
                @toggle-pool="togglePoolDetail"
                @edit="editFavoriteCard"
                @remove="removeFavoriteCard"
                @close="closeFavoriteDetail"
              />
            </div>
          </section>
        </template>
      </div>
      <BuiltinDecksPane v-else @open="openBuiltinDeck" />

      <div id="deck-editor-focus" class="deck-editor-focus" />
    </div>

    <PromptDialog
      :visible="dialog !== null"
      :title="dialogTitle"
      :text-value="dialogValue"
      :placeholder="t('deck.dialogNamePlaceholder')"
      :confirm-text="t('common.save')"
      @close="dialog = null"
      @confirm-text="onDialogConfirm"
    />

    <DeckContextMenu
      :menu="contextMenu"
      :groups="groups"
      :card="menuCard"
      @close="menu = null"
      @rename-deck="openRenameDeck"
      @delete-deck="deleteDeck"
      @move-deck="moveDeckTo"
      @rename-group="openRenameGroup"
      @delete-group="deleteGroup"
      @rename-chapter="openChapterRename"
      @delete-chapter="deleteChapter"
      @edit-card="editMenuCard"
      @copy-card-title="copyMenuCardTitle"
      @toggle-favorite-card="toggleFavoriteMenuCard"
      @toggle-pool-card="togglePoolMenuCard"
      @delete-card="deleteMenuCard"
    />

    <LdToast v-if="toast" :text="toast.text" />
    <div v-if="error" class="global-error" role="alert">{{ error }}</div>
  </div>
</template>

<style scoped>
.deck-page {
  display: flex;
  height: 100%;
  min-height: 0;
  /* 卡组页信息密度高，页内字号整体上调一档；数值对齐 theme.css 的字号阶梯。 */
  --ld-fs-micro: 12px;
  --ld-fs-caption: 13px;
  --ld-fs-body-sm: 14px;
  --ld-fs-body: 15px;
  --ld-fs-section: 16px;
  /* 双击卡片是为了进入编辑，不要顺手选中侧栏/列表/工具栏文字。 */
  -webkit-user-select: none;
  user-select: none;
}

/* 卡片正文、编辑器与输入框仍然可以正常选中复制。 */
.deck-page :deep(.markdown-body),
.deck-page :deep(.cm-content),
.deck-page :deep(input),
.deck-page :deep(textarea),
.deck-page :deep([contenteditable='true']) {
  -webkit-user-select: text;
  user-select: text;
}

:global(body.is-reordering) {
  cursor: grabbing;
  user-select: none;
}

/* 二级菜单：贴在主导航右侧、从窗口顶部开始，和主内容区分开。 */
.deck-subnav {
  flex: 0 0 208px;
  width: 208px;
  min-height: 0;
  background-color: var(--ld-panel);
  border-right: var(--ld-stroke-w) solid var(--ld-stroke);
}

.deck-main {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.deck-editor-focus {
  position: absolute;
  inset: 0;
  z-index: 50;
  pointer-events: none;
}

.deck-editor-focus:has(> .card-editor) {
  pointer-events: auto;
  background-color: var(--ld-bg);
  border-left: var(--ld-stroke-w) solid var(--ld-stroke);
}

.deck-body {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

/* 卡片详情：宽度由拖拽分界线控制，内容区独立滚动。 */
.detail-pane {
  display: flex;
  flex: 0 0 var(--detail-w);
  flex-direction: column;
  width: var(--detail-w);
  min-width: 0;
  min-height: 0;
}

.detail-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  background: transparent;
  border: 0;
  color: var(--ld-muted);
  cursor: pointer;
}

.detail-close:hover {
  color: var(--ld-ink);
}

.detail-close :deep(.pxi) {
  background-color: currentColor;
}

.detail-pane-body {
  flex: 1;
  min-height: 0;
}

.detail-empty {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ld-space-10);
  min-height: 100%;
  padding: var(--ld-space-48) var(--ld-space-28);
  text-align: center;
}

.detail-empty-close {
  position: absolute;
  top: 14px;
  right: 14px;
}

.detail-empty-mark {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  margin-bottom: 2px;
  background-color: var(--ld-accent-soft);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.detail-empty-title {
  font-size: var(--ld-fs-section);
  font-weight: 700;
  color: var(--ld-ink);
}

.detail-empty-text {
  max-width: 320px;
  margin: 0;
  font-size: var(--ld-fs-caption);
  line-height: 1.7;
  color: var(--ld-muted);
}

.detail-empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ld-space-8);
  justify-content: center;
  margin-top: var(--ld-space-8);
}

@media (max-width: 1180px) {
  .deck-subnav {
    flex-basis: 176px;
    width: 176px;
  }
}

.global-error {
  position: fixed;
  bottom: 16px;
  left: 50%;
  z-index: 200;
  padding: var(--ld-space-8) var(--ld-space-14);
  font-size: var(--ld-fs-caption);
  color: var(--ld-on-danger);
  background-color: var(--ld-danger);
  transform: translateX(-50%);
}
</style>
