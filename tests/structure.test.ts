import { describe, expect, it } from 'vitest';
import { analyzeStructure, beatAt, estimateTempo, harmonicFrames, musicAt, rise, timeOfBeat } from '../src/core/structure';
import { buildSpread, dropGap, impactLook, introLook, MAX_FLASH_HZ, stabGate } from '../src/core/choreo';
import { STAB_GAP } from '../src/core/structure';

const FPS = 60;

/**
 * A synthetic dance track at `bpm`: an intro with hats only, a drop with kick and bass,
 * a one-bar break, and a second drop. Kicks land on every beat from `firstBeat` seconds.
 */
function track(bpm = 128, introBars = 8, firstBeat = 0.3) {
  const period = 60 / bpm;
  const drop1 = firstBeat + introBars * 4 * period;
  const breakAt = drop1 + 16 * 4 * period; // 16 bars of drop
  const drop2 = breakAt + 4 * period; // one bar of break
  const end = drop2 + 16 * 4 * period;
  const n = Math.ceil(end * FPS);
  const bass = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n), level = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / FPS;
    const ph = (((t - firstBeat) / period) % 1 + 1) % 1;
    const half = (ph * 2) % 1;
    const loud = (t >= drop1 && t < breakAt) || t >= drop2;
    const kick = Math.exp(-ph * 12);
    bass[i] = loud ? 0.1 + 0.9 * kick : 0.01;
    mid[i] = loud ? 0.3 + 0.2 * Math.exp(-Math.abs(ph - 0.5) * 20) : 0.15;
    high[i] = 0.1 + 0.5 * Math.exp(-half * 15); // hats on every half beat, all the way through
    level[i] = loud ? 0.5 + 0.4 * kick : 0.15;
  }
  return { env: { bass, mid, high, level }, period, drop1, breakAt, drop2, end };
}

/**
 * Intro, a drop, eight bars of bass stabs over an empty beat (a rap over stop-start 808s),
 * then a second drop. One stab opens each bar of the stab passage; the third bar has a second
 * stab an eighth note later, too close to the first to count separately.
 */
function stabTrack(bpm = 140, firstBeat = 0.3) {
  const period = 60 / bpm;
  const drop1 = firstBeat + 8 * 4 * period;
  const stabsAt = drop1 + 16 * 4 * period;
  const drop2 = stabsAt + 8 * 4 * period;
  const end = drop2 + 8 * 4 * period;
  const n = Math.ceil(end * FPS);
  const bass = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n), level = new Float32Array(n);
  const stabBeat0 = Math.round((stabsAt - firstBeat) / period);
  for (let i = 0; i < n; i++) {
    const t = i / FPS;
    const beat = (t - firstBeat) / period;
    const ph = ((beat % 1) + 1) % 1;
    const half = (ph * 2) % 1;
    const loud = (t >= drop1 && t < stabsAt) || t >= drop2;
    const kick = Math.exp(-ph * 12);
    let stab = 0;
    if (t >= stabsAt && t < drop2) {
      const k = Math.floor(beat) - stabBeat0;
      if (k % 4 === 0) stab = k === 8 && ph >= 0.5 ? Math.exp(-(ph - 0.5) * 12) : Math.exp(-ph * 12);
    }
    bass[i] = loud ? 0.1 + 0.9 * kick : 0.01 + 0.9 * stab;
    mid[i] = loud ? 0.3 + 0.2 * Math.exp(-Math.abs(ph - 0.5) * 20) : 0.15;
    high[i] = 0.1 + 0.5 * Math.exp(-half * 15);
    level[i] = loud ? 0.5 + 0.4 * kick : 0.15 + 0.3 * stab;
  }
  return { env: { bass, mid, high, level }, period, drop1, stabsAt, drop2, end };
}

describe('tempo', () => {
  it('finds the tempo of a steady pulse', () => {
    const t = track(128);
    const hats = rise(t.env.high);
    const flux = rise(t.env.bass).map((v, i) => v + 0.5 * hats[i]);
    expect(estimateTempo(flux, FPS)).toBeCloseTo(128, 0);
  });

  it('finds 140 BPM, not 2/3 of it, when hats play on the off-beats', () => {
    const t = track(140);
    const s = analyzeStructure(t.env, FPS);
    expect(s.grid.bpm).toBeGreaterThan(139.5);
    expect(s.grid.bpm).toBeLessThan(140.5);
  });
});

