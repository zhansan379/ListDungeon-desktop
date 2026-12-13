import { describe, expect, it } from 'vitest';
import { analyzeWavLevel } from '../src/domain/expression/audioLevel';
import { encodeWav } from '../src/platform/wav';

const RATE = 16000;

function wav(samples: Float32Array): Uint8Array {
  return encodeWav([samples], RATE);
}

describe('analyzeWavLevel', () => {
  it('measures loudness, peaks and silence', () => {
    const samples = new Float32Array(RATE);
    for (let index = 0; index < RATE / 2; index += 1) {
      samples[index] = index % 2 === 0 ? 0.5 : -0.5;
    }
    const profile = analyzeWavLevel(wav(samples), 48);
    expect(profile).not.toBeNull();
    expect(profile?.durationMs).toBeCloseTo(1000, 0);
    expect(profile?.avgDb).toBeGreaterThanOrEqual(-10);
    expect(profile?.avgDb).toBeLessThanOrEqual(-8);
    expect(profile?.peakDb).toBe(-6);
    expect(profile?.silenceRatio).toBeCloseTo(0.5, 1);
    expect(profile?.bars).toHaveLength(48);
    expect(profile?.bars[0]).toBeGreaterThan(0.5);
    expect(profile?.bars[47]).toBeLessThan(0.1);
  });

  it('handles an all-silent recording', () => {
    const profile = analyzeWavLevel(wav(new Float32Array(RATE)), 16);
    expect(profile?.avgDb).toBe(-100);
    expect(profile?.silenceRatio).toBe(1);
    expect(profile?.bars.every((value) => value <= 0.03)).toBe(true);
  });

  it('rejects data that is not a PCM WAV', () => {
    expect(analyzeWavLevel(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(analyzeWavLevel(new Uint8Array(64))).toBeNull();
  });
});
