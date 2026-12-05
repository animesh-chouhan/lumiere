import { describe, expect, it } from 'vitest';
import { FrameStats } from '../src/core/frameStats';

describe('FrameStats', () => {
  it('reports zero when empty', () => {
    const s = new FrameStats(4);
    expect(s.fps).toBe(0);
    expect(s.p95).toBe(0);
  });

  it('computes fps and p95 over a rolling window', () => {
    const s = new FrameStats(4);
    [10, 10, 10, 10].forEach((ms) => s.push(ms));
    expect(s.fps).toBeCloseTo(100);
    s.push(50); // evicts the oldest 10 ms sample
    expect(s.p95).toBe(50);
    expect(s.fps).toBeCloseTo(1000 / 20);
  });

  it('ignores invalid samples', () => {
    const s = new FrameStats(4);
    s.push(NaN); s.push(-1); s.push(0); s.push(Infinity);
    expect(s.fps).toBe(0);
  });
});
