import { computed, ref } from 'vue';
import { storage } from './storage';

const NOTES_KEY = 'listdungeon.notesEnabled';
const AI_COACH_KEY = 'listdungeon.aiCoachEnabled';

function readFlag(key: string): boolean {
  return storage.get(key) === '1';
}

/** 可选功能：便签默认关闭，开启后才显示侧栏入口和专注页快捷按钮。 */
const notesEnabled = ref(readFlag(NOTES_KEY));
/** 可选功能：AI 复述教练默认关闭，开启后才在复习页出现作答入口。 */
const aiCoachEnabled = ref(readFlag(AI_COACH_KEY));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === NOTES_KEY) {
      notesEnabled.value = event.newValue === '1';
    } else if (event.key === AI_COACH_KEY) {
      aiCoachEnabled.value = event.newValue === '1';
    }
  });
}

export function setNotesEnabled(value: boolean): void {
  notesEnabled.value = value;
  storage.set(NOTES_KEY, value ? '1' : '0');
}

export function setAiCoachEnabled(value: boolean): void {
  aiCoachEnabled.value = value;
  storage.set(AI_COACH_KEY, value ? '1' : '0');
}

export function useFeatureFlags() {
  return {
    notesEnabled: computed(() => notesEnabled.value),
    setNotesEnabled,
    aiCoachEnabled: computed(() => aiCoachEnabled.value),
    setAiCoachEnabled,
  };
}
