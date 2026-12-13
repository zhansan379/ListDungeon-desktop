import { invoke } from '@tauri-apps/api/core';
import {
  buildCorrectionMessages,
  parseCorrection,
  type ChatMessage,
  type CorrectionInput,
} from '@/domain/expression/coachPrompt';
import { t } from '@/i18n';
import { messageOf } from '@/utils/error';
import { hasQuota, recordChatUsage } from './aiUsage';
import { isTauriRuntime } from './env';

export interface AiTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AiChatResult {
  content: string;
  usage: AiTokenUsage | null;
}

export interface AiChatRequest {
  endpoint: string;
  model: string;
  apiKey: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
}

function mapError(raw: string): string {
  if (raw.includes('AI_ENDPOINT_INVALID'))
    return t('review.aiCoachErrEndpoint');
  if (raw.includes('AI_KEY_EMPTY')) return t('review.aiCoachErrKey');
  if (raw.includes('AI_MODEL_EMPTY')) return t('review.aiCoachErrModel');
  if (raw.includes('AI_HTTP_400') || raw.includes('AI_HTTP_404')) {
    return t('review.aiCoachErrModel');
  }
  if (raw.includes('AI_HTTP_401') || raw.includes('AI_HTTP_403')) {
    return t('review.aiCoachErrAuth');
  }
  if (raw.includes('AI_HTTP_402')) return t('review.aiCoachErrQuota');
  if (raw.includes('AI_HTTP_413')) return t('review.aiCoachErrAudioLarge');
  if (raw.includes('AI_HTTP_408') || raw.includes('AI_HTTP_504')) {
    return t('review.aiCoachErrAudioTimeout');
  }
  if (raw.includes('AI_AUDIO_EMPTY')) return t('review.aiCoachErrAudioEmpty');
  if (raw.includes('AI_HTTP_429')) return t('review.aiCoachErrRate');
  if (
    raw.includes('AI_REQUEST_FAILED') ||
    raw.includes('AI_CLIENT_FAILED') ||
    raw.includes('AI_BODY_FAILED')
  ) {
    return t('review.aiCoachErrNetwork');
  }
  if (raw.includes('AI_HTTP_5')) return t('review.aiCoachErrServer');
  if (raw.includes('AI_RESPONSE_')) return t('review.aiCoachErrResponse');
  return t('review.aiCoachErrGeneric', { error: raw });
}

/** AI 请求统一走 Rust，绕开 WebView 的 CORS 限制。 */
export async function aiChat(request: AiChatRequest): Promise<AiChatResult> {
  if (!isTauriRuntime()) {
    throw new Error(t('review.aiCoachDesktopOnly'));
  }
  try {
    return await invoke<AiChatResult>('ai_chat', {
      endpoint: request.endpoint,
      model: request.model,
      apiKey: request.apiKey,
      messages: request.messages,
      maxTokens: request.maxTokens ?? 1200,
      temperature: request.temperature ?? 0.3,
    });
  } catch (error) {
    throw new Error(mapError(messageOf(error)), { cause: error });
  }
}

/** 语音转写：当前走 DeepSeek 的 /v1/tools/asr，复用同一把 Key。 */
export async function aiTranscribe(
  endpoint: string,
  apiKey: string,
  wavBase64: string,
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error(t('review.aiCoachDesktopOnly'));
  }
  try {
    return await invoke<string>('ai_transcribe', {
      endpoint,
      apiKey,
      wavBase64,
    });
  } catch (error) {
    throw new Error(mapError(messageOf(error)), { cause: error });
  }
}

/** 用题目和参考答案修正 ASR 同音字/错字，保留口语风格。 */
export async function aiCorrectTranscript(
  input: CorrectionInput & {
    endpoint: string;
    model: string;
    apiKey: string;
  },
): Promise<string> {
  if (!hasQuota()) throw new Error(t('review.aiCoachErrDailyCap'));
  const result = await aiChat({
    endpoint: input.endpoint,
    model: input.model,
    apiKey: input.apiKey,
    messages: buildCorrectionMessages(input),
    maxTokens: 4000,
    temperature: 0,
  });
  recordChatUsage({
    inputTokens: result.usage?.promptTokens ?? 0,
    outputTokens: result.usage?.completionTokens ?? 0,
    source: 'correction',
  });
  const corrected = parseCorrection(result.content);
  if (!corrected) throw new Error(t('review.aiCoachErrResponse'));
  return corrected;
}
