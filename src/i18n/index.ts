import { readonly, ref } from 'vue';
import zhCN from './messages/zh-CN';
import enUS from './messages/en-US';

export type AppLocale = 'zh-CN' | 'en-US';

const LOCALE_STORAGE_KEY = 'listdungeon.locale';

export const LOCALE_OPTIONS: Array<{ value: AppLocale; label: string }> = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en-US', label: 'English' },
];

export function normalizeLocale(raw: unknown): AppLocale | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (value.startsWith('zh')) return 'zh-CN';
  if (value.startsWith('en')) return 'en-US';
  return null;
}

function readStoredLocale(): AppLocale | null {
  try {
    return normalizeLocale(
      globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY),
    );
  } catch {
    return null;
  }
}

function detectLocale(): AppLocale {
  const stored = readStoredLocale();
  if (stored) return stored;
  // Node 测试环境没有 window，直接回落中文，避免影响领域用例。
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined') {
    const browser = normalizeLocale(navigator.language);
    if (browser) return browser;
  }
  return 'zh-CN';
}

const locale = ref<AppLocale>(detectLocale());

if (typeof document !== 'undefined') {
  document.documentElement.lang = locale.value;
}

// 其他窗口（悬浮窗、切换器）切换语言时同步过来。
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== LOCALE_STORAGE_KEY) return;
    const next = normalizeLocale(event.newValue);
    if (!next || next === locale.value) return;
    locale.value = next;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
  });
}

const dictionaries = {
  'zh-CN': zhCN,
  'en-US': enUS,
};

type Dictionary = Record<string, unknown>;

function lookup(dictionary: Dictionary, key: string): unknown {
  return key.split('.').reduce<unknown>((current, part) => {
    if (!current || typeof current !== 'object') return undefined;
    return (current as Dictionary)[part];
  }, dictionary);
}

function interpolate(
  template: string,
  params?: Record<string, unknown>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

/** 取当前语言的文案；缺失时回退中文，再回退 key。 */
export function t(key: string, params?: Record<string, unknown>): string {
  const current = lookup(dictionaries[locale.value] as Dictionary, key);
  const fallback = lookup(dictionaries['zh-CN'] as Dictionary, key);
  const value = typeof current === 'string' ? current : fallback;
  if (typeof value !== 'string') return key;
  return interpolate(value, params);
}

export const appLocale = readonly(locale);

export function currentLocale(): AppLocale {
  return locale.value;
}

export function setLocale(next: AppLocale): void {
  if (locale.value === next) return;
  locale.value = next;
  try {
    globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // 存储失败不影响本次会话
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
  }
}

/** 组件与普通函数共用的入口。模板里直接使用 t()。 */
export function useI18n() {
  return {
    t,
    locale: appLocale,
    setLocale,
  };
}
