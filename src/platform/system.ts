import { APP_VERSION } from './appContext';
import { isTauri } from './notification';

export const SHORTCUT_MAIN = 'Ctrl+Alt+L';
export const SHORTCUT_WIDGET = 'Ctrl+Alt+W';
export const SHORTCUT_TASK_SWITCHER = 'Ctrl+Alt+T';
export const SHORTCUT_NOTE_SWITCHER = 'Ctrl+Alt+N';
export const SHORTCUT_FOCUS_TOGGLE = 'Ctrl+Alt+P';
export const SHORTCUT_FOCUS_FINISH = 'Ctrl+Alt+Shift+P';

export type ShortcutAction =
  | 'main'
  | 'widget'
  | 'task_switcher'
  | 'note_switcher'
  | 'focus_toggle'
  | 'focus_finish';

export interface ShortcutStatus {
  action: ShortcutAction;
  keys: string;
  ok: boolean;
}

export interface SystemInfo {
  version: string;
  shortcuts: ShortcutStatus[];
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

/** 成功返回最新的注册状态；组合键被占用等错误以 SHORTCUT_* 代码抛出。 */
export async function setGlobalShortcut(
  action: ShortcutAction,
  keys: string,
): Promise<ShortcutStatus[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  return await invoke<ShortcutStatus[]>('set_shortcut', { action, keys });
}

export async function resetGlobalShortcuts(): Promise<ShortcutStatus[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  return await invoke<ShortcutStatus[]>('reset_shortcuts');
}

/** 录制期间暂停派发，避免按到已有组合时触发对应动作。 */
export async function setShortcutRecording(recording: boolean): Promise<void> {
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_shortcut_recording', { recording });
  } catch {
    /* 录制暂停失败不阻塞改键 */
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
