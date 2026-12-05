import { describe, expect, it } from 'vitest';
import { BeatClock, TapTempo } from '../src/core/tempo';

describe('TapTempo', () => {
  it('needs two taps, then reports the tapped tempo', () => {
    const t = new TapTempo();
    expect(t.tap(10)).toBeNull();
    expect(t.tap(10.5)).toBeCloseTo(120);
    expect(t.tap(11)).toBeCloseTo(120);
    expect(t.tap(11.5)).toBeCloseTo(120);
  });

  it('starts a new measurement after a long pause', () => {
    const t = new TapTempo();
    t.tap(0);
    t.tap(0.5);
    expect(t.tap(5)).toBeNull();
    expect(t.tap(5.4)).toBeCloseTo(150);
  });

  it('restarts from a tap far off the running average', () => {
    const t = new TapTempo();
    [0, 0.5, 1, 1.5].forEach((s) => t.tap(s));
    expect(t.count).toBe(3);
    expect(t.tap(1.8)).toBeCloseTo(200); // 0.3 s gap: outlier, measurement restarts
    expect(t.count).toBe(1);
  });

  it('clamps to the supported tempo range', () => {
    const t = new TapTempo(5);
    t.tap(0);
    expect(t.tap(1.9)).toBe(60);
  });
});

describe('BeatClock', () => {
  it('snaps on first sync and advances at the reported tempo', () => {
    const c = new BeatClock();
    c.sync(10, 120, 100);
    expect(c.position(100)).toBe(10);
    expect(c.position(100.25)).toBeCloseTo(10.5);
  });

  it('stays monotonic when nudged by a one-beat disagreement', () => {
    const c = new BeatClock();
    c.sync(10, 120, 0);
    c.position(0.1); // 10.2
    c.sync(11, 120, 0.1); // projector already on beat 11
    expect(c.position(0.1)).toBe(11);
    c.sync(10, 120, 0.2); // projector lagging: hold inside beat 10 without going back far
    expect(Math.floor(c.position(0.2))).toBe(10);
  });

  it('snaps when the projector resets its count', () => {
    const c = new BeatClock();
    c.sync(500, 120, 0);
    c.sync(0, 120, 0.1);
    expect(c.position(0.1)).toBe(0);
  });
});
