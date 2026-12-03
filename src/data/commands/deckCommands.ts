import type { CardRow, DeckRow } from '../rows';
import type { RawSql } from '../driver';
import type { AppDatabase } from '../sqlite/appDatabase';
import type { BuiltinDeck } from '../builtinDecks';
import { createCard } from './cardCommands';
import { enqueue, type CommandContext } from './common';

export interface CreateDeckInput {
  name: string;
  parentId?: string | null;
  groupId?: string | null;
  builtinId?: string | null;
  builtinVersion?: number;
}

export async function createDeck(
  db: AppDatabase,
  ctx: CommandContext,
  input: CreateDeckInput,
): Promise<DeckRow> {
  const name = input.name.trim();
  if (!name) throw new Error('DECK_NAME_REQUIRED');

  const row: DeckRow = {
    id: ctx.newId(ctx.now),
    name,
    parent_id: input.parentId ?? null,
    group_id: input.groupId ?? null,
    builtin_id: input.builtinId ?? null,
    builtin_version: input.builtinVersion ?? 0,
    sort_order: 0,
    created_at: ctx.now,
    updated_at: ctx.now,
    updated_by: ctx.deviceId,
    deleted_at: null,
    rev: 1,
  };

  await db.write(async (tx) => {
    const parentId = input.parentId ?? null;
    if (parentId) {
      const parent = await tx.get<DeckRow>(
        'SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL',
        [parentId],
      );
      if (!parent) throw new Error('PARENT_DECK_NOT_FOUND');
    }

    const order = await tx.get<{ n: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n
       FROM deck
       WHERE deleted_at IS NULL
         AND ((parent_id IS NULL AND ? IS NULL) OR parent_id = ?)`,
      [parentId, parentId],
    );
    row.sort_order = Number(order?.n ?? 0);

    await tx.exec(
      `INSERT INTO deck (
         id, name, parent_id, group_id, builtin_id, builtin_version,
         sort_order, created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        row.id,
        row.name,
        row.parent_id,
        row.group_id,
        row.builtin_id,
        row.builtin_version,
        row.sort_order,
        row.created_at,
        row.updated_at,
        row.updated_by,
        row.deleted_at,
        row.rev,
      ],
    );
    await enqueue(tx, 'entity', `deck:${row.id}`, ctx.now);
  });

  return row;
}

export interface UpdateDeckInput {
  deckId: string;
  name: string;
}

