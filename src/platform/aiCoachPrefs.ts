import { computed, reactive } from 'vue';
import { storage } from './storage';

/**
 * AI 复述教练的 OpenAI 兼容服务配置。
 * API Key 只落本机 localStorage：不进备份、不进 WebDAV，换设备需要重新填。
 */
const AI_COACH_KEY = 'listdungeon.aiCoach';
const AI_COACH_NOTICE_KEY = 'listdungeon.aiCoachNotice';

export type AsrProvider = 'cloud' | 'local' | 'local-stream';

export interface AiCoachPrefs {
  /** 接口根地址，不含 /chat/completions，例如 https://api.deepseek.com/v1 */
  endpoint: string;
  model: string;
  apiKey: string;
  /** 语音识别走 DeepSeek 云端还是本地 sherpa-onnx */
  asrProvider: AsrProvider;
}

const DEFAULTS: AiCoachPrefs = {
  endpoint: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  apiKey: '',
  asrProvider: 'cloud',
};

function textOf(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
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

/** 输入框失焦或回车时调用，避免每次按键都写 localStorage。 */
export function saveAiCoachPrefs(): void {
  aiCoachPrefs.endpoint = aiCoachPrefs.endpoint.trim();
  aiCoachPrefs.model = aiCoachPrefs.model.trim();
  aiCoachPrefs.apiKey = aiCoachPrefs.apiKey.trim();
  storage.setJson(AI_COACH_KEY, {
    endpoint: aiCoachPrefs.endpoint,
    model: aiCoachPrefs.model,
    apiKey: aiCoachPrefs.apiKey,
    asrProvider: aiCoachPrefs.asrProvider,
  });
}

/** 数据外发说明只提示一次，之后开关切换不再打断。 */
export function aiCoachNoticeAcknowledged(): boolean {
  return storage.get(AI_COACH_NOTICE_KEY) === '1';
}

export function acknowledgeAiCoachNotice(): void {
  storage.set(AI_COACH_NOTICE_KEY, '1');
}
