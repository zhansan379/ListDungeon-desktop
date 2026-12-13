import { describe, expect, it } from 'vitest';
import { bytesToBase64, encodeWav } from '../src/platform/wav';

describe('wav encoder', () => {
  it('writes a 16k mono 16-bit wav header', () => {
    const samples = new Float32Array(48000);
    const wav = encodeWav([samples], 48000);
    const view = new DataView(wav.buffer);

    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.subarray(8, 12))).toBe('WAVE');
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint16(34, true)).toBe(16);
    expect(wav.length).toBe(44 + 16000 * 2);
  });

  it('returns empty output for no audio', () => {
    expect(encodeWav([], 48000)).toEqual(new Uint8Array(0));
  });

  it('encodes bytes as base64 without losing length', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252]);
    const encoded = bytesToBase64(bytes);
    expect(atob(encoded)).toHaveLength(bytes.length);
  });
});
