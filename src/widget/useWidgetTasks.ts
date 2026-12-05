import { onMounted, onUnmounted, ref } from 'vue';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { messageOf } from '@/utils/error';
import { isTauriRuntime } from '@/platform/env';
import { makeCommandContext } from '@/platform/appContext';
import {
  completeTask,
  createTask,
  deleteTask as deleteTaskCommand,
  toggleTaskStep as toggleTaskStepCommand,
} from '@/data/commands/taskCommands';
import { listTaskItems, type TaskListItem } from '@/data/services/taskService';
import { isTaskStarted } from '@/domain/taskSchedule';
import type { Quadrant } from '@/domain/quadrant';
import { reloadTaskTags } from '@/composables/useTaskTags';
import { notifyQuestsChanged, listenQuestsChanged } from '@/platform/questSync';
import { useI18n } from '@/i18n';

const POLL_MS = 8_000;

/** 悬浮窗的任务数据、轮询和写操作；面板只负责交互。 */
export function useWidgetTasks() {
  const { t } = useI18n();
  const tasks = ref<TaskListItem[]>([]);
  const loading = ref(true);
  const error = ref('');
  const adding = ref(false);
  const completing = ref<string[]>([]);
  const stepBusy = ref<string[]>([]);
  const deleting = ref(false);

  let loadingNow = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let unlistenQuests: (() => void) | null = null;
  let disposed = false;

  async function load(): Promise<void> {
    if (loadingNow) return;
    loadingNow = true;
    try {
      const db = await getDatabase();
      const rows = await listTaskItems(db, 'open');
      const tz = getTimeZone();
      const now = Date.now();
      tasks.value = rows.filter((task) =>
        isTaskStarted(task.start_at, now, tz),
      );
      error.value = '';
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loadingNow = false;
      loading.value = false;
    }
  }

  async function addTask(
    title: string,
    tags: string[],
    quadrant: Quadrant | null = null,
  ): Promise<boolean> {
    const value = title.trim();
    if (!value || adding.value) return false;
    adding.value = true;
    error.value = '';
    try {
      const db = await getDatabase();
      await createTask(db, makeCommandContext(), {
        title: value,
        difficulty: 'normal',
        tags,
        quadrant,
        dueAt: null,
        repeatRule: 'none',
      });
      await load();
      void notifyQuestsChanged('widget');
      return true;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return false;
    } finally {
      adding.value = false;
    }
  }

  async function completeRow(task: TaskListItem): Promise<void> {
    if (completing.value.includes(task.id)) return;
    completing.value = [...completing.value, task.id];
    error.value = '';
    try {
      const db = await getDatabase();
      const result = await completeTask(db, makeCommandContext(), {
        taskId: task.id,
      });
      if (result.status === 'not_due') {
        error.value = t('widget.task.notStarted');
        return;
      }
      // 先让勾选动画走完，再从列表里移除
      await new Promise((resolve) => setTimeout(resolve, 460));
      await load();
      void notifyQuestsChanged('widget');
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      completing.value = completing.value.filter((id) => id !== task.id);
    }
  }

  async function toggleStep(stepId: string): Promise<void> {
    if (stepBusy.value.includes(stepId)) return;
    stepBusy.value = [...stepBusy.value, stepId];
    error.value = '';
    try {
      const db = await getDatabase();
      await toggleTaskStepCommand(db, makeCommandContext(), stepId);
      await load();
      void notifyQuestsChanged('widget');
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      stepBusy.value = stepBusy.value.filter((id) => id !== stepId);
    }
  }

  async function deleteTask(taskId: string): Promise<boolean> {
    if (deleting.value) return false;
    deleting.value = true;
    error.value = '';
    try {
      const db = await getDatabase();
      await deleteTaskCommand(db, makeCommandContext(), taskId);
      await load();
      void notifyQuestsChanged('widget');
      return true;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return false;
    } finally {
      deleting.value = false;
    }
  }

  function onVisibility(): void {
    if (document.visibilityState !== 'visible') return;
    void load();
  }

  function onFocus(): void {
    void load();
    void reloadTaskTags();
  }

  onMounted(async () => {
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    if (isTauriRuntime()) {
      const unlisten = await listenQuestsChanged('widget', () => {
        void load();
        void reloadTaskTags();
      });
      if (disposed) {
        unlisten();
        return;
      }
      unlistenQuests = unlisten;
      pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible') void load();
      }, POLL_MS);
    }

    if (!disposed) await load();
  });

  onUnmounted(() => {
    disposed = true;
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
    unlistenQuests?.();
    unlistenQuests = null;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  });

  return {
    tasks,
    loading,
    error,
    adding,
    completing,
    stepBusy,
    deleting,
    load,
    addTask,
    completeRow,
    toggleStep,
    deleteTask,
  };
}
