import { computed, onMounted, onUnmounted, ref } from 'vue';
import { getDatabase } from '@/platform/db';
import { readActiveFocus } from '@/data/services/focusService';
import {
  BREAK_MIN_MS,
  activeElapsedMs,
  activeRemainingMs,
  formatClock,
  formatCountdown,
  isFlowState,
  suggestBreakMs,
  workOvertimeMs,
  type ActiveFocusTimer,
} from '@/domain/focus';
import { listenFocusChanged } from '@/platform/focusSync';
import { useI18n } from '@/i18n';
import { useUiMode } from '@/i18n/uiMode';

const TICK_MS = 500;
const REFRESH_MS = 1_000;
/** 任务列表只需要知道「有没有在专注」，放慢轮询，状态变更仍由事件即时推送。 */
const REFRESH_MS_IDLE = 5_000;
const STARTING_TIMEOUT_MS = 5_000;

/** 悬浮窗的专注计时显示；数据仍来自主窗口写入的 focus_session。 */
export function useWidgetFocus(options: { isActive: () => boolean }) {
  const { t } = useI18n();
  const { labels } = useUiMode();
  const timer = ref<ActiveFocusTimer | null>(null);
  const now = ref(Date.now());
  const starting = ref(false);

  let lastReadAt = 0;
  let startTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let unlistenChanged: (() => void) | null = null;
  let disposed = false;

  const running = computed(
    () => timer.value !== null && timer.value.segmentStart !== null,
  );
  const isFlow = computed(() =>
    timer.value ? isFlowState(timer.value, now.value) : false,
  );
  const breakMs = computed(() => {
    const value = timer.value;
    if (!value || value.phase !== 'work') return 0;
    const worked = activeElapsedMs(value, now.value);
    return worked >= BREAK_MIN_MS ? suggestBreakMs(worked) : 0;
  });
  const elapsed = computed(() =>
    timer.value ? activeElapsedMs(timer.value, now.value) : 0,
  );
  const remaining = computed(() =>
    timer.value ? activeRemainingMs(timer.value, now.value) : 0,
  );
  const overtime = computed(() => {
    const value = timer.value;
    if (!value) return 0;
    return workOvertimeMs(elapsed.value, value.mode, value.plannedMs);
  });

  const clock = computed(() => {
    const value = timer.value;
    if (!value) return '00:00';
    if (isFlow.value) return formatClock(overtime.value);
    if (value.mode === 'countdown') return formatCountdown(remaining.value);
    return formatClock(elapsed.value);
  });

  const progress = computed(() => {
    const value = timer.value;
    if (!value) return 0;
    if (isFlow.value) return 0;
    if (value.mode !== 'countdown' || value.plannedMs <= 0) return 1;
    return Math.max(0, Math.min(1, 1 - elapsed.value / value.plannedMs));
  });

  const status = computed(() => {
    const value = timer.value;
    if (!value) {
      return starting.value
        ? t('widget.focus.starting')
        : t('widget.focus.waiting');
    }
    if (value.phase === 'break') {
      return running.value
        ? t('focus.page.onBreak')
        : t('widget.focus.breakPaused');
    }
    if (!running.value) return t('focus.page.paused');
    if (isFlow.value) return labels.value.flowing;
    return t('focus.page.running');
  });

  async function refresh(): Promise<void> {
    try {
      const db = await getDatabase();
      timer.value = await readActiveFocus(db);
      if (timer.value) {
        starting.value = false;
        if (startTimer) {
          clearTimeout(startTimer);
          startTimer = null;
        }
      }
    } catch (errorValue) {
      console.warn('[ListDungeon] 专注状态读取失败', errorValue);
    } finally {
      now.value = Date.now();
      lastReadAt = Date.now();
    }
  }

  function markStarting(): void {
    starting.value = true;
    if (startTimer) clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      starting.value = false;
      startTimer = null;
    }, STARTING_TIMEOUT_MS);
  }

  function tick(): void {
    now.value = Date.now();
    const interval = options.isActive() ? REFRESH_MS : REFRESH_MS_IDLE;
    if (Date.now() - lastReadAt >= interval) {
      void refresh();
    }
  }

  function onVisibility(): void {
    if (document.visibilityState !== 'visible') return;
    void refresh();
  }

  function onFocus(): void {
    void refresh();
  }

  onMounted(async () => {
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    tickTimer = setInterval(tick, TICK_MS);
    const unlisten = await listenFocusChanged(() => {
      // 任务列表也要跟随变化：运行中的专注决定顶部跳转按钮是否出现。
      void refresh();
    });
    if (disposed) {
      unlisten();
      return;
    }
    unlistenChanged = unlisten;
    void refresh();
  });

  onUnmounted(() => {
    disposed = true;
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
    if (tickTimer) clearInterval(tickTimer);
    if (startTimer) clearTimeout(startTimer);
    unlistenChanged?.();
    unlistenChanged = null;
    tickTimer = null;
    startTimer = null;
  });

  return {
    timer,
    starting,
    running,
    isFlow,
    breakMs,
    clock,
    status,
    progress,
    refresh,
    markStarting,
  };
}
