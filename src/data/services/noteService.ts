import type { NoteGroupRow, NoteRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import { ulid } from '../../domain/ids';
import { isNoteColor, type NoteColor } from '../../domain/note';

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
       ORDER BY sort_order ASC, created_at ASC`,
    ),
  );
}

export interface NotePlacement {
  pos_x?: number | null;
  pos_y?: number | null;
  z_index?: number;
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
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  await db.write((tx) =>
    tx.exec(
      `INSERT INTO note (
         id, group_id, content, color, sort_order, pos_x, pos_y, z_index,
         created_at, updated_at, deleted_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,NULL)`,
      [
        row.id,
        row.group_id,
        row.content,
        row.color,
        row.sort_order,
        row.pos_x,
        row.pos_y,
        row.z_index,
        row.created_at,
        row.updated_at,
      ],
    ),
  );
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
  params.push(now, id);
  await db.write((tx) =>
    tx.exec(`UPDATE note SET ${fields.join(', ')} WHERE id = ?`, params),
  );
}

export interface NoteOrderUpdate {
  id: string;
  sort_order: number;
}

/** 只改排序，不动 updated_at，避免拖动后时间戳和最近编辑顺序被改写。 */
export async function setNoteSortOrders(
  db: AppDatabase,
  orders: NoteOrderUpdate[],
): Promise<void> {
  if (orders.length === 0) return;
  await db.write(async (tx) => {
    for (const item of orders) {
      await tx.exec('UPDATE note SET sort_order = ? WHERE id = ?', [
        item.sort_order,
        item.id,
      ]);
    }
  });
}

export interface NotePlacementUpdate extends NotePlacement {
  id: string;
}

/**
 * 画布位置/层级只影响视觉摆放，不推进 updated_at，
 * 也不会改变看板里按编辑时间或手动 order 排列的顺序。
 */
export async function setNotePlacements(
  db: AppDatabase,
  updates: NotePlacementUpdate[],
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
      if (fields.length === 0) continue;
      params.push(item.id);
      await tx.exec(
        `UPDATE note SET ${fields.join(', ')} WHERE id = ?`,
        params,
      );
    }
  });
}

export async function deleteNote(
  db: AppDatabase,
  id: string,
  now = Date.now(),
): Promise<void> {
  await db.write((tx) =>
    tx.exec('UPDATE note SET deleted_at = ?, updated_at = ? WHERE id = ?', [
      now,
      now,
      id,
    ]),
  );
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
    };
    await tx.exec(
      `INSERT INTO note_group (id, name, sort_order, created_at, updated_at)
       VALUES (?,?,?,?,?)`,
      [row.id, row.name, row.sort_order, row.created_at, row.updated_at],
    );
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
      'SELECT id FROM note_group WHERE id = ?',
      [id],
    );
    if (!existing) throw new Error('NOTE_GROUP_NOT_FOUND');
    await tx.exec(
      'UPDATE note_group SET name = ?, updated_at = ? WHERE id = ?',
      [name, now, id],
    );
  });
}

/** 删除分组但保留便签：组内便签回到「未分组」。 */
export async function deleteNoteGroup(
  db: AppDatabase,
  id: string,
  now = Date.now(),
): Promise<void> {
  await db.write(async (tx) => {
    await tx.exec(
      'UPDATE note SET group_id = NULL, updated_at = ? WHERE group_id = ?',
      [now, id],
    );
    await tx.exec('DELETE FROM note_group WHERE id = ?', [id]);
  });
}
