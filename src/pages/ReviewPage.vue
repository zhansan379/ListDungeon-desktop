<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useRouter, useRoute } from 'vue-router';
import PixelButton from '@/components/pixel/PixelButton.vue';
import PixelIcon from '@/components/pixel/PixelIcon.vue';
import PixelModal from '@/components/pixel/PixelModal.vue';
import LdToast from '@/components/LdToast.vue';
import MarkdownBody from '@/components/MarkdownBody.vue';
import FlashcardChoiceList from '@/components/FlashcardChoiceList.vue';
import SelectMenu from '@/components/SelectMenu.vue';
import CardEditorPanel from '@/components/deck/CardEditorPanel.vue';
import CoachPrompt from '@/components/review/CoachPrompt.vue';
import CoachPanel from '@/components/review/CoachPanel.vue';
import RecordingList from '@/components/review/RecordingList.vue';
import { useReviewStore } from '@/stores/review';
import { useDeckStore } from '@/stores/deck';
import { useCoachStore, COACH_MIN_ANSWER_CHARS } from '@/stores/coach';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';
import { useFeatureFlags } from '@/platform/features';
import { todayCost, usageRevision, usageToday } from '@/platform/aiUsage';
import { formatCountCompact, formatCny } from '@/ui/display';
import { useDialogFocus } from '@/composables/useDialogFocus';
import { parseFlashcard } from '@/utils/flashcardMarkdown';
import { confirmModal } from '@/platform/confirm';
import type { Rating } from '@/domain/types';

const review = useReviewStore();
const deckStore = useDeckStore();
const coach = useCoachStore();
const router = useRouter();
const route = useRoute();
const { t } = useI18n();
const { labels, showXp } = useUiMode();
const { aiCoachEnabled } = useFeatureFlags();

const { decks } = storeToRefs(deckStore);
const {
  current,
  revealed,
  loading,
  busy,
  finished,
  empty,
  error,
  remainingSlots,
  limitReached,
  newQuotaReached,
  stats,
  toast,
  progressLabel,
  previews,
  candidates,
  budget,
} = storeToRefs(review);

// 首帧就用路由参数确定筛选，避免先显示上一次选的卡组再跳回「全部」。
const deckQuery =
  typeof route.query.deckId === 'string' ? route.query.deckId : '';
const nameQuery = typeof route.query.name === 'string' ? route.query.name : '';

const showCandidates = ref(false);
const showHelp = ref(false);
const showRecordings = ref(false);
const editorOpen = ref(false);
const editorEl = ref<HTMLElement | null>(null);
const contextMenu = ref<{ x: number; y: number } | null>(null);
const selectedDeck = ref(deckQuery || review.deckId || '');
const cardEl = ref<HTMLElement | null>(null);

function closeEditor(): void {
  editorOpen.value = false;
}

useDialogFocus(editorOpen, editorEl, closeEditor);

/** 右键菜单「编辑卡片」：在弹层里改内容，保存后只替换当前队列里的这张卡。 */
function openReviewEditor(): void {
  if (!current.value || busy.value) return;
  editorOpen.value = true;
}

function onReviewCardSaved(payload: { front: string; back: string }): void {
  review.updateCurrentCard(payload.front, payload.back);
  closeEditor();
}

/** 揭晓且有足够长的作答时，右侧才让出版面给点评，避免空占一列。 */
const coachVisible = computed(() => {
  const item = current.value;
  if (!item || !aiCoachEnabled.value || !revealed.value) return false;
  return coach.draftOf(item.card.id).trim().length >= COACH_MIN_ANSWER_CHARS;
});

/** 右侧作答面板是否展开；只有未揭晓时才需要。 */
const coachInputOpen = computed({
  get: () => coach.inputOpen,
  set: (value: boolean) => coach.setInputOpen(value),
});
const coachSideVisible = computed(
  () =>
    aiCoachEnabled.value &&
    (coachVisible.value || (!revealed.value && coachInputOpen.value)),
);

/** 「再说一遍」：收起答案、清掉草稿，并把右侧作答面板重新打开。 */
function retryCoach(): void {
  const item = current.value;
  if (!item || coach.correcting) return;
  coach.clearDraft(item.card.id);
  review.toggleReveal();
  coachInputOpen.value = true;
}

function revealCard(): void {
  if (coach.correcting) return;
  review.reveal();
}

function toggleReveal(): void {
  if (coach.correcting) return;
  review.toggleReveal();
}

function revealFromCoach(): void {
  revealCard();
}

