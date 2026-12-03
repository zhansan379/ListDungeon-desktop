import { computed, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { useToast } from '@/composables/useToast';
import { localDate, localDateToEpoch, shiftLocalDate } from '@/domain/time';
import { parseTaskTags } from '@/domain/taskMeta';
import { isTaskFuture, isTaskStarted } from '@/domain/taskSchedule';
import {
  completeTask,
  deleteTask as deleteTaskCommand,
  reorderTasks as reorderTasksCommand,
  setTaskQuadrant,
  setTasksQuadrant as setTasksQuadrantCommand,
  toggleTaskStep,
  undoTaskComplete,
} from '@/data/commands/taskCommands';
import {
  listTaskItems,
  listTaskOverview,
  type TaskListItem,
} from '@/data/services/taskService';
import type { TaskRow } from '@/data/rows';
import type { Quadrant } from '@/domain/quadrant';
import {
  emptyCharacter,
  readCharacter,
  type CharacterSnapshot,
} from '@/data/services/characterService';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { syncReminders } from '@/platform/reminder';
import { makeCommandContext } from '@/platform/appContext';
import { messageOf } from '@/utils/error';

function todayString(): string {
  return localDate(Date.now(), getTimeZone());
}

/** 主页只展示最近 7 天完成记录，更早的走档案页。 */
const RECENT_DONE_DAYS = 7;
/** 短时间内在 tab 之间来回切时，复用上次数据，避免每次 onShow 全量重读。 */
const SHOW_REFRESH_MS = 20_000;

export const useQuestStore = defineStore('quest', () => {
  const db = shallowRef<AppDatabase | null>(null);
  const tasks = ref<TaskListItem[]>([]);
  const character = ref<CharacterSnapshot>(emptyCharacter(todayString()));
  const loading = ref(false);
  const busy = ref(false);
  const error = ref('');
  const totalDoneCount = ref(0);
  const olderDoneCount = ref(0);
  const olderDoneTags = ref<string[]>([]);
  const tagCounts = ref<Array<{ tag: string; count: number }>>([]);
  /** 当前 tasks 的口径：任务页默认加载全部记录 */
  let scope: 'recent' | 'all' = 'all';
  let loaded = false;
  let refreshedAt = 0;
  const { toast, showToast } = useToast();
  const levelUp = ref<{
    from: number;
    to: number;
    xp: number;
    source: string;
  } | null>(null);

  const openTasks = computed(() =>
    tasks.value.filter(
      (task) =>
        task.status !== 'done' &&
        isTaskStarted(task.due_at, now.value, getTimeZone()),
    ),
  );
  const futureTasks = computed(() =>
    tasks.value.filter(
      (task) =>
        task.status !== 'done' &&
        isTaskFuture(task.due_at, now.value, getTimeZone()),
    ),
  );
  const doneTasks = computed(() =>
    tasks.value.filter((task) => task.status === 'done'),
  );

  /**
   * 待完成 / 未来的切分依赖当前时间：
   * Date.now() 写进 computed 不会随时间变化，跨天或开始日到点后分组会一直停在旧结果，
   * 所以用这个 ref 在每次刷新时推进，让分组跟着时间重算。
   */
  const now = ref(Date.now());

  async function ensureDb(): Promise<AppDatabase> {
    if (!db.value) {
      db.value = await getDatabase();
    }
    return db.value;
  }

  /** 最近 7 天完成记录的起始时刻（本地当天 0 点往前 6 天）。 */
  function recentDoneCutoff(now = Date.now()): number {
    const today = localDate(now, getTimeZone());
    return localDateToEpoch(
      shiftLocalDate(today, -(RECENT_DONE_DAYS - 1)),
      0,
      0,
    );
  }

  /** 列表内容没变时保留旧对象，避免整页重新渲染。 */
  function sameTaskList(next: TaskListItem[], prev: TaskListItem[]): boolean {
    if (next.length !== prev.length) return false;
    for (let index = 0; index < next.length; index += 1) {
      const a = next[index];
      const b = prev[index];
      if (!a || !b) return false;
      if (
        a.id !== b.id ||
        a.updated_at !== b.updated_at ||
        a.status !== b.status ||
        a.stepDone !== b.stepDone ||
        a.completed_at !== b.completed_at
      ) {
        return false;
      }
    }
    return true;
  }

  function countTags(
    list: TaskListItem[],
  ): Array<{ tag: string; count: number }> {
    const counts = new Map<string, number>();
    for (const task of list) {
      for (const tag of parseTaskTags(task.tags)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort(
        (a, b) =>
          b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0),
      );
  }

  async function refresh(): Promise<void> {
    const database = await ensureDb();
    // 列表没变时 tasks 不会重新赋值，这里主动推进时间，保证分组按时重算
    now.value = Date.now();
    if (scope === 'all') {
      const all = await listTaskItems(database, 'all');
      if (!sameTaskList(all, tasks.value)) tasks.value = all;
      totalDoneCount.value = all.filter(
        (task) => task.status === 'done',
      ).length;
      olderDoneCount.value = 0;
      olderDoneTags.value = [];
      tagCounts.value = countTags(all);
    } else {
      const overview = await listTaskOverview(database, recentDoneCutoff());
      if (!sameTaskList(overview.tasks, tasks.value)) {
        tasks.value = overview.tasks;
      }
      totalDoneCount.value = overview.totalDoneCount;
      olderDoneCount.value = overview.olderDoneCount;
      olderDoneTags.value = overview.olderDoneTags;
      tagCounts.value = overview.tagCounts;
    }
    character.value = await readCharacter(database, todayString());
    loaded = true;
    refreshedAt = Date.now();
    void syncReminders(database).catch(() => {
      // 通知排程失败不影响页面数据
    });
  }

  function isFresh(maxAgeMs = SHOW_REFRESH_MS): boolean {
    return loaded && Date.now() - refreshedAt < maxAgeMs;
  }

  async function runRefresh(nextScope: 'recent' | 'all'): Promise<void> {
    if (loading.value) return;
    scope = nextScope;
    loading.value = true;
    error.value = '';
    try {
      await refresh();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      loading.value = false;
    }
  }

  /**
   * 主页 onShow：刚切过 tab 且数据还新时直接复用，避免每次切页都重读+重渲染。
   * 从编辑页/复习页返回、App 回到前台时 skipIfFresh 为 false，仍然会刷新。
   */
  async function init(options: { skipIfFresh?: boolean } = {}): Promise<void> {
    if (options.skipIfFresh && isFresh()) return;
    await runRefresh('all');
  }

  async function toggleTask(task: TaskRow): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = '';

    try {
      const database = await ensureDb();

      if (task.status === 'done') {
        const result = await undoTaskComplete(database, makeCommandContext(), {
          taskId: task.id,
        });
        if (result.status === 'reversed') {
          showToast(`经验已回退 ${Math.abs(result.xp)}`);
        }
      } else {
        const result = await completeTask(database, makeCommandContext(), {
          taskId: task.id,
        });
        if (result.status === 'completed') {
          showToast(`+${result.xp} XP`);
          if (result.levelAfter.level > result.levelBefore.level) {
            levelUp.value = {
              from: result.levelBefore.level,
              to: result.levelAfter.level,
              xp: result.xp,
              source: task.title,
            };
          }
        } else if (result.status === 'not_due') {
          showToast('还没开始');
        }
      }

      await refresh();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      busy.value = false;
    }
  }

  async function removeTask(taskId: string): Promise<boolean> {
    busy.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      await deleteTaskCommand(database, makeCommandContext(), taskId);
      await refresh();
      return true;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function reorder(orderedIds: string[]): Promise<void> {
    // 排序不置 busy：否则所有任务行会因 is-busy 一起变暗，松手时闪一下
    error.value = '';
    try {
      const database = await ensureDb();
      await reorderTasksCommand(database, makeCommandContext(), orderedIds);
      await refresh();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  /**
   * 置顶：把任务挪到待完成列表最前。
   * 列表顺序本来就由 sort_order 决定，置顶只是重排一次，不额外加标记，
   * 之后想改回来拖拽就行。
   */
  async function pinTask(taskId: string): Promise<void> {
    const ordered = openTasks.value.map((task) => task.id);
    if (!ordered.includes(taskId)) return;
    if (ordered[0] === taskId) {
      showToast('已经在最前面');
      return;
    }
    await reorder([taskId, ...ordered.filter((id) => id !== taskId)]);
  }

  async function toggleStep(stepId: string): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      const database = await ensureDb();
      await toggleTaskStep(database, makeCommandContext(), stepId);
      await refresh();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    } finally {
      busy.value = false;
    }
  }

  async function setQuadrant(
    taskId: string,
    quadrant: Quadrant | null,
  ): Promise<void> {
    error.value = '';
    try {
      const database = await ensureDb();
      await setTaskQuadrant(database, makeCommandContext(), taskId, quadrant);
      await refresh();
    } catch (errorValue) {
      error.value = messageOf(errorValue);
    }
  }

  /** 批量归类未分类任务，返回实际提交数量。 */
  async function assignTasksToQuadrant(
    taskIds: string[],
    quadrant: Quadrant,
  ): Promise<number> {
    if (taskIds.length === 0) return 0;
    error.value = '';
    try {
      const database = await ensureDb();
      const count = await setTasksQuadrantCommand(
        database,
        makeCommandContext(),
        taskIds,
        quadrant,
      );
      await refresh();
      return count;
    } catch (errorValue) {
      error.value = messageOf(errorValue);
      return 0;
    }
  }

  function dismissLevelUp(): void {
    levelUp.value = null;
  }

  return {
    tasks,
    now,
    openTasks,
    futureTasks,
    doneTasks,
    totalDoneCount,
    olderDoneCount,
    olderDoneTags,
    tagCounts,
    character,
    loading,
    busy,
    error,
    toast,
    showToast,
    levelUp,
    init,
    refresh,
    toggleTask,
    removeTask,
    reorder,
    pinTask,
    toggleStep,
    setQuadrant,
    assignTasksToQuadrant,
    dismissLevelUp,
  };
});
