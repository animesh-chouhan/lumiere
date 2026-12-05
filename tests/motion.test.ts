import { describe, expect, it } from 'vitest';
import { MOTIONS, MotionEngine, PHRASE, autoMotion, beamOffset, fixtureOffset, speedFor, type MotionConfig } from '../src/core/motion';

const idx = (name: (typeof MOTIONS)[number]) => MOTIONS.indexOf(name);
const cfg = (name: (typeof MOTIONS)[number], period = 4, step = 1): MotionConfig => ({ motion: idx(name), period, step });
const FAN = { groups: 1, perGroup: 16 };
const PAIR = { groups: 2, perGroup: 9 };

/** Runs an engine at 60 fps on a steady built-in beat and returns the offsets seen each frame. */
function run(engine: MotionEngine, seconds: number, opts: { bpm?: number; energy?: (b: number) => number; setting?: (b: number) => number; start?: number } = {}) {
  const bpm = opts.bpm ?? 120;
  const frames: Float32Array[] = [];
  let beats = opts.start ?? 0;
  for (let f = 0; f < seconds * 60; f++) {
    beats += bpm / 60 / 60;
    engine.update(1 / 60, beats, bpm, opts.energy?.(beats) ?? 0.5, opts.setting?.(beats) ?? -1, 1, FAN);
    frames.push(Float32Array.from(engine.offsets));
  }
  return frames;
}

const maxStep = (frames: Float32Array[]) => {
  let m = 0;
  for (let f = 1; f < frames.length; f++) for (let k = 0; k < frames[f].length; k++) m = Math.max(m, Math.abs(frames[f][k] - frames[f - 1][k]));
  return m;
};

describe('beam offsets', () => {
  it('PAN moves every beam together and completes one sweep per period', () => {
    const c = cfg('PAN', 4);
    expect(beamOffset(c, 1, 0, 0, FAN)).toBeCloseTo(1);
    expect(beamOffset(c, 1, 0, 15, FAN)).toBeCloseTo(1);
    expect(beamOffset(c, 3, 0, 7, FAN)).toBeCloseTo(-1);
    expect(beamOffset(c, 4, 0, 7, FAN)).toBeCloseTo(beamOffset(c, 0, 0, 7, FAN));
  });

  it('SCAN delays each beam so a wave travels across the fan', () => {
    const c = cfg('SCAN', 4);
    const first = beamOffset(c, 0.6, 0, 0, FAN);
    const last = beamOffset(c, 0.6, 0, 15, FAN);
    expect(first).not.toBeCloseTo(last);
    // A later beam repeats an earlier beam's position a little later.
    const along = 5 / 16;
    expect(beamOffset(c, 0.6 + along * 4, 0, 5, FAN)).toBeCloseTo(first);
  });

  it('MIRROR is symmetric about the centre of a fan and across a mirrored pair', () => {
    const c = cfg('MIRROR', 4);
    for (const b of [0.3, 1, 2.7]) {
      for (let i = 0; i < 16; i++) expect(beamOffset(c, b, 0, i, FAN)).toBeCloseTo(-beamOffset(c, b, 0, 15 - i, FAN));
      for (let i = 0; i < 9; i++) expect(beamOffset(c, b, 1, 8 - i, PAIR)).toBeCloseTo(-beamOffset(c, b, 0, i, PAIR));
    }
  });

  it('STEP snaps on the beat, then holds still', () => {
    const c = cfg('STEP', 4, 1);
    const held = beamOffset(c, 2.5, 0, 0, FAN);
    expect(beamOffset(c, 2.9, 0, 0, FAN)).toBeCloseTo(held);
    expect(beamOffset(c, 3.5, 0, 0, FAN)).not.toBeCloseTo(held);
    // Continuous across the beat itself: it starts from where it was.
    expect(beamOffset(c, 3.0001, 0, 0, FAN)).toBeCloseTo(beamOffset(c, 2.9999, 0, 0, FAN), 2);
    // Mirrored fixtures step to the opposite side.
    expect(beamOffset(c, 2.5, 1, 0, PAIR)).toBeCloseTo(-beamOffset(c, 2.5, 0, 0, PAIR));
  });

  it('2-beat steps still alternate left and right', () => {
    const c = cfg('STEP', 4, 2);
    const at = (beat: number) => fixtureOffset(c, beat + 1.5);
    expect(Math.sign(at(0))).toBe(-1);
    expect(Math.sign(at(2))).toBe(1);
    expect(Math.sign(at(4))).toBe(-1);
    expect(Math.sign(at(6))).toBe(1);
  });

  it('every allowed speed is at the same phase on a phrase boundary', () => {
    for (const name of MOTIONS) {
      const offsets = [2, 4, 8].map((period) => beamOffset({ motion: idx(name), period, step: 1 }, PHRASE * 3, 0, 4, FAN));
      if (name !== 'STEP') expect(Math.max(...offsets) - Math.min(...offsets)).toBeCloseTo(0);
    }
  });
});

