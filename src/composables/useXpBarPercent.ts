import { computed, onUnmounted, ref, watch } from 'vue';
import type { LevelInfo } from '@/domain/types';

/**
 * 经验条推进：加经验时先冲过真实值一点点，再轻轻回收，最后停在真实位置。
 * 页面只把返回的百分比交给 PixelProgress，文字仍显示真实数值。
 */

const ADVANCE_MS = 300;
const SETTLE_MS = 520;
const RETREAT_MS = 420;
const FILL_MS = 380;
const WRAP_PAUSE_MS = 220;

/** 回弹幅度：按本次经验占一级的比例放大，再限制在进度条的 2.6%–5.2%。 */
const OVERSHOOT_RATIO = 0.5;
const MIN_OVERSHOOT = 2.6;
const MAX_OVERSHOOT = 5.2;

interface BarState {
  level: number;
  xp: number;
  needXP: number;
  totalValidXP: number;
}

function snapshot(level: LevelInfo): BarState {
  return {
    level: level.level,
    xp: level.currentLevelXP,
    needXP: level.needXP,
    totalValidXP: level.totalValidXP,
  };
}

function sameState(a: BarState, b: BarState): boolean {
  return (
    a.level === b.level &&
    a.xp === b.xp &&
    a.needXP === b.needXP &&
    a.totalValidXP === b.totalValidXP
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** 回收段：起止速度为 0，中段轻微越过目标下方，像弹簧慢慢荡停。 */
function settleAt(peak: number, target: number, progress: number): number {
  const u = clamp(progress, 0, 1);
  return (
    target + (peak - target) * Math.pow(1 - u, 2) * Math.cos(1.5 * Math.PI * u)
  );
}

function overshootXP(gap: number, needXP: number): number {
  if (needXP <= 0) return 0;
  const percent = clamp(
    (gap / needXP) * 100 * OVERSHOOT_RATIO,
    MIN_OVERSHOOT,
    MAX_OVERSHOOT,
  );
  return (percent / 100) * needXP;
}

function scheduleFrame(callback: () => void): number {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(() => callback());
  }
  return setTimeout(callback, 16) as unknown as number;
}

function cancelFrame(handle: number): void {
  if (handle <= 0) return;
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(handle);
    return;
  }
  clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
}

function reduceMotion(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useXpBarPercent(source: () => LevelInfo) {
  const shown = ref<BarState>(snapshot(source()));
  /** 最近一次动画的真实目标，用来忽略数值没变的重复刷新。 */
  let goal = shown.value;

  const percent = computed(() => {
    if (shown.value.needXP <= 0) return 0;
    return clamp((shown.value.xp / shown.value.needXP) * 100, 0, 100);
  });

  let token = 0;
  let frameHandle = 0;
  let pauseHandle: ReturnType<typeof setTimeout> | undefined;

  function stop(): void {
    token += 1;
    cancelFrame(frameHandle);
    frameHandle = 0;
    if (pauseHandle) clearTimeout(pauseHandle);
    pauseHandle = undefined;
  }

  function tween(
    from: number,
    to: number,
    duration: number,
    write: (value: number) => void,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const current = token;
      const startedAt = Date.now();
      const step = () => {
        if (current !== token) {
          resolve(false);
          return;
        }
        const progress = clamp((Date.now() - startedAt) / duration, 0, 1);
        write(from + (to - from) * easeOutCubic(progress));
        if (progress < 1) {
          frameHandle = scheduleFrame(step);
        } else {
          resolve(true);
        }
      };
      frameHandle = scheduleFrame(step);
    });
  }

  /** 从峰值软着陆到真实值。 */
  function settleTween(
    peak: number,
    target: number,
    duration: number,
    write: (value: number) => void,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const current = token;
      const startedAt = Date.now();
      const step = () => {
        if (current !== token) {
          resolve(false);
          return;
        }
        const progress = clamp((Date.now() - startedAt) / duration, 0, 1);
        write(settleAt(peak, target, progress));
        if (progress < 1) {
          frameHandle = scheduleFrame(step);
        } else {
          resolve(true);
        }
      };
      frameHandle = scheduleFrame(step);
    });
  }

  function pause(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const current = token;
      pauseHandle = setTimeout(() => resolve(current === token), ms);
    });
  }

  function writeXP(value: number): void {
    shown.value = { ...shown.value, xp: value };
  }

  /** 把当前进度推到 targetXP：先冲过一点，再回到真实值。 */
  async function pushTo(targetXP: number, needXP: number): Promise<boolean> {
    const fromXP = shown.value.xp;
    const gap = targetXP - fromXP;

    if (gap > 0) {
      const peak = Math.min(needXP, targetXP + overshootXP(gap, needXP));
      if (!(await tween(fromXP, peak, ADVANCE_MS, writeXP))) return false;
      if (!(await settleTween(peak, targetXP, SETTLE_MS, writeXP))) {
        return false;
      }
      shown.value = { ...shown.value, xp: targetXP };
      return true;
    }

    if (gap < 0) {
      if (!(await tween(fromXP, targetXP, RETREAT_MS, writeXP))) return false;
      shown.value = { ...shown.value, xp: targetXP };
    }
    return true;
  }

  async function play(target: BarState): Promise<void> {
    stop();
    const from = shown.value;

    if (target.level > from.level) {
      // 升级：先把旧一级填满，再换级从 0 推进到新等级的真实经验。
      if (from.needXP > 0 && from.xp < from.needXP) {
        if (!(await tween(from.xp, from.needXP, FILL_MS, writeXP))) return;
        if (!(await pause(WRAP_PAUSE_MS))) return;
      }
      shown.value = { ...target, xp: 0 };
      await pushTo(target.xp, target.needXP);
      return;
    }

    if (target.level < from.level || target.needXP <= 0) {
      // 撤销跨级或满级时没有可推进的空间，直接对齐真实值。
      shown.value = target;
      return;
    }

    shown.value = { ...from, needXP: target.needXP };
    await pushTo(target.xp, target.needXP);
  }

  watch(
    source,
    (next) => {
      const target = snapshot(next);
      if (sameState(target, goal)) return;

      const coldStart =
        goal.totalValidXP === 0 &&
        goal.level === 1 &&
        goal.xp === 0 &&
        target.totalValidXP > 0;
      goal = target;

      if (coldStart || reduceMotion()) {
        stop();
        shown.value = target;
        return;
      }
      void play(target);
    },
    { flush: 'post' },
  );

  onUnmounted(stop);

  return percent;
}
