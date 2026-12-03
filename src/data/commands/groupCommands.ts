import type { DeckGroupRow, DeckRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import { enqueue, type CommandContext } from './common';

export interface CreateDeckGroupInput {
  name: string;
}

export async function createDeckGroup(
  db: AppDatabase,
  ctx: CommandContext,
  input: CreateDeckGroupInput,
): Promise<DeckGroupRow> {
  const name = input.name.trim();
  if (!name) throw new Error('GROUP_NAME_REQUIRED');

  const row: DeckGroupRow = {
    id: ctx.newId(ctx.now),
    name,
    sort_order: 0,
    created_at: ctx.now,
    updated_at: ctx.now,
    updated_by: ctx.deviceId,
    deleted_at: null,
    rev: 1,
  };

  await db.write(async (tx) => {
    const order = await tx.get<{ n: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n
       FROM deck_group WHERE deleted_at IS NULL`,
    );
    row.sort_order = Number(order?.n ?? 0);

    await tx.exec(
      `INSERT INTO deck_group (
         id, name, sort_order, created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,?,?,?,?,?,?)`,
      [
        row.id,
        row.name,
        row.sort_order,
        row.created_at,
        row.updated_at,
        row.updated_by,
        row.deleted_at,
        row.rev,
      ],
    );
    await enqueue(tx, 'entity', `deck_group:${row.id}`, ctx.now);
  });

  return row;
}

export async function renameDeckGroup(
  db: AppDatabase,
  ctx: CommandContext,
  input: { groupId: string; name: string },
): Promise<DeckGroupRow> {
  const name = input.name.trim();
  if (!name) throw new Error('GROUP_NAME_REQUIRED');

  return db.write(async (tx) => {
    const group = await tx.get<DeckGroupRow>(
      'SELECT * FROM deck_group WHERE id = ? AND deleted_at IS NULL',
      [input.groupId],
    );
    if (!group) throw new Error('GROUP_NOT_FOUND');

    await tx.exec(
      `UPDATE deck_group
       SET name = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [name, ctx.now, ctx.deviceId, group.id],
    );
    await enqueue(tx, 'entity', `deck_group:${group.id}`, ctx.now);

    return {
      ...group,
      name,
      updated_at: ctx.now,
      updated_by: ctx.deviceId,
      rev: group.rev + 1,
    };
  });
}

/** 删除分组：组内技能系回到未分组，复习历史与经验保留。返回取消分组的技能系数。 */
export async function deleteDeckGroup(
  db: AppDatabase,
  ctx: CommandContext,
  groupId: string,
): Promise<number> {
  return db.write(async (tx) => {
    const group = await tx.get<DeckGroupRow>(
      'SELECT * FROM deck_group WHERE id = ? AND deleted_at IS NULL',
      [groupId],
    );
    if (!group) return 0;

    const decks = await tx.all<{ id: string }>(
      `SELECT id FROM deck
       WHERE group_id = ? AND parent_id IS NULL AND deleted_at IS NULL`,
      [groupId],
    );
    for (const deck of decks) {
      await tx.exec(
        `UPDATE deck
         SET group_id = NULL, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ?`,
        [ctx.now, ctx.deviceId, deck.id],
      );
      await enqueue(tx, 'entity', `deck:${deck.id}`, ctx.now);
    }

    await tx.exec(
      `UPDATE deck_group
       SET deleted_at = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [ctx.now, ctx.now, ctx.deviceId, groupId],
    );
    await enqueue(tx, 'entity', `deck_group:${groupId}`, ctx.now);

    return decks.length;
  });
}

export interface MoveDeckToGroupInput {
  deckId: string;
  /** null = 未分组 */
  groupId: string | null;
}

/** 把技能系移动到指定分组（或未分组），并排到该组末尾。 */
export async function moveDeckToGroup(
  db: AppDatabase,
  ctx: CommandContext,
  input: MoveDeckToGroupInput,
): Promise<void> {
  await db.write(async (tx) => {
    const deck = await tx.get<DeckRow>(
      `SELECT * FROM deck
       WHERE id = ? AND parent_id IS NULL AND deleted_at IS NULL`,
      [input.deckId],
    );
    if (!deck) throw new Error('DECK_NOT_FOUND');

    if (input.groupId) {
      const group = await tx.get<DeckGroupRow>(
        'SELECT * FROM deck_group WHERE id = ? AND deleted_at IS NULL',
        [input.groupId],
      );
      if (!group) throw new Error('GROUP_NOT_FOUND');
    }

    const order = await tx.get<{ n: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n
       FROM deck
       WHERE parent_id IS NULL AND deleted_at IS NULL
         AND ((group_id IS NULL AND ? IS NULL) OR group_id = ?)`,
      [input.groupId, input.groupId],
    );

    await tx.exec(
      `UPDATE deck
       SET group_id = ?, sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
       WHERE id = ?`,
      [input.groupId, Number(order?.n ?? 0), ctx.now, ctx.deviceId, deck.id],
    );
    await enqueue(tx, 'entity', `deck:${deck.id}`, ctx.now);
  });
}

/** 按给定顺序重排分组。 */
export async function reorderDeckGroups(
  db: AppDatabase,
  ctx: CommandContext,
  orderedIds: string[],
): Promise<void> {
  if (orderedIds.length === 0) return;
  await db.write(async (tx) => {
    for (let position = 0; position < orderedIds.length; position += 1) {
      const groupId = orderedIds[position];
      if (!groupId) continue;
      await tx.exec(
        `UPDATE deck_group
         SET sort_order = ?, updated_at = ?, updated_by = ?, rev = rev + 1
         WHERE id = ? AND deleted_at IS NULL`,
        [position, ctx.now, ctx.deviceId, groupId],
      );
      await enqueue(tx, 'entity', `deck_group:${groupId}`, ctx.now);
    }
  });
}
