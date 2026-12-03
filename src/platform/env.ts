/** 运行环境判定：Tauri 原生窗口 或 浏览器预览。 */
export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return '__TAURI_INTERNALS__' in w || '__TAURI__' in w;
}

export const isBrowserPreview = !isTauriRuntime();
