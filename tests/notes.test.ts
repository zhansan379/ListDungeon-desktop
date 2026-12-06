import { describe, expect, it } from 'vitest';
import {
  createNote,
  createNoteGroup,
  deleteNote,
  deleteNoteGroup,
  listNoteGroups,
  listNotes,
  renameNoteGroup,
  setNotePlacements,
  setNoteSortOrders,
  updateNote,
} from '../src/data/services/noteService';
import {
  exportBundle,
  importBundle,
  parseBundle,
  serializeBundle,
} from '../src/data/transfer/exportImport';
import { ctxAt, openTestDb, T0 } from './helpers/testDb';

describe('notes', () => {
  it('creates groups and notes, then updates and moves them', async () => {
    const { db } = await openTestDb();
    const group = await createNoteGroup(db, '  灵感  ', T0);
    expect(group.name).toBe('灵感');
    expect((await listNoteGroups(db)).map((item) => item.id)).toEqual([
      group.id,
    ]);

    const note = await createNote(db, group.id, 'yellow', T0 + 1_000);
    await updateNote(
      db,
      note.id,
      { content: '<b>想法</b>', color: 'blue' },
      T0 + 2_000,
    );

    const [saved] = await listNotes(db);
    expect(saved?.content).toBe('<b>想法</b>');
    expect(saved?.color).toBe('blue');
    expect(saved?.group_id).toBe(group.id);
    expect(saved?.updated_at).toBe(T0 + 2_000);

    await updateNote(db, note.id, { group_id: null }, T0 + 3_000);
    expect((await listNotes(db))[0]?.group_id).toBeNull();

    await renameNoteGroup(db, group.id, '随笔', T0 + 4_000);
    expect((await listNoteGroups(db))[0]?.name).toBe('随笔');
  });

  it('deleting a group keeps its notes in ungrouped', async () => {
    const { db } = await openTestDb();
    const group = await createNoteGroup(db, '灵感', T0);
    await createNote(db, group.id, 'green', T0 + 1_000);

    await deleteNoteGroup(db, group.id, T0 + 2_000);

    expect(await listNoteGroups(db)).toHaveLength(0);
    const [note] = await listNotes(db);
    expect(note?.group_id).toBeNull();
  });

  it('soft-deletes notes so they leave the list', async () => {
    const { db } = await openTestDb();
    const note = await createNote(db, null, 'pink', T0);
    await deleteNote(db, note.id, T0 + 1_000);
    expect(await listNotes(db)).toHaveLength(0);
  });

  it('persists manual note order without touching updated_at', async () => {
    const { db } = await openTestDb();
    const first = await createNote(db, null, 'yellow', T0);
    const second = await createNote(db, null, 'green', T0 + 1_000);
    const third = await createNote(db, null, 'blue', T0 + 2_000);

    await setNoteSortOrders(db, [
      { id: third.id, sort_order: 0 },
      { id: first.id, sort_order: 1 },
      { id: second.id, sort_order: 2 },
    ]);

    const rows = await listNotes(db);
    expect(rows.map((note) => note.id)).toEqual([
      third.id,
      first.id,
      second.id,
    ]);
    expect(rows.find((note) => note.id === first.id)?.updated_at).toBe(T0);
  });

  it('stores canvas placement without changing order or updated_at', async () => {
    const { db } = await openTestDb();
    const note = await createNote(db, null, 'yellow', T0);
    await setNotePlacements(db, [
      { id: note.id, pos_x: 128, pos_y: 256, z_index: 3, width: 420 },
    ]);

    const [saved] = await listNotes(db);
    expect(saved?.pos_x).toBe(128);
    expect(saved?.pos_y).toBe(256);
    expect(saved?.z_index).toBe(3);
    expect(saved?.width).toBe(420);
    // 画布拖动属于摆放，不是编辑，排序时间戳应保持不变。
    expect(saved?.updated_at).toBe(T0);
  });

  it('round-trips notes and groups through export/import', async () => {
    const { db } = await openTestDb();
    const group = await createNoteGroup(db, '灵感', T0);
    const note = await createNote(db, group.id, 'purple', T0 + 1_000, {
      pos_x: 64,
      pos_y: 96,
      z_index: 2,
      width: 360,
    });
    await updateNote(
      db,
      note.id,
      { content: '<u>记一笔</u>', color: 'purple' },
      T0 + 2_000,
    );

    const bundle = await exportBundle(db, ctxAt(T0 + 3_000));
    expect(bundle.data.note).toHaveLength(1);
    expect(bundle.data.noteGroup).toHaveLength(1);

    const parsed = parseBundle(serializeBundle(bundle));
    const target = await openTestDb('dev-notes-target');
    await importBundle(target.db, parsed, 'merge');

    const [imported] = await listNotes(target.db);
    expect(imported?.content).toBe('<u>记一笔</u>');
    expect(imported?.color).toBe('purple');
    expect(imported?.pos_x).toBe(64);
    expect(imported?.pos_y).toBe(96);
    expect(imported?.z_index).toBe(2);
    expect(imported?.width).toBe(360);
    expect((await listNoteGroups(target.db))[0]?.name).toBe('灵感');
  });
});
