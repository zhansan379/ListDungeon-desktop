import { ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { localDate } from '@/domain/time';
import { readGrowth, type GrowthSnapshot } from '@/data/services/growthService';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { messageOf } from '@/utils/error';

/** 短时间内在 tab 之间来回切时复用成长数据。 */
const SHOW_REFRESH_MS = 20_000;

export const useGrowthStore = defineStore('growth', () => {
  const db = shallowRef<AppDatabase | null>(null);
  const data = ref<GrowthSnapshot | null>(null);
  const loading = ref(false);
  const error = ref('');
  let loaded = false;
  let refreshedAt = 0;

  async function load(options: { skipIfFresh?: boolean } = {}): Promise<void> {
    if (loading.value) return;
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
      if (!db.value) db.value = await getDatabase();
      const now = Date.now();
      const tz = getTimeZone();
      data.value = await readGrowth(db.value, {
        today: localDate(now, tz),
        now,
        tz,
        // 活跃日历展示最近 12 个月；取满一年，避免年视图前几个月没有数据。
        days: 366,
      });
      loaded = true;
      refreshedAt = Date.now();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loading.value = false;
    }
  }

  return { data, loading, error, load };
});
