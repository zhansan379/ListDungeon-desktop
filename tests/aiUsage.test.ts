import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

let store = new Map<string, string>();

type UsageModule = typeof import('../src/platform/aiUsage');
type PrefsModule = typeof import('../src/platform/aiCoachPrefs');
let usage: UsageModule;
let prefs: PrefsModule;

const DAY_MS = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key),
    },
  });
  usage = await import('../src/platform/aiUsage');
  prefs = await import('../src/platform/aiCoachPrefs');
});

beforeEach(() => {
  store = new Map();
  prefs.aiCoachPrefs.dailyRequestCap = prefs.DEFAULT_DAILY_CAP;
  prefs.aiCoachPrefs.pricing = { ...prefs.DEFAULT_PRICING };
});

describe('ai usage quota', () => {
  it('counts chat and cloud speech against the cap, but not local speech', () => {
    prefs.aiCoachPrefs.dailyRequestCap = 2;
    expect(usage.hasQuota()).toBe(true);
    usage.recordChatUsage({
      inputTokens: 100,
      outputTokens: 50,
      source: 'coach',
    });
    usage.recordAsrUsage({ durationMs: 3000, provider: 'local' });
    expect(usage.remainingQuota()).toBe(1);
    usage.recordAsrUsage({ durationMs: 5000, provider: 'cloud' });
    expect(usage.remainingQuota()).toBe(0);
    expect(usage.hasQuota()).toBe(false);
    expect(usage.usageToday()).toMatchObject({ chat: 1, asr: 2 });
  });

  it('aggregates tokens and estimates cost', () => {
    usage.recordChatUsage({
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      source: 'coach',
    });
    usage.recordChatUsage({
      inputTokens: 1000,
      outputTokens: 500,
      source: 'correction',
    });
    usage.recordAsrUsage({ durationMs: 60_000, provider: 'cloud' });
    usage.recordAsrUsage({ durationMs: 60_000, provider: 'local' });

    const summary = usage.usageSummary(7);
    expect(summary).toMatchObject({
      requests: 4,
      chatCalls: 2,
      asrCalls: 2,
      inputTokens: 1_001_000,
      outputTokens: 500_500,
      cloudAsrMs: 60_000,
      localAsrMs: 60_000,
    });
    const cost = usage.summaryCost(summary);
    // 默认单价：输入 2 元/百万，输出 8 元/百万，语音 0.02 元/分钟
    expect(cost.coach).toBeCloseTo(6, 5);
    expect(cost.correction).toBeCloseTo(0.006, 5);
    expect(cost.cloudAsr).toBeCloseTo(0.02, 5);
    expect(cost.total).toBeCloseTo(6.026, 4);
    // 本地语音不计费
    expect(usage.estimateCost(summary).total).toBeCloseTo(6.026, 4);
    expect(usage.todayCost().total).toBeCloseTo(6.026, 4);
    expect(usage.usageRevision.value).toBeGreaterThan(0);
  });

  it('shows daily cost series and resets history', () => {
    usage.recordChatUsage({
      inputTokens: 1_000_000,
      outputTokens: 0,
      source: 'coach',
    });
    const series = usage.dailyCosts(7);
    expect(series).toHaveLength(7);
    expect(series[6]?.cost).toBeCloseTo(2, 5);
    usage.clearUsageHistory();
    expect(usage.usageSummary(7).requests).toBe(0);
    expect(usage.todayCost().total).toBe(0);
  });

  it('migrates the legacy same-day counter', () => {
    store.set(
      'listdungeon.aiUsage',
      JSON.stringify({
        date: new Date(Date.now() - DAY_MS).toISOString().slice(0, 10),
        chat: 9,
        asr: 9,
      }),
    );
    expect(usage.usageToday()).toMatchObject({ chat: 0, asr: 0 });

    const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
    store.set(
      'listdungeon.aiUsage',
      JSON.stringify({ date: yesterday, chat: 9, asr: 9 }),
    );
    const summary = usage.usageSummary(2);
    expect(summary.requests).toBe(18);
  });

  it('clamps the configured cap', () => {
    prefs.aiCoachPrefs.dailyRequestCap = 0;
    expect(usage.dailyCap()).toBe(1);
    prefs.aiCoachPrefs.dailyRequestCap = 99999;
    expect(usage.dailyCap()).toBe(9999);
  });
});