export async function updateDeck(
  db: AppDatabase,
  ctx: CommandContext,
  input: UpdateDeckInput,
): Promise<DeckRow> {
  const name = input.name.trim();
  if (!name) throw new Error('DECK_NAME_REQUIRED');

  return db.write(async (tx) => {
    const deck = await tx.get<DeckRow>(
      'SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL',
      [input.deckId],
    );
    if (!deck) throw new Error('DECK_NOT_FOUND');

    await tx.exec(
      `UPDATE deck
       SET name = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [name, ctx.now, ctx.deviceId, deck.id],
    );
    await enqueue(tx, 'entity', `deck:${deck.id}`, ctx.now);

    return {
      ...deck,
      name,
      updated_at: ctx.now,
      updated_by: ctx.deviceId,
      rev: deck.rev + 1,
    };
  });
}

/** 更新技能系的内置来源与版本，用于旧数据回填和内容更新。 */
export async function setDeckBuiltinSource(
  db: AppDatabase,
  ctx: CommandContext,
  input: { deckId: string; builtinId: string | null; builtinVersion: number },
): Promise<void> {
  await db.write(async (tx) => {
    await tx.exec(
      `UPDATE deck
       SET builtin_id = ?, builtin_version = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ? AND deleted_at IS NULL`,
      [
        input.builtinId,
        input.builtinVersion,
        ctx.now,
        ctx.deviceId,
        input.deckId,
      ],
    );
    await enqueue(tx, 'entity', `deck:${input.deckId}`, ctx.now);
  });
}

/**
 * 用内置牌组内容创建技能系。
 * 卡片带 chapter 时，先按首次出现顺序建分支，再把卡片挂到对应分支。
 */
export async function createDeckFromBuiltin(
  db: AppDatabase,
  ctx: CommandContext,
  item: BuiltinDeck,
  options: { name?: string; version?: number } = {},
): Promise<DeckRow> {
  const deck = await createDeck(db, ctx, {
    name: options.name ?? item.name,
    builtinId: item.id,
    builtinVersion: options.version ?? item.version ?? 1,
  });

  const chapterIds = new Map<string, string>();
  for (const card of item.cards) {
    const chapterName = card.chapter?.trim() ?? '';
    let chapterId: string | null = null;
    if (chapterName) {
      const cached = chapterIds.get(chapterName);
      if (cached) {
        chapterId = cached;
      } else {
        const chapter = await createDeck(db, ctx, {
          name: chapterName,
          parentId: deck.id,
        });
        chapterIds.set(chapterName, chapter.id);
        chapterId = chapter.id;
      }
    }
    await createCard(db, ctx, {
      deckId: deck.id,
      chapterId,
      front: card.front,
      back: card.back,
    });
  }

  return deck;
}

/** 删除牌组时一并 tombstone 其下卡片，复习历史与经验保留。返回删除的卡片数。 */ export async function deleteDeck(
  db: AppDatabase,
  ctx: CommandContext,
  deckId: string,
): Promise<number> {
  return db.write(async (tx) => {
    const deck = await tx.get<DeckRow>(
      'SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL',
      [deckId],
    );
    if (!deck) return 0;

    const cards = await tx.all<{ id: string }>(
      'SELECT id FROM card WHERE deck_id = ? AND deleted_at IS NULL',
      [deckId],
    );

    await tx.exec(
      `UPDATE deck
       SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [ctx.now, ctx.now, ctx.deviceId, deckId],
    );
    await enqueue(tx, 'entity', `deck:${deckId}`, ctx.now);

    for (const card of cards) {
      await tx.exec(
        `UPDATE card
         SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [ctx.now, ctx.now, ctx.deviceId, card.id],
      );
      await enqueue(tx, 'entity', `card:${card.id}`, ctx.now);
    }

    const chapters = await tx.all<{ id: string }>(
      'SELECT id FROM deck WHERE parent_id = ? AND deleted_at IS NULL',
      [deckId],
    );
    for (const chapter of chapters) {
      await tx.exec(
        `UPDATE deck
         SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [ctx.now, ctx.now, ctx.deviceId, chapter.id],
      );
      await enqueue(tx, 'entity', `deck:${chapter.id}`, ctx.now);
    }

    return cards.length;
  });
}

/** 删除技能分支，卡片回到未分组，历史与经验保留。返回取消分组的卡片数。 */
export async function deleteChapter(
  db: AppDatabase,
  ctx: CommandContext,
  chapterId: string,
): Promise<number> {
  return db.write(async (tx) => {
    const chapter = await tx.get<DeckRow>(
      `SELECT * FROM deck
       WHERE id = ? AND parent_id IS NOT NULL AND deleted_at IS NULL`,
      [chapterId],
    );
    if (!chapter) return 0;

    const cards = await tx.all<{ id: string }>(
      'SELECT id FROM card WHERE chapter_id = ? AND deleted_at IS NULL',
      [chapterId],
    );

    await tx.exec(
      `UPDATE deck
       SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [ctx.now, ctx.now, ctx.deviceId, chapterId],
    );
    await enqueue(tx, 'entity', `deck:${chapterId}`, ctx.now);

    for (const card of cards) {
      await tx.exec(
        `UPDATE card
         SET chapter_id = NULL, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [ctx.now, ctx.deviceId, card.id],
      );
      await enqueue(tx, 'entity', `card:${card.id}`, ctx.now);
    }

    return cards.length;
  });
}

type MoveScopeKind = 'card' | 'deck' | 'chapter';

interface MoveRow {
  id: string;
  deck_id?: string;
  parent_id?: string | null;
  chapter_id?: string | null;
}

