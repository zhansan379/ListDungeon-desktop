/**
 * 图片选择：桌面端用系统文件选择器，读成 data URL 直接嵌进卡片 Markdown。
 * 这样导出备份时图片也在 JSON 里，不依赖额外资源目录。
 */
import { t } from '@/i18n';

export async function pickImageAsDataUrl(): Promise<string | null> {
  const { isTauriRuntime } = await import('./env');
  if (!isTauriRuntime()) {
    return pickInBrowser();
  }

  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [
      {
        name: t('platform.imageFilterName'),
        extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
      },
    ],
  });
  if (!selected || Array.isArray(selected)) return null;

  const { invoke } = await import('@tauri-apps/api/core');
  const payload = await invoke<{ base64: string; mime: string }>(
    'file_read_base64',
    { path: selected },
  );
  return `data:${payload.mime};base64,${payload.base64}`;
}

function pickInBrowser(): Promise<string | null> {
  return new Promise((resolve) => {
    const doc = globalThis.document;
    if (!doc) {
      resolve(null);
      return;
    }
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp';
    input.style.display = 'none';
    doc.body.appendChild(input);
    const cleanup = (): void => input.remove();
    input.onchange = (): void => {
      const file = input.files?.[0];
      if (!file) {
        cleanup();
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = (): void => {
        cleanup();
        resolve(String(reader.result ?? '') || null);
      };
      reader.onerror = (): void => {
        cleanup();
        resolve(null);
      };
      reader.readAsDataURL(file);
    };
    input.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    });
    input.click();
  });
}
