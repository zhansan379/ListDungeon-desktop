import { reactive, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  buildCoachMessages,
  coachCacheKey,
  parseCoachAnalysis,
  type CoachAnalysis,
} from '@/domain/expression/coachPrompt';
import { aiChat } from '@/platform/aiClient';
import { aiCoachConfigured, aiCoachPrefs } from '@/platform/aiCoachPrefs';
import { hasQuota, recordChatUsage } from '@/platform/aiUsage';
import { storage } from '@/platform/storage';
import { getDatabase } from '@/platform/db';
import { recordAnswerAttempt } from '@/data/services/answerAttemptService';
import { getDeviceTimeZone } from '@/domain/time';
import { currentLocale, t } from '@/i18n';
import { messageOf } from '@/utils/error';

const DRAFTS_KEY = 'listdungeon.aiCoachDrafts';
const ANALYSES_KEY = 'listdungeon.aiCoachAnalyses';
const MAX_DRAFT_KEYS = 120;
const MAX_ANALYSES = 40;
/** 只有空回答才跳过；短回答也允许分析，避免用户点了揭晓却看不到面板。 */
export const COACH_MIN_ANSWER_CHARS = 1;

export type CoachStatus = 'idle' | 'loading' | 'done' | 'error';

export interface CoachEntry {
  status: CoachStatus;
  analysis: CoachAnalysis | null;
  error: string;
}

interface StoredAnalysis {
  at: number;
  analysis: CoachAnalysis;
}

const IDLE_ENTRY: CoachEntry = Object.freeze({
  status: 'idle',
  analysis: null,
  error: '',
});

function readDrafts(): Record<string, string> {
  const saved = storage.getJson<Record<string, unknown>>(DRAFTS_KEY, {});
  const result: Record<string, string> = {};
  for (const [cardId, value] of Object.entries(saved)) {
    if (typeof value === 'string' && value.trim() !== '') {
      result[cardId] = value;
    }
  }
  return result;
}

function readAnalyses(): Record<string, StoredAnalysis> {
  const saved = storage.getJson<Record<string, unknown>>(ANALYSES_KEY, {});
  const result: Record<string, StoredAnalysis> = {};
  for (const [key, value] of Object.entries(saved)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as { at?: unknown; analysis?: unknown };
    if (!entry.analysis || typeof entry.analysis !== 'object') continue;
    result[key] = {
      at: typeof entry.at === 'number' ? entry.at : 0,
      analysis: entry.analysis as CoachAnalysis,
    };
  }
  return result;
}

