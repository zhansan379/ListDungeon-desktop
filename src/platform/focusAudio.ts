/**
 * 桌面端专注音效：背景音循环播放，提示音单次播放。
 * 背景音乐可以使用设置页上传的自定义文件，缺省回落到内置音频。
 */
import { readCustomAsset } from './customAssets';

export type FocusChime = 'flow' | 'break' | 'return';
export type FocusMusicKind = 'work' | 'break';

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
let currentKind: FocusMusicKind | null = null;
let music: HTMLAudioElement | null = null;
let workSrc = WORK_SRC;
let breakSrc = BREAK_SRC;
let currentSrc = '';
let sourcesReady = false;
let loadingSources: Promise<void> | null = null;
let preview: HTMLAudioElement | null = null;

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

async function loadMusicSources(): Promise<void> {
  const [work, rest] = await Promise.all([
    readCustomAsset('focusWork'),
    readCustomAsset('focusBreak'),
  ]);
  workSrc = work?.dataUrl || WORK_SRC;
  breakSrc = rest?.dataUrl || BREAK_SRC;
  sourcesReady = true;
}

export async function ensureMusicSources(): Promise<void> {
  if (sourcesReady) return;
  if (!loadingSources) {
    loadingSources = loadMusicSources()
      .catch(() => {
        sourcesReady = true;
      })
      .finally(() => {
        loadingSources = null;
      });
  }
  await loadingSources;
}

/** 自定义音乐改动后重新读取；正在播放时无缝换到新音源。 */
export async function refreshMusicSources(): Promise<void> {
  sourcesReady = false;
  await ensureMusicSources();

  const audio = music;
  if (!audio || !currentKind) return;
  const desired = currentKind === 'work' ? workSrc : breakSrc;
  if (currentSrc === desired) return;
  const wasPlaying = !audio.paused;
  currentSrc = desired;
  audio.src = desired;
  if (wasPlaying) {
    void audio.play().catch(() => {
      // 自动播放被拦截或资源缺失时静默降级
    });
  }
}

export function setSoundEnabled(value: boolean): void {
  enabled = value;
  if (!value) {
    music?.pause();
    stopPreviewMusic();
    currentKind = null;
  }
}

export function playMusic(kind: FocusMusicKind): void {
  if (!enabled) return;
  const audio = ensureMusic();
  if (!audio) return;
  const src = kind === 'work' ? workSrc : breakSrc;
  if (currentSrc !== src) {
    currentSrc = src;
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
export function currentMusicKind(): FocusMusicKind | null {
  return currentKind;
}

/** 设置页试听：从头播放一次；再次试听会打断上一次。 */
export async function previewMusic(kind: FocusMusicKind): Promise<void> {
  if (!canUseAudio()) return;
  await ensureMusicSources();
  stopPreviewMusic();

  const audio = new Audio(kind === 'work' ? workSrc : breakSrc);
  audio.volume = MUSIC_VOLUME;
  preview = audio;
  audio.addEventListener(
    'ended',
    () => {
      if (preview === audio) preview = null;
    },
    { once: true },
  );
  await audio.play().catch((error) => {
    if (preview === audio) preview = null;
    throw error;
  });
}

export function stopPreviewMusic(): void {
  if (!preview) return;
  preview.pause();
  preview.currentTime = 0;
  preview = null;
}

export function playChime(kind: FocusChime): void {
  if (!enabled || !canUseAudio()) return;
  const audio = new Audio(CHIME_SRC[kind]);
  audio.volume = CHIME_VOLUME;
  void audio.play().catch(() => {
    // 提示音失败不影响计时
  });
}
