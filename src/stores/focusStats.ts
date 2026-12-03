import { ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import type { FocusPeriod } from '@/domain/focus';
import { localDate, shiftLocalDate } from '@/domain/time';
import {
  readFocusStats,
  type FocusStatsSnapshot,
} from '@/data/services/focusService';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { messageOf } from '@/utils/error';

export const useFocusStatsStore = defineStore('focusStats', () => {
  const db = shallowRef<AppDatabase | null>(null);
  const data = ref<FocusStatsSnapshot | null>(null);
  const period = ref<FocusPeriod>('week');
  const customFrom = ref('');
  const customTo = ref('');
  const loading = ref(false);
  const error = ref('');

  let requestSeq = 0;

  function todayString(): string {
    return localDate(Date.now(), getTimeZone());
  }

  async function load(): Promise<void> {
    const seq = ++requestSeq;
    loading.value = true;
    error.value = '';
    try {
      if (!db.value) db.value = await getDatabase();
      const today = todayString();
      if (!customFrom.value) customFrom.value = shiftLocalDate(today, -6);
      if (!customTo.value) customTo.value = today;
      const snapshot = await readFocusStats(db.value, {
        period: period.value,
        today,
        tz: getTimeZone(),
        custom: { fromDate: customFrom.value, toDate: customTo.value },
      });
      if (seq === requestSeq) data.value = snapshot;
    } catch (errorValue) {
      if (seq === requestSeq) error.value = messageOf(errorValue);
    } finally {
      if (seq === requestSeq) loading.value = false;
    }
  }

  async function setPeriod(next: FocusPeriod): Promise<void> {
    period.value = next;
    await load();
  }

  async function setCustomRange(
    fromDate: string,
    toDate: string,
  ): Promise<void> {
    customFrom.value = fromDate;
    customTo.value = toDate;
    period.value = 'custom';
    await load();
  }

  return {
    data,
    period,
    customFrom,
    customTo,
    loading,
    error,
    load,
    setPeriod,
    setCustomRange,
  };
});