/** 复习卡右键菜单：编辑、揭晓/收起答案、跳过、标记熟识、移出学习。 */
function openContextMenu(event: MouseEvent): void {
  if (!current.value) return;
  const width = 190;
  const height = 230;
  contextMenu.value = {
    x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
  };
}

function menuEdit(): void {
  contextMenu.value = null;
  openReviewEditor();
}

function menuReveal(): void {
  contextMenu.value = null;
  toggleReveal();
}

function menuSkip(): void {
  contextMenu.value = null;
  review.skip();
}

function menuMarkKnown(): void {
  contextMenu.value = null;
  void markKnown();
}

function menuRemove(): void {
  contextMenu.value = null;
  void removeCard();
}

// 换卡时回到顶部，避免沿用上一张卡长答案的滚动位置。
watch(
  () => current.value?.card.id,
  () => {
    contextMenu.value = null;
    void nextTick(() => {
      if (cardEl.value) cardEl.value.scrollTop = 0;
    });
  },
);

const deckOptions = computed(() => [
  { value: '', label: labels.value.allDecks },
  ...decks.value.map((item) => ({
    value: item.deck.id,
    label: item.deck.name,
  })),
]);

const parsed = computed(() =>
  current.value
    ? parseFlashcard(current.value.card.front, current.value.card.back)
    : null,
);

const ratingMeta: Array<{ rating: Rating; key: string; tone: string }> = [
  { rating: 'again', key: '1', tone: 'again' },
  { rating: 'hard', key: '2', tone: 'hard' },
  { rating: 'good', key: '3', tone: 'good' },
];

const progressPercent = computed(() => {
  const total = review.queue.length;
  if (total === 0) return 0;
  return Math.min(100, Math.round((review.index / total) * 100));
});

const todayCostText = computed(() => {
  void usageRevision.value;
  return formatCny(todayCost().total);
});

const todayCostTitle = computed(() => {
  void usageRevision.value;
  const day = usageToday();
  return t('review.todayCostTitle', {
    requests: day.chat + day.asr,
    tokens: formatCountCompact(day.inputTokens + day.outputTokens),
  });
});

function onDeckChange(value: string): void {
  selectedDeck.value = value;
  const item = decks.value.find((entry) => entry.deck.id === value);
  void review.switchDeck(value || undefined, item?.deck.name ?? '');
}

function rate(rating: Rating): void {
  if (!revealed.value) {
    review.reveal();
    return;
  }
  void review.rate(rating);
}

async function markKnown(): Promise<void> {
  const ok = await confirmModal({
    title: t('review.knownTitle'),
    content: labels.value.knownConfirm,
    confirmText: t('review.mark'),
  });
  if (ok) void review.markKnown();
}

async function removeCard(): Promise<void> {
  const ok = await confirmModal({
    title: t('review.removeTitle'),
    content: labels.value.removeStudyMessage,
    confirmText: t('review.remove'),
    danger: true,
  });
  if (ok) void review.removeFromStudy();
}

async function openCandidates(): Promise<void> {
  await review.loadCandidates();
  showCandidates.value = true;
}

async function addCandidate(cardId: string): Promise<void> {
  await review.appendNewCards([cardId]);
  showCandidates.value = false;
}

function goDecks(): void {
  void router.push('/decks');
}

const coachPanelRef = ref<{ copyRewrite: () => Promise<void> } | null>(null);
const coachPromptRef = ref<{ toggleRecording: () => void } | null>(null);

function openCoachInput(): void {
  if (!aiCoachEnabled.value || revealed.value || busy.value) return;
  coachInputOpen.value = true;
}

function submitCoach(): void {
  if (!coachInputOpen.value || busy.value) return;
  const item = current.value;
  if (!item || coach.draftOf(item.card.id).trim() === '') return;
  revealFromCoach();
}