describe('analyzeStructure', () => {
  const t = track(128);
  const s = analyzeStructure(t.env, FPS);

  it('puts the beat grid on the kicks', () => {
    const b = beatAt(s.grid, t.drop1);
    expect(Math.abs(b - Math.round(b))).toBeLessThan(0.08);
    expect(s.grid.t0).toBeLessThanOrEqual(0);
  });

  it('numbers beats so the first drop opens a 32-beat phrase', () => {
    expect(Math.round(beatAt(s.grid, t.drop1)) % 32).toBe(0);
  });

  it('finds both drops', () => {
    expect(s.drops.length).toBe(2);
    expect(Math.abs(s.drops[0] - t.drop1)).toBeLessThan(0.05);
    expect(Math.abs(s.drops[1] - t.drop2)).toBeLessThan(0.05);
  });

  it('labels intro, build, drop, break, drop', () => {
    expect(s.sections.map((x) => x.kind)).toEqual(['intro', 'build', 'drop', 'break', 'drop']);
    const build = s.sections[1];
    expect((build.end - build.start) / t.period).toBeCloseTo(8, 0);
    expect(s.sections[0].start).toBe(0);
    expect(s.sections[s.sections.length - 1].end).toBeCloseTo(s.energy.length / FPS, 5);
  });

  it('section energy steps up on the drop instead of ramping early', () => {
    const before = s.energy[Math.floor((t.drop1 - 0.3) * FPS)];
    const after = s.energy[Math.floor((t.drop1 + 0.3) * FPS)];
    expect(before).toBeLessThan(0.2);
    expect(after).toBeGreaterThan(0.8);
  });

  it('a looped groove scores high on trance; the empty intro scores zero', () => {
    const bar = (time: number) => Math.floor(beatAt(s.grid, time) / 4);
    expect(s.trance[bar(t.drop1 + 20)]).toBeGreaterThan(0.7);
    expect(s.trance[bar(1)]).toBe(0);
  });

  it('finds a kick on the first step of each beat in the drop', () => {
    const step = Math.round((t.drop1 + 4 * t.period - s.grid.t0) / (t.period / 4));
    expect(s.kick[step]).toBeGreaterThan(0.5);
    expect(s.kick[step + 2]).toBeLessThan(0.3);
  });
});

describe('musicAt', () => {
  const t = track(128);
  const s = analyzeStructure(t.env, FPS);

  it('tension rises over the two bars before a drop and the drop lands with an impact', () => {
    expect(musicAt(s, t.drop1 - 10 * t.period, FPS).build).toBe(0);
    const mid = musicAt(s, t.drop1 - 4 * t.period, FPS);
    expect(mid.build).toBeGreaterThan(0.4);
    expect(mid.build).toBeLessThan(0.6);
    expect(mid.toDrop).toBeCloseTo(4, 0);
    const hit = musicAt(s, t.drop1 + 0.02, FPS);
    expect(hit.impact).toBeGreaterThan(0.9);
    expect(hit.dropCount).toBe(1);
    expect(hit.kind).toBe('drop');
    expect(musicAt(s, t.drop1 + 8 * t.period, FPS).impact).toBe(0);
  });

  it('a one-bar break builds tension over the whole bar', () => {
    const m = musicAt(s, t.breakAt + 2 * t.period, FPS);
    expect(m.kind).toBe('break');
    expect(m.build).toBeGreaterThan(0.4);
    expect(m.build).toBeLessThan(0.6);
  });

  it('intro progress runs 0..1 up to the first drop', () => {
    expect(musicAt(s, 0, FPS).intro).toBe(0);
    expect(musicAt(s, t.drop1 / 2, FPS).intro).toBeCloseTo(0.5, 1);
    expect(musicAt(s, t.drop1 + 1, FPS).intro).toBe(1);
  });

  it('beat positions follow the grid', () => {
    expect(musicAt(s, timeOfBeat(s.grid, 70.5), FPS).beatPos).toBeCloseTo(70.5, 5);
  });
});

describe('drop weight', () => {
  it('a drop out of a long intro is full weight; the beat back after a one-bar cut is about half', () => {
    const t = track(128);
    const s = analyzeStructure(t.env, FPS);
    expect(s.dropWeight).toHaveLength(2);
    expect(s.dropWeight[0]).toBeCloseTo(1, 5);
    expect(s.dropWeight[1]).toBeLessThan(0.5);
    expect(s.dropWeight[1]).toBeGreaterThanOrEqual(0.45);
    // The impact keeps its shape (the shockwave still starts at the centre); the weight says how hard it hits.
    const first = musicAt(s, t.drop1 + 0.02, FPS);
    expect(first.dropWeight).toBeCloseTo(1, 5);
    const back = musicAt(s, t.drop2 + 0.02, FPS);
    expect(back.impact).toBeGreaterThan(0.9);
    expect(back.dropWeight).toBe(s.dropWeight[1]);
    expect(musicAt(s, 0, FPS).dropWeight).toBe(1);
  });

  it('eight bars without the full bass make the next drop a full one again', () => {
    const s = analyzeStructure(stabTrack().env, FPS);
    expect(s.dropWeight[s.dropWeight.length - 1]).toBeCloseTo(1, 5);
  });
});

