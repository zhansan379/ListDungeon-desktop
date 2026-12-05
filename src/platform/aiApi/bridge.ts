import { isTauriRuntime } from '@/platform/env';
import { handleAiApiRequest } from './router';
import type { AiApiRequest } from './types';

let installed = false;

/**
 * 主窗口安装一次请求处理器。
 * Rust 侧收到 HTTP 请求后通过事件转发到这里，处理完再 invoke 回去，
 * 因此接口和界面用的是同一个 webview、同一个数据库连接。
 */
export async function initAiApiBridge(): Promise<void> {
  if (installed || !isTauriRuntime()) return;
  installed = true;

  const { listen } = await import('@tauri-apps/api/event');
  const { invoke } = await import('@tauri-apps/api/core');

  await listen<AiApiRequest>('listdungeon-ai-api-request', (event) => {
    const request = event.payload;
    if (!request || typeof request.id !== 'number') return;
    void (async () => {
      const reply = await handleAiApiRequest(request);
      try {
        await invoke('ai_api_respond', {
          id: request.id,
          status: reply.status,
          body: reply.body,
        });
      } catch (error) {
        // 请求已超时（Rust 侧已清理 id）时会走到这里，忽略即可。
        console.warn('[ListDungeon] AI 接口回包失败', error);
      }
    })();
  });
}
