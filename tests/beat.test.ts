import { describe, expect, it } from 'vitest';
import { AutoGain, OnsetDetector } from '../src/core/beat';

describe('OnsetDetector', () => {
  it('finds a steady 120 BPM kick and estimates its tempo', () => {
    const d = new OnsetDetector();
    let onsets = 0;
    for (let i = 0; i < 60 * 10; i++) {
      const t = i / 60;
      const phase = (t * 2) % 1; // 2 beats per second
      const energy = 0.1 + 0.8 * Math.exp(-phase * 12) + 0.02 * Math.sin(i * 1.7);
      if (d.push(energy, t)) onsets++;
    }
    expect(onsets).toBeGreaterThanOrEqual(17);
    expect(onsets).toBeLessThanOrEqual(21);
    expect(d.bpm).toBeCloseTo(120, -1);
  });

  it('stays quiet on silence and on steady noise', () => {
    const d = new OnsetDetector();
    let onsets = 0;
    for (let i = 0; i < 600; i++) if (d.push(i < 300 ? 0 : 0.3 + 0.005 * Math.sin(i), i / 60)) onsets++;
    expect(onsets).toBeLessThanOrEqual(1);
  });
});

describe('AutoGain', () => {
  it('normalizes to the running peak and ignores bad input', () => {
    const g = new AutoGain(0.001, 0.5);
    expect(g.push(0.2, 1 / 60)).toBe(1);
    expect(g.push(0.1, 1 / 60)).toBeCloseTo(0.5, 1);
    expect(g.push(NaN, 1 / 60)).toBe(0);
  });
});
