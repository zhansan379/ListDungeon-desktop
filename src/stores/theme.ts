import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { storage } from '@/platform/storage';

export type ThemeId = 'paper' | 'adaptly';

export interface ThemeOption {
  id: ThemeId;
  name: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  { id: 'paper', name: '像素纸卷' },
  { id: 'adaptly', name: '现代晴空' },
];

const STORAGE_KEY = 'listdungeon.theme';

const PAGE_BACKGROUND: Record<ThemeId, string> = {
  paper: '#F5F0E6',
  adaptly: '#F5F8F7',
};

function isThemeId(value: unknown): value is ThemeId {
  return value === 'paper' || value === 'adaptly';
}

function readStoredTheme(): ThemeId {
  const raw = storage.get(STORAGE_KEY);
  return isThemeId(raw) ? raw : 'paper';
}

export const useThemeStore = defineStore('theme', () => {
  const theme = ref<ThemeId>(readStoredTheme());
  const themeClass = computed(() => `theme-${theme.value}`);

  /** 主题类只挂在 body 上，避免页面栈残留旧类。 */
  function applyDocumentTheme(): void {
    if (typeof document === 'undefined' || !document.body) return;
    const body = document.body;
    body.classList.remove('theme-paper', 'theme-adaptly');
    body.classList.add(`theme-${theme.value}`);
    document.documentElement.style.backgroundColor =
      PAGE_BACKGROUND[theme.value];
  }

  function syncChrome(): void {
    applyDocumentTheme();
  }

  function setTheme(next: ThemeId): void {
    if (!isThemeId(next) || next === theme.value) return;
    theme.value = next;
    storage.set(STORAGE_KEY, next);
    syncChrome();
  }

  return { theme, themeClass, setTheme, syncChrome };
});