function onKeydown(event: KeyboardEvent): void {
  if (editorOpen.value) {
    // 编辑弹层自己用 useDialogFocus 管理 Esc 和 Tab。
    return;
  }
  if (showCandidates.value || showHelp.value) {
    if (event.key === 'Escape') {
      showCandidates.value = false;
      showHelp.value = false;
    }
    return;
  }
  if (!current.value || finished.value) return;

  const target = event.target as HTMLElement | null;
  // 在输入框里打字时不劫持任何快捷键；Esc 和 Ctrl+Enter 由输入框自己处理。
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
    return;
  }

  const key = event.key;
  const plain = !event.ctrlKey && !event.metaKey && !event.altKey;

  if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'm') {
    if (coachInputOpen.value) {
      event.preventDefault();
      coachPromptRef.value?.toggleRecording();
    }
    return;
  }

  if (key === 'Escape') {
    event.preventDefault();
    if (coachInputOpen.value) {
      coachInputOpen.value = false;
    } else {
      void router.push('/quests');
    }
    return;
  }

  if ((event.ctrlKey || event.metaKey) && key === 'Enter') {
    event.preventDefault();
    submitCoach();
    return;
  }

  if (plain && key.toLowerCase() === 'a' && !revealed.value) {
    event.preventDefault();
    openCoachInput();
    return;
  }

  const onControl = target?.closest('button, a[href]');
  if (!onControl && (key === ' ' || key === 'Enter')) {
    event.preventDefault();
    toggleReveal();
    return;
  }
  if (!revealed.value) return;

  if (plain && key.toLowerCase() === 'r' && coachVisible.value) {
    event.preventDefault();
    if (coach.stateOf(current.value.card.id).status !== 'loading') {
      retryCoach();
    }
    return;
  }

  if (plain && key.toLowerCase() === 'c' && coachVisible.value) {
    event.preventDefault();
    void coachPanelRef.value?.copyRewrite();
    return;
  }

  if (key === '1') {
    event.preventDefault();
    void review.rate('again');
  } else if (key === '2') {
    event.preventDefault();
    void review.rate('hard');
  } else if (key === '3') {
    event.preventDefault();
    void review.rate('good');
  } else if (plain && key.toLowerCase() === 's') {
    event.preventDefault();
    review.skip();
  }
}

let bound = false;

/** 窗口重新聚焦时清理队列里已被删除的卡，避免评分时反复报 CARD_NOT_FOUND。 */
function onWindowFocus(): void {
  void review.dropDeletedCards();
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('focus', onWindowFocus);
  bound = true;
  // 卡组列表只喂下拉框，别让它挡在复习队列前面。
  void deckStore.loadDecks();

  // 从设置/卡组页回来时接着上一次的进度，不重新抽样队列。
  const canResume =
    review.started &&
    !review.error &&
    (review.current !== null || review.finished) &&
    (deckQuery === '' || deckQuery === (review.deckId ?? ''));
  if (!canResume) {
    void review.start(deckQuery || undefined, nameQuery);
  }
});

onUnmounted(() => {
  if (bound) {
    window.removeEventListener('keydown', onKeydown);
    window.removeEventListener('focus', onWindowFocus);
  }
});
</script>

