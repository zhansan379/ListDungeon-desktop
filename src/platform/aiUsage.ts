/**
 * AI 用量账本：按本地日期累计请求、tokens、语音时长，并按设置里的单价估算费用。
 * 只记录数字，不保存题目、回答或音频，不进备份和同步。
 */
import { ref } from 'vue';
import { storage } from './storage';
import { aiCoachPrefs, type AiPricing } from './aiCoachPrefs';
import { getDeviceTimeZone, localDate, shiftLocalDate } from '@/domain/time';

const USAGE_KEY = 'listdungeon.aiUsage';
const KEEP_DAYS = 180;
export const MIN_DAILY_CAP = 1;
export const MAX_DAILY_CAP = 9999;

export type AsrUsageProvider = 'cloud' | 'local' | 'local-stream';
export type ChatUsageSource = 'coach' | 'correction';

export interface DayUsage {
  chat: number;
  asr: number;
  coachCalls: number;
  correctionCalls: number;
  cloudAsrCalls: number;
  localAsrCalls: number;
  inputTokens: number;
  outputTokens: number;
  coachInputTokens: number;
  coachOutputTokens: number;
  correctionInputTokens: number;
  correctionOutputTokens: number;
  cloudAsrMs: number;
  localAsrMs: number;
}

interface UsageStore {
  version: 2;
  days: Record<string, DayUsage>;
}

/** 用量变化版本号：让复习页的「今日花费」和设置页面板实时刷新。 */
export const usageRevision = ref(0);

function emptyDay(): DayUsage {
  return {
    chat: 0,
    asr: 0,
    coachCalls: 0,
    correctionCalls: 0,
    cloudAsrCalls: 0,
    localAsrCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    coachInputTokens: 0,
    coachOutputTokens: 0,
    correctionInputTokens: 0,
    correctionOutputTokens: 0,
    cloudAsrMs: 0,
    localAsrMs: 0,
  };
}

function today(): string {
  return localDate(Date.now(), getDeviceTimeZone());
}

function count(value: unknown): number {
  return Math.max(0, Math.round(Number(value) || 0));
}

function normalizeDay(raw: unknown): DayUsage {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const day = emptyDay();
  for (const key of Object.keys(day) as Array<keyof DayUsage>) {
    day[key] = count(source[key]);
  }
  return day;
}

function readStore(): UsageStore {
  const saved = storage.getJson<Record<string, unknown>>(USAGE_KEY, {});
  if (saved.version === 2 && saved.days && typeof saved.days === 'object') {
    const days: Record<string, DayUsage> = {};
    for (const [date, value] of Object.entries(
      saved.days as Record<string, unknown>,
    )) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) days[date] = normalizeDay(value);
    }
    return { version: 2, days };
  }

  // 旧版只存了当天次数：迁移成新结构，不丢额度。
  const days: Record<string, DayUsage> = {};
  const legacyDate = typeof saved.date === 'string' ? saved.date : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(legacyDate)) {
    const day = emptyDay();
    day.chat = count(saved.chat);
    day.asr = count(saved.asr);
    // 旧版只有云端语音会计数，迁移后继续占用当天额度。
    day.cloudAsrCalls = day.asr;
    days[legacyDate] = day;
  }
  return { version: 2, days };
}

function writeStore(store: UsageStore): void {
  const dates = Object.keys(store.days).sort();
  const cutoff = shiftLocalDate(today(), -(KEEP_DAYS - 1));
  for (const date of dates) {
    if (date < cutoff) delete store.days[date];
  }
  storage.setJson(USAGE_KEY, store);
  usageRevision.value += 1;
}

function dayOf(date: string): DayUsage {
  return readStore().days[date] ?? emptyDay();
}

export function dailyCap(): number {
  const value = Math.round(Number(aiCoachPrefs.dailyRequestCap) || 0);
  return Math.min(MAX_DAILY_CAP, Math.max(MIN_DAILY_CAP, value));
}

/** 今日次数（额度判断和旧调用方都走这里）。 */
export function usageToday(): DayUsage {
  return dayOf(today());
}

/** 聊天和云端语音识别共用当天额度；本地模型不计费也不占额度。 */
export function hasQuota(): boolean {
  const usage = usageToday();
  return usage.chat + usage.cloudAsrCalls < dailyCap();
}

export function remainingQuota(): number {
  const usage = usageToday();
  return Math.max(0, dailyCap() - usage.chat - usage.cloudAsrCalls);
}

export function recordChatUsage(input: {
  inputTokens: number;
  outputTokens: number;
  source: ChatUsageSource;
}): void {
  const store = readStore();
  const date = today();
  const day = store.days[date] ?? emptyDay();
  const inputTokens = count(input.inputTokens);
  const outputTokens = count(input.outputTokens);
  day.chat += 1;
  day.inputTokens += inputTokens;
  day.outputTokens += outputTokens;
  if (input.source === 'correction') {
    day.correctionCalls += 1;
    day.correctionInputTokens += inputTokens;
    day.correctionOutputTokens += outputTokens;
  } else {
    day.coachCalls += 1;
    day.coachInputTokens += inputTokens;
    day.coachOutputTokens += outputTokens;
  }
  store.days[date] = day;
  writeStore(store);
}

