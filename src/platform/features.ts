import { computed, ref } from 'vue';
import { storage } from './storage';

const NOTES_KEY = 'listdungeon.notesEnabled';

function readNotesEnabled(): boolean {
  return storage.get(NOTES_KEY) === '1';
}

/** 可选功能：便签默认关闭，开启后才显示侧栏入口和专注页快捷按钮。 */
const notesEnabled = ref(readNotesEnabled());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== NOTES_KEY) return;
    notesEnabled.value = event.newValue === '1';
  });
}

export function setNotesEnabled(value: boolean): void {
  notesEnabled.value = value;
  storage.set(NOTES_KEY, value ? '1' : '0');
}

export function useFeatureFlags() {
  return {
    notesEnabled: computed(() => notesEnabled.value),
    setNotesEnabled,
  };
}