<template>
  <div class="review-page">
    <header class="page-header review-header">
      <div class="page-header-main">
        <div class="page-sub">
          {{
            t('review.budgetSummary', {
              newLearned: budget.newLearned,
              newLimit: budget.newLimit,
              reviewed: budget.reviewed,
              reviewLimit: budget.reviewLimit,
            })
          }}
          <span
            v-if="aiCoachEnabled"
            class="review-cost"
            :title="todayCostTitle"
          >
            · {{ t('review.todayCost', { cost: todayCostText }) }}
          </span>
        </div>
      </div>
      <div class="page-header-actions">
        <SelectMenu
          :model-value="selectedDeck"
          class="deck-select"
          :options="deckOptions"
          :label="t('review.selectDeck', { deck: labels.deck })"
          @update:model-value="onDeckChange"
        />
        <PixelButton variant="ghost" size="sm" @click="showHelp = true">
          {{ t('review.shortcuts') }}
        </PixelButton>
      </div>
    </header>

    <div
      v-if="loading && !current"
      class="review-stage review-loading"
      role="status"
    >
      <span class="boot-status">{{ t('review.preparing') }}</span>
      <div class="review-progress">
        <div class="progress-track" />
      </div>
      <div class="review-card boot-card" aria-hidden="true">
        <div class="boot-line is-title" />
        <div class="boot-line" />
        <div class="boot-line is-short" />
      </div>
      <div class="review-actions" aria-hidden="true">
        <div class="boot-action" />
      </div>
    </div>

    <div v-else-if="error" class="review-error" role="alert">
      <div>{{ error }}</div>
      <PixelButton variant="ghost" @click="review.restart()">{{
        t('common.retry')
      }}</PixelButton>
    </div>

    <div v-else-if="empty" class="review-state">
      <div class="state-mark">
        <PixelIcon name="sparkle" :size="32" aria-hidden="true" />
      </div>
      <div class="empty-title">
        {{
          limitReached
            ? t('review.reviewDone')
            : newQuotaReached
              ? t('review.newDone')
              : t('review.noDue')
        }}
      </div>
      <div class="state-text">
        {{
          limitReached
            ? t('review.dueHint')
            : newQuotaReached
              ? t('review.newHint')
              : labels.reviewEmptyHint
        }}
      </div>
      <div class="state-actions">
        <PixelButton v-if="remainingSlots > 0" @click="openCandidates">
          {{ t('review.pickNew') }}
        </PixelButton>
        <PixelButton variant="ghost" @click="goDecks">{{
          t('deck.backToLibrary', { library: labels.deckLibrary })
        }}</PixelButton>
      </div>
    </div>

    <div v-else-if="finished" class="review-state">
      <div class="state-mark">
        <PixelIcon name="sparkle" :size="32" aria-hidden="true" />
      </div>
      <div class="state-text">
        {{ t('review.roundSummary', { count: stats.total }) }}
      </div>
      <div class="summary-grid">
        <div class="summary-item">
          <div class="summary-num">{{ stats.newCount }}</div>
          <div class="summary-label">{{ t('review.newLearned') }}</div>
        </div>
        <div class="summary-item">
          <div class="summary-num">{{ stats.reviewCount }}</div>
          <div class="summary-label">{{ t('review.reviewed') }}</div>
        </div>
        <div v-if="showXp" class="summary-item">
          <div class="summary-num">{{ stats.xp }}</div>
          <div class="summary-label">XP</div>
        </div>
      </div>
      <div class="rating-counts">
        <span class="count-good">{{ t('review.good') }} {{ stats.good }}</span>
        <span class="count-hard">{{ t('review.hard') }} {{ stats.hard }}</span>
        <span class="count-again"
          >{{ t('review.again') }} {{ stats.again }}</span
        >
        <span v-if="stats.skipped"
          >{{ t('review.skip') }} {{ stats.skipped }}</span
        >
      </div>
      <div class="state-actions">
        <PixelButton :disabled="busy" @click="review.restart()">
          {{ t('review.trainAgain') }}
        </PixelButton>
        <PixelButton
          v-if="remainingSlots > 0"
          variant="ghost"
          @click="openCandidates"
        >
          {{ t('review.pickAdded', { count: remainingSlots }) }}
        </PixelButton>
        <PixelButton variant="ghost" @click="goDecks">{{
          t('deck.backToLibrary', { library: labels.deckLibrary })
        }}</PixelButton>
      </div>
    </div>

    <div v-else-if="current && parsed" class="review-stage">
      <div class="review-body" :class="{ 'has-coach': coachSideVisible }">
        <div class="review-main">
          <div class="review-progress">
            <div class="progress-track">
              <div
                class="progress-fill"
                :style="{ transform: `scaleX(${progressPercent / 100})` }"
              />
            </div>
            <span class="progress-label">{{ progressLabel }}</span>
            <span v-if="current.isNew" class="chip is-accent">{{
              t('review.newCardLabel')
            }}</span>
            <span v-else class="chip">{{ t('review.reviewed') }}</span>
          </div>

          <div
            ref="cardEl"
            class="review-card"
            :class="{ 'is-revealed': revealed }"
            :title="t('review.contextMenuHint')"
            @click="toggleReveal"
            @contextmenu.prevent="openContextMenu"
          >
            <Transition name="review-swap" mode="out-in">
              <div :key="current.card.id" class="card-body">
                <div class="card-face">
                  <div class="card-label">{{ t('review.question') }}</div>
                  <MarkdownBody :html="parsed.questionHtml" />
                  <FlashcardChoiceList
                    v-if="parsed.isChoice"
                    :choices="parsed.choices"
                    :revealed="revealed"
                  />
                </div>

                <Transition name="answer">
                  <div v-if="revealed" class="card-answer" aria-live="polite">
                    <div class="card-label">{{ t('review.answer') }}</div>
                    <MarkdownBody :html="parsed.answerHtml" />
                  </div>
                </Transition>
              </div>
            </Transition>
          </div>

          <div class="review-actions">
            <Transition name="review-actions" mode="out-in">
              <div v-if="revealed" key="ratings" class="review-actions-inner">
                <button
                  v-for="item in ratingMeta"
                  :key="item.rating"
                  type="button"
                  class="rate-btn"
                  :class="`is-${item.tone}`"
                  :disabled="busy"
                  @click="rate(item.rating)"
                >
                  <span class="rate-key">{{ item.key }}</span>
                  <span class="rate-label">
                    {{ previews.find((p) => p.rating === item.rating)?.label }}
                  </span>
                  <span class="rate-interval">
                    {{
                      previews.find((p) => p.rating === item.rating)
                        ?.intervalText
                    }}
                  </span>
                </button>
              </div>
              <div v-else key="reveal" class="review-reveal-row">
                <PixelButton
                  v-if="aiCoachEnabled && !coachInputOpen"
                  variant="ghost"
                  class="coach-open-btn"
                  @click="openCoachInput"
                >
                  {{ t('review.aiCoachAnswer') }}
                </PixelButton>
                <PixelButton class="reveal-btn" @click="revealCard">
                  {{ t('review.revealWithKey') }}
                </PixelButton>
              </div>
            </Transition>
          </div>

          <div class="card-tools">
            <button
              type="button"
              class="tool-btn"
              @click="showRecordings = true"
            >
              {{ t('review.aiCoachRecordings') }}
            </button>
            <button type="button" class="tool-btn" @click="review.skip()">
              {{ t('review.skipKey') }}
            </button>
            <button type="button" class="tool-btn" @click="markKnown">
              {{ t('review.markKnown') }}
            </button>
            <button type="button" class="tool-btn" @click="removeCard">
              {{ t('review.removeStudy') }}
            </button>
            <button
              v-if="remainingSlots > 0"
              type="button"
              class="tool-btn"
              @click="openCandidates"
            >
              {{ t('review.pickNew') }}
            </button>
          </div>
        </div>

        <CoachPrompt
          v-if="aiCoachEnabled && !revealed && coachInputOpen"
          ref="coachPromptRef"
          :key="`input-${current.card.id}`"
          class="review-coach review-coach-input"
          :card-id="current.card.id"
          :question="current.card.front"
          :reference="current.card.back"
          @reveal="revealFromCoach"
          @close="coachInputOpen = false"
        />

        <CoachPanel
          v-if="coachVisible"
          ref="coachPanelRef"
          :key="current.card.id"
          class="review-coach"
          :card-id="current.card.id"
          :question="current.card.front"
          :reference="current.card.back"
          @retry="retryCoach"
        />
      </div>
    </div>

    <PixelModal
      :visible="showCandidates"
      :title="t('review.pickJoinTitle')"
      @close="showCandidates = false"
    >
      <div class="candidate-list">
        <div v-if="candidates.length === 0" class="empty">
          {{ t('review.pickEmpty') }}
        </div>
        <button
          v-for="item in candidates"
          :key="item.card.id"
          type="button"
          class="candidate-item"
          @click="addCandidate(item.card.id)"
        >
          <span class="candidate-front">{{ item.card.front }}</span>
          <span class="chip">{{ t('common.add') }}</span>
        </button>
      </div>
    </PixelModal>

    <PixelModal
      :visible="showRecordings"
      :title="t('review.aiCoachRecordings')"
      size="2xl"
      @close="showRecordings = false"
    >
      <RecordingList
        :card-id="current ? current.card.id : ''"
        expanded
        allow-clear-all
      />
    </PixelModal>

    <PixelModal
      :visible="showHelp"
      :title="t('review.shortcutsTitle')"
      @close="showHelp = false"
    >
      <div class="help-list">
        <div>
          <kbd>{{ t('review.keySpace') }}</kbd> / <kbd>Enter</kbd>
          {{ t('review.helpReveal') }}
        </div>
        <div v-if="aiCoachEnabled">
          <kbd>A</kbd> {{ t('review.aiCoachAnswer') }}
        </div>
        <div v-if="aiCoachEnabled">
          <kbd>Ctrl</kbd> + <kbd>M</kbd> {{ t('review.aiCoachRecord') }} /
          {{ t('review.aiCoachStop') }}
        </div>
        <div v-if="aiCoachEnabled">
          <kbd>Ctrl</kbd> + <kbd>Enter</kbd> {{ t('review.aiCoachReveal') }}
        </div>
        <div v-if="aiCoachEnabled">
          <kbd>R</kbd> {{ t('review.aiCoachAgain') }} · <kbd>C</kbd>
          {{ t('review.aiCoachCopy') }}
        </div>
        <div>
          <kbd>1</kbd> {{ t('review.again') }} · <kbd>2</kbd>
          {{ t('review.hard') }} · <kbd>3</kbd> {{ t('review.good') }}
        </div>
        <div><kbd>S</kbd> {{ t('review.helpSkip') }}</div>
        <div><kbd>Esc</kbd> {{ t('review.helpEsc') }}</div>
      </div>
    </PixelModal>

    <div
      v-if="editorOpen && current"
      ref="editorEl"
      class="review-editor-layer"
      role="dialog"
      aria-modal="true"
      :aria-label="t('deck.preview.editCard')"
      @click.self="editorOpen = false"
    >
      <div class="review-editor-dialog">
        <CardEditorPanel
          mode="edit"
          :card="current"
          :chapters="[]"
          :default-chapter-id="current.card.chapter_id ?? ''"
          :order="review.index + 1"
          :total="review.queue.length"
          :expandable="false"
          :autofocus="true"
          @close="closeEditor"
          @saved="onReviewCardSaved"
        />
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="contextMenu"
        class="ctx-menu review-context-menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
        @mouseleave="contextMenu = null"
        @contextmenu.prevent
      >
        <button type="button" class="ctx-item" @click="menuEdit">
          {{ t('review.editCard') }}
        </button>
        <button type="button" class="ctx-item" @click="menuReveal">
          {{
            revealed ? t('deck.preview.collapseAnswer') : t('review.viewAnswer')
          }}
        </button>
        <div class="ctx-divider" />
        <button type="button" class="ctx-item" @click="menuSkip">
          {{ t('review.skip') }}
        </button>
        <button type="button" class="ctx-item" @click="menuMarkKnown">
          {{ t('review.markKnown') }}
        </button>
        <button type="button" class="ctx-item is-danger" @click="menuRemove">
          {{ t('review.removeStudy') }}
        </button>
      </div>
    </Teleport>

    <LdToast v-if="toast" :text="toast.text" />
  </div>