/** 兄弟节点上移/下移的公共流程：取当前行 → 取同组列表 → 交换位置 → 重排。 */
async function moveWithin(
  tx: RawSql,
  ctx: CommandContext,
  kind: MoveScopeKind,
  id: string,
  direction: MoveDirection,
): Promise<boolean> {
  const table = kind === 'card' ? 'card' : 'deck';
  const entity = kind === 'card' ? 'card' : 'deck';

  let rowSql: string;
  let siblingsSql: string;
  if (kind === 'card') {
    rowSql = `SELECT id, deck_id, chapter_id FROM card
              WHERE id = ? AND deleted_at IS NULL`;
    siblingsSql = `SELECT id, sort_order FROM card
                   WHERE deck_id = ? AND deleted_at IS NULL
                     AND ((chapter_id IS NULL AND ? IS NULL) OR chapter_id = ?)
                   ORDER BY sort_order ASC, created_at ASC, rowid ASC`;
  } else if (kind === 'deck') {
    rowSql = `SELECT id FROM deck
              WHERE id = ? AND parent_id IS NULL AND deleted_at IS NULL`;
    siblingsSql = `SELECT id, sort_order FROM deck
                   WHERE parent_id IS NULL AND deleted_at IS NULL
                   ORDER BY sort_order ASC, created_at ASC, rowid ASC`;
  } else {
    rowSql = `SELECT id, parent_id FROM deck
              WHERE id = ? AND parent_id IS NOT NULL AND deleted_at IS NULL`;
    siblingsSql = `SELECT id, sort_order FROM deck
                   WHERE parent_id = ? AND deleted_at IS NULL
                   ORDER BY sort_order ASC, created_at ASC, rowid ASC`;
  }

  const row = await tx.get<MoveRow>(rowSql, [id]);
  if (!row) return false;

  const scopeParams: unknown[] =
    kind === 'card'
      ? [row.deck_id, row.chapter_id ?? null, row.chapter_id ?? null]
      : kind === 'chapter'
        ? [row.parent_id]
        : [];
  const siblings = await tx.all<{ id: string; sort_order: number }>(
    siblingsSql,
    scopeParams,
  );

  const index = siblings.findIndex((item) => item.id === row.id);
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= siblings.length) return false;

  const ordered = siblings.map((item) => ({ ...item }));
  const [moved] = ordered.splice(index, 1);
  if (!moved) return false;
  ordered.splice(target, 0, moved);

  for (let position = 0; position < ordered.length; position += 1) {
    const item = ordered[position];
    if (!item || item.sort_order === position) continue;
    await tx.exec(
      `UPDATE ${table}
       SET sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [position, ctx.now, ctx.deviceId, item.id],
    );
    await enqueue(tx, 'entity', `${entity}:${item.id}`, ctx.now);
  }
  return true;
}

export interface MoveCardToChapterInput {
  cardId: string;
  chapterId: string | null;
}

/** 取卡片并校验目标分支属于同一技能系。 */
async function loadCardForChapterMove(
  tx: RawSql,
  cardId: string,
  chapterId: string | null,
): Promise<CardRow> {
  const card = await tx.get<CardRow>(
    'SELECT * FROM card WHERE id = ? AND deleted_at IS NULL',
    [cardId],
  );
  if (!card) throw new Error('CARD_NOT_FOUND');

  if (chapterId) {
    const chapter = await tx.get<DeckRow>(
      `SELECT * FROM deck
       WHERE id = ? AND parent_id = ? AND deleted_at IS NULL`,
      [chapterId, card.deck_id],
    );
    if (!chapter) throw new Error('CHAPTER_NOT_FOUND');
  }
  return card;
}

/** 把卡片移动到指定分支或未分组，并追加到目标列表末尾。 */
export async function moveCardToChapter(
  db: AppDatabase,
  ctx: CommandContext,
  input: MoveCardToChapterInput,
): Promise<void> {
  await db.write(async (tx) => {
    const card = await loadCardForChapterMove(
      tx,
      input.cardId,
      input.chapterId,
    );

    const order = await tx.get<{ n: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n
       FROM card
       WHERE deck_id = ? AND deleted_at IS NULL
         AND ((chapter_id IS NULL AND ? IS NULL) OR chapter_id = ?)`,
      [card.deck_id, input.chapterId, input.chapterId],
    );

    await tx.exec(
      `UPDATE card
       SET chapter_id = ?, sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [input.chapterId, Number(order?.n ?? 0), ctx.now, ctx.deviceId, card.id],
    );
    await enqueue(tx, 'entity', `card:${card.id}`, ctx.now);
  });
}

export interface MoveCardToChapterAtInput {
  cardId: string;
  chapterId: string | null;
  index: number;
}

/** 把卡片移动到指定分支的指定位置；同一分支内可用于拖动排序。 */
export async function moveCardToChapterAt(
  db: AppDatabase,
  ctx: CommandContext,
  input: MoveCardToChapterAtInput,
): Promise<void> {
  await db.write(async (tx) => {
    const card = await loadCardForChapterMove(
      tx,
      input.cardId,
      input.chapterId,
    );

    const targetCards = await tx.all<{ id: string }>(
      `SELECT id FROM card
       WHERE deck_id = ? AND deleted_at IS NULL
         AND id <> ?
         AND ((chapter_id IS NULL AND ? IS NULL) OR chapter_id = ?)
       ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
      [card.deck_id, card.id, input.chapterId, input.chapterId],
    );

    const ordered = targetCards.map((item) => item.id);
    const index = Math.max(0, Math.min(input.index, ordered.length));
    ordered.splice(index, 0, card.id);

    for (let position = 0; position < ordered.length; position += 1) {
      const cardId = ordered[position];
      if (!cardId) continue;
      if (cardId === card.id) {
        await tx.exec(
          `UPDATE card
           SET chapter_id = ?, sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
           WHERE id = ?`,
          [input.chapterId, position, ctx.now, ctx.deviceId, cardId],
        );
      } else {
        await tx.exec(
          `UPDATE card
           SET sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
           WHERE id = ?`,
          [position, ctx.now, ctx.deviceId, cardId],
        );
      }
      await enqueue(tx, 'entity', `card:${cardId}`, ctx.now);
    }
  });
}

