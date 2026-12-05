import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { ulid } from '@/domain/ids';
import { storage } from '@/platform/storage';
import { appLocale, t } from '@/i18n';

/** 默认励志语句；用户可在「设置 → 励志语句」里增删改。 */
export function defaultMottos(): string[] {
  return Array.from({ length: 12 }, (_, index) => t(`mottos.default${index}`));
}

export interface MottoItem {
  id: string;
  text: string;
}

const STORAGE_KEY = 'listdungeon.mottos';

function defaultItems(): MottoItem[] {
  return defaultMottos().map((text, index) => ({
    id: `default-${index}`,
    text,
  }));
}

/** 历史数据可能被手改或半截写入，解析时丢弃无效项，为空则回退默认。 */
function parseItems(raw: unknown): MottoItem[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const items: MottoItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as { id?: unknown; text?: unknown };
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    items.push({ id, text });
  }
  return items.length > 0 ? items : null;
}

function readItems(): { items: MottoItem[]; customized: boolean } {
  const raw = storage.get(STORAGE_KEY);
  if (raw) {
    try {
      const items = parseItems(JSON.parse(raw));
      if (items) return { items, customized: true };
    } catch {
      // 读取失败按默认语句处理
    }
  }
  return { items: defaultItems(), customized: false };
}

function randomIndex(length: number): number {
  return length > 1 ? Math.floor(Math.random() * length) : 0;
}

/** 冒险任务页与专注页共用同一句，专注页不再单独随机。 */
export const useMottoStore = defineStore('motto', () => {
  const stored = readItems();
  const items = ref<MottoItem[]>(stored.items);
  const customized = ref(stored.customized);
  const index = ref(randomIndex(items.value.length));

  const text = computed(
    () => items.value[index.value]?.text ?? items.value[0]?.text ?? '',
  );

  // 用户没改过文案时，切换语言后默认励志句跟着切换。
  watch(appLocale, () => {
    if (customized.value) return;
    items.value = defaultItems();
    index.value = randomIndex(items.value.length);
  });

  function persist(): void {
    storage.set(STORAGE_KEY, JSON.stringify(items.value));
    customized.value = true;
  }

  function roll(): void {
    if (items.value.length <= 1) {
      index.value = 0;
      return;
    }
    let next = index.value;
    while (next === index.value) {
      next = Math.floor(Math.random() * items.value.length);
    }
    index.value = next;
  }

  /** 返回 false 表示空内容或与已有语句重复。 */
  function add(value: string): boolean {
    const nextText = value.trim();
    if (!nextText) return false;
    if (items.value.some((item) => item.text === nextText)) return false;
    items.value = [...items.value, { id: ulid(Date.now()), text: nextText }];
    persist();
    return true;
  }

  /** 返回 false 表示空内容、与其它语句重复或找不到该条。 */
  function update(id: string, value: string): boolean {
    const nextText = value.trim();
    if (!nextText) return false;
    const current = items.value.find((item) => item.id === id);
    if (!current) return false;
    if (current.text === nextText) return true;
    if (items.value.some((item) => item.id !== id && item.text === nextText)) {
      return false;
    }
    items.value = items.value.map((item) =>
      item.id === id ? { ...item, text: nextText } : item,
    );
    persist();
    return true;
  }

  /** 至少保留一句，删掉最后一条时返回 false。 */
  function remove(id: string): boolean {
    if (items.value.length <= 1) return false;
    const next = items.value.filter((item) => item.id !== id);
    if (next.length === items.value.length) return false;
    items.value = next;
    if (index.value >= items.value.length) {
      index.value = randomIndex(items.value.length);
    }
    persist();
    return true;
  }

  function reset(): void {
    items.value = defaultItems();
    index.value = randomIndex(items.value.length);
    customized.value = false;
    storage.remove(STORAGE_KEY);
  }

  return {
    items,
    customized,
    index,
    text,
    roll,
    add,
    update,
    remove,
    reset,
  };
});