</template>

<style scoped>
.review-page {
  --ld-page-max: 820px;
  display: flex;
  flex-direction: column;
  height: 100%;
}

.review-header .deck-select {
  width: 200px;
}

.review-cost {
  margin-left: var(--ld-space-10);
  color: var(--ld-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.review-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ld-space-10);
  padding: var(--ld-space-40);
  color: var(--ld-danger-deep);
}

.review-stage {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  max-width: 1240px;
  min-height: 0;
  margin-inline: auto;
  padding: var(--ld-space-22) var(--ld-page-gutter) var(--ld-space-28);
  container-type: inline-size;
}

.review-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  max-width: 820px;
  min-height: 0;
  margin-inline: auto;
}

.review-body.has-coach {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: var(--ld-space-16);
  align-items: stretch;
  justify-content: center;
  max-width: 1240px;
}

/* 窗口稍窄时先收窄点评栏，而不是立刻改成上下堆叠。 */
@container (min-width: 761px) and (max-width: 940px) {
  .review-body.has-coach {
    grid-template-columns: minmax(0, 1fr) 300px;
    gap: var(--ld-space-12);
  }
}

.review-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.review-coach {
  align-self: start;
  max-height: 100%;
  min-height: 0;
}

/* 作答面板占满右栏高度，和卡片齐平。 */
.review-coach-input {
  align-self: stretch;
  height: 100%;
  max-height: 100%;
}

