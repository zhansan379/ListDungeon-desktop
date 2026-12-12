import { invoke } from '@tauri-apps/api/core';
import { t } from '@/i18n';
import { messageOf } from '@/utils/error';
import { isTauriRuntime } from './env';

export interface AsrModelStatus {
  installed: boolean;
  size: number;
}

function mapLocalError(raw: string): string {
  if (raw.includes('ASR_MODEL_MISSING')) {
    return t('review.aiCoachErrLocalMissing');
  }
  if (raw.includes('ASR_AUDIO_INVALID') || raw.includes('AI_AUDIO_EMPTY')) {
    return t('review.aiCoachErrAudioEmpty');
  }
  return t('review.aiCoachErrLocalFailed');
}

export async function getAsrModelStatus(): Promise<AsrModelStatus> {
  if (!isTauriRuntime()) return { installed: false, size: 0 };
  return invoke<AsrModelStatus>('asr_model_status');
}

export async function downloadAsrModel(): Promise<AsrModelStatus> {
  if (!isTauriRuntime()) {
    throw new Error(t('review.aiCoachDesktopOnly'));
  }
  return invoke<AsrModelStatus>('asr_model_download');
}

export async function deleteAsrModel(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('asr_model_delete');
}

export async function getAsrStreamStatus(): Promise<AsrModelStatus> {
  if (!isTauriRuntime()) return { installed: false, size: 0 };
  return invoke<AsrModelStatus>('asr_stream_status');
}

export async function downloadAsrStream(): Promise<AsrModelStatus> {
  if (!isTauriRuntime()) {
    throw new Error(t('review.aiCoachDesktopOnly'));
  }
  return invoke<AsrModelStatus>('asr_stream_download');
}

export async function deleteAsrStream(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('asr_stream_delete');
}

export async function startAsrStream(): Promise<number> {
  if (!isTauriRuntime()) {
    throw new Error(t('review.aiCoachDesktopOnly'));
  }
  try {
    return await invoke<number>('asr_stream_start');
  } catch (error) {
    throw new Error(mapLocalError(messageOf(error)), { cause: error });
  }
}

let streamPromise: Promise<number> | null = null;

/** 全局复用同一个本地流式服务，跨作答面板/卡片只启动一次。 */
export function ensureAsrStream(): Promise<number> {
  if (!streamPromise) {
    streamPromise = startAsrStream().catch((error) => {
      streamPromise = null;
      throw error;
    });
  }
  return streamPromise;
}

export async function stopAsrStream(): Promise<void> {
  streamPromise = null;
  if (!isTauriRuntime()) return;
  await invoke('asr_stream_stop');
}

export async function resetAsrStream(): Promise<void> {
  await stopAsrStream();
}

export async function aiTranscribeLocal(wavBase64: string): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error(t('review.aiCoachDesktopOnly'));
  }
  try {
    return await invoke<string>('ai_transcribe_local', { wavBase64 });
  } catch (error) {
    throw new Error(mapLocalError(messageOf(error)), { cause: error });
  }
}
