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
import { useReviewStore } from '@/stores/review';
import { useSkillStore } from '@/stores/skill';
import { parseFlashcard } from '@/utils/flashcardMarkdown';
import { confirmModal } from '@/platform/confirm';
import type { Rating } from '@/domain/types';

const review = useReviewStore();
const skill = useSkillStore();
const router = useRouter();
const route = useRoute();

const { decks } = storeToRefs(skill);
const {
  current,
  revealed,
  loading,
  busy,
  finished,
  empty,
  error,
  deckId,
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

const showCandidates = ref(false);
const showHelp = ref(false);
const selectedDeck = ref(deckId.value ?? '');
const cardEl = ref<HTMLElement | null>(null);

// 换卡时回到顶部，避免沿用上一张卡长答案的滚动位置。
watch(
  () => current.value?.card.id,
  () => {
    void nextTick(() => {
      if (cardEl.value) cardEl.value.scrollTop = 0;
    });
  },
);

const deckOptions = computed(() => [
  { value: '', label: '全部技能系' },
  ...decks.value.map((item) => ({
    value: item.deck.id,
    label: `Lv.${item.deckLevel.level} · ${item.deck.name}`,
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
    title: '标记熟识',
    content: '这张卡会排到 180 天后，本轮不再出现。此操作不发 XP。',
    confirmText: '标记',
  });
  if (ok) void review.markKnown();
}

async function removeCard(): Promise<void> {
  const ok = await confirmModal({
    title: '移出学习',
    content: '卡片仍留在原技能系，之后可以重新加入学习卡池。',
    confirmText: '移出',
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

function goSkills(): void {
  void router.push('/skills');
}

function onKeydown(event: KeyboardEvent): void {
  if (showCandidates.value || showHelp.value) {
    if (event.key === 'Escape') {
      showCandidates.value = false;
      showHelp.value = false;
    }
    return;
  }
  if (!current.value || finished.value) return;
  const target = event.target as HTMLElement | null;
  const onControl = target?.closest(
    'button, a[href], input, select, textarea, [contenteditable="true"]',
  );
  if (!onControl && (event.key === ' ' || event.key === 'Enter')) {
    event.preventDefault();
    review.toggleReveal();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    void router.push('/quests');
    return;
  }
  if (!revealed.value) return;
  if (event.key === '1') {
    event.preventDefault();
    void review.rate('again');
  } else if (event.key === '2') {
    event.preventDefault();
    void review.rate('hard');
  } else if (event.key === '3') {
    event.preventDefault();
    void review.rate('good');
  } else if (event.key.toLowerCase() === 's') {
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
  void skill.loadDecks().then(() => {
    const deckQuery =
      typeof route.query.deckId === 'string' ? route.query.deckId : '';
    const nameQuery =
      typeof route.query.name === 'string' ? route.query.name : '';
    selectedDeck.value = deckQuery;
    void review.start(deckQuery || undefined, nameQuery);
  });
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
          新学 {{ budget.newLearned }}/{{ budget.newLimit }} · 复习
          {{ budget.reviewed }}/{{ budget.reviewLimit }}
        </div>
      </div>
      <div class="page-header-actions">
        <SelectMenu
          :model-value="selectedDeck"
          class="deck-select"
          :options="deckOptions"
          label="选择技能系"
          @update:model-value="onDeckChange"
        />
        <PixelButton variant="ghost" size="sm" @click="showHelp = true">
          快捷键
        </PixelButton>
      </div>
    </header>

    <div v-if="loading" class="empty" role="status">正在准备复习队列…</div>

    <div v-else-if="error" class="review-error" role="alert">
      <div>{{ error }}</div>
      <PixelButton variant="ghost" @click="review.restart()">重试</PixelButton>
    </div>

    <div v-else-if="empty" class="review-state">
      <div class="state-mark">
        <PixelIcon name="sparkle" :size="32" aria-hidden="true" />
      </div>
      <div class="empty-title">
        {{
          limitReached
            ? '今日复习已完成'
            : newQuotaReached
              ? '今日新卡已学满'
              : '今天没有待复习卡片'
        }}
      </div>
      <div class="state-text">
        {{
          limitReached
            ? '还有到期卡，明天继续；也可以到设置里调整每日复习上限。'
            : newQuotaReached
              ? '池里还有未学卡片，明天继续；也可以到设置里调整每日新增上限。'
              : '可以先回技能库添加几张，或者下一轮再继续。'
        }}
      </div>
      <div class="state-actions">
        <PixelButton v-if="remainingSlots > 0" @click="openCandidates">
          选择新卡
        </PixelButton>
        <PixelButton variant="ghost" @click="goSkills">返回技能书</PixelButton>
      </div>
    </div>

    <div v-else-if="finished" class="review-state">
      <div class="state-mark">
        <PixelIcon name="sparkle" :size="32" aria-hidden="true" />
      </div>
      <div class="state-text">本轮完成 {{ stats.total }} 张</div>
      <div class="summary-grid">
        <div class="summary-item">
          <div class="summary-num">{{ stats.newCount }}</div>
          <div class="summary-label">新学</div>
        </div>
        <div class="summary-item">
          <div class="summary-num">{{ stats.reviewCount }}</div>
          <div class="summary-label">复习</div>
        </div>
        <div class="summary-item">
          <div class="summary-num">{{ stats.xp }}</div>
          <div class="summary-label">XP</div>
        </div>
      </div>
      <div class="rating-counts">
        <span class="count-good">认识 {{ stats.good }}</span>
        <span class="count-hard">模糊 {{ stats.hard }}</span>
        <span class="count-again">忘记 {{ stats.again }}</span>
        <span v-if="stats.skipped">跳过 {{ stats.skipped }}</span>
      </div>
      <div class="state-actions">
        <PixelButton :disabled="busy" @click="review.restart()">
          再训练一轮
        </PixelButton>
        <PixelButton
          v-if="remainingSlots > 0"
          variant="ghost"
          @click="openCandidates"
        >
          加入 {{ remainingSlots }} 张新卡
        </PixelButton>
        <PixelButton variant="ghost" @click="goSkills">返回技能书</PixelButton>
      </div>
    </div>

    <div v-else-if="current && parsed" class="review-stage">
      <div class="review-progress">
        <div class="progress-track">
          <div
            class="progress-fill"
            :style="{ transform: `scaleX(${progressPercent / 100})` }"
          />
        </div>
        <span class="progress-label">{{ progressLabel }}</span>
        <span v-if="current.isNew" class="chip is-accent">新卡</span>
        <span v-else class="chip">复习</span>
      </div>

      <div
        ref="cardEl"
        class="review-card"
        :class="{ 'is-revealed': revealed }"
        @click="review.toggleReveal()"
      >
        <Transition name="review-swap" mode="out-in">
          <div :key="current.card.id" class="card-body">
            <div class="card-face">
              <div class="card-label">问题</div>
              <MarkdownBody :html="parsed.questionHtml" />
              <FlashcardChoiceList
                v-if="parsed.isChoice"
                :choices="parsed.choices"
                :revealed="revealed"
              />
            </div>

            <Transition name="answer">
              <div v-if="revealed" class="card-answer" aria-live="polite">
                <div class="card-label">答案</div>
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
                  previews.find((p) => p.rating === item.rating)?.intervalText
                }}
              </span>
            </button>
          </div>
          <PixelButton
            v-else
            key="reveal"
            class="reveal-btn"
            @click="review.reveal()"
          >
            揭晓答案（空格）
          </PixelButton>
        </Transition>
      </div>

      <div class="card-tools">
        <button type="button" class="tool-btn" @click="review.skip()">
          跳过 S
        </button>
        <button type="button" class="tool-btn" @click="markKnown">
          标记熟识
        </button>
        <button type="button" class="tool-btn" @click="removeCard">
          移出学习
        </button>
        <button
          v-if="remainingSlots > 0"
          type="button"
          class="tool-btn"
          @click="openCandidates"
        >
          加入新卡
        </button>
      </div>
    </div>

    <PixelModal
      :visible="showCandidates"
      title="选择新卡加入本轮"
      @close="showCandidates = false"
    >
      <div class="candidate-list">
        <div v-if="candidates.length === 0" class="empty">
          没有可加入的新卡。
        </div>
        <button
          v-for="item in candidates"
          :key="item.card.id"
          type="button"
          class="candidate-item"
          @click="addCandidate(item.card.id)"
        >
          <span class="candidate-front">{{ item.card.front }}</span>
          <span class="chip">加入</span>
        </button>
      </div>
    </PixelModal>

    <PixelModal
      :visible="showHelp"
      title="键盘快捷键"
      @close="showHelp = false"
    >
      <div class="help-list">
        <div><kbd>空格</kbd> / <kbd>Enter</kbd> 揭晓答案</div>
        <div><kbd>1</kbd> 忘记 · <kbd>2</kbd> 模糊 · <kbd>3</kbd> 认识</div>
        <div><kbd>S</kbd> 跳过本张</div>
        <div><kbd>Esc</kbd> 关闭弹窗 / 返回</div>
      </div>
    </PixelModal>

    <LdToast v-if="toast" :text="toast.text" />
  </div>
</template>

<style scoped>
.review-page {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.review-header .deck-select {
  width: 200px;
}

.review-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 40px;
  color: var(--ld-danger-deep);
}

.review-stage {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 22px 32px 28px;
}

.review-progress {
  display: flex;
  align-items: center;
  gap: 10px;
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
  margin: 16px auto 0;
  padding: 24px 28px;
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
  margin-bottom: 8px;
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
  margin-top: 18px;
  padding-top: 16px;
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
  gap: 10px;
  width: 100%;
  max-width: 820px;
  margin: 14px auto 0;
}

.review-actions-inner {
  display: flex;
  gap: 10px;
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

.reveal-btn {
  width: 100%;
  min-height: 46px;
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
  justify-content: center;
  gap: 14px;
  width: 100%;
  max-width: 820px;
  margin: 12px auto 0;
}

.tool-btn {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 2px 4px;
  background: transparent;
  border: none;
  font-size: var(--ld-fs-micro);
  color: var(--ld-muted);
  cursor: pointer;
  text-decoration: underline;
}

.tool-btn:hover {
  color: var(--ld-ink);
}

.review-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin: auto;
  padding: 32px;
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
  gap: 8px;
  margin-top: 8px;
}

.summary-grid {
  display: flex;
  gap: 1px;
  margin: 8px 0;
  border: var(--ld-stroke-w) solid var(--ld-stroke);
}

.summary-item {
  min-width: 96px;
  padding: 12px 18px;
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
  gap: 14px;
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
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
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
  gap: 8px;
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
</style>
