import { describe, expect, it } from 'vitest';
import { townLightAt, townSunPosition } from '../src/domain/townLight';

function at(hour: number, minute = 0): Date {
  return new Date(2026, 5, 1, hour, minute, 0, 0);
}

describe('townLightAt', () => {
  it('正午最亮，深夜最暗', () => {
    const noon = townLightAt(at(12));
    const night = townLightAt(at(2));
    expect(noon.daylight).toBeCloseTo(1);
    expect(night.daylight).toBeCloseTo(0);
    expect(noon.sunIntensity).toBeGreaterThan(night.sunIntensity * 1.5);
    expect(noon.ambientIntensity).toBeGreaterThan(night.ambientIntensity);
  });

  it('黄昏偏暖，深夜偏蓝', () => {
    const dusk = townLightAt(at(18));
    const night = townLightAt(at(23));
    // #ff9a5c 的红色分量应当明显高于蓝色。
    const duskRed = Number.parseInt(dusk.sunColor.slice(1, 3), 16);
    const duskBlue = Number.parseInt(dusk.sunColor.slice(5, 7), 16);
    expect(duskRed).toBeGreaterThan(duskBlue + 80);

    const nightRed = Number.parseInt(night.sunColor.slice(1, 3), 16);
    const nightBlue = Number.parseInt(night.sunColor.slice(5, 7), 16);
    expect(nightBlue).toBeGreaterThan(nightRed);
  });

  it('跨关键帧时连续，不会突然跳变', () => {
    const before = townLightAt(at(11, 59));
    const after = townLightAt(at(12, 1));
    expect(Math.abs(before.sunIntensity - after.sunIntensity)).toBeLessThan(
      0.02,
    );
    expect(Math.abs(before.daylight - after.daylight)).toBeLessThan(0.02);
  });

  it('从凌晨到上午逐渐变亮', () => {
    const values = [4, 6, 8, 10].map((hour) => townLightAt(at(hour)).daylight);
    expect(values[0]).toBeLessThan(values[1]);
    expect(values[1]).toBeLessThan(values[2]);
    expect(values[2]).toBeLessThan(values[3]);
  });
});

describe('townSunPosition', () => {
  it('正午最高，早晚压低', () => {
    const noon = townSunPosition(at(12));
    const morning = townSunPosition(at(7));
    const evening = townSunPosition(at(17));
    expect(noon.elevation).toBeGreaterThan(morning.elevation);
    expect(noon.elevation).toBeGreaterThan(evening.elevation);
    expect(noon.elevation).toBeGreaterThan(60);
    expect(morning.elevation).toBeLessThan(noon.elevation);
  });

  it('方位角随时间从东往西移动', () => {
    const morning = townSunPosition(at(8)).azimuth;
    const evening = townSunPosition(at(17)).azimuth;
    expect(evening).toBeGreaterThan(morning);
  });
});
