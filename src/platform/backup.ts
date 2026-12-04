import { storage } from './storage';
import { t } from '@/i18n';

export interface PickedTextFile {
  name: string;
  text: string;
}

const LAST_BACKUP_KEY = 'listdungeon.lastBackupAt';

async function isTauri(): Promise<boolean> {
  const { isTauriRuntime } = await import('./env');
  return isTauriRuntime();
}

function pickInBrowser(): Promise<PickedTextFile | null> {
  return new Promise((resolve, reject) => {
    const doc = globalThis.document;
    if (!doc) {
      reject(new Error(t('platform.backupUnsupported')));
      return;
    }

    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json,text/plain';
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
        resolve({ name: file.name, text: String(reader.result ?? '') });
      };
      reader.onerror = (): void => {
        cleanup();
        reject(new Error(t('platform.backupReadFailed')));
      };
      reader.readAsText(file, 'utf-8');
    };
    input.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    });
    input.click();
  });
}

function downloadInBrowser(filename: string, text: string): boolean {
  const doc = globalThis.document;
  if (!doc || !URL.createObjectURL) return false;
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  doc.body.appendChild(anchor);
  anchor.click();
  doc.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

async function invoke<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { invoke: call } = await import('@tauri-apps/api/core');
  return call<T>(cmd, args);
}

/**
 * 选择一份备份文件并读出文本。
 * Windows 端走系统文件对话框；浏览器预览走 <input type=file>。
 */
export async function pickBackupFile(): Promise<PickedTextFile | null> {
  if (!(await isTauri())) return pickInBrowser();

  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: t('platform.backupFilterName'), extensions: ['json'] }],
  });
  if (!selected || Array.isArray(selected)) return null;
  const text = await invoke<string>('file_read_text', { path: selected });
  const name = selected.split(/[\\/]/).pop() ?? 'backup.json';
  return { name, text };
}

/**
 * 导出 JSON：Windows 端弹出「另存为」，浏览器端直接下载。
 * 返回 null 表示用户取消；否则返回人类可读的位置描述。
 */
export async function exportBackupFile(
  filename: string,
  text: string,
): Promise<string | null> {
  if (!(await isTauri())) {
    if (downloadInBrowser(filename, text))
      return t('platform.backupBrowserDownload');
    throw new Error(t('platform.backupSaveUnsupported'));
  }

  const { save } = await import('@tauri-apps/plugin-dialog');
  const selected = await save({
    defaultPath: filename,
    filters: [{ name: t('platform.backupFilterName'), extensions: ['json'] }],
  });
  if (!selected) return null;
  await invoke<void>('file_write_text', { path: selected, text });
  return t('platform.backupSavedTo', { path: selected });
}

export function makeBackupFilename(now = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `listdungeon-backup-${stamp}.json`;
}

export function markBackupExported(now = Date.now()): void {
  storage.set(LAST_BACKUP_KEY, now);
}

export function readLastBackupAt(): number | null {
  const value = storage.getNumber(LAST_BACKUP_KEY, 0);
  return value > 0 ? value : null;
}