@media (max-width: 960px) {
  .review-body.has-coach {
    display: flex;
    flex-direction: column;
    max-width: 820px;
    overflow-y: auto;
  }

  .review-main {
    flex: none;
    min-height: 420px;
  }

  .review-coach {
    flex: none;
    max-height: none;
    margin-top: var(--ld-space-10);
    overflow-y: visible;
  }

  .review-coach-input {
    height: auto;
    min-height: 300px;
  }
}

@container (max-width: 760px) {
  .review-body.has-coach {
    display: flex;
    flex-direction: column;
    max-width: 820px;
    overflow-y: auto;
  }

  .review-main {
    flex: none;
    min-height: 420px;
  }

  .review-coach {
    flex: none;
    max-height: none;
    margin-top: var(--ld-space-10);
    overflow-y: visible;
  }

  .review-coach-input {
    height: auto;
    min-height: 300px;
  }
}

/* 窗口高度较小时压缩卡片留白，让点评/录音尽量留在首屏。 */
@media (max-height: 760px) {
  .review-stage {
    padding-top: var(--ld-space-12);
    padding-bottom: var(--ld-space-16);
  }

  .review-card {
    margin-top: var(--ld-space-10);
    padding: var(--ld-space-18) var(--ld-space-22);
  }

  .review-main {
    min-height: 380px;
  }

  .rate-btn {
    min-height: 50px;
  }
}

/* 首屏骨架与真实卡片同尺寸，避免「空白 → 准备中 → 卡片」的跳动。 */
.review-loading {
  position: relative;
}

