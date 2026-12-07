/**
 * 城镇光照随真实时间变化。
 *
 * 纯函数：给一个 Date，返回这栋镇子该用的光照参数。
 * 渲染层只负责把颜色/强度套到灯上，时间到光的关系全在这里，方便调。
 */

export interface TownLightState {
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
  environmentIntensity: number;
  /** 0 = 深夜，1 = 正午，留给以后做路灯/窗户亮灯。 */
  daylight: number;
}

interface LightStop extends TownLightState {
  /** 当天的第几分钟。 */
  minute: number;
}

const NIGHT: Omit<TownLightState, 'daylight'> & { daylight: number } = {
  sunColor: '#8fa3c8',
  sunIntensity: 0.5,
  hemiSky: '#46567a',
  hemiGround: '#2b3524',
  hemiIntensity: 0.6,
  ambientColor: '#4a5a80',
  ambientIntensity: 0.45,
  environmentIntensity: 0.22,
  daylight: 0,
};

const STOPS: LightStop[] = [
  { minute: 0, ...NIGHT, daylight: 0 },
  { minute: 300, ...NIGHT, daylight: 0 },
  {
    minute: 390,
    sunColor: '#ffb27a',
    sunIntensity: 0.55,
    hemiSky: '#9a7d72',
    hemiGround: '#3d3728',
    hemiIntensity: 0.6,
    ambientColor: '#ffc9a0',
    ambientIntensity: 0.45,
    environmentIntensity: 0.22,
    daylight: 0.35,
  },
  {
    minute: 480,
    sunColor: '#fff1d8',
    sunIntensity: 0.85,
    hemiSky: '#dfe9ff',
    hemiGround: '#4f6b3f',
    hemiIntensity: 0.62,
    ambientColor: '#ffffff',
    ambientIntensity: 0.45,
    environmentIntensity: 0.28,
    daylight: 0.8,
  },
  {
    minute: 720,
    sunColor: '#ffffff',
    sunIntensity: 0.9,
    hemiSky: '#ffffff',
    hemiGround: '#579749',
    hemiIntensity: 0.7,
    ambientColor: '#ffffff',
    ambientIntensity: 0.5,
    environmentIntensity: 0.3,
    daylight: 1,
  },
  {
    minute: 960,
    sunColor: '#ffffff',
    sunIntensity: 0.9,
    hemiSky: '#ffffff',
    hemiGround: '#579749',
    hemiIntensity: 0.7,
    ambientColor: '#ffffff',
    ambientIntensity: 0.5,
    environmentIntensity: 0.3,
    daylight: 1,
  },
  {
    minute: 1080,
    sunColor: '#ff9a5c',
    sunIntensity: 0.6,
    hemiSky: '#d08a6a',
    hemiGround: '#4a3a28',
    hemiIntensity: 0.55,
    ambientColor: '#ffb27a',
    ambientIntensity: 0.4,
    environmentIntensity: 0.24,
    daylight: 0.45,
  },
  {
    minute: 1170,
    sunColor: '#9a6fa0',
    sunIntensity: 0.45,
    hemiSky: '#5a4a6a',
    hemiGround: '#2a2418',
    hemiIntensity: 0.5,
    ambientColor: '#8a6f9a',
    ambientIntensity: 0.35,
    environmentIntensity: 0.22,
    daylight: 0.15,
  },
  { minute: 1260, ...NIGHT, daylight: 0 },
  { minute: 1440, ...NIGHT, daylight: 0 },
];

function parse(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function mixColor(from: string, to: string, t: number): string {
  const [r1, g1, b1] = parse(from);
  const [r2, g2, b2] = parse(to);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function mixNumber(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/** 取某个时刻（本地时间）的光照参数，关键帧之间线性插值。 */
export function townLightAt(date: Date): TownLightState {
  const minute = date.getHours() * 60 + date.getMinutes();
  let index = 0;
  while (index < STOPS.length - 2 && minute >= STOPS[index + 1].minute) {
    index += 1;
  }
  const from = STOPS[index];
  const to = STOPS[index + 1] ?? from;
  const span = Math.max(1, to.minute - from.minute);
  const t = Math.min(1, Math.max(0, (minute - from.minute) / span));

  return {
    sunColor: mixColor(from.sunColor, to.sunColor, t),
    sunIntensity: mixNumber(from.sunIntensity, to.sunIntensity, t),
    hemiSky: mixColor(from.hemiSky, to.hemiSky, t),
    hemiGround: mixColor(from.hemiGround, to.hemiGround, t),
    hemiIntensity: mixNumber(from.hemiIntensity, to.hemiIntensity, t),
    ambientColor: mixColor(from.ambientColor, to.ambientColor, t),
    ambientIntensity: mixNumber(from.ambientIntensity, to.ambientIntensity, t),
    environmentIntensity: mixNumber(
      from.environmentIntensity,
      to.environmentIntensity,
      t,
    ),
    daylight: mixNumber(from.daylight, to.daylight, t),
  };
}

/** 太阳方位：正午最高，早晚压低；东南升起、西南落下。 */
export function townSunPosition(date: Date): {
  azimuth: number;
  elevation: number;
} {
  const hour = date.getHours() + date.getMinutes() / 60;
  const dayT = Math.min(1, Math.max(0, (hour - 6) / 12));
  const elevation = 22 + 48 * Math.sin(Math.PI * dayT);
  const azimuth = 110 + (hour - 12) * 14;
  return { azimuth, elevation };
}
