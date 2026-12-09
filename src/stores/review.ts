import { computed, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import {
  markCardKnown,
  recordReview,
  setCardsStudyPool,
  setCardStudyPool,
} from '@/data/commands';
import {
  filterExistingCardIds,
  getNewCardsByIds,
  getReviewBudget,
  getReviewQueue,
  listNewCardCandidates,
  pruneRemovedCards,
  type NewCardCandidate,
  type ReviewBudget,
  type ReviewQueueItem,
} from '@/data/services/reviewQueue';
import { useToast } from '@/composables/useToast';
import { getDeck } from '@/data/services/deckService';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { createFsrsScheduler } from '@/domain/scheduler';
import { DAY_MS, MINUTE_MS, localDate } from '@/domain/time';
import type { MemorySnapshot, Rating } from '@/domain/types';
import { xpForReview } from '@/domain/xp';
import { makeCommandContext } from '@/platform/appContext';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { t } from '@/i18n';
import { currentUiText } from '@/i18n/uiMode';
import { useSettingsStore } from '@/stores/settings';
import { ratingLabel } from '@/utils/cardFormat';
import { messageOf } from '@/utils/error';

export interface RatingPreview {
  rating: Rating;
  label: string;
  intervalText: string;
  xpText: string;
}

export interface ReviewSummary {
  total: number;
  newCount: number;
  reviewCount: number;
  good: number;
  hard: number;
  again: number;
  skipped: number;
  markedKnown: number;
  removed: number;
  xp: number;
}

function emptySummary(): ReviewSummary {
  return {
    total: 0,
    newCount: 0,
    reviewCount: 0,
    good: 0,
    hard: 0,
    again: 0,
    skipped: 0,
    markedKnown: 0,
    removed: 0,
    xp: 0,
  };
}

function intervalText(dueAt: number, now: number): string {
  const diff = Math.max(0, dueAt - now);
  if (diff < DAY_MS) {
    return t('deck.cardFormat.inMinutes', {
      count: Math.max(1, Math.round(diff / MINUTE_MS)),
    });
  }
  return t('deck.cardFormat.inDays', {
    count: Math.max(1, Math.round(diff / DAY_MS)),
  });
}

export const useReviewStore = defineStore('review', () => {
  const settings = useSettingsStore();
  const db = shallowRef<AppDatabase | null>(null);
  const queue = ref<ReviewQueueItem[]>([]);
  const candidates = ref<NewCardCandidate[]>([]);
  const budget = ref<ReviewBudget>({
    newLimit: 10,
    newLearned: 0,
    reviewLimit: 100,
    reviewed: 0,
    remainingReviews: 100,
    dueCount: 0,
    newPoolCount: 0,
  });
  const index = ref(0);
  /** 已揭晓答案的卡片 id；切卡时清空，保证补位卡不会继承答案 */
  const revealedCardId = ref('');
  const loading = ref(false);
  const busy = ref(false);
  const started = ref(false);
  const finished = ref(false);
  const empty = ref(false);
  const error = ref('');
  const deckId = ref<string | undefined>(undefined);
  const deckName = ref('');
  const stats = ref<ReviewSummary>(emptySummary());
  const { toast, showToast } = useToast();
  const levelUp = ref<{
    from: number;
    to: number;
    xp: number;
    source: string;
  } | null>(null);

  const current = computed(() => queue.value[index.value] ?? null);
  const revealed = computed(() => {
    const item = current.value;
    return !!item && revealedCardId.value === item.card.id;
  });
  /** 队列里还没评分的新卡 */
  const pendingNewInQueue = computed(
    () => queue.value.slice(index.value).filter((item) => item.isNew).length,
  );
  /** 今日还能再加几张新卡：受当天新学额度约束 */
  const remainingSlots = computed(() =>
    Math.max(
      0,
      budget.value.newLimit - budget.value.newLearned - pendingNewInQueue.value,
    ),
  );
  /** 到期卡还在，但今天的复习额度已经用完 */
  const limitReached = computed(
    () => budget.value.dueCount > 0 && budget.value.remainingReviews <= 0,
  );
  /** 今天的新卡量学满了，池里还有没学的 */
  const newQuotaReached = computed(
    () =>
      budget.value.newLimit - budget.value.newLearned <= 0 &&
      budget.value.newPoolCount > 0,
  );
  const progressLabel = computed(() => {
    if (queue.value.length === 0) return '0 / 0';
    return `${Math.min(index.value + 1, queue.value.length)} / ${queue.value.length}`;
  });

  const previews = computed<RatingPreview[]>(() => {
    const item = current.value;
    if (!item) return [];

    const snapshot: MemorySnapshot = {
      lastIntervalDays: item.state.last_interval_days,
      lastRating: (item.state.last_rating as Rating | null) ?? null,
      scheduleId: item.state.schedule_id,
      dueAt: item.state.due_at,
      stability: item.state.stability,
      difficulty: item.state.difficulty,
      reviewCount: item.state.review_count,
      lapses: item.state.fsrs_lapses ?? 0,
      fsrsState: item.state.fsrs_state,
      lastReviewedAt: item.state.fsrs_last_review,
    };
    const now = Date.now();
    const scheduler = createFsrsScheduler(settings.settings.targetRetention);
    const text = currentUiText();
    const xp = xpForReview();

    return (['again', 'hard', 'good'] as Rating[]).map((rating) => {
      const result = scheduler.schedule({
        rating,
        state: snapshot,
        now,
        newScheduleId: () => 'preview',
      });
      return {
        rating,
        label: ratingLabel(rating),
        intervalText: intervalText(result.dueAt, now),
        xpText: text.previewXp(item.rewarded, xp),
      };
    });
  });

  async function ensureDb(): Promise<AppDatabase> {
    if (!db.value) db.value = await getDatabase();
    return db.value;
  }

  /** 评完一张卡后刷新今日额度；失败不影响本轮评分 */
  async function refreshBudget(): Promise<void> {
    try {
      const database = await ensureDb();
      const now = Date.now();
      budget.value = await getReviewBudget(database, {
        now,
        today: localDate(now, getTimeZone()),
        deckId: deckId.value || undefined,
      });
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  async function start(nextDeckId?: string, nextDeckName = ''): Promise<void> {
    loading.value = true;
    error.value = '';
    started.value = true;
    finished.value = false;
    empty.value = false;
    /**
     * 已经有可见卡片时先留着，等新队列到了再替换。
     * 一进入页面就清空会先闪一帧空白/上一轮总结，再切成「准备中」。
     */
    if (!current.value) {
      queue.value = [];
      index.value = 0;
      revealedCardId.value = '';
    }
    candidates.value = [];
    stats.value = emptySummary();
    levelUp.value = null;
    deckId.value = nextDeckId;
    deckName.value = nextDeckName;

    try {
      const database = await ensureDb();
      await settings.load();

      if (nextDeckId) {
        if (!deckName.value) {
          const deck = await getDeck(database, nextDeckId);
          deckName.value = deck?.name ?? '';
        }
      }

      const now = Date.now();
      const today = localDate(now, getTimeZone());
      budget.value = await getReviewBudget(database, {
        now,
        today,
        deckId: nextDeckId,
      });
      const nextQueue = await getReviewQueue(database, {
        now,
        today,
        deckId: nextDeckId,
      });
      queue.value = nextQueue;
      index.value = 0;
      // 不主动收起答案：同一张卡重新进入时保留揭晓状态，避免答案闪一下。
      empty.value = nextQueue.length === 0;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loading.value = false;
    }
  }

  function reveal(): void {
    if (loading.value) return;
    if (current.value) revealedCardId.value = current.value.card.id;
  }

  function toggleReveal(): void {
    const item = current.value;
    if (!item || loading.value) return;
    revealedCardId.value =
      revealedCardId.value === item.card.id ? '' : item.card.id;
  }

  function advance(): void {
    index.value += 1;
    revealedCardId.value = '';
    if (index.value >= queue.value.length) {
      finished.value = true;
    }
  }

  function skip(): void {
    if (!current.value || busy.value || loading.value) return;
    stats.value.skipped += 1;
    showToast(currentUiText().skippedToast);
    advance();
  }

  async function markKnown(): Promise<void> {
    const item = current.value;
    if (!item || busy.value || loading.value) return;
    busy.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      await markCardKnown(database, makeCommandContext(), item.card.id);
      stats.value.markedKnown += 1;
      showToast(t('review.knownToast'));
      advance();
      void refreshBudget();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      busy.value = false;
    }
  }

  /**
   * 清理本轮队列里已被删除的卡片（例如在卡组页删掉了卡片/卡组）。
   * 回到复习页或窗口重新聚焦时调用，避免评分时反复报 CARD_NOT_FOUND。
   */
  async function dropDeletedCards(): Promise<void> {
    if (queue.value.length === 0) return;
    try {
      const database = await ensureDb();
      const currentQueue = queue.value;
      const existing = await filterExistingCardIds(
        database,
        currentQueue.map((item) => item.card.id),
      );
      if (existing.size === currentQueue.length) return;

      const pruned = pruneRemovedCards(
        currentQueue.map((item) => item.card.id),
        index.value,
        existing,
      );
      queue.value = pruned.kept.flatMap((position) => {
        const item = currentQueue[position];
        return item ? [item] : [];
      });
      index.value = pruned.index;
      revealedCardId.value = '';
      empty.value = queue.value.length === 0;
      finished.value = index.value >= queue.value.length;
      if (pruned.removed > 0) error.value = '';
      await refreshBudget();
    } catch {
      // 校验失败时保留原队列，按正常流程继续评分会给出错误提示
    }
  }

  async function removeFromStudy(): Promise<void> {
    const item = current.value;
    if (!item || busy.value || loading.value) return;
    busy.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      await setCardStudyPool(
        database,
        makeCommandContext(),
        item.card.id,
        false,
      );
      stats.value.removed += 1;
      showToast(currentUiText().removedToast);
      advance();
      void refreshBudget();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      busy.value = false;
    }
  }

  function switchDeck(deckId: string | undefined, name: string): Promise<void> {
    return start(deckId, name);
  }

  async function loadCandidates(): Promise<void> {
    try {
      const database = await ensureDb();
      await refreshBudget();
      const inQueue = new Set(queue.value.map((item) => item.card.id));
      const items = await listNewCardCandidates(database, {
        deckId: deckId.value || undefined,
      });
      candidates.value = items.filter((item) => !inQueue.has(item.card.id));
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  async function appendNewCards(ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    try {
      const database = await ensureDb();
      const items = await getNewCardsByIds(database, ids);
      if (items.length === 0) return 0;
      // 选卡加入本轮的同时加入学习卡池，返回卡组后仍显示已加入。
      await setCardsStudyPool(
        database,
        makeCommandContext(),
        items.map((item) => item.card.id),
        true,
      );
      queue.value = [...queue.value, ...items];
      const appended = new Set(items.map((item) => item.card.id));
      candidates.value = candidates.value.filter(
        (item) => !appended.has(item.card.id),
      );
      empty.value = false;
      finished.value = false;
      revealedCardId.value = '';
      return items.length;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return 0;
    }
  }

  async function rate(rating: Rating): Promise<void> {
    const item = current.value;
    if (!item || busy.value || loading.value) return;

    busy.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      const result = await recordReview(database, makeCommandContext(), {
        cardId: item.card.id,
        rating,
      });

      stats.value.total += 1;
      if (item.isNew) stats.value.newCount += 1;
      else stats.value.reviewCount += 1;
      stats.value[rating] += 1;
      stats.value.xp += result.xp;

      if (result.xp > 0) {
        showToast(currentUiText().reviewedToast(result.xp));
      } else {
        showToast(currentUiText().alreadyRecorded);
      }

      if (result.level.level > result.levelBefore.level) {
        const source =
          item.card.front.length > 24
            ? `${item.card.front.slice(0, 24)}…`
            : item.card.front;
        levelUp.value = {
          from: result.levelBefore.level,
          to: result.level.level,
          xp: result.xp,
          source,
        };
      }

      advance();
      void refreshBudget();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      busy.value = false;
    }
  }

  function restart(): Promise<void> {
    return start(deckId.value, deckName.value);
  }

  function dismissLevelUp(): void {
    levelUp.value = null;
  }

  /** 复习中原地编辑后，把队列里的同一张卡换成新内容，不打断本轮进度。 */
  function updateCurrentCard(front: string, back: string): void {
    const item = current.value;
    if (!item) return;
    const cardId = item.card.id;
    const now = Date.now();
    for (const row of queue.value) {
      if (row.card.id !== cardId) continue;
      row.card.front = front;
      row.card.back = back;
      row.card.updated_at = now;
    }
    for (const row of candidates.value) {
      if (row.card.id !== cardId) continue;
      row.card.front = front;
      row.card.back = back;
      row.card.updated_at = now;
    }
  }

  return {
    queue,
    candidates,
    budget,
    remainingSlots,
    limitReached,
    newQuotaReached,
    index,
    current,
    revealed,
    revealedCardId,
    loading,
    busy,
    started,
    finished,
    empty,
    error,
    deckId,
    deckName,
    stats,
    toast,
    levelUp,
    progressLabel,
    previews,
    start,
    reveal,
    toggleReveal,
    rate,
    skip,
    markKnown,
    dropDeletedCards,
    removeFromStudy,
    switchDeck,
    loadCandidates,
    appendNewCards,
    restart,
    dismissLevelUp,
    updateCurrentCard,
  };
});
