import type { CardRow, MemoryStateRow } from '../rows';
import type { RawSql } from '../driver';
import type { AppDatabase } from '../sqlite/appDatabase';
import { getMetaNumber } from '../commands/common';
import { REVIEW_PER_NEW } from './settingsService';
import { loadMemoryStateMap } from './cardState';

export interface ReviewQueueItem {
  card: CardRow;
  state: MemoryStateRow;
  isNew: boolean;
  /** 当前 schedule 是否已经发过 XP（10 分钟重试等） */
  rewarded: boolean;
}

export interface NewCardCandidate extends ReviewQueueItem {
  deckName: string;
  chapterName: string | null;
}

export interface ReviewQueueOptions {
  now: number;
  /** 本地日期 YYYY-MM-DD，用于统计今日新学与复习 */
  today: string;
  deckId?: string;
}

export interface ReviewBudget {
  /** 每天新学上限 */
  newLimit: number;
  /** 今日已首学的卡数 */
  newLearned: number;
  /** 每日复习上限（自动模式下 = 新学 × 10） */
  reviewLimit: number;
  /** 今日已复习的到期卡数（按卡去重，不含今天首次学习的卡） */
  reviewed: number;
  /** 今日还能复习几张到期卡 */
  remainingReviews: number;
  /** 学习卡池里已到期的卡数，不受上限截断 */
  dueCount: number;
  /** 学习卡池里还没学过的卡数，队列补位用 */
  newPoolCount: number;
}

/**
 * 今日额度：
 * - 新学按「今天首次学习的卡」统计，每天最多 newLimit 张，积压不叠加；
 * - 复习按「今天复习过的到期卡」去重统计，首次学习的卡不算复习；
 * - 固定复习优先：新学也占用复习额度，到期多了新卡自动让路。
 */
async function computeBudget(
  tx: RawSql,
  options: ReviewQueueOptions,
): Promise<ReviewBudget> {
  const newLimit = await getMetaNumber(tx, 'new_card_daily_limit', 10);
  const reviewAuto = (await getMetaNumber(tx, 'review_limit_auto', 1)) !== 0;
  const reviewLimit = reviewAuto
    ? newLimit * REVIEW_PER_NEW
    : await getMetaNumber(tx, 'review_daily_limit', 100);

  const learned = await tx.get<{ n: number }>(
    `SELECT COUNT(*) AS n
     FROM memory_state m
     JOIN card c ON c.id = m.card_id
     WHERE c.deleted_at IS NULL AND m.first_review_local_date = ?`,
    [options.today],
  );

  const reviewed = await tx.get<{ n: number }>(
    `SELECT COUNT(DISTINCT r.card_id) AS n
     FROM review r
     JOIN memory_state m ON m.card_id = r.card_id
     JOIN card c ON c.id = r.card_id AND c.deleted_at IS NULL
     WHERE r.local_date = ?
       AND (m.first_review_local_date IS NULL OR m.first_review_local_date <> ?)`,
    [options.today, options.today],
  );

  const deckClause = options.deckId ? 'AND c.deck_id = ?' : '';
  const deckParams = options.deckId ? [options.deckId] : [];
  const due = await tx.get<{ n: number }>(
    `SELECT COUNT(*) AS n
     FROM memory_state m
     JOIN card c ON c.id = m.card_id
     WHERE c.deleted_at IS NULL
       AND m.in_study_pool = 1
       AND m.due_at IS NOT NULL
       AND m.due_at <= ?
       ${deckClause}`,
    [options.now, ...deckParams],
  );

  const poolNew = await tx.get<{ n: number }>(
    `SELECT COUNT(*) AS n
     FROM memory_state m
     JOIN card c ON c.id = m.card_id
     WHERE c.deleted_at IS NULL
       AND m.in_study_pool = 1
       AND m.review_count = 0
       AND m.due_at IS NULL
       ${deckClause}`,
    deckParams,
  );

  const newLearned = Number(learned?.n ?? 0);
  const reviewedToday = Number(reviewed?.n ?? 0);
  const reviewUsed = reviewedToday + newLearned;

  return {
    newLimit,
    newLearned,
    reviewLimit,
    reviewed: reviewedToday,
    remainingReviews: Math.max(0, reviewLimit - reviewUsed),
    dueCount: Number(due?.n ?? 0),
    newPoolCount: Number(poolNew?.n ?? 0),
  };
}

export async function getReviewBudget(
  db: AppDatabase,
  options: ReviewQueueOptions,
): Promise<ReviewBudget> {
  return db.read((tx) => computeBudget(tx, options));
}

