import { storage } from './storage';

/**
 * 文件备份携带的界面偏好白名单。
 *
 * 这里只放「设备无关、不含隐私、体积很小」的开关和外观选项；
 * WebDAV 账号/口令、AI token、设备 ID、窗口位置等仍保持设备本地。
 * 自定义背景/音乐在 IndexedDB 里（可能几十 MB），不适合塞进 JSON。
 */
const PREF_KEYS = [
  'listdungeon.theme',
  'listdungeon.locale',
  'listdungeon.adventureMode',
  'listdungeon.notesEnabled',
  'listdungeon.quadrantEnabled',
  'listdungeon.widgetShowQuadrants',
  'listdungeon.backgroundOpacity',
  'listdungeon.scenery',
  'listdungeon.reminderSound',
  'listdungeon.focusSound',
  'listdungeon.mottos',
] as const;

const PREF_KEY_SET = new Set<string>(PREF_KEYS);

export function collectBackupPrefs(): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of PREF_KEYS) {
    const value = storage.get(key);
    if (value !== '') result[key] = value;
  }
  return result;
}

/**
 * 把备份里的偏好写回 localStorage。
 * 返回是否真的改了值；调用方据此决定是否刷新界面让主题/语言生效。
 */
export function applyBackupPrefs(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const prefs = raw as Record<string, unknown>;
  let changed = false;
  for (const [key, value] of Object.entries(prefs)) {
    if (!PREF_KEY_SET.has(key) || typeof value !== 'string') continue;
    if (storage.get(key) === value) continue;
    storage.set(key, value);
    changed = true;
  }
  return changed;
}