.boot-status {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.boot-card {
  justify-content: center;
  gap: var(--ld-space-12);
  cursor: default;
}

.boot-line {
  width: min(520px, 72%);
  height: 18px;
  margin-inline: auto;
  background-color: var(--ld-track);
}

.boot-line.is-title {
  width: min(360px, 52%);
  height: 24px;
}

.boot-line.is-short {
  width: min(220px, 34%);
}

.boot-action {
  flex: 1;
  min-height: 46px;
  background-color: var(--ld-track);
  border-radius: var(--ld-radius);
}

.review-progress {
  display: flex;
  align-items: center;
  gap: var(--ld-space-10);
  max-width: 820px;
  width: 100%;
  margin: 0 auto;
}

.progress-track {
  flex: 1;
  height: 8px;
  overflow: hidden;
  background-color: var(--ld-track);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.progress-fill {
  width: 100%;
  height: 100%;
  background-color: var(--ld-accent);
  transform-origin: left center;
  transition: transform var(--ld-dur-move) var(--ld-ease-arrive);
}

.progress-label {
  font-size: var(--ld-fs-caption);
  font-variant-numeric: tabular-nums;
  color: var(--ld-muted);
}

.review-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 820px;
  min-height: 0;
  flex: 1;
  margin: var(--ld-space-16) auto 0;
  padding: var(--ld-space-24) var(--ld-space-28);
  overflow-y: auto;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  cursor: pointer;
  box-shadow:
    inset -2px -2px 0 var(--ld-bevel-dark),
    inset 2px 2px 0 var(--ld-bevel-light);
}

/*
 * 内容不足时垂直居中，超出时 auto 外边距归零，
 * 避免 justify-content: center 把顶部内容顶到滚动区之外。
 */
.card-body {
  width: 100%;
  margin: auto 0;
}

.review-swap-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.review-swap-enter-active {
  transition:
    opacity var(--ld-dur-enter) var(--ld-ease-arrive),
    transform var(--ld-dur-enter) var(--ld-ease-arrive);
}

.review-swap-leave-active {
  transition:
    opacity 100ms var(--ld-ease-feedback),
    transform 100ms var(--ld-ease-feedback);
}

.review-swap-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.card-label {
  margin-bottom: var(--ld-space-8);
  font-size: var(--ld-fs-micro);
  letter-spacing: 2px;
  color: var(--ld-muted);
}

.card-face {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  text-align: center;
}

.review-card .card-face :deep(.markdown-body) {
  width: 100%;
  max-width: 680px;
  font-size: var(--ld-fs-page-title);
  line-height: 1.55;
}

.card-face :deep(p) {
  margin: 0;
}

.card-face :deep(ol),
.card-face :deep(ul) {
  margin: 0;
  padding-left: 0 !important;
  list-style-position: inside;
  text-align: center;
}

.card-face :deep(li) {
  text-align: center;
}

/* markdown 会把列表项内容包成 <p>，inline 后编号才能和文字同处一行。 */
.card-face :deep(li > p) {
  display: inline;
  margin: 0;
}

.card-answer {
  margin-top: var(--ld-space-18);
  padding-top: var(--ld-space-16);
  border-top: var(--ld-stroke-w) dashed var(--ld-line);
  text-align: left;
}

.card-answer :deep(.markdown-body) {
  width: 100%;
  max-width: 680px;
  margin: 0 auto;
  font-size: var(--ld-fs-reading);
  line-height: 1.75;
}

.answer-enter-from {
  opacity: 0;
  transform: translateY(-4px);
}

.answer-enter-active {
  transition:
    opacity var(--ld-dur-feedback) var(--ld-ease-arrive),
    transform var(--ld-dur-feedback) var(--ld-ease-arrive);
}

.answer-leave-active {
  transition:
    opacity 100ms var(--ld-ease-feedback),
    transform 100ms var(--ld-ease-feedback);
}

.answer-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.review-actions {
  display: flex;
  gap: var(--ld-space-10);
  width: 100%;
  max-width: 820px;
  margin: var(--ld-space-14) auto 0;
}

.review-actions-inner {
  display: flex;
  gap: var(--ld-space-10);
  width: 100%;
}

.review-actions-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.review-actions-enter-active {
  transition:
    opacity 140ms var(--ld-ease-arrive),
    transform 140ms var(--ld-ease-arrive);
}

.review-actions-leave-active {
  transition: opacity 100ms var(--ld-ease-feedback);
}

.review-actions-leave-to {
  opacity: 0;
}

.review-reveal-row {
  display: flex;
  gap: var(--ld-space-10);
  width: 100%;
}

.reveal-btn {
  flex: 1;
  min-height: 46px;
}

.coach-open-btn {
  flex: none;
}

.rate-btn {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-height: 58px;
  padding: 6px;
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  cursor: pointer;
  transition:
    transform var(--ld-dur-tap) var(--ld-ease-feedback),
    filter var(--ld-dur-tap) linear;
}

.rate-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.rate-btn:hover {
  filter: brightness(0.97);
}

.rate-btn.is-again {
  border-color: var(--ld-danger);
  background-color: var(--ld-danger-soft);
}

.rate-btn.is-hard {
  border-color: var(--ld-warn);
  background-color: var(--ld-q2-soft);
}

.rate-btn.is-good {
  border-color: var(--ld-accent);
  background-color: var(--ld-accent-soft);
}

.rate-key {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.rate-label {
  font-size: var(--ld-fs-body);
  font-weight: 700;
  color: var(--ld-ink);
}

.rate-interval {
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
}

.card-tools {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--ld-space-8);
  width: 100%;
  max-width: 820px;
  margin: var(--ld-space-12) auto 0;
}

/* 次要操作做成小实底按钮：透明文字压在自定义背景图上看不清。 */
.tool-btn {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding: 4px var(--ld-space-12);
  background-color: var(--ld-surface);
  border: var(--ld-stroke-w) solid var(--ld-stroke);
  border-radius: var(--ld-radius);
  font-size: var(--ld-fs-micro);
  color: var(--ld-text-soft);
  cursor: pointer;
  transition:
    color var(--ld-dur-feedback) var(--ld-ease-feedback),
    border-color var(--ld-dur-feedback) var(--ld-ease-feedback);
}

.tool-btn:hover {
  color: var(--ld-ink);
  border-color: var(--ld-accent);
}

.review-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ld-space-10);
  margin: auto;
  padding: var(--ld-space-32);
  text-align: center;
}

