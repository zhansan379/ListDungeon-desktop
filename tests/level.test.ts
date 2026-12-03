import { describe, expect, it } from 'vitest';
import {
  levelFromTotalXP,
  MAX_LEVEL,
  needXP,
  totalXPForLevel,
} from '../src/domain/level';

describe('needXP', () => {
  it('follows 50 + 30 * (L - 1)', () => {
    expect(needXP(1)).toBe(50);
    expect(needXP(2)).toBe(80);
    expect(needXP(10)).toBe(320);
    expect(needXP(98)).toBe(2960);
  });

  it('caps at Lv.99', () => {
    expect(needXP(99)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('levelFromTotalXP', () => {
  it('AC-01: 60 XP reaches Lv.2 with 10/80', () => {
    expect(levelFromTotalXP(0)).toMatchObject({
      level: 1,
      currentLevelXP: 0,
      needXP: 50,
    });
    expect(levelFromTotalXP(20)).toMatchObject({
      level: 1,
      currentLevelXP: 20,
    });
    expect(levelFromTotalXP(60)).toMatchObject({
      level: 2,
      currentLevelXP: 10,
      needXP: 80,
      totalValidXP: 60,
    });
  });

  it('AC-05: 70/80 + 40 XP crosses to Lv.3 with 30/110', () => {
    const before = totalXPForLevel(2) + 70;
    expect(levelFromTotalXP(before).level).toBe(2);

    const after = levelFromTotalXP(before + 40);
    expect(after.level).toBe(3);
    expect(after.currentLevelXP).toBe(30);
    expect(after.needXP).toBe(110);
  });

  it('keeps total XP but stops progress at Lv.99', () => {
    const total = totalXPForLevel(MAX_LEVEL) + 500;
    const info = levelFromTotalXP(total);
    expect(info.level).toBe(99);
    expect(info.isMax).toBe(true);
    expect(info.needXP).toBe(0);
    expect(info.currentLevelXP).toBe(0);
    expect(info.totalValidXP).toBe(total);
  });

  it('never reports negative progress', () => {
    expect(levelFromTotalXP(-40)).toMatchObject({
      level: 1,
      currentLevelXP: 0,
      totalValidXP: 0,
    });
  });
});
