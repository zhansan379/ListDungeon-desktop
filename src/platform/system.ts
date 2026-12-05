import { APP_VERSION } from './appContext';
import { isTauri } from './notification';

export const SHORTCUT_MAIN = 'Ctrl+Alt+L';
export const SHORTCUT_WIDGET = 'Ctrl+Alt+W';
export const SHORTCUT_TASK_SWITCHER = 'Ctrl+Alt+T';
export const SHORTCUT_NOTE_SWITCHER = 'Ctrl+Alt+N';
export const SHORTCUT_FOCUS_TOGGLE = 'Ctrl+Alt+P';
export const SHORTCUT_FOCUS_FINISH = 'Ctrl+Alt+Shift+P';

export interface SystemInfo {
  version: string;
  shortcuts: string[];
}

export function isDesktopSystemSupported(): boolean {
  return isTauri();
}

export async function readSystemInfo(): Promise<SystemInfo> {
  if (!isTauri()) {
    return { version: APP_VERSION, shortcuts: [] };
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<SystemInfo>('system_info');
  } catch {
    return { version: APP_VERSION, shortcuts: [] };
  }
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const { isEnabled } = await import('@tauri-apps/plugin-autostart');
    return await isEnabled();
  } catch {
    return false;
  }
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const { enable, disable } = await import('@tauri-apps/plugin-autostart');
    await (enabled ? enable() : disable());
    return true;
  } catch {
    return false;
  }
}