export function recordAsrUsage(input: {
  durationMs: number;
  provider: AsrUsageProvider;
}): void {
  const store = readStore();
  const date = today();
  const day = store.days[date] ?? emptyDay();
  const duration = count(input.durationMs);
  day.asr += 1;
  if (input.provider === 'cloud') {
    day.cloudAsrCalls += 1;
    day.cloudAsrMs += duration;
  } else {
    day.localAsrCalls += 1;
    day.localAsrMs += duration;
  }
  store.days[date] = day;
  writeStore(store);
}

export interface UsageSummary {
  days: number;
  requests: number;
  chatCalls: number;
  asrCalls: number;
  inputTokens: number;
  outputTokens: number;
  coachInputTokens: number;
  coachOutputTokens: number;
  correctionInputTokens: number;
  correctionOutputTokens: number;
  cloudAsrMs: number;
  localAsrMs: number;
}

function emptySummary(days: number): UsageSummary {
  return {
    days,
    requests: 0,
    chatCalls: 0,
    asrCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    coachInputTokens: 0,
    coachOutputTokens: 0,
    correctionInputTokens: 0,
    correctionOutputTokens: 0,
    cloudAsrMs: 0,
    localAsrMs: 0,
  };
}

/** 近 N 天聚合（含今天）。 */
export function usageSummary(days: number): UsageSummary {
  const span = Math.max(1, Math.min(KEEP_DAYS, Math.round(days)));
  const store = readStore();
  const end = today();
  const start = shiftLocalDate(end, -(span - 1));
  const summary = emptySummary(span);
  for (const [date, day] of Object.entries(store.days)) {
    if (date < start || date > end) continue;
    summary.requests += day.chat + day.asr;
    summary.chatCalls += day.chat;
    summary.asrCalls += day.asr;
    summary.inputTokens += day.inputTokens;
    summary.outputTokens += day.outputTokens;
    summary.coachInputTokens += day.coachInputTokens;
    summary.coachOutputTokens += day.coachOutputTokens;
    summary.correctionInputTokens += day.correctionInputTokens;
    summary.correctionOutputTokens += day.correctionOutputTokens;
    summary.cloudAsrMs += day.cloudAsrMs;
    summary.localAsrMs += day.localAsrMs;
  }
  return summary;
}

export interface UsageCost {
  chat: number;
  asr: number;
  total: number;
}

export function estimateCost(
  summary: Pick<UsageSummary, 'inputTokens' | 'outputTokens' | 'cloudAsrMs'>,
  pricing: AiPricing = aiCoachPrefs.pricing,
): UsageCost {
  const chat =
    (summary.inputTokens / 1_000_000) * Math.max(0, pricing.inputPerMillion) +
    (summary.outputTokens / 1_000_000) * Math.max(0, pricing.outputPerMillion);
  const asr = (summary.cloudAsrMs / 60_000) * Math.max(0, pricing.asrPerMinute);
  return { chat, asr, total: chat + asr };
}

/** 今日估算费用：只读本地账本，供复习页一行展示。 */
export function todayCost(): UsageCost {
  return estimateCost(usageToday());
}

/** 分项费用，设置页面板用。 */
export function summaryCost(summary: UsageSummary): {
  coach: number;
  correction: number;
  cloudAsr: number;
  total: number;
} {
  const pricing = aiCoachPrefs.pricing;
  const inputPrice = Math.max(0, pricing.inputPerMillion);
  const outputPrice = Math.max(0, pricing.outputPerMillion);
  const asrPrice = Math.max(0, pricing.asrPerMinute);
  const coach =
    (summary.coachInputTokens / 1_000_000) * inputPrice +
    (summary.coachOutputTokens / 1_000_000) * outputPrice;
  const correction =
    (summary.correctionInputTokens / 1_000_000) * inputPrice +
    (summary.correctionOutputTokens / 1_000_000) * outputPrice;
  const cloudAsr = (summary.cloudAsrMs / 60_000) * asrPrice;
  return {
    coach,
    correction,
    cloudAsr,
    total: coach + correction + cloudAsr,
  };
}

/** 近 N 天每天的合计费用，用于小型趋势图。 */
export function dailyCosts(days: number): Array<{
  date: string;
  cost: number;
  requests: number;
}> {
  const span = Math.max(1, Math.min(KEEP_DAYS, Math.round(days)));
  const store = readStore();
  const end = today();
  const start = shiftLocalDate(end, -(span - 1));
  const result: Array<{ date: string; cost: number; requests: number }> = [];
  for (let index = 0; index < span; index += 1) {
    const date = shiftLocalDate(start, index);
    const day = store.days[date];
    if (!day) {
      result.push({ date, cost: 0, requests: 0 });
      continue;
    }
    const cost = estimateCost({
      inputTokens: day.inputTokens,
      outputTokens: day.outputTokens,
      cloudAsrMs: day.cloudAsrMs,
    }).total;
    result.push({ date, cost, requests: day.chat + day.asr });
  }
  return result;
}

export function resetUsageForToday(): void {
  const store = readStore();
  delete store.days[today()];
  writeStore(store);
}

/** 清空全部用量历史；面板里的「重置统计」用。 */
export function clearUsageHistory(): void {
  writeStore({ version: 2, days: {} });
}
