import type { AppDatabase } from '../sqlite/appDatabase';
import { ACTIVE_FOCUS_META_KEY } from './focusService';

/** 唯一保留的表：设备、学习计划等设置和提醒台账都存在 meta 里。 */
const KEEP_TABLES = new Set(['meta']);

/**
 * 清空全部用户数据：任务、卡组、复习、成长统计、专注记录和同步队列。
 * 通过 sqlite_master 动态枚举，后续新增的内容表会自动覆盖。
 *
 * 保留 meta 的原因：设备信息、学习计划等设置要沿用；提醒台账
 * （reminder_schedule_v1）要用于重启后取消已排期的系统通知。
 * 进行中的专注状态单独移除，避免重新加载后继续一个已不存在的任务。
 */
export async function resetUserData(db: AppDatabase): Promise<void> {
  await db.write(async (tx) => {
    const tables = await tx.all<{ name: string }>(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    );
    for (const { name } of tables) {
      if (KEEP_TABLES.has(name)) continue;
      await tx.exec(`DELETE FROM "${name}"`);
    }
    await tx.exec('DELETE FROM meta WHERE key = ?', [ACTIVE_FOCUS_META_KEY]);
  });
}
