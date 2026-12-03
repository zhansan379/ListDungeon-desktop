<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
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
import type { DeckGroupRow, DeckRow } from '@/data/rows';
import { filterCards, type CardFilterKey } from '@/utils/cardFilter';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import { deleteCard, setCardStudyPool } from '@/data/commands/skillCommands';
import { confirmModal } from '@/platform/confirm';
import { storage } from '@/platform/storage';
import { useToast } from '@/composables/useToast';
import { usePaneResize } from '@/composables/usePaneResize';

type CardEditorTarget = { mode: 'create' | 'edit'; cardId?: string };
type CardViewMode = 'list' | 'preview';

const CARD_VIEW_KEY = 'listdungeon.skillCardView';
const DETAIL_WIDTH_KEY = 'listdungeon.skillDetailWidth';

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
  | { kind: 'chapter'; chapterId: string; x: number; y: number };

const DIALOG_TITLES: Record<Exclude<DialogState, null>['kind'], string> = {
  newDeck: '新建技能系',
  renameDeck: '重命名技能系',
  newGroup: '新建分组',
  renameGroup: '重命名分组',
  newChapter: '新建章节',
  renameChapter: '重命名章节',
};

const skill = useSkillStore();
const route = useRoute();
const router = useRouter();
const { toast, showToast } = useToast();

const { decks, groups, deck, deckLevel, deckXP, chapters, cards, error } =
  storeToRefs(skill);

const selectedDeckId = ref('');
const selectedCardId = ref('');
const query = ref('');
const filter = ref<CardFilterKey>('all');
const viewMode = ref<CardViewMode>(
  storage.get(CARD_VIEW_KEY) === 'preview' ? 'preview' : 'list',
);

const poolOpen = ref(false);
const editor = ref<CardEditorTarget | null>(null);
const showBuiltin = ref(false);
const dialog = ref<DialogState>(null);
const menu = ref<MenuState>(null);
const activeChapterId = ref('');
const chapterJump = ref<{ chapterId: string; nonce: number } | null>(null);
let chapterJumpNonce = 0;

function setViewMode(value: CardViewMode): void {
  viewMode.value = value;
  storage.set(CARD_VIEW_KEY, value);
}

// 详情默认收起，点卡片 / 新建 / 学习卡池时才展开。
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

const {
  width: detailWidth,
  maxWidth: detailMaxWidth,
  minWidth: detailMinWidth,
  resizing: detailResizing,
  onPointerDown: onDetailResizeDown,
  onPointerMove: onDetailResizeMove,
  onPointerUp: onDetailResizeUp,
  onPointerCancel: onDetailResizeCancel,
  onLostPointerCapture: onDetailResizeLostCapture,
  onKeydown: onDetailResizeKeydown,
  reset: resetDetailWidth,
} = usePaneResize({
  container: layoutRef,
  storageKey: DETAIL_WIDTH_KEY,
  defaultWidth: defaultDetailWidth,
  minWidth: 320,
  maxWidth: 1600,
  // 至少给卡片列表留下 292px + 9px 分界线。
  reservedWidth: 301,
});

