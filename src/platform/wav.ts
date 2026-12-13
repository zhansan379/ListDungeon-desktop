/** 把麦克风采集的 Float32 PCM 转成 16k 单声道 16-bit WAV。 */

const TARGET_RATE = 16000;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

export function encodeWav(
  chunks: Float32Array[],
  sourceRate: number,
): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (total === 0) return new Uint8Array(0);

  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  const rate = sourceRate > 0 ? sourceRate : TARGET_RATE;
  const ratio = rate / TARGET_RATE;
  const length = Math.max(1, Math.floor(merged.length / ratio));
  const pcm = new Int16Array(length);

  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const fraction = position - left;
    const first = merged[left] ?? 0;
    const second = merged[left + 1] ?? first;
    const sample = first + (second - first) * fraction;
    const clamped = Math.max(-1, Math.min(1, sample));
    pcm[index] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_RATE, true);
  view.setUint32(28, TARGET_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, pcm.length * 2, true);

  let cursor = 44;
  for (let index = 0; index < pcm.length; index += 1) {
    view.setInt16(cursor, pcm[index], true);
    cursor += 2;
  }
  return new Uint8Array(buffer);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

/** 把任意采样率的 PCM 逐块重采样到 16k，跨块保留余量，避免接缝。 */
export class StreamResampler {
  private carry = new Float32Array(0);

  constructor(
    private readonly sourceRate: number,
    private readonly targetRate = TARGET_RATE,
  ) {}

  push(input: Float32Array): Float32Array {
    if (this.sourceRate === this.targetRate) return input;
    if (input.length === 0) return input;

    const data = new Float32Array(this.carry.length + input.length);
    data.set(this.carry);
    data.set(input, this.carry.length);

    const ratio = this.sourceRate / this.targetRate;
    const length = Math.max(0, Math.floor((data.length - 1) / ratio));
    const output = new Float32Array(length);
    for (let index = 0; index < length; index += 1) {
      const position = index * ratio;
      const left = Math.floor(position);
      const fraction = position - left;
      const first = data[left] ?? 0;
      const second = data[left + 1] ?? first;
      output[index] = first + (second - first) * fraction;
    }

    this.carry = data.slice(Math.floor(length * ratio));
    return output;
  }
}
