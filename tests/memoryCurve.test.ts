import { describe, expect, it } from 'vitest';
import {
  buildMemoryCurve,
  ebbinghausAt,
  retrievabilityAt,
} from '../src/domain/memoryCurve';

describe('memoryCurve', () => {
  it('returns an empty curve without learned cards', () => {
    const curve = buildMemoryCurve([]);
    expect(curve.points).toEqual([]);
    expect(curve.sampleCount).toBe(0);
    expect(curve.averageStability).toBe(0);
  });

  it('matches the FSRS target of 90% retention at t = stability', () => {
    expect(retrievabilityAt(10, 0)).toBe(1);
    expect(retrievabilityAt(10, 10)).toBeCloseTo(0.9, 5);
    expect(retrievabilityAt(10, 20)).toBeLessThan(0.9);
  });

  it('builds a personal curve that decays against the Ebbinghaus baseline', () => {
    const curve = buildMemoryCurve([8, 12]);
    expect(curve.sampleCount).toBe(2);
    expect(curve.averageStability).toBe(10);
    expect(curve.points).toHaveLength(9);

    const first = curve.points[0];
    const last = curve.points[curve.points.length - 1];
    expect(first?.personal).toBe(1);
    expect(first?.ebbinghaus).toBe(1);
    expect(last?.personal).toBeLessThan(1);
    expect(last?.personal).toBeGreaterThan(0);
    expect(last?.ebbinghaus).toBe(ebbinghausAt(8));
  });
});
