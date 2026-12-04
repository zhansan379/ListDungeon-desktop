import {
  completeTask,
  type TaskActionResult,
} from '@/data/commands/taskCommands';
import { makeCommandContext } from './appContext';
import { getDatabase } from './db';
import { notifyQuestsChanged } from './questSync';

/**
 * 完成当前专注任务。成功后广播任务变化，
 * 任务页与桌面悬浮窗都能立即刷新，不用等下一次轮询。
 */
export async function completeFocusTask(
  taskId: string,
): Promise<TaskActionResult> {
  const db = await getDatabase();
  const result = await completeTask(db, makeCommandContext(), { taskId });
  if (result.status === 'completed' || result.status === 'already') {
    void notifyQuestsChanged('main').catch(() => {});
  }
  return result;
}