.state-mark {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ld-faint);
}

.state-mark :deep(.pxi) {
  background-color: currentColor;
}

.state-text {
  max-width: 460px;
  font-size: var(--ld-fs-caption);
  line-height: 1.7;
  color: var(--ld-text-soft);
}

.state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--ld-space-8);
  margin-top: var(--ld-space-8);
}

.summary-grid {
  display: flex;
  gap: 1px;
  margin: var(--ld-space-8) 0;
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.summary-item {
  min-width: 96px;
  padding: var(--ld-space-12) var(--ld-space-18);
  background-color: var(--ld-surface);
}

.summary-num {
  font-size: var(--ld-fs-number);
  font-weight: 700;
  color: var(--ld-ink);
}

.summary-label {
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
}

.rating-counts {
  display: flex;
  gap: var(--ld-space-14);
  font-size: var(--ld-fs-caption);
}

.count-good {
  color: var(--ld-accent-deep);
}

.count-hard {
  color: var(--ld-warn-deep);
}

.count-again {
  color: var(--ld-danger-text);
}

.candidate-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 380px;
  overflow-y: auto;
}

.candidate-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ld-space-10);
  width: 100%;
  padding: var(--ld-space-8) var(--ld-space-10);
  background-color: var(--ld-surface);
  border: 1px solid var(--ld-line);
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-ink);
  text-align: left;
  cursor: pointer;
}

.candidate-item:hover {
  border-color: var(--ld-accent);
  background-color: var(--ld-hover);
}

.candidate-front {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.help-list {
  display: flex;
  flex-direction: column;
  gap: var(--ld-space-8);
  font-size: var(--ld-fs-body-sm);
  color: var(--ld-text);
}

.help-list kbd {
  padding: 1px 6px;
  background-color: var(--ld-bg-alt);
  border: 1px solid var(--ld-line);
  border-radius: 3px;
  font-family: inherit;
  font-size: var(--ld-fs-micro);
}

/* 右键菜单里的「编辑卡片」打开的编辑器：盖住整页，保存后回到当前这张卡。 */
.review-editor-layer {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--ld-space-24);
  background-color: var(--ld-mask);
}

.review-context-menu {
  min-width: 170px;
}

.review-editor-dialog {
  width: min(980px, 100%);
  max-height: 90vh;
  overflow-y: auto;
  background-color: var(--ld-bg);
  border: var(--ld-stroke-w) solid var(--ld-line);
  border-radius: var(--ld-radius);
  box-shadow: 0 18px 40px var(--ld-shadow);
}
</style>
