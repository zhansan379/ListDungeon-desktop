import { ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import {
  reorderFavorites,
  toggleCardFavorite,
} from '@/data/commands/skillCommands';
import {
  listFavorites,
  type FavoriteCard,
} from '@/data/services/favoriteService';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { makeCommandContext } from '@/platform/appContext';
import { getDatabase } from '@/platform/db';
import { messageOf } from '@/utils/error';

export const useFavoriteStore = defineStore('favorite', () => {
  const db = shallowRef<AppDatabase | null>(null);
  const items = ref<FavoriteCard[]>([]);
  const loading = ref(false);
  const busy = ref(false);
  const error = ref('');

  async function ensureDb(): Promise<AppDatabase> {
    if (!db.value) db.value = await getDatabase();
    return db.value;
  }

  async function load(): Promise<void> {
    if (loading.value) return;
    loading.value = true;
    error.value = '';
    try {
      items.value = await listFavorites(await ensureDb());
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loading.value = false;
    }
  }

  async function remove(cardId: string): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      await toggleCardFavorite(await ensureDb(), makeCommandContext(), cardId);
      await load();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      busy.value = false;
    }
  }

  async function reorder(orderedIds: string[]): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      await reorderFavorites(
        await ensureDb(),
        makeCommandContext(),
        orderedIds,
      );
      await load();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      busy.value = false;
    }
  }

  return { items, loading, busy, error, load, remove, reorder };
});
