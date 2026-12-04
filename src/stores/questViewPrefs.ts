import { ref } from 'vue';
import { defineStore } from 'pinia';
import { storage } from '@/platform/storage';
import {
  QUADRANT_ENABLED_KEY,
  readQuadrantEnabled,
} from '@/platform/quadrantPref';

/** 四象限是可选功能：关闭时不渲染入口和色条。 */
export const useQuestViewPrefsStore = defineStore('questViewPrefs', () => {
  const quadrantEnabled = ref(readQuadrantEnabled());

  function setQuadrantEnabled(next: boolean): void {
    if (next === quadrantEnabled.value) return;
    quadrantEnabled.value = next;
    storage.set(QUADRANT_ENABLED_KEY, next ? '1' : '0');
  }

  return { quadrantEnabled, setQuadrantEnabled };
});