export interface TodayPlan {
  /** 今天会出的到期卡 */
  due: number;
  /** 今天会出的新卡 */
  newCards: number;
  total: number;
}

/** 「开始训练」今天实际会拿到多少张：与 getReviewQueue 的取卡规则一致。 */
export async function getTodayPlan(
  db: AppDatabase,
  options: ReviewQueueOptions,
): Promise<TodayPlan> {
  return db.read(async (tx) => {
    const budget = await computeBudget(tx, options);
    const due = Math.min(budget.dueCount, budget.remainingReviews);
    const newRoom = Math.max(0, budget.newLimit - budget.newLearned);
    const reviewLeft = Math.max(0, budget.remainingReviews - due);
    const newCards = Math.min(budget.newPoolCount, newRoom, reviewLeft);
    return { due, newCards, total: due + newCards };
  });
}

/**
 * 复习优先：到期卡先取，剩余额度补入池内未学卡。
 * 每天最多学「每天新学」张新卡，前一天没学完的顺延、不叠加；
 * 新学也占用复习额度，到期多时新卡自动让路。
 */
export async function getReviewQueue(
  db: AppDatabase,
  options: ReviewQueueOptions,
): Promise<ReviewQueueItem[]> {
  return db.read(async (tx) => {
    const budget = await computeBudget(tx, options);
    const dueTake = Math.min(budget.dueCount, budget.remainingReviews);
    /** 今天还能学几张新卡：每天最多 newLimit 张，积压不叠加 */
    const newLearningRoom = Math.max(0, budget.newLimit - budget.newLearned);
    const deckClause = options.deckId ? 'AND c.deck_id = ?' : '';
    const deckParams = options.deckId ? [options.deckId] : [];

    if (dueTake <= 0 && (budget.newPoolCount <= 0 || newLearningRoom <= 0)) {
      return [];
    }

    const due =
      dueTake > 0
        ? await tx.all<{ card_id: string }>(
            `SELECT m.card_id
             FROM memory_state m
             JOIN card c ON c.id = m.card_id
             WHERE c.deleted_at IS NULL
               AND m.in_study_pool = 1
               AND m.due_at IS NOT NULL
               AND m.due_at <= ?
               ${deckClause}
             ORDER BY m.due_at ASC
             LIMIT ?`,
            [options.now, ...deckParams, dueTake],
          )
        : [];

    const dueIds = due.map((row) => row.card_id);
    const reviewLeft = Math.max(0, budget.remainingReviews - dueIds.length);
    const newTake = Math.min(budget.newPoolCount, newLearningRoom, reviewLeft);

    const fresh =
      newTake > 0
        ? await tx.all<{ card_id: string }>(
            `SELECT m.card_id
             FROM memory_state m
             JOIN card c ON c.id = m.card_id
             WHERE c.deleted_at IS NULL
               AND m.in_study_pool = 1
               AND m.review_count = 0
               AND m.due_at IS NULL
               ${deckClause}
             ORDER BY c.created_at ASC, c.sort_order ASC, c.rowid ASC
             LIMIT ?`,
            [...deckParams, newTake],
          )
        : [];

    const newIds = fresh.map((row) => row.card_id);
    if (dueIds.length === 0 && newIds.length === 0) return [];

    const dueItems = dueIds.length > 0 ? await loadItems(tx, dueIds) : [];
    const newItems = newIds.length > 0 ? await loadItems(tx, newIds) : [];

    return [
      ...dueItems.map((item) => ({ ...item, isNew: false })),
      ...newItems.map((item) => ({ ...item, isNew: true })),
    ];
  });
}

/**
 * 选卡面板候选：未学、未到期的卡片。
 * 全局选卡时按技能系/章节分组，单技能系选卡时只返回该技能系。
 * 选卡只安排学习顺序，不设每日上限；每天真正学多少由队列决定。
 */
