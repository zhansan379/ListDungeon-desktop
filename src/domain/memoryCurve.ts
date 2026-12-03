import { generatorParameters } from 'ts-fsrs';

/** 艾宾浩斯原始实验的保留率（0 = 学完，1..8 = 天）。 */
const EBBINGHAUS_RETENTION = [
  1, 0.337, 0.278, 0.265, 0.259, 0.255, 0.254, 0.252, 0.251,
];

export interface MemoryCurvePoint {
  /** 0 = 今天，1 = 明天 … */
  day: number;
  /** 个人曲线：已学卡片预测保留率的平均，0..1 */
  personal: number;
  /** 艾宾浩斯基线，0..1 */
  ebbinghaus: number;
}

export interface MemoryCurve {
  points: MemoryCurvePoint[];
  sampleCount: number;
  averageStability: number;
}

let curveConstants: { decay: number; factor: number } | null = null;

/**
 * 复用 ts-fsrs 的遗忘曲线参数：R(t,S) = (1 + factor * t / S) ^ decay。
 * FSRS 模型中 t = S 时保留率为 0.9，因此 factor 由 ln(0.9) 反推。
 */
function forgettingConstants(): { decay: number; factor: number } {
  if (curveConstants) return curveConstants;
  const weights = generatorParameters().w;
  const decayWeight =
    Array.isArray(weights) && weights.length > 20
      ? Number(weights[20])
      : 0.1542;
  const safeDecayWeight = decayWeight > 0 ? decayWeight : 0.1542;
  const decay = -safeDecayWeight;
  const factor = Math.exp(Math.log(0.9) / decay) - 1;
  curveConstants = { decay, factor };
  return curveConstants;
}

/** 单张卡在间隔 days 天后的预测保留率。 */
export function retrievabilityAt(stability: number, days: number): number {
  if (!Number.isFinite(stability) || stability <= 0) return 0;
  if (days <= 0) return 1;
  const { decay, factor } = forgettingConstants();
  return Math.max(
    0,
    Math.min(1, Math.pow(1 + (factor * days) / stability, decay)),
  );
}

export function ebbinghausAt(day: number): number {
  const index = Math.max(
    0,
    Math.min(EBBINGHAUS_RETENTION.length - 1, Math.round(day)),
  );
  return EBBINGHAUS_RETENTION[index] ?? 0;
}

/**
 * 把所有已学卡片的稳定性聚合成个人遗忘曲线。
 * 每张卡等权；没有样本时返回空 points，由页面展示空状态。
 */
export function buildMemoryCurve(
  stabilities: readonly number[],
  options: { days?: number } = {},
): MemoryCurve {
  const samples = stabilities.filter(
    (value) => Number.isFinite(value) && value > 0,
  );
  if (samples.length === 0) {
    return { points: [], sampleCount: 0, averageStability: 0 };
  }

  const days = Math.max(1, Math.min(31, Math.round(options.days ?? 8)));
  const points: MemoryCurvePoint[] = [];
  for (let day = 0; day <= days; day += 1) {
    const total = samples.reduce(
      (sum, stability) => sum + retrievabilityAt(stability, day),
      0,
    );
    points.push({
      day,
      personal: total / samples.length,
      ebbinghaus: ebbinghausAt(day),
    });
  }

  const averageStability =
    samples.reduce((sum, value) => sum + value, 0) / samples.length;

  return {
    points,
    sampleCount: samples.length,
    averageStability,
  };
}