export const useCoachStore = defineStore('coach', () => {
  const drafts = reactive<Record<string, string>>(readDrafts());
  const analyses = reactive<Record<string, StoredAnalysis>>(readAnalyses());
  const states = reactive<Record<string, CoachEntry>>({});
  const pending = ref(false);
  /** 作答栏是否展开；放 store 里，切换页面后仍然保留。 */
  const inputOpen = ref(false);
  /** 自动纠正转写期间阻止揭晓，避免点评用旧文本。 */
  const correcting = ref(false);
  /** 每张卡当前草稿的来源，用于成长页区分手打和语音。 */
  const draftSources = new Map<string, string>();

  let requestSeq = 0;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  function persistDrafts(): void {
    const entries = Object.entries(drafts);
    if (entries.length > MAX_DRAFT_KEYS) {
      for (const [cardId] of entries.slice(
        0,
        entries.length - MAX_DRAFT_KEYS,
      )) {
        delete drafts[cardId];
      }
    }
    storage.setJson(DRAFTS_KEY, drafts);
  }

  function persistDraftsSoon(): void {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistDrafts();
    }, 400);
  }

  function persistAnalyses(): void {
    const entries = Object.entries(analyses).sort(
      ([, a], [, b]) => b.at - a.at,
    );
    if (entries.length > MAX_ANALYSES) {
      for (const [key] of entries.slice(MAX_ANALYSES)) {
        delete analyses[key];
      }
    }
    storage.setJson(ANALYSES_KEY, analyses);
  }

  function draftOf(cardId: string): string {
    return drafts[cardId] ?? '';
  }

  function setDraft(cardId: string, value: string): void {
    if (value === '') {
      delete drafts[cardId];
    } else {
      // 重新插入，让最近写过的卡排在最后，剪枝时先丢最旧的。
      delete drafts[cardId];
      drafts[cardId] = value;
    }
    draftSources.set(cardId, 'manual');
    persistDraftsSoon();
  }

  function markDraftSource(cardId: string, source: string): void {
    draftSources.set(cardId, source);
  }

  function draftSourceOf(cardId: string): string {
    return draftSources.get(cardId) ?? 'manual';
  }

  function clearDraft(cardId: string): void {
    delete drafts[cardId];
    delete states[cardId];
    draftSources.delete(cardId);
    persistDrafts();
  }

  function stateOf(cardId: string): CoachEntry {
    return states[cardId] ?? IDLE_ENTRY;
  }

  function setInputOpen(value: boolean): void {
    inputOpen.value = value;
  }

  function setCorrecting(value: boolean): void {
    correcting.value = value;
  }

  function cancel(): void {
    requestSeq += 1;
    pending.value = false;
  }

  /** 揭晓或用户手动重试时调用；有缓存就直接复用。 */
  async function analyze(
    cardId: string,
    question: string,
    reference: string,
    options?: { force?: boolean },
  ): Promise<void> {
    const answer = draftOf(cardId).trim();
    if (!aiCoachConfigured.value || answer.length < COACH_MIN_ANSWER_CHARS)
      return;

    const model = aiCoachPrefs.model.trim();
    const key = coachCacheKey(cardId, answer, model);
    if (!options?.force) {
      const cached = analyses[key];
      if (cached) {
        states[cardId] = {
          status: 'done',
          analysis: cached.analysis,
          error: '',
        };
        return;
      }
    }

    requestSeq += 1;
    const token = requestSeq;
    if (!hasQuota()) {
      pending.value = false;
      states[cardId] = {
        status: 'error',
        analysis: null,
        error: t('review.aiCoachErrDailyCap'),
      };
      return;
    }
    pending.value = true;
    states[cardId] = { status: 'loading', analysis: null, error: '' };

    try {
      const result = await aiChat({
        endpoint: aiCoachPrefs.endpoint,
        model,
        apiKey: aiCoachPrefs.apiKey,
        messages: buildCoachMessages({
          question,
          reference,
          answer,
          language: currentLocale() === 'en-US' ? 'en' : 'zh',
        }),
      });
      recordChatUsage({
        inputTokens: result.usage?.promptTokens ?? 0,
        outputTokens: result.usage?.completionTokens ?? 0,
        source: 'coach',
      });
      if (token !== requestSeq) return;
      const analysis = parseCoachAnalysis(result.content);
      if (!analysis) throw new Error(t('review.aiCoachErrResponse'));
      states[cardId] = { status: 'done', analysis, error: '' };
      analyses[key] = { at: Date.now(), analysis };
      persistAnalyses();
      const source = draftSourceOf(cardId);
      void getDatabase()
        .then((db) =>
          recordAnswerAttempt(db, {
            cardId,
            question,
            answer,
            analysis,
            asrSource: source,
            tz: getDeviceTimeZone(),
            now: Date.now(),
          }),
        )
        .catch(() => undefined);
    } catch (error) {
      if (token !== requestSeq) return;
      states[cardId] = {
        status: 'error',
        analysis: null,
        error: messageOf(error),
      };
    } finally {
      if (token === requestSeq) pending.value = false;
    }
  }

  function flush(): void {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    persistDrafts();
  }

  /** 清空数据时连同作答草稿和点评缓存一起清掉，不做数据迁移。 */
  function clearAll(): void {
    requestSeq += 1;
    pending.value = false;
    correcting.value = false;
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    for (const key of Object.keys(drafts)) delete drafts[key];
    for (const key of Object.keys(analyses)) delete analyses[key];
    for (const key of Object.keys(states)) delete states[key];
    draftSources.clear();
    storage.remove(DRAFTS_KEY);
    storage.remove(ANALYSES_KEY);
  }

  return {
    pending,
    inputOpen,
    correcting,
    setInputOpen,
    setCorrecting,
    draftOf,
    setDraft,
    markDraftSource,
    draftSourceOf,
    clearDraft,
    stateOf,
    analyze,
    cancel,
    flush,
    clearAll,
  };
});
