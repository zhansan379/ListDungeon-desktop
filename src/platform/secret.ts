import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './env';

/**
 * 平台凭据加密：桌面端走 Windows DPAPI（当前用户），
 * 浏览器开发模式没有系统凭据，由调用方退化为本地明文。
 */
export async function encryptSecret(text: string): Promise<string> {
  if (!isTauriRuntime() || text === '') return '';
  return invoke<string>('secret_encrypt', { text });
}

export async function decryptSecret(blob: string): Promise<string> {
  if (!isTauriRuntime() || blob === '') return '';
  return invoke<string>('secret_decrypt', { blob });
}