export async function listNewCardCandidates(
  db: AppDatabase,
  options: { deckId?: string; limit?: number } = {},
): Promise<NewCardCandidate[]> {
  return db.read(async (tx) => {
    const limit = Math.max(1, Math.min(options.limit ?? 200, 500));
    const deckClause = options.deckId ? 'AND c.deck_id = ?' : '';
    const params = options.deckId ? [options.deckId, limit] : [limit];
    const rows = await tx.all<
      CardRow & { deck_name: string; chapter_name: string | null }
    >(
      `SELECT c.*, d.name AS deck_name, ch.name AS chapter_name
       FROM card c
       JOIN memory_state m ON m.card_id = c.id
       JOIN deck d ON d.id = c.deck_id AND d.deleted_at IS NULL
       LEFT JOIN deck ch ON ch.id = c.chapter_id AND ch.deleted_at IS NULL
       WHERE c.deleted_at IS NULL
         AND m.review_count = 0
         AND m.due_at IS NULL
         ${deckClause}
       ORDER BY c.created_at ASC, c.rowid ASC
       LIMIT ?`,
      params,
    );

    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const stateById = await loadMemoryStateMap(tx, ids);

    return rows.flatMap((row) => {
      const state = stateById.get(row.id);
      if (!state) return [];
      return [
        {
          card: row,
          state,
          isNew: true,
          rewarded: false,
          deckName: row.deck_name,
          chapterName: row.chapter_name,
        },
      ];
    });
  });
}

/**
 * 返回仍然存在（未 tombstone）的卡片 id。
 * 复习会话是内存快照，期间卡片/技能系可能被删除，回到页面时用它清理队列。
 */
export async function filterExistingCardIds(
  db: AppDatabase,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  return db.read(async (tx) => {
    const placeholders = ids.map(() => '?').join(',');
    const rows = await tx.all<{ id: string }>(
      `SELECT id FROM card
       WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
      ids,
    );
    return new Set(rows.map((row) => row.id));
  });
}

export interface PrunedQueueIndexes {
  /** 删除后仍在队列中的原下标，按原顺序 */
  kept: number[];
  /** 当前卡在删除后队列中的位置（可能等于队列长度表示已结束） */
  index: number;
  /** 被移除的卡片数 */
  removed: number;
}

/**
 * 计算从复习队列移除已删卡后的下标变化：
 * 当前卡被删时，下一张顺位补上；当前卡之前的卡被删时，下标前移。
 */
export function pruneRemovedCards(
  cardIds: readonly string[],
  index: number,
  existing: ReadonlySet<string>,
): PrunedQueueIndexes {
  const kept: number[] = [];
  let removedBefore = 0;
  let removed = 0;
  for (let position = 0; position < cardIds.length; position += 1) {
    const id = cardIds[position];
    if (id !== undefined && existing.has(id)) {
      kept.push(position);
    } else {
      removed += 1;
      if (position < index) removedBefore += 1;
    }
  }
  return {
    kept,
    index: Math.max(0, Math.min(index - removedBefore, kept.length)),
    removed,
  };
}

/** 选卡后把指定卡片加入当前队列。 */
export async function getNewCardsByIds(
  db: AppDatabase,
  ids: readonly string[],
): Promise<ReviewQueueItem[]> {
  if (ids.length === 0) return [];
  return db.read(async (tx) => {
    const placeholders = ids.map(() => '?').join(',');
    const items = await loadItems(tx, ids, placeholders);
    return items.map((item) => ({ ...item, isNew: true }));
  });
}

async function loadItems(
  tx: RawSql,
  ids: readonly string[],
  placeholders = ids.map(() => '?').join(','),
): Promise<Array<{ card: CardRow; state: MemoryStateRow; rewarded: boolean }>> {
  const stateById = await loadMemoryStateMap(tx, ids);
  const cards = await tx.all<CardRow>(
    `SELECT * FROM card WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
    ids,
  );
  const cardById = new Map(cards.map((card) => [card.id, card]));

  const rewardKeys = [...stateById.values()]
    .filter((state) => state.schedule_id)
    .map((state) => `review:${state.card_id}:${state.schedule_id}`);
  const rewarded = new Set<string>();
  if (rewardKeys.length > 0) {
    const rewardPlaceholders = rewardKeys.map(() => '?').join(',');
    const rewardRows = await tx.all<{ dedupe_key: string }>(
      `SELECT e.dedupe_key FROM action_event e
       WHERE e.xp > 0
         AND e.dedupe_key IN (${rewardPlaceholders})
         AND NOT EXISTS (
           SELECT 1 FROM action_event r WHERE r.reverses_event_id = e.event_id
         )`,
      rewardKeys,
    );
    for (const row of rewardRows) rewarded.add(row.dedupe_key);
  }

  return ids.flatMap((id) => {
    const state = stateById.get(id);
    const card = cardById.get(id);
    if (!state || !card) return [];
    const rewardKey = state.schedule_id
      ? `review:${state.card_id}:${state.schedule_id}`
      : '';
    return [
      {
        card,
        state,
        rewarded: rewardKey !== '' && rewarded.has(rewardKey),
      },
    ];
  });
}
