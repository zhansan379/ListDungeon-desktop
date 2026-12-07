/**
 * 临时 Mock 数据开关（仅开发模式生效）。
 *
 * 删除 Mock：
 * 1. 删除整个 src/mock 目录；
 * 2. 移除 src/platform/db.ts 里的 MOCK_DATABASE_NAME / maybeSeedMockData 引用。
 *
 * Mock 使用独立的数据库名，不会污染真实数据。
 */
export const MOCK_ENABLED = import.meta.env.DEV;

export const MOCK_DATABASE_NAME = MOCK_ENABLED
  ? 'listdungeon-mock'
  : 'listdungeon';

/** 修改数据结构或想强制重灌时，把这个版本号 +1。 */
export const MOCK_SEED_VERSION = 12;