describe('stabs', () => {
  const t = stabTrack(140);
  const s = analyzeStructure(t.env, FPS);

  it('finds one stab per bar in the stab passage, and none in the drops', () => {
    // The stab right where the drop stops reads as the drop's last kick, so the passage (and
    // its stabs) starts on the next beat: bars 1..7.
    expect(s.stabs).toHaveLength(7);
    for (let k = 1; k < 8; k++) expect(s.stabs[k - 1]).toBeCloseTo(t.stabsAt + k * 4 * t.period, 1);
    for (const x of s.stabs) expect(x > t.stabsAt && x < t.drop2).toBe(true);
  });

  it('never puts two stabs closer than the flash limit allows', () => {
    expect(STAB_GAP).toBeGreaterThanOrEqual(1 / MAX_FLASH_HZ - 1e-9);
    for (let k = 1; k < s.stabs.length; k++) expect(s.stabs[k] - s.stabs[k - 1]).toBeGreaterThanOrEqual(STAB_GAP - 1e-9);
  });

  it('the envelope jumps on a stab and falls back within a beat', () => {
    const at = musicAt(s, s.stabs[1] + 0.01, FPS);
    expect(at.stabPassage).toBe(true);
    expect(at.stab).toBeGreaterThan(0.9);
    const after = musicAt(s, s.stabs[1] + t.period, FPS);
    expect(after.stabPassage).toBe(true);
    expect(after.stab).toBeLessThan(0.15);
    const drop = musicAt(s, t.drop1 + 8 * t.period, FPS);
    expect(drop.stabPassage).toBe(false);
    expect(drop.stab).toBe(0);
  });

  it('a break without bass hits is not a stab passage', () => {
    const plain = analyzeStructure(track(128).env, FPS);
    expect(plain.stabs).toHaveLength(0);
  });
});

describe('harmonicFrames', () => {
  it('scores a sung note (harmonics) above noise', () => {
    const sr = 22050;
    const n = sr * 2;
    const voice = new Float32Array(n), noise = new Float32Array(n);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      for (let h = 1; h <= 12; h++) voice[i] += Math.sin(2 * Math.PI * 220 * h * t) / h;
      noise[i] = rnd();
    }
    const v = harmonicFrames(voice, sr, FPS), w = harmonicFrames(noise, sr, FPS);
    expect(v.length).toBe(Math.floor(n / (sr / FPS)));
    const mean = (a: Float32Array) => a.slice(20, -20).reduce((x, y) => x + y, 0) / (a.length - 40);
    expect(mean(v)).toBeGreaterThan(0.6);
    expect(mean(w)).toBeLessThan(0.4);
  });
});

describe('drop choreography', () => {
  it('the intro opens from one short beam to a full fan, then closes in the build', () => {
    const start = introLook(0, 0);
    expect(start.reach).toBeLessThan(0.2);
    expect(start.spread).toBe(0);
    const open = introLook(0.7, 0);
    expect(open.reach).toBe(4);
    expect(open.spread).toBeGreaterThan(0.9);
    const closing = introLook(0.95, 1);
    expect(closing.spread).toBeLessThan(0.15);
    expect(closing.layerGain).toBe(0);
  });

  it('builds close the look and drops land out of a half-beat of black', () => {
    expect(buildSpread(0)).toBe(1);
    expect(buildSpread(1)).toBeCloseTo(0.12, 5);
    expect(dropGap(0.3)).toBe(true);
    expect(dropGap(0.8)).toBe(false);
    expect(dropGap(0)).toBe(false);
    expect(dropGap(Infinity)).toBe(false);
  });

  it('over stabs the light punches to full and falls back to a base that rises with the vocal', () => {
    expect(stabGate(10.2, 16, 1, 0)).toBe(1);
    expect(stabGate(10.2, 16, 0, 0)).toBeCloseTo(0.2, 5);
    expect(stabGate(10.2, 16, 0, 1)).toBeCloseTo(0.7, 5);
    expect(stabGate(15.7, 16, 1, 1)).toBe(0); // dark just before a look change
  });

  it('the first drop is a burst, and later drops vary', () => {
    expect(impactLook(1)).toBe(2);
    expect(impactLook(2)).not.toBe(impactLook(1));
    expect(impactLook(5)).toBe(impactLook(1));
  });
});
