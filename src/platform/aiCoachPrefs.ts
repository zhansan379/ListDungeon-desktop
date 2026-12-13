import { computed, reactive } from 'vue';
import { storage } from './storage';
import { decryptSecret, encryptSecret } from './secret';
import { isTauriRuntime } from './env';

/**
 * AI 复述教练的 OpenAI 兼容服务配置。
 * API Key 不进备份、不进 WebDAV；桌面端用 Windows DPAPI 加密后再落 localStorage，
 * 换设备需要重新填。浏览器开发模式没有 DPAPI，退化为明文（仅本地调试用）。
 */
const AI_COACH_KEY = 'listdungeon.aiCoach';
const AI_COACH_NOTICE_KEY = 'listdungeon.aiCoachNotice';
const AI_COACH_AUDIO_NOTICE_KEY = 'listdungeon.aiCoachAudioNotice';
const AI_COACH_SECRET_KEY = 'listdungeon.aiCoachKey';

export type AsrProvider = 'cloud' | 'local' | 'local-stream';

export interface AiPricing {
  /** 输入 tokens 单价（元 / 百万 tokens） */
  inputPerMillion: number;
  /** 输出 tokens 单价（元 / 百万 tokens） */
  outputPerMillion: number;
  /** 云端语音识别单价（元 / 分钟） */
  asrPerMinute: number;
}

export interface AiCoachPrefs {
  /** 接口根地址，不含 /chat/completions，例如 https://api.deepseek.com/v1 */
  endpoint: string;
  model: string;
  apiKey: string;
  /** 语音识别走 DeepSeek 云端、本地整段还是本地流式 */
  asrProvider: AsrProvider;
  /** 是否把每次录音保存在本机，便于反复回听 */
  saveRecordings: boolean;
  /** 每天最多调用多少次（聊天 + 语音识别合计） */
  dailyRequestCap: number;
  /** 费用估算单价；只影响面板显示，不改变实际账单 */
  pricing: AiPricing;
}

export const DEFAULT_DAILY_CAP = 200;
export const DEFAULT_PRICING: AiPricing = {
  inputPerMillion: 2,
  outputPerMillion: 8,
  asrPerMinute: 0.02,
};
const MIN_DAILY_CAP = 1;
const MAX_DAILY_CAP = 9999;

const DEFAULTS: AiCoachPrefs = {
  endpoint: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  apiKey: '',
  asrProvider: 'cloud',
  saveRecordings: false,
  dailyRequestCap: DEFAULT_DAILY_CAP,
  pricing: { ...DEFAULT_PRICING },
};

function textOf(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function clampCap(value: unknown): number {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DEFAULT_DAILY_CAP;
  return Math.min(MAX_DAILY_CAP, Math.max(MIN_DAILY_CAP, number));
}

function clampPrice(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(100_000, Math.max(0, number));
}

function readPricing(raw: unknown): AiPricing {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    inputPerMillion: clampPrice(
      saved.inputPerMillion,
      DEFAULT_PRICING.inputPerMillion,
    ),
    outputPerMillion: clampPrice(
      saved.outputPerMillion,
      DEFAULT_PRICING.outputPerMillion,
    ),
    asrPerMinute: clampPrice(saved.asrPerMinute, DEFAULT_PRICING.asrPerMinute),
  };
}

function readPrefs(): AiCoachPrefs {
  const saved = storage.getJson<Partial<AiCoachPrefs>>(AI_COACH_KEY, {});
  return {
    endpoint: textOf(saved.endpoint, DEFAULTS.endpoint),
    model: textOf(saved.model, DEFAULTS.model),
    apiKey: textOf(saved.apiKey, ''),
    asrProvider:
      saved.asrProvider === 'local'
        ? 'local'
        : saved.asrProvider === 'local-stream'
          ? 'local-stream'
          : 'cloud',
    saveRecordings: saved.saveRecordings === true,
    dailyRequestCap: clampCap(saved.dailyRequestCap),
    pricing: readPricing(saved.pricing),
  };
}

