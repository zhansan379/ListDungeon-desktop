/**
 * 桌面端专注音效：背景音循环播放，提示音单次播放。
 * 资源来自移动端同一套本地合成音频，避免网络与版权依赖。
 */
export type FocusChime = 'flow' | 'break' | 'return';

type TrackKind = 'work' | 'break';

const WORK_SRC = '/static/audio/focus-work.mp3';
const BREAK_SRC = '/static/audio/focus-break.mp3';
const CHIME_SRC: Record<FocusChime, string> = {
  flow: '/static/audio/chime-flow.mp3',
  break: '/static/audio/chime-break.mp3',
  return: '/static/audio/chime-return.mp3',
};

const MUSIC_VOLUME = 0.55;
const CHIME_VOLUME = 0.62;

let enabled = true;
let currentKind: TrackKind | null = null;
let music: HTMLAudioElement | null = null;

function canUseAudio(): boolean {
  return typeof Audio !== 'undefined';
}

function ensureMusic(): HTMLAudioElement | null {
  if (!canUseAudio()) return null;
  if (!music) {
    music = new Audio();
    music.loop = true;
    music.volume = MUSIC_VOLUME;
  }
  return music;
}

export function setSoundEnabled(value: boolean): void {
  enabled = value;
  if (!value) {
    music?.pause();
    currentKind = null;
  }
}

export function playMusic(kind: TrackKind): void {
  if (!enabled) return;
  const audio = ensureMusic();
  if (!audio) return;
  const src = kind === 'work' ? WORK_SRC : BREAK_SRC;
  if (audio.src !== new URL(src, location.href).href) {
    audio.src = src;
  }
  currentKind = kind;
  audio.loop = true;
  audio.volume = MUSIC_VOLUME;
  void audio.play().catch(() => {
    // 自动播放被拦截或资源缺失时静默降级
  });
}

export function pauseMusic(): void {
  music?.pause();
}

export function stopMusic(): void {
  if (!music) return;
  music.pause();
  music.currentTime = 0;
  currentKind = null;
}

/** 给「换一轮/切换音轨」用：同一音轨不重头播放。 */
export function currentMusicKind(): TrackKind | null {
  return currentKind;
}

export function playChime(kind: FocusChime): void {
  if (!enabled || !canUseAudio()) return;
  const audio = new Audio(CHIME_SRC[kind]);
  audio.volume = CHIME_VOLUME;
  void audio.play().catch(() => {
    // 提示音失败不影响计时
  });
}
