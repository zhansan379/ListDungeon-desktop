/**
 * 系统通知统一入口。
 *
 * Windows 上 Tauri 插件在 `target/debug|release` 里会跳过 AppUserModelID，
 * notify-rust 于是退回 PowerShell 的身份，通知标题显示成「Windows PowerShell」。
 * 这里优先走 Rust 侧的 notify_desktop（始终带应用 AUMID），失败再回退插件/浏览器。
 */
export function isTauri(): boolean {
  const w = globalThis as unknown as Record<string, unknown>;
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in w;
}

export async function sendSystemNotification(
  title: string,
  body: string,
): Promise<boolean> {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('notify_desktop', { title, body });
      return true;
    } catch (error) {
      console.warn('[ListDungeon] 自定义通知失败，回退系统插件', error);
    }

    try {
      const { sendNotification } =
        await import('@tauri-apps/plugin-notification');
      sendNotification({ title, body });
      return true;
    } catch {
      return false;
    }
  }

  try {
    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      new Notification(title, { body });
      return true;
    }
  } catch {
    // 忽略
  }
  return false;
}
