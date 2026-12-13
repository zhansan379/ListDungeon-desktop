import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const mocks = vi.hoisted(() => ({
  aiChat: vi.fn(),
  recordAnswerAttempt: vi.fn(async () => undefined),
}));

vi.mock('../src/platform/aiClient', () => ({ aiChat: mocks.aiChat }));
vi.mock('../src/platform/db', () => ({
  getDatabase: vi.fn(async () => ({})),
}));
vi.mock('../src/data/services/answerAttemptService', () => ({
  recordAnswerAttempt: mocks.recordAnswerAttempt,
}));

type CoachModule = typeof import('../src/stores/coach');
type PrefsModule = typeof import('../src/platform/aiCoachPrefs');
type UsageModule = typeof import('../src/platform/aiUsage');
type Store = ReturnType<CoachModule['useCoachStore']>;

let coachStore: CoachModule['useCoachStore'];
let prefs: PrefsModule;
let usage: UsageModule;
let store: Store;
let memory = new Map<string, string>();

beforeAll(async () => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, String(value)),
      removeItem: (key: string) => memory.delete(key),
    },
  });
  const coach = await import('../src/stores/coach');
  coachStore = coach.useCoachStore;
  prefs = await import('../src/platform/aiCoachPrefs');
  usage = await import('../src/platform/aiUsage');
});

beforeEach(() => {
  setActivePinia(createPinia());
  store = coachStore();
  memory = new Map();
  mocks.aiChat.mockReset();
  mocks.aiChat.mockResolvedValue({
    content: JSON.stringify({
      verdict: { tone: 'good', line: '清楚' },
      rewrite: '示范',
    }),
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
  });
  mocks.recordAnswerAttempt.mockClear();
  prefs.aiCoachPrefs.endpoint = 'https://api.deepseek.com';
  prefs.aiCoachPrefs.model = 'deepseek-flash';
  prefs.aiCoachPrefs.apiKey = 'test-key';
  prefs.aiCoachPrefs.dailyRequestCap = 20;
});

describe('coach store', () => {
  it('analyzes an answer, caches it, and records the attempt', async () => {
    store.setDraft('card-1', '我的口头回答');
    await store.analyze('card-1', '问题', '参考');

    expect(mocks.aiChat).toHaveBeenCalledTimes(1);
    expect(store.stateOf('card-1').status).toBe('done');
    expect(store.stateOf('card-1').analysis?.rewrite).toBe('示范');
    await vi.waitFor(() =>
      expect(mocks.recordAnswerAttempt).toHaveBeenCalledTimes(1),
    );

    await store.analyze('card-1', '问题', '参考');
    expect(mocks.aiChat).toHaveBeenCalledTimes(1);
  });

  it('does not call the provider after the daily cap is reached', async () => {
    prefs.aiCoachPrefs.dailyRequestCap = 1;
    usage.recordChatUsage({
      inputTokens: 10,
      outputTokens: 5,
      source: 'coach',
    });
    store.setDraft('card-2', '另一个回答');
    await store.analyze('card-2', '问题', '参考');

    expect(mocks.aiChat).not.toHaveBeenCalled();
    expect(store.stateOf('card-2').status).toBe('error');
    expect(store.stateOf('card-2').error).toContain('调用上限');
  });

  it('remembers where the draft came from', () => {
    store.setDraft('card-3', '手打');
    expect(store.draftSourceOf('card-3')).toBe('manual');
    store.markDraftSource('card-3', 'local-stream');
    expect(store.draftSourceOf('card-3')).toBe('local-stream');
  });
});
