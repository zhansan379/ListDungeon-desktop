/**
 * 桌面端 KV 存储：保持与原项目 uni.getStorageSync 一致的「原始字符串」语义。
 * 不在这里无脑 JSON.parse，避免旧键（listdungeon.theme 等）读错类型。
 */
export const storage = {
  get(key: string): string {
    try {
      return globalThis.localStorage?.getItem(key) ?? '';
    } catch {
      return '';
    }
  },

  set(key: string, value: string | number): void {
    try {
      globalThis.localStorage?.setItem(key, String(value));
    } catch {
      // 存储失败不影响本次会话
    }
  },

  remove(key: string): void {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      // 忽略
    }
  },

  getNumber(key: string, fallback: number): number {
    const raw = storage.get(key);
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  },

  getJson<T>(key: string, fallback: T): T {
    const raw = storage.get(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },

  setJson(key: string, value: unknown): void {
    try {
      storage.set(key, JSON.stringify(value));
    } catch {
      // 忽略
    }
  },
};
