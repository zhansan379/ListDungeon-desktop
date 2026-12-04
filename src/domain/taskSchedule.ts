import { localDate } from './time';

/**
 * 任务日期语义：有重复时是周期计划的开始日，无重复时是这条待办的可用日。
 * 空值表示立即可用。
 *
 * 日期只到「天」：开始日当天任何时刻都算已开始。
 * 历史数据可能把日期存成当天 23:59（旧的 localDateToEpoch 默认值），
 * 按时刻比较会让这条任务一整天都留在「未来」里。
 */
export function isTaskStarted(
  startAt: number | null,
  now: number,
  tz: string,
): boolean {
  if (startAt === null || startAt === undefined) return true;
  return localDate(startAt, tz) <= localDate(now, tz);
}

/** 还没到开始日：不该出现在待完成里，也不允许打卡。 */
export function isTaskFuture(
  startAt: number | null,
  now: number,
  tz: string,
): boolean {
  return (
    startAt !== null &&
    startAt !== undefined &&
    !isTaskStarted(startAt, now, tz)
  );
}
