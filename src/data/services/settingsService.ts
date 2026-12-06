import type { RawSql } from '../driver';
import type { AppDatabase } from '../sqlite/appDatabase';

export interface AppSettings {
  /** 每天新学上限（卡/天） */
  dailyNewLimit: number;
  /** 每日复习上限；自动模式下等于 新学 × 10 */
  reviewDailyLimit: number;
  /** 复习上限是否跟随新学自动计算 */
  reviewLimitAuto: boolean;
  targetRetention: number;
}

export type SettingKey =
  | 'new_card_daily_limit'
  | 'review_daily_limit'
  | 'review_limit_auto'
  | 'target_retention';

export type SettingValue = number | boolean;

/** 自动复习上限的倍数：参考产品建议 10 张新卡对应 100 张复习。 */
export const REVIEW_PER_NEW = 10;

/** 四个设置一次读完，避免每次 onShow 四次 SQL 往返。 */
export async function readSettings(db: AppDatabase): Promise<AppSettings> {
  return db.read((tx) => readSettingsTx(tx));
}

/** 在已有事务里读取设置（导入导出复用）。 */
export async function readSettingsTx(tx: RawSql): Promise<AppSettings> {
  const rows = await tx.all<{ key: string; value: string }>(
    `SELECT key, value FROM meta WHERE key IN (?,?,?,?)`,
    [
      'new_card_daily_limit',
      'review_daily_limit',
      'review_limit_auto',
      'target_retention',
    ],
  );
  const values = new Map(rows.map((row) => [row.key, row.value]));

  const number = (key: string, fallback: number): number => {
    const parsed = Number(values.get(key));
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const flag = (key: string, fallback: boolean): boolean => {
    const value = values.get(key);
    if (value === undefined) return fallback;
    return value === '1' || value === 'true';
  };

  const dailyNewLimit = number('new_card_daily_limit', 10);
  const reviewLimitAuto = flag('review_limit_auto', true);

  return {
    dailyNewLimit,
    reviewLimitAuto,
    reviewDailyLimit: reviewLimitAuto
      ? dailyNewLimit * REVIEW_PER_NEW
      : number('review_daily_limit', 100),
    targetRetention: number('target_retention', 0.9),
  };
}

export async function writeSettings(
  db: AppDatabase,
  patch: Partial<Record<SettingKey, SettingValue>>,
): Promise<void> {
  await db.write((tx) => writeSettingsTx(tx, patch));
}

/** 在已有事务里写设置（导入导出复用）。 */
export async function writeSettingsTx(
  tx: RawSql,
  patch: Partial<Record<SettingKey, SettingValue>>,
): Promise<void> {
  const entries = Object.entries(patch).filter(
    (entry): entry is [SettingKey, SettingValue] =>
      typeof entry[1] === 'number' || typeof entry[1] === 'boolean',
  );
  if (entries.length === 0) return;

  for (const [key, value] of entries) {
    const stored =
      typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
    await tx.exec(
      `INSERT INTO meta(key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, stored],
    );
  }
}
