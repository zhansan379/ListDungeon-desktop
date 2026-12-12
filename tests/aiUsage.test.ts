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
});

describe('ai usage quota', () => {
  it('counts chat and speech calls together', () => {
    prefs.aiCoachPrefs.dailyRequestCap = 2;
    expect(usage.hasQuota()).toBe(true);
    usage.recordUsage('chat');
    usage.recordUsage('asr');
    expect(usage.remainingQuota()).toBe(0);
    expect(usage.hasQuota()).toBe(false);
    expect(usage.usageToday()).toMatchObject({ chat: 1, asr: 1 });
  });

  it('resets when the local date changes', () => {
    prefs.aiCoachPrefs.dailyRequestCap = 1;
    usage.recordUsage('chat');
    expect(usage.hasQuota()).toBe(false);

    store.set(
      'listdungeon.aiUsage',
      JSON.stringify({
        date: new Date(Date.now() - DAY_MS).toISOString().slice(0, 10),
        chat: 9,
        asr: 9,
      }),
    );
    expect(usage.usageToday()).toMatchObject({ chat: 0, asr: 0 });
    expect(usage.hasQuota()).toBe(true);
  });

  it('clamps the configured cap', () => {
    prefs.aiCoachPrefs.dailyRequestCap = 0;
    expect(usage.dailyCap()).toBe(1);
    prefs.aiCoachPrefs.dailyRequestCap = 99999;
    expect(usage.dailyCap()).toBe(9999);
  });
});
