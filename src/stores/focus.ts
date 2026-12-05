import { computed, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import {
  BREAK_MAX_MS,
  BREAK_MIN_MS,
  FOCUS_MAX_OVERTIME_MS,
  activeElapsedMs,
  activeRemainingMs,
  closeTimer,
  countdownEndAt,
  isFlowState,
  splitTaskSpans,
  suggestBreakMs,
  trimFocusSegments,
  workOvertimeMs,
  type ActiveFocusTimer,
  type FocusMode,
  type FocusTaskSpan,
} from '@/domain/focus';
import { ulid } from '@/domain/ids';
import {
  recordFocusBreak,
  recordFocusSession,
  type BreakRecordResult,
  type FocusRecordResult,
} from '@/data/commands/focusCommands';
import {
  readActiveFocus,
  writeActiveFocus,
} from '@/data/services/focusService';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { getDatabase } from '@/platform/db';
import { makeCommandContext } from '@/platform/appContext';
import {
  cancelBreakEnd,
  cancelRestReminder,
  scheduleBreakEnd,
  scheduleRestReminder,
} from '@/platform/focusNotify';
import { focusSceneFor } from '@/platform/focusScene';
import {
  ensureMusicSources,
  pauseMusic,
  playChime,
  playMusic,
  setSoundEnabled,
  stopMusic,
} from '@/platform/focusAudio';
import { storage } from '@/platform/storage';
import { notifyFocusChanged } from '@/platform/focusSync';
import { t } from '@/i18n';

const TICK_MS = 500;
const SOUND_KEY = 'listdungeon.focusSound';
const OVERTIME_NOTICE_MS = 60 * 60 * 1000;
/** 运行中每隔一段时间把「最后活着的时间」落库，应用异常退出后据此收尾 */
const SEEN_PERSIST_MS = 15_000;

export interface StartFocusInput {
  taskId: string | null;
  taskTitle: string;
  tags: string[];
  mode: FocusMode;
  plannedMs: number;
}

/** 换任务：只改本轮的任务归属，不重置计时 */
export interface SwitchFocusInput {
  taskId: string | null;
  taskTitle: string;
  tags: string[];
}

/** 任务改名后同步当前计时器里保存的展示标题 */
export interface RetitleFocusInput {
  taskId: string;
  taskTitle: string;
  tags: string[];
}

export interface FocusFinishInfo {
  taskId: string | null;
  taskTitle: string;
  /** 本轮涉及的任务标题；中途换过任务时会多于 1 个 */
  taskTitles: string[];
  tags: string[];
  mode: FocusMode;
  plannedMs: number;
  durationMs: number;
  overtimeMs: number;
  suggestedBreakMs: number;
  xp: number;
  recorded: boolean;
  /** 本轮背景图路径，结束页沿用同一张 */
  scene: string;
}

export interface FocusBreakInfo {
  taskId: string | null;
  taskTitle: string;
  tags: string[];
  suggestedMs: number;
  plannedMs: number;
  durationMs: number;
  completed: boolean;
  scene: string;
}

function readSoundPreference(): boolean {
  return storage.get(SOUND_KEY) !== '0';
}

/** 专注状态变化后通知桌面专注组件；浏览器预览下是空操作。 */
function broadcastFocusChanged(): void {
  void notifyFocusChanged().catch(() => {});
}

export const useFocusStore = defineStore('focus', () => {
  const db = shallowRef<AppDatabase | null>(null);
  const active = ref<ActiveFocusTimer | null>(null);
  const now = ref(Date.now());
  const ready = ref(false);
  const lastResult = ref<FocusFinishInfo | null>(null);
  const lastBreak = ref<FocusBreakInfo | null>(null);
  const lastRaw = shallowRef<FocusRecordResult | null>(null);
  const lastBreakRaw = shallowRef<BreakRecordResult | null>(null);
  const soundOn = ref(readSoundPreference());

  let ticker: ReturnType<typeof setInterval> | null = null;
  let initPromise: Promise<void> | null = null;
  let finishing = false;
  let flowNotified = false;
  let overtimeNotified = false;
  let lastSeenPersistedAt = 0;
  /** 把 active 的持久化串成队列，避免暂停后立刻结束时旧状态后写覆盖 */
  let persistQueue: Promise<void> = Promise.resolve();

  const running = computed(
    () => active.value !== null && active.value.segmentStart !== null,
  );
  const phase = computed(() => active.value?.phase ?? null);
  const elapsedMs = computed(() =>
    active.value ? activeElapsedMs(active.value, now.value) : 0,
  );
  const remainingMs = computed(() =>
    active.value ? activeRemainingMs(active.value, now.value) : 0,
  );
  const isFlow = computed(
    () => active.value !== null && isFlowState(active.value, now.value),
  );
  const overtimeMs = computed(() => {
    const timer = active.value;
    if (!timer) return 0;
    return workOvertimeMs(elapsedMs.value, timer.mode, timer.plannedMs);
  });
  const suggestedBreak = computed(() => {
    if (lastResult.value) {
      return (
        lastResult.value.suggestedBreakMs ||
        suggestBreakMs(lastResult.value.durationMs)
      );
    }
    const timer = active.value;
    if (timer?.phase === 'break') {
      return timer.sourceFocusMs
        ? suggestBreakMs(timer.sourceFocusMs)
        : timer.plannedMs;
    }
    if (timer?.phase === 'work' && elapsedMs.value >= BREAK_MIN_MS) {
      return suggestBreakMs(elapsedMs.value);
    }
    return 0;
  });

  async function ensureDb(): Promise<AppDatabase> {
    if (!db.value) db.value = await getDatabase();
    return db.value;
  }

  function startTicker(): void {
    if (ticker !== null) return;
    ticker = setInterval(() => {
      now.value = Date.now();
      const timer = active.value;
      if (!timer || timer.segmentStart === null) return;
      touchSeen();

      if (timer.phase === 'break') {
        if (activeRemainingMs(timer, now.value) <= 0) {
          void finishBreak(true);
        }
        return;
      }

      if (timer.mode !== 'countdown' || timer.plannedMs <= 0) return;
      const elapsed = activeElapsedMs(timer, now.value);
      if (elapsed >= timer.plannedMs && !flowNotified) {
        flowNotified = true;
        playChime('flow');
      }
      const overtime = workOvertimeMs(elapsed, timer.mode, timer.plannedMs);
      if (overtime >= OVERTIME_NOTICE_MS && !overtimeNotified) {
        overtimeNotified = true;
        playChime('flow');
      }
      if (overtime >= FOCUS_MAX_OVERTIME_MS && !finishing) {
        void finishWork('cap');
      }
    }, TICK_MS);
  }

  function stopTicker(): void {
    if (ticker !== null) {
      clearInterval(ticker);
      ticker = null;
    }
  }

  function touchSeen(): void {
    const timer = active.value;
    if (!timer || timer.segmentStart === null) return;
    const at = Date.now();
    timer.lastSeenAt = at;
    if (at - lastSeenPersistedAt < SEEN_PERSIST_MS) return;
    lastSeenPersistedAt = at;
    void persist();
  }

  function persist(): Promise<void> {
    const snapshot = active.value
      ? {
          ...active.value,
          tags: [...active.value.tags],
          segments: active.value.segments.map((segment) => ({ ...segment })),
          taskSpans: active.value.taskSpans?.map((span) => ({
            ...span,
            tags: [...span.tags],
          })),
        }
      : null;
    persistQueue = persistQueue
      .then(async () => {
        const database = await ensureDb();
        await writeActiveFocus(database, snapshot);
      })
      .catch(() => undefined);
    return persistQueue;
  }

  function scheduleNotifications(timer: ActiveFocusTimer): void {
    if (timer.segmentStart === null) return;
    const at = Date.now();
    if (timer.phase === 'break') {
      const remaining = activeRemainingMs(timer, at);
      if (remaining > 0) {
        scheduleBreakEnd(timer.id, at + remaining, timer.taskTitle);
      }
      return;
    }
    if (timer.mode !== 'countdown' || timer.plannedMs <= 0) return;
    const remaining = activeRemainingMs(timer, at);
    if (remaining > 0) {
      scheduleRestReminder(timer.id, at + remaining, timer.taskTitle);
    }
  }

  async function finalizeAbandoned(timer: ActiveFocusTimer): Promise<void> {
    cancelRestReminder(timer.id);
    cancelBreakEnd(timer.id);
    if (timer.phase === 'break') {
      active.value = null;
      lastBreak.value = null;
      await persist();
      return;
    }

    const fallback =
      timer.mode === 'countdown'
        ? countdownEndAt(timer, Date.now())
        : (timer.segments[timer.segments.length - 1]?.end ?? timer.startedAt);
    const endAt = Math.min(
      Date.now(),
      Math.max(timer.startedAt, timer.lastSeenAt ?? fallback),
    );
    active.value = timer;
    await finishWork('app_close', endAt);
  }

  async function doInit(): Promise<void> {
    setSoundEnabled(soundOn.value);
    const database = await ensureDb();
    const restored = await readActiveFocus(database);
    if (!restored) {
      ready.value = true;
      return;
    }
    await finalizeAbandoned(restored);
    ready.value = true;
  }

  async function init(): Promise<void> {
    if (ready.value) return;
    if (!initPromise) {
      initPromise = doInit()
        .catch((error) => {
          console.warn('[ListDungeon] 恢复专注计时失败', error);
        })
        .finally(() => {
          initPromise = null;
        });
    }
    await initPromise;
  }

  async function start(input: StartFocusInput): Promise<boolean> {
    await init();
    if (active.value) return false;

    const startedAt = Date.now();
    const timer: ActiveFocusTimer = {
      id: ulid(startedAt),
      phase: 'work',
      taskId: input.taskId,
      taskTitle: input.taskTitle,
      tags: [...input.tags],
      mode: input.mode,
      plannedMs: input.mode === 'countdown' ? input.plannedMs : 0,
      startedAt,
      segments: [],
      segmentStart: startedAt,
      lastSeenAt: startedAt,
      taskSpans: [
        {
          at: startedAt,
          taskId: input.taskId,
          taskTitle: input.taskTitle,
          tags: [...input.tags],
        },
      ],
    };
    active.value = timer;
    lastResult.value = null;
    lastBreak.value = null;
    lastRaw.value = null;
    lastBreakRaw.value = null;
    flowNotified = false;
    overtimeNotified = false;
    lastSeenPersistedAt = startedAt;
    now.value = startedAt;
    startTicker();
    scheduleNotifications(timer);
    if (soundOn.value) await ensureMusicSources();
    if (active.value?.id === timer.id && active.value.segmentStart !== null) {
      playMusic('work');
    }
    await persist();
    broadcastFocusChanged();
    return true;
  }

  function pause(): void {
    const timer = active.value;
    if (!timer || timer.segmentStart === null) return;
    const at = Date.now();
    timer.segments = [
      ...timer.segments,
      { start: timer.segmentStart, end: at },
    ];
    timer.segmentStart = null;
    timer.lastSeenAt = at;
    now.value = at;
    stopTicker();
    cancelRestReminder(timer.id);
    cancelBreakEnd(timer.id);
    pauseMusic();
    lastSeenPersistedAt = at;
    void persist().then(broadcastFocusChanged);
  }

  function resume(): void {
    const timer = active.value;
    if (!timer || timer.segmentStart !== null) return;
    const at = Date.now();
    timer.segmentStart = at;
    timer.lastSeenAt = at;
    now.value = at;
    startTicker();
    scheduleNotifications(timer);
    if (soundOn.value) {
      void ensureMusicSources().then(() => {
        if (active.value && active.value.segmentStart !== null) {
          playMusic(active.value.phase === 'break' ? 'break' : 'work');
        }
      });
    }
    lastSeenPersistedAt = at;
    void persist().then(broadcastFocusChanged);
  }

  function syncNow(): void {
    now.value = Date.now();
    const timer = active.value;
    if (!timer || timer.segmentStart === null) return;

    if (timer.phase === 'break') {
      if (activeRemainingMs(timer, now.value) <= 0) void finishBreak(true);
      return;
    }
    if (timer.mode !== 'countdown' || timer.plannedMs <= 0) return;
    const elapsed = activeElapsedMs(timer, now.value);
    if (elapsed >= timer.plannedMs && !flowNotified) {
      flowNotified = true;
      playChime('flow');
    }
    const overtime = workOvertimeMs(elapsed, timer.mode, timer.plannedMs);
    if (overtime >= OVERTIME_NOTICE_MS && !overtimeNotified) {
      overtimeNotified = true;
      playChime('flow');
    }
    if (overtime >= FOCUS_MAX_OVERTIME_MS && !finishing) {
      void finishWork('cap');
    }
  }

  /** 收尾工作态：关闭片段，并裁到「计划时长 + 2 小时」以内 */
  function closeWorkTimer(
    timer: ActiveFocusTimer,
    finishAt: number,
  ): {
    segments: ReturnType<typeof closeTimer>['segments'];
    durationMs: number;
  } {
    const closed = closeTimer(timer, finishAt);
    let segments = closed.segments;
    let durationMs = closed.durationMs;
    const maxDuration =
      timer.mode === 'countdown' && timer.plannedMs > 0
        ? timer.plannedMs + FOCUS_MAX_OVERTIME_MS
        : Number.POSITIVE_INFINITY;
    if (durationMs > maxDuration) {
      segments = trimFocusSegments(segments, maxDuration);
      durationMs = segments.reduce(
        (sum, segment) => sum + Math.max(0, segment.end - segment.start),
        0,
      );
    }
    return { segments, durationMs };
  }

  async function finishWork(
    reason: 'manual' | 'break' | 'cap' | 'app_close' = 'manual',
    endAt?: number,
  ): Promise<FocusFinishInfo | null> {
    const timer = active.value;
    if (!timer || timer.phase !== 'work' || finishing) return null;
    finishing = true;

    const finishAt = endAt ?? Date.now();
    const { segments, durationMs } = closeWorkTimer(timer, finishAt);

    active.value = null;
    stopTicker();
    cancelRestReminder(timer.id);
    cancelBreakEnd(timer.id);
    stopMusic();
    now.value = finishAt;

    const overtimeMs = workOvertimeMs(durationMs, timer.mode, timer.plannedMs);
    const spans: FocusTaskSpan[] =
      timer.taskSpans && timer.taskSpans.length > 0
        ? timer.taskSpans
        : [
            {
              at: timer.startedAt,
              taskId: timer.taskId,
              taskTitle: timer.taskTitle,
              tags: timer.tags,
            },
          ];
    const slices = splitTaskSpans(segments, spans, finishAt, overtimeMs);
    const taskTitles = [
      ...new Set(
        slices.map(
          (slice) => slice.span.taskTitle || t('focus.page.freeFocus'),
        ),
      ),
    ];
    const info: FocusFinishInfo = {
      taskId: timer.taskId,
      taskTitle: timer.taskTitle,
      taskTitles: taskTitles.length > 0 ? taskTitles : [timer.taskTitle],
      tags: [...timer.tags],
      mode: timer.mode,
      plannedMs: timer.plannedMs,
      durationMs,
      overtimeMs,
      suggestedBreakMs:
        durationMs >= BREAK_MIN_MS ? suggestBreakMs(durationMs) : 0,
      xp: 0,
      recorded: false,
      scene: focusSceneFor(timer.id),
    };

    try {
      await persist();
      const database = await ensureDb();
      let recorded = false;
      let xp = 0;
      for (const slice of slices) {
        const result = await recordFocusSession(
          database,
          makeCommandContext(finishAt),
          {
            taskId: slice.span.taskId,
            taskTitle: slice.span.taskTitle,
            tags: slice.span.tags,
            mode: timer.mode,
            plannedMs: slice.plannedMs,
            startedAt: slice.startedAt,
            endedAt: slice.endedAt,
            segments: slice.segments,
            suggestedBreakMs:
              slice.durationMs >= BREAK_MIN_MS
                ? suggestBreakMs(slice.durationMs)
                : 0,
          },
        );
        recorded = recorded || result.recorded;
        xp += result.xp;
        lastRaw.value = result;
      }
      info.recorded = recorded;
      info.xp = xp;
    } catch {
      // 数据库写入失败时保留本轮时长用于展示，不阻断退出计时页
      info.recorded = false;
    } finally {
      lastResult.value = info;
      finishing = false;
      flowNotified = false;
      overtimeNotified = false;
      if (reason === 'cap') playChime('return');
      broadcastFocusChanged();
    }

    return info;
  }

  async function startBreak(breakMs?: number): Promise<boolean> {
    if (active.value?.phase === 'break') return false;
    let info = lastResult.value;
    if (active.value?.phase === 'work') {
      info = await finishWork('break');
    }
    if (!info) return false;

    const plannedMs = Math.min(
      BREAK_MAX_MS,
      Math.max(
        BREAK_MIN_MS,
        Math.round(
          breakMs ?? info.suggestedBreakMs ?? suggestBreakMs(info.durationMs),
        ),
      ),
    );
    const startedAt = Date.now();
    const timer: ActiveFocusTimer = {
      id: ulid(startedAt),
      phase: 'break',
      taskId: info.taskId,
      taskTitle: info.taskTitle,
      tags: [...info.tags],
      mode: 'countdown',
      plannedMs,
      startedAt,
      segments: [],
      segmentStart: startedAt,
      lastSeenAt: startedAt,
      sourceFocusMs: info.durationMs,
    };
    active.value = timer;
    lastResult.value = null;
    lastBreak.value = null;
    now.value = startedAt;
    lastSeenPersistedAt = startedAt;
    startTicker();
    scheduleBreakEnd(timer.id, startedAt + plannedMs, timer.taskTitle);
    if (soundOn.value) await ensureMusicSources();
    if (active.value?.id === timer.id && active.value.segmentStart !== null) {
      playChime('break');
      playMusic('break');
    }
    await persist();
    broadcastFocusChanged();
    return true;
  }

  async function finishBreak(auto = false): Promise<FocusBreakInfo | null> {
    const timer = active.value;
    if (!timer || timer.phase !== 'break' || finishing) return null;
    finishing = true;

    const finishAt = Date.now();
    const endAt = auto ? countdownEndAt(timer, finishAt) : finishAt;
    const { segments, durationMs } = closeTimer(timer, endAt);
    const suggestedMs = timer.sourceFocusMs
      ? suggestBreakMs(timer.sourceFocusMs)
      : timer.plannedMs;

    active.value = null;
    stopTicker();
    if (!auto) cancelBreakEnd(timer.id);
    if (!auto) playChime('return');
    stopMusic();
    now.value = finishAt;

    const info: FocusBreakInfo = {
      taskId: timer.taskId,
      taskTitle: timer.taskTitle,
      tags: [...timer.tags],
      suggestedMs,
      plannedMs: timer.plannedMs,
      durationMs,
      completed: durationMs >= timer.plannedMs,
      scene: focusSceneFor(timer.id),
    };

    try {
      await persist();
      const database = await ensureDb();
      lastBreakRaw.value = await recordFocusBreak(
        database,
        makeCommandContext(finishAt),
        {
          taskId: timer.taskId,
          taskTitle: timer.taskTitle,
          suggestedMs,
          plannedMs: timer.plannedMs,
          startedAt: timer.startedAt,
          endedAt: endAt,
          segments,
        },
      );
    } catch {
      // 休息统计失败不影响继续专注
    } finally {
      lastBreak.value = info;
      finishing = false;
      if (auto) playChime('return');
      broadcastFocusChanged();
    }

    return info;
  }

  function finish(): Promise<FocusFinishInfo | null> {
    return finishWork('manual');
  }

  /**
   * 本轮没结束就换任务：只追加一段任务归属并改标题，
   * 计时、计划时长和心流状态都保持不变；结束时再按任务分段入库。
   */
  async function switchTask(input: SwitchFocusInput): Promise<boolean> {
    const timer = active.value;
    if (!timer || timer.phase !== 'work' || finishing) return false;

    const at = Date.now();
    const spans: FocusTaskSpan[] =
      timer.taskSpans && timer.taskSpans.length > 0
        ? timer.taskSpans
        : [
            {
              at: timer.startedAt,
              taskId: timer.taskId,
              taskTitle: timer.taskTitle,
              tags: timer.tags,
            },
          ];
    timer.taskSpans = [
      ...spans,
      {
        at,
        taskId: input.taskId,
        taskTitle: input.taskTitle,
        tags: [...input.tags],
      },
    ];
    timer.taskId = input.taskId;
    timer.taskTitle = input.taskTitle;
    timer.tags = [...input.tags];
    timer.lastSeenAt = at;
    now.value = at;
    // 通知文案跟着新任务走；计时本身不重置
    scheduleNotifications(timer);
    lastSeenPersistedAt = at;
    await persist();
    broadcastFocusChanged();
    return true;
  }

  /**
   * 任务改名后同步计时器里的展示标题；不改片段、不重置计时。
   * 只更新当前任务对应的片段，历史其他任务的记录保持原样。
   */
  async function retitleActive(input: RetitleFocusInput): Promise<boolean> {
    const timer = active.value;
    if (!timer || timer.taskId !== input.taskId) return false;

    const taskTitle = input.taskTitle.trim() || t('focus.page.freeFocus');
    const tags = [...input.tags];
    const sameTags =
      tags.length === timer.tags.length &&
      tags.every((tag, index) => tag === timer.tags[index]);
    if (timer.taskTitle === taskTitle && sameTags) return false;

    timer.taskTitle = taskTitle;
    timer.tags = tags;
    if (timer.taskSpans && timer.taskSpans.length > 0) {
      timer.taskSpans = timer.taskSpans.map((span) =>
        span.taskId === input.taskId
          ? { ...span, taskTitle, tags: [...tags] }
          : span,
      );
    }
    await persist();
    broadcastFocusChanged();
    return true;
  }

  function skipBreak(): Promise<FocusBreakInfo | null> {
    return finishBreak(false);
  }

  function toggleSound(): boolean {
    soundOn.value = !soundOn.value;
    storage.set(SOUND_KEY, soundOn.value ? '1' : '0');
    setSoundEnabled(soundOn.value);
    if (soundOn.value) {
      playChime('break');
      if (active.value && active.value.segmentStart !== null) {
        void ensureMusicSources().then(() => {
          if (active.value && active.value.segmentStart !== null) {
            playMusic(active.value.phase === 'break' ? 'break' : 'work');
          }
        });
      }
    }
    return soundOn.value;
  }

  function dismissResult(): void {
    lastResult.value = null;
    lastRaw.value = null;
  }

  function dismissBreak(): void {
    lastBreak.value = null;
    lastBreakRaw.value = null;
  }

  return {
    active,
    now,
    ready,
    running,
    phase,
    isFlow,
    elapsedMs,
    remainingMs,
    overtimeMs,
    suggestedBreak,
    soundOn,
    lastResult,
    lastBreak,
    lastRaw,
    lastBreakRaw,
    init,
    start,
    switchTask,
    retitleActive,
    pause,
    resume,
    finish,
    finishWork,
    startBreak,
    finishBreak,
    skipBreak,
    toggleSound,
    syncNow,
    dismissResult,
    dismissBreak,
  };
});