describe('speed and AUTO', () => {
  it('runs half time in breakdowns and double time in drops', () => {
    expect(speedFor(0.1).period).toBe(8);
    expect(speedFor(0.5).period).toBe(4);
    expect(speedFor(1).period).toBe(2);
    expect(speedFor(1).step).toBe(1);
  });

  it('pans in breakdowns, scans in builds, alternates step and mirror in drops', () => {
    expect(autoMotion(0.1, 0)).toBe(idx('PAN'));
    expect(autoMotion(0.5, 0)).toBe(idx('SCAN'));
    expect(autoMotion(0.95, 0)).toBe(idx('STEP'));
    expect(autoMotion(0.95, 1)).toBe(idx('MIRROR'));
  });
});

describe('MotionEngine', () => {
  it('never jumps when AUTO changes movement and speed through a breakdown into a build', () => {
    const e = new MotionEngine();
    // Energy ramps over 32 beats: AUTO goes PAN (8-beat) -> SCAN (4-beat).
    const frames = run(e, 20, { energy: (b) => Math.min(0.75, b / 32) });
    expect(e.motion).toBe(idx('SCAN'));
    // Smooth sweeps at these speeds move well under 0.1 per frame at 120 BPM.
    expect(maxStep(frames.slice(30))).toBeLessThan(0.1);
  });

  it('never jumps when the speed doubles into a drop', () => {
    const e = new MotionEngine();
    const frames = run(e, 30, { energy: (b) => Math.min(1, b / 32), setting: () => idx('MIRROR') });
    // Fastest smooth sweep (2-beat period, full size) is about pi/30 ≈ 0.105 per frame.
    expect(maxStep(frames.slice(30))).toBeLessThan(0.12);
  });

  it('STEP snaps fast (galvo-style) but arrives within a third of a beat', () => {
    const c = cfg('STEP', 4, 1);
    const target = fixtureOffset(c, 3.9);
    expect(fixtureOffset(c, 3.3)).toBeCloseTo(target, 5);
    expect(Math.abs(fixtureOffset(c, 1.05) - fixtureOffset(c, 0.95))).toBeGreaterThan(0.5); // full left-to-right step
  });

  it('cross-fades when the operator switches movement mid-phrase', () => {
    const e = new MotionEngine();
    const frames = run(e, 6, { energy: () => 0.5, setting: (b) => (b < 5.3 ? idx('PAN') : idx('MIRROR')) });
    expect(maxStep(frames.slice(30))).toBeLessThan(0.12);
    expect(e.motion).toBe(idx('MIRROR'));
  });

  it('follows early or late beats without running backwards', () => {
    const e = new MotionEngine();
    let last = -Infinity;
    // Beat position that lurches ahead and holds, like irregular onsets.
    for (let f = 0; f < 600; f++) {
      const t = f / 60;
      const target = Math.floor(t * 2) + Math.min(0.95, ((t * 2) % 1) * 1.3);
      e.update(1 / 60, target, 120, 0.5, idx('PAN'), 1, FAN);
      expect(e.beats).toBeGreaterThanOrEqual(last);
      last = e.beats;
    }
    expect(Math.abs(e.beats - 20)).toBeLessThan(0.6);
  });

  it('snaps to a restarted track, and gives the same movement on replay', () => {
    const a = new MotionEngine();
    const first = run(a, 5, { energy: () => 0.9 });
    a.reset();
    const again = run(a, 5, { energy: () => 0.9 });
    expect(again[200][3]).toBeCloseTo(first[200][3], 5);
    const b = new MotionEngine();
    run(b, 3, { start: 50 });
    expect(b.beats).toBeGreaterThan(50);
  });

  it('holds still at zero size', () => {
    const e = new MotionEngine();
    for (let f = 0; f < 300; f++) e.update(1 / 60, f / 30, 120, 1, idx('PAN'), 0, FAN);
    expect(Math.max(...e.offsets.map(Math.abs))).toBeLessThan(1e-3);
  });
});