const filteredCards = computed(() =>
  filterCards(cards.value, {
    query: query.value,
    filter: filter.value,
    now: Date.now(),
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

const menuChapter = computed<DeckRow | null>(() => {
  const current = menu.value;
  if (!current || current.kind !== 'chapter') return null;
  return chapters.value.find((item) => item.id === current.chapterId) ?? null;
});

/** 菜单指向的条目已被删除时不再渲染，避免弹出空菜单。 */
const contextMenu = computed(() => {
  const current = menu.value;
  if (!current) return null;
  if (current.kind === 'deck' && !menuDeckSummary.value) return null;
  if (current.kind === 'group' && !menuGroup.value) return null;
  if (current.kind === 'chapter' && !menuChapter.value) return null;
  return { kind: current.kind, x: current.x, y: current.y };
});

async function selectDeck(deckId: string): Promise<void> {
  selectedDeckId.value = deckId;
  selectedCardId.value = '';
  activeChapterId.value = '';
  chapterJump.value = null;
  editor.value = null;
  poolOpen.value = false;
  filter.value = 'all';
  query.value = '';
  await skill.loadDeck(deckId);
}

/** 点击左侧章节：选中技能系 → 清掉会隐藏该章节的筛选 → 滚动到对应面板。 */
async function jumpToChapter(deckId: string, chapterId: string): Promise<void> {
  if (selectedDeckId.value !== deckId) {
    await selectDeck(deckId);
  } else {
    query.value = '';
    filter.value = 'all';
  }
  activeChapterId.value = chapterId;
  await nextTick();
  chapterJumpNonce += 1;
  chapterJump.value = { chapterId, nonce: chapterJumpNonce };
}

function selectCard(item: CardWithState): void {
  selectedCardId.value = item.card.id;
  detailOpen.value = true;
  editor.value = null;
  poolOpen.value = false;
}

function closeDetail(): void {
  detailOpen.value = false;
}

function openPool(): void {
  detailOpen.value = true;
  poolOpen.value = true;
  editor.value = null;
}

function closePool(): void {
  poolOpen.value = false;
}

function startCreateCard(): void {
  if (!deck.value) return;
  detailOpen.value = true;
  poolOpen.value = false;
  editor.value = { mode: 'create' };
}

function startEditCard(): void {
  const item = selectedCard.value;
  if (!item) return;
  detailOpen.value = true;
  poolOpen.value = false;
  editor.value = { mode: 'edit', cardId: item.card.id };
}

async function onCardSaved(): Promise<void> {
  const created = editor.value?.mode === 'create';
  editor.value = null;
  detailOpen.value = true;
  // 新建卡片时 store.addCard 已刷新列表，这里只需保证当前技能系详情是最新的。
  await skill.loadDeck(selectedDeckId.value);
  // 新建完成后直接打开这张卡；编辑则保持原来选中的卡片不动。
  if (created) {
    selectedCardId.value = cards.value[cards.value.length - 1]?.card.id ?? '';
  }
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
  selectedCardId.value = '';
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
    selectedCardId.value = '';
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
    // 新建的章节没有卡片，清掉筛选才能立刻看到它。
    query.value = '';
    filter.value = 'all';
  } else if (current.kind === 'renameChapter') {
    await skill.renameChapter(current.chapterId, value);
  }
}

function openNewChapter(): void {
  dialog.value = { kind: 'newChapter' };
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
    title: '删除章节',
    content: `「${item.name}」下的卡片会回到未分章。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  await skill.removeChapter(item.id);
  if (activeChapterId.value === item.id) activeChapterId.value = '';
  if (chapterJump.value?.chapterId === item.id) chapterJump.value = null;
}

async function reorderGroups(orderedIds: string[]): Promise<void> {
  await skill.reorderGroupItems(orderedIds);
}

async function reorderDecks(orderedIds: string[]): Promise<void> {
  await skill.reorderDeckItems(orderedIds);
}

async function reorderChapters(
  deckId: string,
  orderedIds: string[],
): Promise<void> {
  await skill.reorderChapterItems(deckId, orderedIds);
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
  await selectDeck(targetDeckId);

  const requestedCardId = queryString('cardId');
  if (!requestedCardId) return;
  const item = cards.value.find((card) => card.card.id === requestedCardId);
  if (item) selectCard(item);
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
  await openFromQuery();
});

onUnmounted(() => {
  window.removeEventListener('click', onGlobalClick);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="skill-page">
    <aside class="skill-subnav">
      <DeckTreePane
        :decks="decks"
        :groups="groups"
        :selected-deck-id="selectedDeckId"
        :active-chapter-id="activeChapterId"
        @select="selectDeck"
        @select-chapter="jumpToChapter"
        @deck-menu="openDeckMenu"
        @group-menu="openGroupMenu"
        @new-group="dialog = { kind: 'newGroup' }"
        @reorder-groups="reorderGroups"
        @reorder-decks="reorderDecks"
        @reorder-chapters="reorderChapters"
      />
    </aside>

    <div class="skill-main">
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
          <PixelButton
            variant="ghost"
            @click="router.push('/skills/favorites')"
          >
            <PixelIcon name="star" :size="14" aria-hidden="true" />
            收藏
          </PixelButton>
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

      <div
        ref="layoutRef"
        class="skill-body"
        :style="{ '--detail-w': `${detailWidth}px` }"
      >
        <CardListPane
          v-model:query="query"
          v-model:filter="filter"
          :class="{ 'is-wide': !detailOpen }"
          :deck="deck"
          :deck-level="deckLevel"
          :deck-xp="deckXP"
          :card-count="cards.length"
          :items="filteredCards"
          :chapters="chapters"
          :selected-card-id="selectedCardId"
          :view-mode="viewMode"
          :chapter-jump="chapterJump"
          @update:view-mode="setViewMode"
          @select="selectCard"
          @create="startCreateCard"
          @open-pool="openPool"
          @start-review="startReview"
          @add-chapter="openNewChapter"
          @chapter-menu="openChapterMenu"
        />

        <template v-if="detailOpen">
          <div
            class="detail-resizer"
            :class="{ 'is-active': detailResizing }"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整卡片详情宽度"
            aria-controls="skill-detail-pane"
            :aria-valuemin="detailMinWidth"
            :aria-valuemax="detailMaxWidth"
            :aria-valuenow="detailWidth"
            tabindex="0"
            @pointerdown="onDetailResizeDown"
            @pointermove="onDetailResizeMove"
            @pointerup="onDetailResizeUp"
            @pointercancel="onDetailResizeCancel"
            @lostpointercapture="onDetailResizeLostCapture"
            @keydown="onDetailResizeKeydown"
            @dblclick.prevent="resetDetailWidth"
          />

          <section id="skill-detail-pane" class="detail-pane">
            <div class="detail-topbar">
              <button
                type="button"
                class="detail-close"
                aria-label="关闭详情"
                title="关闭详情"
                @click="closeDetail"
              >
                <PixelIcon name="close" :size="16" aria-hidden="true" />
              </button>
            </div>

            <div class="detail-pane-body page-scroll">
              <StudyPoolPanel
                v-if="poolOpen"
                :cards="cards"
                @close="closePool"
              />

              <CardEditorPanel
                v-else-if="editor"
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
                :chapter-name="chapterName"
                @favorite="toggleFavorite"
                @toggle-pool="togglePool"
                @edit="startEditCard"
                @remove="removeCard"
              />

              <div v-else class="detail-empty">
                <div class="detail-empty-mark">
                  <PixelIcon
                    :name="deck ? 'cards' : 'skill'"
                    :size="30"
                    tone="accent"
                    aria-hidden="true"
                  />
                </div>
                <div class="detail-empty-title">
                  {{ deck ? '选择一张卡片' : '先选择一个技能系' }}
                </div>
                <p class="detail-empty-text">
                  {{
                    deck
                      ? '选择中间列表里的卡片，查看正反面和记忆状态。'
                      : '从左侧挑一个技能系，或者新建一个开始整理卡片。'
                  }}
                </p>
                <div class="detail-empty-actions">
                  <template v-if="deck">
                    <PixelButton @click="startCreateCard">新建卡片</PixelButton>
                    <PixelButton variant="ghost" @click="openPool">
                      学习卡池
                    </PixelButton>
                  </template>
                  <template v-else>
                    <PixelButton @click="dialog = { kind: 'newDeck' }">
                      新建技能系
                    </PixelButton>
                    <PixelButton variant="ghost" @click="showBuiltin = true">
                      内置题库
                    </PixelButton>
                  </template>
                </div>
              </div>
            </div>
          </section>
        </template>
      </div>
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
      @close="menu = null"
      @rename-deck="openRenameDeck"
      @delete-deck="deleteDeck"
      @move-deck="moveDeckTo"
      @rename-group="openRenameGroup"
      @delete-group="deleteGroup"
      @rename-chapter="openChapterRename"
      @delete-chapter="deleteChapter"
    />

    <LdToast v-if="toast" :text="toast.text" />
    <div v-if="error" class="global-error" role="alert">{{ error }}</div>
  </div>
</template>

<style scoped>
.skill-page {
  display: flex;
  height: 100%;
  min-height: 0;
}

:global(body.is-reordering) {
  cursor: grabbing;
  user-select: none;
}

/* 二级菜单：贴在主导航右侧、从窗口顶部开始，和主内容区分开。 */
.skill-subnav {
  flex: 0 0 208px;
  width: 208px;
  min-height: 0;
  background-color: var(--ld-panel);
  border-right: var(--ld-stroke-w) solid var(--ld-stroke);
}

.skill-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.skill-body {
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

.detail-topbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  padding: 4px 8px 0;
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

.detail-resizer {
  position: relative;
  flex: 0 0 9px;
  width: 9px;
  min-height: 0;
  background: transparent;
  cursor: col-resize;
  touch-action: none;
}

.detail-resizer::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: var(--ld-stroke-w);
  transform: translateX(-50%);
  background-color: var(--ld-stroke);
  transition: background-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.detail-resizer:hover::before,
.detail-resizer:focus-visible::before,
.detail-resizer.is-active::before {
  width: 4px;
  background-color: var(--ld-accent);
}

.detail-resizer:focus-visible {
  outline-offset: -1px;
}

.detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 100%;
  padding: 48px 28px;
  text-align: center;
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
  gap: 8px;
  justify-content: center;
  margin-top: 8px;
}

@media (max-width: 1180px) {
  .skill-subnav {
    flex-basis: 176px;
    width: 176px;
  }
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
