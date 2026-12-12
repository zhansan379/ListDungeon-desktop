/**
 * AI 调用额度：按本地日期累计聊天与语音识别次数，避免误操作或接口泄漏
 * 在一天里产生失控的账单。只存在本机，不参与备份和同步。
 */
import { storage } from './storage';
import { aiCoachPrefs } from './aiCoachPrefs';
import { getDeviceTimeZone, localDate } from '@/domain/time';

const USAGE_KEY = 'listdungeon.aiUsage';
export const MIN_DAILY_CAP = 1;
export const MAX_DAILY_CAP = 9999;

export type UsageKind = 'chat' | 'asr';

interface DayUsage {
  date: string;
  chat: number;
  asr: number;
}

function today(): string {
  return localDate(Date.now(), getDeviceTimeZone());
}

function readUsage(): DayUsage {
  const date = today();
  const saved = storage.getJson<Partial<DayUsage>>(USAGE_KEY, {});
  if (saved.date !== date) {
    return { date, chat: 0, asr: 0 };
  }
  return {
    date,
    chat: Math.max(0, Number(saved.chat) || 0),
    asr: Math.max(0, Number(saved.asr) || 0),
  };
}

function writeUsage(usage: DayUsage): void {
  storage.setJson(USAGE_KEY, usage);
}

export function dailyCap(): number {
  const value = Math.round(Number(aiCoachPrefs.dailyRequestCap) || 0);
  return Math.min(MAX_DAILY_CAP, Math.max(MIN_DAILY_CAP, value));
}

export function usageToday(): DayUsage {
  return readUsage();
}

/** 聊天和语音识别共用当天额度，够用又不会把账单拆成两份。 */
export function hasQuota(): boolean {
  const usage = readUsage();
  return usage.chat + usage.asr < dailyCap();
}

export function remainingQuota(): number {
  const usage = readUsage();
  return Math.max(0, dailyCap() - usage.chat - usage.asr);
}

export function recordUsage(kind: UsageKind): void {
  const usage = readUsage();
  usage[kind] += 1;
  writeUsage(usage);
}

export function resetUsageForToday(): void {
  const usage = readUsage();
  usage.chat = 0;
  usage.asr = 0;
  writeUsage(usage);
}
