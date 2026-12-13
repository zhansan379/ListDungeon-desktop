/**
 * 从录音 WAV 里提取音量包络和粗略电平统计。
 *
 * 只处理应用自己录制的 16-bit 单声道 PCM（encodeWav 的输出），
 * 不依赖 WebAudio，便于在 Node 里直接测试。旧录音缺少数据时返回 null。
 */

export interface WavLevelProfile {
  durationMs: number;
  /** 整段 RMS 电平，dBFS（≤0） */
  avgDb: number;
  /** 采样峰值，dBFS（≤0） */
  peakDb: number;
  /** 接近静音的窗口占比 0..1 */
  silenceRatio: number;
  /** 音量包络，0..1，长度固定，用于画柱状波形 */
  bars: number[];
}

const MIN_DB = -60;
const SILENCE_DB = -45;
const MAX_BARS = 96;

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let text = '';
  for (let index = 0; index < length; index += 1) {
    text += String.fromCharCode(bytes[offset + index] ?? 0);
  }
  return text;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function readI16(bytes: Uint8Array, offset: number): number {
  const value = (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
  return value > 0x7fff ? value - 0x10000 : value;
}

function toDb(amplitude: number): number {
  if (amplitude <= 0) return -100;
  return Math.max(-100, 20 * Math.log10(amplitude));
}

/** dBFS → 柱高；-60dB 以下贴底，0dB 满格。 */
function barHeight(db: number): number {
  const normalized = (Math.max(MIN_DB, Math.min(0, db)) - MIN_DB) / -MIN_DB;
  return Math.max(0.02, normalized);
}

export function analyzeWavLevel(
  bytes: Uint8Array,
  barCount = 48,
): WavLevelProfile | null {
  if (bytes.length < 44) return null;
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    return null;
  }

  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let cursor = 12;
  while (cursor + 8 <= bytes.length) {
    const id = readAscii(bytes, cursor, 4);
    const size = readU32(bytes, cursor + 4);
    const body = cursor + 8;
    if (body + size > bytes.length + 1) break;

    if (id === 'fmt ' && size >= 16) {
      format = readU16(bytes, body);
      channels = readU16(bytes, body + 2);
      sampleRate = readU32(bytes, body + 4);
      bits = readU16(bytes, body + 14);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, bytes.length - body);
    }

    // chunk 按偶数字节对齐
    cursor = body + size + (size % 2);
    if (dataOffset >= 0 && format !== 0) break;
  }

  if (format !== 1 || bits !== 16 || channels < 1 || sampleRate < 1) {
    return null;
  }
  if (dataOffset < 0 || dataSize < 2) return null;

  const frameBytes = channels * 2;
  const frames = Math.floor(dataSize / frameBytes);
  if (frames < 1) return null;

  const durationMs = (frames / sampleRate) * 1000;
  const windowFrames = Math.max(1, Math.floor(sampleRate / 20));
  const windowCount = Math.ceil(frames / windowFrames);
  const windowRms = new Float64Array(windowCount);

  let sumSquares = 0;
  let peak = 0;
  for (let window = 0; window < windowCount; window += 1) {
    const start = window * windowFrames;
    const end = Math.min(frames, start + windowFrames);
    let windowSquares = 0;
    for (let frame = start; frame < end; frame += 1) {
      const base = dataOffset + frame * frameBytes;
      let mono = 0;
      for (let channel = 0; channel < channels; channel += 1) {
        mono += readI16(bytes, base + channel * 2);
      }
      const sample = mono / channels / 32768;
      windowSquares += sample * sample;
      const magnitude = Math.abs(sample);
      if (magnitude > peak) peak = magnitude;
    }
    const count = Math.max(1, end - start);
    windowRms[window] = Math.sqrt(windowSquares / count);
    sumSquares += windowSquares;
  }

  const avgDb = toDb(Math.sqrt(sumSquares / Math.max(1, frames)));
  const peakDb = toDb(peak);

  let silentWindows = 0;
  for (let index = 0; index < windowCount; index += 1) {
    if (toDb(windowRms[index] ?? 0) < SILENCE_DB) silentWindows += 1;
  }

  const barsLength = Math.max(4, Math.min(MAX_BARS, Math.round(barCount)));
  const bars: number[] = [];
  for (let index = 0; index < barsLength; index += 1) {
    const start = Math.floor((index * windowCount) / barsLength);
    const end = Math.max(
      start + 1,
      Math.floor(((index + 1) * windowCount) / barsLength),
    );
    let loudest = 0;
    for (
      let window = start;
      window < end && window < windowCount;
      window += 1
    ) {
      const rms = windowRms[window] ?? 0;
      if (rms > loudest) loudest = rms;
    }
    bars.push(barHeight(toDb(loudest)));
  }

  return {
    durationMs,
    avgDb: Math.round(avgDb),
    peakDb: Math.round(peakDb),
    silenceRatio: silentWindows / Math.max(1, windowCount),
    bars,
  };
}