export type MoveDirection = 'up' | 'down';

/** 在同一分支/未分组内上移或下移卡片。 */
export async function moveCard(
  db: AppDatabase,
  ctx: CommandContext,
  input: { cardId: string; direction: MoveDirection },
): Promise<boolean> {
  return db.write((tx) =>
    moveWithin(tx, ctx, 'card', input.cardId, input.direction),
  );
}

/** 按给定顺序重排同一技能系下的章节。 */
export async function reorderChapters(
  db: AppDatabase,
  ctx: CommandContext,
  orderedIds: string[],
): Promise<void> {
  if (orderedIds.length === 0) return;
  await db.write(async (tx) => {
    for (let position = 0; position < orderedIds.length; position += 1) {
      const chapterId = orderedIds[position];
      if (!chapterId) continue;
      await tx.exec(
        `UPDATE deck
         SET sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND parent_id IS NOT NULL AND deleted_at IS NULL`,
        [position, ctx.now, ctx.deviceId, chapterId],
      );
      await enqueue(tx, 'entity', `deck:${chapterId}`, ctx.now);
    }
  });
}

/** 按给定顺序重排根技能系。 */
export async function reorderDecks(
  db: AppDatabase,
  ctx: CommandContext,
  orderedIds: string[],
): Promise<void> {
  if (orderedIds.length === 0) return;
  await db.write(async (tx) => {
    for (let position = 0; position < orderedIds.length; position += 1) {
      const deckId = orderedIds[position];
      if (!deckId) continue;
      await tx.exec(
        `UPDATE deck
         SET sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND parent_id IS NULL AND deleted_at IS NULL`,
        [position, ctx.now, ctx.deviceId, deckId],
      );
      await enqueue(tx, 'entity', `deck:${deckId}`, ctx.now);
    }
  });
}

/** 在技能系之间上移或下移。 */
export async function moveDeck(
  db: AppDatabase,
  ctx: CommandContext,
  input: { deckId: string; direction: MoveDirection },
): Promise<boolean> {
  return db.write((tx) =>
    moveWithin(tx, ctx, 'deck', input.deckId, input.direction),
  );
}

/** 在同一层级的技能分支之间上移或下移。 */
export async function moveChapter(
  db: AppDatabase,
  ctx: CommandContext,
  input: { chapterId: string; direction: MoveDirection },
): Promise<boolean> {
  return db.write((tx) =>
    moveWithin(tx, ctx, 'chapter', input.chapterId, input.direction),
  );
}
