import { describe, expect, it } from 'vitest';
import { analyzeEnvelopes, ANALYSIS_FPS, lastOnsetIndex, rmsFrames } from '../src/core/trackAnalysis';

// Synthetic "track": 20 s quiet intro at 128 BPM, then a loud drop.
function envelopes(seconds = 40) {
  const n = seconds * ANALYSIS_FPS;
  const mk = () => new Float32Array(n);
  const bass = mk(), mid = mk(), high = mk(), full = mk();
  for (let i = 0; i < n; i++) {
    const t = i / ANALYSIS_FPS;
    const loud = t >= 20 ? 1 : 0.25;
    const kick = Math.exp(-((t * 128) / 60 % 1) * 10);
    bass[i] = loud * (0.1 + kick);
    mid[i] = loud * 0.4;
    high[i] = loud * 0.2;
    full[i] = loud * (0.3 + 0.5 * kick);
  }
  return { bass, mid, high, full };
}

describe('analyzeEnvelopes', () => {
  const a = analyzeEnvelopes(envelopes());

  it('finds the beats and the tempo', () => {
    expect(a.onsets.length).toBeGreaterThan(70); // ~85 beats in 40 s at 128 BPM
    expect(a.onsets.length).toBeLessThan(95);
    expect(a.bpm).toBeGreaterThan(122);
    expect(a.bpm).toBeLessThan(134);
  });

  it('section energy is low in the intro and high after the drop', () => {
    expect(a.energy[10 * ANALYSIS_FPS]).toBeLessThan(0.2);
    expect(a.energy[30 * ANALYSIS_FPS]).toBeGreaterThan(0.8);
    expect(a.duration).toBeCloseTo(40, 5);
  });

  it('all envelopes stay in 0..1', () => {
    for (const arr of [a.bass, a.mid, a.high, a.level, a.energy]) {
      for (const v of arr) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('helpers', () => {
  it('lastOnsetIndex finds the latest onset at or before t', () => {
    const o = [0.5, 1, 1.5];
    expect(lastOnsetIndex(o, 0.2)).toBe(-1);
    expect(lastOnsetIndex(o, 1)).toBe(1);
    expect(lastOnsetIndex(o, 9)).toBe(2);
    expect(lastOnsetIndex([], 1)).toBe(-1);
  });

  it('rmsFrames gives one frame per 1/60 s', () => {
    const sr = 6000;
    const s = new Float32Array(sr).fill(0.5);
    const r = rmsFrames(s, sr);
    expect(r.length).toBe(60);
    expect(r[10]).toBeCloseTo(0.5, 5);
  });
});
