import { ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import {
  createCard,
  createDeck,
  createDeckFromBuiltin,
  createDeckGroup,
  deleteChapter,
  deleteDeck,
  deleteDeckGroup,
  moveCardToChapterAt as moveCardToChapterAtCommand,
  moveDeckToGroup,
  renameDeckGroup,
  reorderCards,
  reorderChapters,
  reorderDeckGroups,
  reorderDecks,
  setCardsStudyPool as setCardsStudyPoolCommand,
  setDeckBuiltinSource,
  toggleCardFavorite,
  updateDeck,
} from '@/data/commands/skillCommands';
import type { DeckGroupRow, DeckRow } from '@/data/rows';
import type { LevelInfo } from '@/domain/types';
import type { BuiltinDeck } from '@/data/builtinDecks';
import { BUILTIN_DECK_META } from '@/data/builtinDeckMeta';
import {
  getDeckDetail,
  listDeckGroups,
  listDeckSummaries,
  type CardWithState,
  type DeckSummary,
} from '@/data/services/skillService';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { makeCommandContext } from '@/platform/appContext';
import { getDatabase } from '@/platform/db';
import { currentUiText } from '@/i18n/uiMode';
import { messageOf } from '@/utils/error';

/** 旧版本内置技能系没有 builtin_id，只回填一次，避免长期按名称猜测。 */
let builtinBackfillChecked = false;

/** 短时间内在 tab 之间来回切时复用技能库数据。 */
const SHOW_REFRESH_MS = 20_000;

type ActionResult<T> = { ok: true; value: T } | { ok: false };

export const useSkillStore = defineStore('skill', () => {
  const db = shallowRef<AppDatabase | null>(null);
  const decks = ref<DeckSummary[]>([]);
  const groups = ref<DeckGroupRow[]>([]);
  const deck = ref<DeckRow | null>(null);
  const deckXP = ref(0);
  const deckLevel = ref<LevelInfo | null>(null);
  const chapters = ref<DeckRow[]>([]);
  const cards = ref<CardWithState[]>([]);
  const loading = ref(false);
  const busy = ref(false);
  const error = ref('');
  let loaded = false;
  let refreshedAt = 0;

  async function ensureDb(): Promise<AppDatabase> {
    if (!db.value) db.value = await getDatabase();
    return db.value;
  }

  /**
   * 技能库所有写操作的统一外壳：busy / error / 事务后的刷新 / 失败返回。
   * `after` 里抛错也会走同一套错误处理，和原来每个方法各自 try/catch 的行为一致。
   */
  async function runAction<T>(
    action: (database: AppDatabase) => Promise<T>,
    options: { busy?: boolean; after?: () => Promise<void> } = {},
  ): Promise<ActionResult<T>> {
    const useBusy = options.busy ?? true;
    if (useBusy) busy.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      const value = await action(database);
      if (options.after) await options.after();
      return { ok: true, value };
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return { ok: false };
    } finally {
      if (useBusy) busy.value = false;
    }
  }

  async function backfillBuiltinSources(database: AppDatabase): Promise<void> {
    if (builtinBackfillChecked) return;
    builtinBackfillChecked = true;
    try {
      const done = await database.read((tx) =>
        tx.get<{ value: string }>(
          "SELECT value FROM meta WHERE key = 'builtin_source_backfill_v1'",
        ),
      );
      if (done?.value === '1') return;

      for (const item of BUILTIN_DECK_META) {
        const row = await database.read((tx) =>
          tx.get<{ id: string }>(
            `SELECT id FROM deck
             WHERE parent_id IS NULL AND deleted_at IS NULL
               AND builtin_id IS NULL AND name = ?
             ORDER BY created_at ASC
             LIMIT 1`,
            [item.name],
          ),
        );
        if (!row?.id) continue;
        await setDeckBuiltinSource(database, makeCommandContext(), {
          deckId: row.id,
          builtinId: item.id,
          builtinVersion: item.version ?? 1,
        });
      }

      await database.write(async (tx) => {
        await tx.exec(
          `INSERT INTO meta(key, value) VALUES ('builtin_source_backfill_v1', '1')
           ON CONFLICT(key) DO UPDATE SET value = '1'`,
        );
      });
    } catch {
      // 回填失败不阻塞技能库加载，下次启动再试
      builtinBackfillChecked = false;
    }
  }

  async function loadDecks(
    options: { skipIfFresh?: boolean } = {},
  ): Promise<void> {
    if (
      options.skipIfFresh &&
      loaded &&
      Date.now() - refreshedAt < SHOW_REFRESH_MS
    ) {
      return;
    }
    loading.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      await backfillBuiltinSources(database);
      decks.value = await listDeckSummaries(database, Date.now());
      groups.value = await listDeckGroups(database);
      loaded = true;
      refreshedAt = Date.now();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loading.value = false;
    }
  }

  async function loadDeck(deckId: string): Promise<void> {
    loading.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      const detail = await getDeckDetail(database, deckId);
      if (!detail) throw new Error('DECK_NOT_FOUND');
      deck.value = detail.deck;
      deckXP.value = detail.deckXP;
      deckLevel.value = detail.deckLevel;
      chapters.value = detail.chapters;
      cards.value = detail.cards;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loading.value = false;
    }
  }

  async function addCard(
    front: string,
    back: string,
    chapterId: string | null = null,
  ): Promise<boolean> {
    const current = deck.value;
    if (!current) return false;
    const trimmedFront = front.trim();
    const trimmedBack = back.trim();
    if (!trimmedFront) return false;

    const result = await runAction(
      (database) =>
        createCard(database, makeCommandContext(), {
          deckId: current.id,
          chapterId,
          front: trimmedFront,
          back: trimmedBack,
        }),
      {
        after: async () => {
          await loadDeck(current.id);
          await loadDecks();
        },
      },
    );
    return result.ok;
  }

  async function renameDeckById(
    deckId: string,
    name: string,
  ): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const result = await runAction(
      (database) =>
        updateDeck(database, makeCommandContext(), { deckId, name: trimmed }),
      {
        after: async () => {
          await loadDecks();
          if (deck.value?.id === deckId) await loadDeck(deckId);
        },
      },
    );
    return result.ok;
  }

  async function removeDeckById(deckId: string): Promise<boolean> {
    const result = await runAction(
      (database) => deleteDeck(database, makeCommandContext(), deckId),
      {
        after: async () => {
          if (deck.value?.id === deckId) {
            deck.value = null;
            cards.value = [];
          }
          await loadDecks();
        },
      },
    );
    return result.ok;
  }

  async function addGroup(name: string): Promise<string | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const result = await runAction(
      (database) =>
        createDeckGroup(database, makeCommandContext(), { name: trimmed }),
      { after: loadDecks },
    );
    return result.ok ? result.value.id : null;
  }

  async function renameGroup(groupId: string, name: string): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const result = await runAction(
      (database) =>
        renameDeckGroup(database, makeCommandContext(), {
          groupId,
          name: trimmed,
        }),
      { after: loadDecks },
    );
    return result.ok;
  }

  async function removeGroup(groupId: string): Promise<boolean> {
    const result = await runAction(
      (database) => deleteDeckGroup(database, makeCommandContext(), groupId),
      { after: loadDecks },
    );
    return result.ok;
  }

  async function moveDeckIntoGroup(
    deckId: string,
    groupId: string | null,
  ): Promise<boolean> {
    const result = await runAction(
      (database) =>
        moveDeckToGroup(database, makeCommandContext(), { deckId, groupId }),
      { after: loadDecks },
    );
    return result.ok;
  }

  async function createEmptyDeck(name?: string): Promise<string | null> {
    const result = await runAction(
      (database) =>
        createDeck(database, makeCommandContext(), {
          name: name?.trim() || currentUiText().unnamedDeck,
        }),
      { after: loadDecks },
    );
    return result.ok ? result.value.id : null;
  }

  /** 按 builtin_id 找已导入的根技能系；查询失败直接抛出，交给调用方的 runAction 处理。 */
  async function lookupBuiltinDeckId(
    database: AppDatabase,
    item: BuiltinDeck,
  ): Promise<string | null> {
    await backfillBuiltinSources(database);
    const row = await database.read((tx) =>
      tx.get<{ id: string }>(
        `SELECT id FROM deck
         WHERE parent_id IS NULL AND deleted_at IS NULL AND builtin_id = ?
         ORDER BY created_at ASC
         LIMIT 1`,
        [item.id],
      ),
    );
    return row?.id ?? null;
  }

  async function findBuiltinDeckId(item: BuiltinDeck): Promise<string | null> {
    const result = await runAction(
      (database) => lookupBuiltinDeckId(database, item),
      { busy: false },
    );
    return result.ok ? result.value : null;
  }

  async function addBuiltinDeck(
    item: BuiltinDeck,
    options: { allowDuplicate?: boolean } = {},
  ): Promise<string | null> {
    const result = await runAction(
      async (database) => {
        if (!options.allowDuplicate) {
          const existing = await lookupBuiltinDeckId(database, item);
          if (existing) return existing;
        }

        let name = item.name;
        if (options.allowDuplicate) {
          const rows = await database.read((tx) =>
            tx.all<{ name: string }>(
              `SELECT name FROM deck
               WHERE parent_id IS NULL AND deleted_at IS NULL`,
            ),
          );
          const names = new Set(rows.map((row) => row.name));
          const base = currentUiText().copyName(item.name);
          name = base;
          let suffix = 2;
          while (names.has(name)) {
            name = `${base} ${suffix}`;
            suffix += 1;
          }
        }

        const created = await createDeckFromBuiltin(
          database,
          makeCommandContext(),
          item,
          { name, version: item.version ?? 1 },
        );
        return created.id;
      },
      { after: loadDecks },
    );
    return result.ok ? result.value : null;
  }

  async function syncBuiltinDeck(
    deckId: string,
    item: BuiltinDeck,
  ): Promise<boolean> {
    const result = await runAction(
      async (database) => {
        const deckRow = await database.read((tx) =>
          tx.get<DeckRow>(
            'SELECT * FROM deck WHERE id = ? AND deleted_at IS NULL',
            [deckId],
          ),
        );
        if (!deckRow) return false;

        const existingCards = await database.read((tx) =>
          tx.all<{ front: string; back: string }>(
            'SELECT front, back FROM card WHERE deck_id = ? AND deleted_at IS NULL',
            [deckId],
          ),
        );
        const keys = new Set(
          existingCards.map((card) => `${card.front}\u0000${card.back}`),
        );

        const chapterRows = await database.read((tx) =>
          tx.all<DeckRow>(
            `SELECT * FROM deck
             WHERE parent_id = ? AND deleted_at IS NULL
             ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
            [deckId],
          ),
        );
        const chapterIds = new Map<string, string>(
          chapterRows.map((chapter) => [chapter.name, chapter.id]),
        );

        for (const card of item.cards) {
          const key = `${card.front}\u0000${card.back}`;
          if (keys.has(key)) continue;

          const chapterName = card.chapter?.trim() ?? '';
          let chapterId: string | null = null;
          if (chapterName) {
            const cached = chapterIds.get(chapterName);
            if (cached) {
              chapterId = cached;
            } else {
              const chapter = await createDeck(database, makeCommandContext(), {
                name: chapterName,
                parentId: deckId,
              });
              chapterIds.set(chapterName, chapter.id);
              chapterId = chapter.id;
            }
          }

          await createCard(database, makeCommandContext(), {
            deckId,
            chapterId,
            front: card.front,
            back: card.back,
          });
          keys.add(key);
        }

        await setDeckBuiltinSource(database, makeCommandContext(), {
          deckId,
          builtinId: item.id,
          builtinVersion: item.version ?? 1,
        });
        return true;
      },
      { after: loadDecks },
    );
    return result.ok ? result.value : false;
  }

  async function reorderCardsInSection(
    chapterId: string | null,
    orderedIds: string[],
  ): Promise<boolean> {
    const current = deck.value;
    if (!current) return false;
    const result = await runAction(
      (database) =>
        reorderCards(database, makeCommandContext(), {
          deckId: current.id,
          chapterId,
          orderedIds,
        }),
      { after: () => loadDeck(current.id) },
    );
    return result.ok;
  }

  async function reorderDeckItems(orderedIds: string[]): Promise<boolean> {
    if (orderedIds.length === 0) return false;
    const result = await runAction(
      (database) => reorderDecks(database, makeCommandContext(), orderedIds),
      { after: loadDecks },
    );
    return result.ok;
  }

  async function reorderGroupItems(orderedIds: string[]): Promise<boolean> {
    if (orderedIds.length === 0) return false;
    const result = await runAction(
      (database) =>
        reorderDeckGroups(database, makeCommandContext(), orderedIds),
      { after: loadDecks },
    );
    return result.ok;
  }

  async function reorderChapterItems(
    deckId: string,
    orderedIds: string[],
  ): Promise<boolean> {
    if (orderedIds.length === 0) return false;
    const result = await runAction(
      (database) => reorderChapters(database, makeCommandContext(), orderedIds),
      {
        after: async () => {
          // 本地同步应用顺序，和拖动状态的清理落在同一帧，避免落库期间先重排一次再跳一次。
          const applyOrder = (list: DeckRow[]): DeckRow[] => {
            const byId = new Map(list.map((item) => [item.id, item]));
            const next = orderedIds
              .map((id) => byId.get(id))
              .filter((item): item is DeckRow => Boolean(item));
            const seen = new Set(next.map((item) => item.id));
            return [...next, ...list.filter((item) => !seen.has(item.id))];
          };

          decks.value = decks.value.map((summary) =>
            summary.deck.id === deckId
              ? { ...summary, chapters: applyOrder(summary.chapters) }
              : summary,
          );
          if (deck.value?.id === deckId) {
            chapters.value = applyOrder(chapters.value);
          }
        },
      },
    );
    return result.ok;
  }

  async function moveCardToChapterAt(
    cardId: string,
    chapterId: string | null,
    index: number,
  ): Promise<boolean> {
    const current = deck.value;
    if (!current) return false;
    const result = await runAction(
      (database) =>
        moveCardToChapterAtCommand(database, makeCommandContext(), {
          cardId,
          chapterId,
          index,
        }),
      { after: () => loadDeck(current.id) },
    );
    return result.ok;
  }

  async function setCardsStudyPool(
    cardIds: string[],
    inPool: boolean,
  ): Promise<boolean> {
    if (cardIds.length === 0) return false;
    const result = await runAction(
      (database) =>
        setCardsStudyPoolCommand(
          database,
          makeCommandContext(),
          cardIds,
          inPool,
        ),
      {
        after: async () => {
          if (deck.value) await loadDeck(deck.value.id);
        },
      },
    );
    return result.ok;
  }

  async function toggleFavorite(cardId: string): Promise<boolean> {
    const result = await runAction(
      (database) => toggleCardFavorite(database, makeCommandContext(), cardId),
      {
        after: async () => {
          if (deck.value) await loadDeck(deck.value.id);
        },
      },
    );
    return result.ok;
  }

  async function addChapter(name: string): Promise<boolean> {
    const current = deck.value;
    if (!current) return false;
    const trimmed = name.trim();
    if (!trimmed) return false;

    const result = await runAction(
      (database) =>
        createDeck(database, makeCommandContext(), {
          name: trimmed,
          parentId: current.id,
        }),
      {
        after: async () => {
          await loadDeck(current.id);
          await loadDecks();
        },
      },
    );
    return result.ok;
  }

  async function renameChapter(
    chapterId: string,
    name: string,
  ): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) return false;

    const result = await runAction(
      (database) =>
        updateDeck(database, makeCommandContext(), {
          deckId: chapterId,
          name: trimmed,
        }),
      {
        after: async () => {
          if (deck.value) await loadDeck(deck.value.id);
          await loadDecks();
        },
      },
    );
    return result.ok;
  }

  async function removeChapter(chapterId: string): Promise<boolean> {
    const result = await runAction(
      (database) => deleteChapter(database, makeCommandContext(), chapterId),
      {
        after: async () => {
          if (deck.value) await loadDeck(deck.value.id);
          await loadDecks();
        },
      },
    );
    return result.ok;
  }

  return {
    decks,
    groups,
    deck,
    deckXP,
    deckLevel,
    chapters,
    cards,
    loading,
    busy,
    error,
    loadDecks,
    loadDeck,
    addCard,
    addChapter,
    renameDeckById,
    removeDeckById,
    reorderCardsInSection,
    reorderDeckItems,
    reorderGroupItems,
    reorderChapterItems,
    moveCardToChapterAt,
    addGroup,
    renameGroup,
    removeGroup,
    moveDeckIntoGroup,
    setCardsStudyPool,
    createEmptyDeck,
    addBuiltinDeck,
    findBuiltinDeckId,
    syncBuiltinDeck,
    renameChapter,
    removeChapter,
    toggleFavorite,
  };
});
