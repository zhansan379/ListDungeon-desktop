import { describe, expect, it } from 'vitest';
import {
  createDeck,
  createDeckGroup,
  deleteDeckGroup,
  moveDeckToGroup,
  renameDeckGroup,
  reorderDeckGroups,
} from '../src/data/commands/skillCommands';
import { exportBundle } from '../src/data/transfer/exportImport';
import {
  importBundle,
  parseBundle,
  serializeBundle,
} from '../src/data/transfer/exportImport';
import {
  listDeckGroups,
  listDeckSummaries,
} from '../src/data/services/skillService';
import { T0, ctxAt, openTestDb } from './helpers/testDb';

describe('deck groups', () => {
  it('creates groups in order and lists only live groups', async () => {
    const { db } = await openTestDb();

    const java = await createDeckGroup(db, ctxAt(), { name: 'Java' });
    const qa = await createDeckGroup(db, ctxAt(T0 + 1_000), { name: '测试' });

    expect(java.sort_order).toBe(0);
    expect(qa.sort_order).toBe(1);
    expect((await listDeckGroups(db)).map((group) => group.name)).toEqual([
      'Java',
      '测试',
    ]);

    await deleteDeckGroup(db, ctxAt(T0 + 2_000), java.id);
    expect((await listDeckGroups(db)).map((group) => group.name)).toEqual([
      '测试',
    ]);
  });

  it('rejects an empty group name and a missing group', async () => {
    const { db } = await openTestDb();

    await expect(createDeckGroup(db, ctxAt(), { name: '   ' })).rejects.toThrow(
      'GROUP_NAME_REQUIRED',
    );

    const group = await createDeckGroup(db, ctxAt(), { name: 'Java' });
    await expect(
      renameDeckGroup(db, ctxAt(T0 + 1_000), { groupId: group.id, name: ' ' }),
    ).rejects.toThrow('GROUP_NAME_REQUIRED');
    await expect(
      renameDeckGroup(db, ctxAt(T0 + 1_000), {
        groupId: 'missing',
        name: 'Go',
      }),
    ).rejects.toThrow('GROUP_NOT_FOUND');
  });

  it('moves decks between groups and keeps them when the group is deleted', async () => {
    const { db } = await openTestDb();
    const group = await createDeckGroup(db, ctxAt(), { name: 'Java' });
    const deck = await createDeck(db, ctxAt(), { name: 'Java 基础' });

    await moveDeckToGroup(db, ctxAt(T0 + 1_000), {
      deckId: deck.id,
      groupId: group.id,
    });
    let summaries = await listDeckSummaries(db, T0 + 2_000);
    expect(summaries[0]?.deck.group_id).toBe(group.id);

    await deleteDeckGroup(db, ctxAt(T0 + 3_000), group.id);
    summaries = await listDeckSummaries(db, T0 + 4_000);
    expect(summaries[0]?.deck.group_id).toBeNull();
    expect(summaries).toHaveLength(1);
  });

  it('reorders groups', async () => {
    const { db } = await openTestDb();
    const first = await createDeckGroup(db, ctxAt(), { name: '一' });
    const second = await createDeckGroup(db, ctxAt(T0 + 1_000), { name: '二' });

    await reorderDeckGroups(db, ctxAt(T0 + 2_000), [second.id, first.id]);

    expect((await listDeckGroups(db)).map((group) => group.name)).toEqual([
      '二',
      '一',
    ]);
  });

  it('exports group rows with the deck assignment', async () => {
    const { db } = await openTestDb();
    const group = await createDeckGroup(db, ctxAt(), { name: 'Java' });
    const deck = await createDeck(db, ctxAt(), { name: 'Java 基础' });
    await moveDeckToGroup(db, ctxAt(T0 + 1_000), {
      deckId: deck.id,
      groupId: group.id,
    });

    const bundle = await exportBundle(db, ctxAt(T0 + 2_000));

    expect(bundle.data.deckGroup).toHaveLength(1);
    expect(bundle.data.deckGroup[0]?.name).toBe('Java');
    expect(bundle.data.deck[0]?.group_id).toBe(group.id);
  });

  it('imports groups and deck assignments', async () => {
    const { db: source } = await openTestDb('dev-a');
    const group = await createDeckGroup(source, ctxAt(), { name: 'Java' });
    const deck = await createDeck(source, ctxAt(), { name: 'Java 基础' });
    await moveDeckToGroup(source, ctxAt(T0 + 1_000), {
      deckId: deck.id,
      groupId: group.id,
    });

    const json = serializeBundle(await exportBundle(source, ctxAt(T0 + 2_000)));
    const { db: target } = await openTestDb('dev-b');
    await importBundle(target, parseBundle(json));

    expect((await listDeckGroups(target)).map((item) => item.name)).toEqual([
      'Java',
    ]);
    const summaries = await listDeckSummaries(target, T0 + 3_000);
    expect(summaries[0]?.deck.group_id).toBe(group.id);
  });
});
