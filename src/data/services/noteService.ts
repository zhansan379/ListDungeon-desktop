import type { NoteGroupRow, NoteRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import type { RawSql } from '../driver';
import { enqueue } from '../commands/common';
import { ulid } from '../../domain/ids';
import { isNoteColor, type NoteColor } from '../../domain/note';

/** 便签落库并登记增量同步：便签不在命令层，需要自己维护 outbox。 */
async function markNoteChanged(
  tx: RawSql,
  id: string,
  now: number,
): Promise<void> {
  await enqueue(tx, 'entity', `note:${id}`, now);
}

async function markGroupChanged(
  tx: RawSql,
  id: string,
  now: number,
): Promise<void> {
  await enqueue(tx, 'entity', `noteGroup:${id}`, now);
}

/** 便签列表：同组内按手动顺序，其次最近编辑在前。 */
export async function listNotes(db: AppDatabase): Promise<NoteRow[]> {
  return db.read((tx) =>
    tx.all<NoteRow>(
      `SELECT * FROM note
       WHERE deleted_at IS NULL
       ORDER BY sort_order ASC, updated_at DESC, created_at DESC, id DESC`,
    ),
  );
}

export async function listNoteGroups(db: AppDatabase): Promise<NoteGroupRow[]> {
  return db.read((tx) =>
    tx.all<NoteGroupRow>(
      `SELECT * FROM note_group
       WHERE deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC`,
    ),
  );
}

/** 只取数量：概览接口不需要正文，别把可能很大的 HTML（含图片）整表拉进 JS。 */
export async function countNotesAndGroups(
  db: AppDatabase,
): Promise<{ notes: number; groups: number }> {
  return db.read(async (tx) => {
    const notes = await tx.get<{ total: number | null }>(
      'SELECT COUNT(*) AS total FROM note WHERE deleted_at IS NULL',
    );
    const groups = await tx.get<{ total: number | null }>(
      'SELECT COUNT(*) AS total FROM note_group WHERE deleted_at IS NULL',
    );
    return {
      notes: Number(notes?.total ?? 0),
      groups: Number(groups?.total ?? 0),
    };
  });
}

export interface NotePlacement {
  pos_x?: number | null;
  pos_y?: number | null;
  z_index?: number;
  /** 自由画布手动宽度；null = 恢复按内容自动撑开 */
  width?: number | null;
}

export async function createNote(
  db: AppDatabase,
  groupId: string | null,
  color: NoteColor,
  now = Date.now(),
  placement: NotePlacement = {},
): Promise<NoteRow> {
  const row: NoteRow = {
    id: ulid(now),
    group_id: groupId,
    content: '',
    color,
    sort_order: 0,
    pos_x: placement.pos_x ?? null,
    pos_y: placement.pos_y ?? null,
    z_index: placement.z_index ?? 0,
    width: placement.width ?? null,
    created_at: now,
    updated_at: now,
    deleted_at: null,
    sync_at: now,
  };
  await db.write(async (tx) => {
    await tx.exec(
      `INSERT INTO note (
         id, group_id, content, color, sort_order, pos_x, pos_y, z_index, width,
         created_at, updated_at, deleted_at, sync_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL,?)`,
      [
        row.id,
        row.group_id,
        row.content,
        row.color,
        row.sort_order,
        row.pos_x,
        row.pos_y,
        row.z_index,
        row.width,
        row.created_at,
        row.updated_at,
        row.sync_at,
      ],
    );
    await markNoteChanged(tx, row.id, now);
  });
  return row;
}

export interface NotePatch {
  content?: string;
  color?: string;
  group_id?: string | null;
  pos_x?: number | null;
  pos_y?: number | null;
  z_index?: number;
}

export async function updateNote(
  db: AppDatabase,
  id: string,
  patch: NotePatch,
  now = Date.now(),
): Promise<void> {
  const fields: string[] = [];
  const params: unknown[] = [];
  if (patch.content !== undefined) {
    fields.push('content = ?');
    params.push(patch.content);
  }
  if (patch.color !== undefined) {
    const color = isNoteColor(patch.color) ? patch.color : 'yellow';
    fields.push('color = ?');
    params.push(color);
  }
  if (patch.group_id !== undefined) {
    fields.push('group_id = ?');
    params.push(patch.group_id);
  }
  if (patch.pos_x !== undefined) {
    fields.push('pos_x = ?');
    params.push(patch.pos_x);
  }
  if (patch.pos_y !== undefined) {
    fields.push('pos_y = ?');
    params.push(patch.pos_y);
  }
  if (patch.z_index !== undefined) {
    fields.push('z_index = ?');
    params.push(patch.z_index);
  }
  if (fields.length === 0) return;
  fields.push('updated_at = ?');
  params.push(now, now, id);
  await db.write(async (tx) => {
    await tx.exec(
      `UPDATE note SET ${fields.join(', ')}, sync_at = ? WHERE id = ?`,
      params,
    );
    await markNoteChanged(tx, id, now);
  });
}

export interface NoteOrderUpdate {
  id: string;
  sort_order: number;
}

/** 只改排序，不动 updated_at 的「最近编辑」时间；同步版本单独用 sync_at。 */
export async function setNoteSortOrders(
  db: AppDatabase,
  orders: NoteOrderUpdate[],
  now = Date.now(),
): Promise<void> {
  if (orders.length === 0) return;
  await db.write(async (tx) => {
    for (const item of orders) {
      await tx.exec(
        'UPDATE note SET sort_order = ?, sync_at = ? WHERE id = ?',
        [item.sort_order, now, item.id],
      );
      await markNoteChanged(tx, item.id, now);
    }
  });
}

export interface NotePlacementUpdate extends NotePlacement {
  id: string;
}

/**
 * 画布位置/层级只影响视觉摆放，不推进 updated_at 的编辑时间；
 * 同步需要单独推进 sync_at，否则对端会按旧时间判本地版本胜出。
 */
export async function setNotePlacements(
  db: AppDatabase,
  updates: NotePlacementUpdate[],
  now = Date.now(),
): Promise<void> {
  if (updates.length === 0) return;
  await db.write(async (tx) => {
    for (const item of updates) {
      const fields: string[] = [];
      const params: unknown[] = [];
      if (item.pos_x !== undefined) {
        fields.push('pos_x = ?');
        params.push(item.pos_x);
      }
      if (item.pos_y !== undefined) {
        fields.push('pos_y = ?');
        params.push(item.pos_y);
      }
      if (item.z_index !== undefined) {
        fields.push('z_index = ?');
        params.push(item.z_index);
      }
      if (item.width !== undefined) {
        fields.push('width = ?');
        params.push(item.width);
      }
      if (fields.length === 0) continue;
      fields.push('sync_at = ?');
      params.push(now, item.id);
      await tx.exec(
        `UPDATE note SET ${fields.join(', ')} WHERE id = ?`,
        params,
      );
      await markNoteChanged(tx, item.id, now);
    }
  });
}

export async function deleteNote(
  db: AppDatabase,
  id: string,
  now = Date.now(),
): Promise<void> {
  await db.write(async (tx) => {
    await tx.exec(
      `UPDATE note
       SET deleted_at = ?, updated_at = ?, sync_at = ?
       WHERE id = ?`,
      [now, now, now, id],
    );
    await markNoteChanged(tx, id, now);
  });
}

export async function createNoteGroup(
  db: AppDatabase,
  rawName: string,
  now = Date.now(),
): Promise<NoteGroupRow> {
  const name = rawName.trim();
  if (!name) throw new Error('NOTE_GROUP_NAME_REQUIRED');
  return db.write(async (tx) => {
    const max = await tx.get<{ next: number | null }>(
      'SELECT MAX(sort_order) + 1 AS next FROM note_group',
    );
    const row: NoteGroupRow = {
      id: ulid(now),
      name,
      sort_order: Number(max?.next ?? 0),
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };
    await tx.exec(
      `INSERT INTO note_group (
         id, name, sort_order, created_at, updated_at, deleted_at
       ) VALUES (?,?,?,?,?,NULL)`,
      [row.id, row.name, row.sort_order, row.created_at, row.updated_at],
    );
    await markGroupChanged(tx, row.id, now);
    return row;
  });
}

export async function renameNoteGroup(
  db: AppDatabase,
  id: string,
  rawName: string,
  now = Date.now(),
): Promise<void> {
  const name = rawName.trim();
  if (!name) throw new Error('NOTE_GROUP_NAME_REQUIRED');
  await db.write(async (tx) => {
    const existing = await tx.get<{ id: string }>(
      'SELECT id FROM note_group WHERE id = ? AND deleted_at IS NULL',
      [id],
    );
    if (!existing) throw new Error('NOTE_GROUP_NOT_FOUND');
    await tx.exec(
      'UPDATE note_group SET name = ?, updated_at = ? WHERE id = ?',
      [name, now, id],
    );
    await markGroupChanged(tx, id, now);
  });
}

/** 删除分组但保留便签：组内便签回到「未分组」；分组软删除作为同步墓碑。 */
export async function deleteNoteGroup(
  db: AppDatabase,
  id: string,
  now = Date.now(),
): Promise<void> {
  await db.write(async (tx) => {
    const notes = await tx.all<{ id: string }>(
      'SELECT id FROM note WHERE group_id = ? AND deleted_at IS NULL',
      [id],
    );
    for (const note of notes) {
      await tx.exec(
        'UPDATE note SET group_id = NULL, updated_at = ?, sync_at = ? WHERE id = ?',
        [now, now, note.id],
      );
      await markNoteChanged(tx, note.id, now);
    }
    await tx.exec(
      'UPDATE note_group SET deleted_at = ?, updated_at = ? WHERE id = ?',
      [now, now, id],
    );
    await markGroupChanged(tx, id, now);
  });
}