export const aiCoachPrefs = reactive(readPrefs());

/** 文本点评只需要这三项齐全；语音模型是否下载由 ASR 层单独判断。 */
export const aiCoachConfigured = computed(
  () =>
    aiCoachPrefs.endpoint.trim() !== '' &&
    aiCoachPrefs.model.trim() !== '' &&
    aiCoachPrefs.apiKey.trim() !== '',
);

function plainPrefs(includeKey: boolean): Record<string, unknown> {
  return {
    endpoint: aiCoachPrefs.endpoint,
    model: aiCoachPrefs.model,
    apiKey: includeKey ? aiCoachPrefs.apiKey : '',
    asrProvider: aiCoachPrefs.asrProvider,
    saveRecordings: aiCoachPrefs.saveRecordings,
    dailyRequestCap: aiCoachPrefs.dailyRequestCap,
    pricing: aiCoachPrefs.pricing,
  };
}

let keyWriteSeq = 0;

async function persistApiKey(key: string): Promise<void> {
  const seq = ++keyWriteSeq;
  if (!isTauriRuntime()) return;
  if (key === '') {
    storage.remove(AI_COACH_SECRET_KEY);
    return;
  }
  try {
    const cipher = await encryptSecret(key);
    if (seq !== keyWriteSeq || cipher === '') return;
    storage.set(AI_COACH_SECRET_KEY, cipher);
  } catch {
    // 系统凭据不可用时保留旧密文，避免一次失败把可用的 Key 清掉。
  }
}

/** 系统凭据加密只在桌面端可用；启动时把密文解回内存。 */
let hydratePromise: Promise<void> | null = null;

export function initAiCoachKey(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    if (!isTauriRuntime()) return;
    const cipher = storage.get(AI_COACH_SECRET_KEY);
    if (!cipher) {
      // 旧版本明文存储：迁移到 DPAPI 并清掉明文。
      if (aiCoachPrefs.apiKey) {
        storage.setJson(AI_COACH_KEY, plainPrefs(false));
        await persistApiKey(aiCoachPrefs.apiKey);
      }
      return;
    }
    try {
      const key = await decryptSecret(cipher);
      if (key && !aiCoachPrefs.apiKey) aiCoachPrefs.apiKey = key;
    } catch {
      // 换用户或系统凭据损坏时，保留已加载的明文（如果有），否则重新填写。
    }
  })();
  return hydratePromise;
}

/** 输入框失焦或回车时调用，避免每次按键都写 localStorage。 */
export function saveAiCoachPrefs(): void {
  aiCoachPrefs.endpoint = aiCoachPrefs.endpoint.trim();
  aiCoachPrefs.model = aiCoachPrefs.model.trim();
  aiCoachPrefs.apiKey = aiCoachPrefs.apiKey.trim();
  aiCoachPrefs.dailyRequestCap = clampCap(aiCoachPrefs.dailyRequestCap);
  aiCoachPrefs.pricing = readPricing(aiCoachPrefs.pricing);
  const desktop = isTauriRuntime();
  storage.setJson(AI_COACH_KEY, plainPrefs(!desktop));
  if (desktop) void persistApiKey(aiCoachPrefs.apiKey);
}

/** AI 数据外发说明只提示一次，之后开关切换不再打断。 */
export function aiCoachNoticeAcknowledged(): boolean {
  return storage.get(AI_COACH_NOTICE_KEY) === '1';
}

export function acknowledgeAiCoachNotice(): void {
  storage.set(AI_COACH_NOTICE_KEY, '1');
}

/** 云端语音识别单独提示一次：录音原文件会上传，而不只是转写文本。 */
export function aiCoachAudioNoticeAcknowledged(): boolean {
  return storage.get(AI_COACH_AUDIO_NOTICE_KEY) === '1';
}

export function acknowledgeAiCoachAudioNotice(): void {
  storage.set(AI_COACH_AUDIO_NOTICE_KEY, '1');
}
