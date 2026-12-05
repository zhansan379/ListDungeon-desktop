import { isTauri } from './notification';
import { currentUiText } from '@/i18n/uiMode';
import { t } from '@/i18n';

/**
 * 把当前语言/模式同步给原生层：托盘菜单、悬浮窗/切换器标题、后台提醒标题。
 * 浏览器预览没有原生层，直接跳过。
 */
export async function applyShellTexts(): Promise<void> {
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_ui_texts', {
      trayShow: t('shell.trayShow'),
      trayHide: t('shell.trayHide'),
      trayQuit: t('shell.trayQuit'),
      reminderTitle: currentUiText().reminderTitle,
      reminderOpen: t('shell.reminderOpen'),
      widgetTitle: t('shell.widgetTitle'),
      switcherTitle: t('shell.switcherTitle'),
    });
  } catch (error) {
    console.warn('[ListDungeon] 同步原生文案失败', error);
  }
}
