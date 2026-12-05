import { describe, expect, it } from 'vitest';
import {
  LAYER_OF, MAX_FLASH_HZ, POOLS, accentFlip, band, beamLit, bladeEntry, cueBeats, density, gate, layerFor, litCount, lookExit, pickPattern, variantFor,
} from '../src/core/choreo';
import { PATTERNS } from '../src/core/settings';

describe('look length and density', () => {
  it('holds looks longer in breakdowns than in drops', () => {
    expect(cueBeats(0.1)).toBe(16);
    expect(cueBeats(0.5)).toBe(8);
    expect(cueBeats(0.95)).toBe(4);
  });

  it('lights few beams in breakdowns and all of them in drops', () => {
    expect(density(0)).toBeCloseTo(0.2);
    expect(density(1)).toBe(1);
    expect(density(0.4)).toBeGreaterThan(density(0.2));
  });

  it('lights beams from the centre out, symmetrically', () => {
    for (const n of [4, 5, 9, 12, 16]) {
      for (const d of [0.2, 0.35, 0.5, 0.8, 1]) {
        const on = Array.from({ length: n }, (_, i) => beamLit(i, n, d));
        expect(on).toEqual([...on].reverse()); // mirror-symmetric
        expect(on.filter(Boolean).length).toBe(litCount(n, d));
        expect(on.filter(Boolean).length).toBeGreaterThan(0);
        // contiguous block in the middle
        const first = on.indexOf(true), last = on.lastIndexOf(true);
        expect(on.slice(first, last + 1).every(Boolean)).toBe(true);
      }
    }
    expect(beamLit(2, 5, 0.2)).toBe(true); // a single centre emitter
    expect(litCount(5, 0.2)).toBe(1);
  });
});

describe('gate', () => {
  it('goes dark for the half beat before a look change, then lands on the beat', () => {
    expect(gate(7.4, 0.9, 128, 8)).toBe(1);
    expect(gate(7.6, 0.9, 128, 8)).toBe(0);
    expect(gate(8.0, 0.9, 128, 12)).toBe(1);
  });

  it('blinks with the beat only in mid-energy passages', () => {
    // breakdown and full drop: steady
    for (const e of [0.1, 0.95]) for (const b of [0.1, 0.7]) expect(gate(b, e, 128, Infinity)).toBe(1);
    // build: on for the hit, dark after it
    expect(gate(10.1, 0.55, 128, Infinity)).toBe(1);
    expect(gate(10.8, 0.55, 128, Infinity)).toBe(0);
  });

  it('never flashes faster than the photosensitivity limit', () => {
    for (const bpm of [90, 128, 175, 200]) {
      let flashes = 0, prev = 1;
      const seconds = 10, steps = 6000;
      for (let k = 0; k < steps; k++) {
        const b = (k / steps) * seconds * (bpm / 60);
        const g = gate(b, 0.55, bpm, Infinity);
        if (g < 0.5 && prev >= 0.5) flashes++;
        prev = g;
      }
      expect(flashes / seconds).toBeLessThanOrEqual(MAX_FLASH_HZ);
    }
  });
});

describe('colour and look choice', () => {
  it('swaps base and accent every beat in drops only', () => {
    expect([0, 1, 2, 3].map((b) => accentFlip(b, 0.9))).toEqual([0, 1, 0, 1]);
    expect([0, 1, 2, 3].map((b) => accentFlip(b, 0.5))).toEqual([0, 0, 0, 0]);
  });

  it('picks from the pool for the energy and never repeats the previous look', () => {
    for (const e of [0.1, 0.5, 0.95]) {
      const pool = POOLS[band(e)];
      let prev = -1;
      for (let cue = 0; cue < 20; cue++) {
        const p = pickPattern(cue, e, prev);
        expect(pool).toContain(p);
        expect(p).not.toBe(prev);
        prev = p;
      }
    }
  });

  it('only names patterns that exist', () => {
    for (const pool of Object.values(POOLS)) for (const p of pool) expect(p).toBeLessThan(PATTERNS.length);
    expect(LAYER_OF.length).toBe(PATTERNS.length);
  });

  it('layers a second, different look only in drops', () => {
    for (let p = 0; p < PATTERNS.length; p++) {
      expect(layerFor(p, 0.2)).toBe(-1);
      expect(layerFor(p, 0.6)).toBe(-1);
      const l = layerFor(p, 0.95);
      expect(l).toBeGreaterThanOrEqual(0);
      expect(l).toBeLessThan(PATTERNS.length);
      expect(l).not.toBe(p);
    }
  });

  it('alternates parallel and fanned bundles from one look to the next', () => {
    expect([0, 1, 2, 3, 4].map(variantFor)).toEqual([0, 1, 0, 1, 0]);
  });
});

describe('look entry and exit', () => {
  it('BLADES lights its lower pair on the beat, the side pair on the half beat, the upper pair on the next beat', () => {
    expect([-1, 0, 1].map((t) => bladeEntry(t as -1 | 0 | 1))).toEqual([0, 0.5, 1]);
  });

  it('folds a look over the beat before the dark gap, and never when no change is coming', () => {
    expect(lookExit(4)).toBe(0);
    expect(lookExit(1)).toBe(0);
    expect(lookExit(0.75)).toBeCloseTo(0.5);
    expect(lookExit(0.5)).toBe(1);
    expect(lookExit(0.2)).toBe(1);
    expect(lookExit(NaN)).toBe(0);
    expect(lookExit(Infinity)).toBe(0);
    expect(lookExit(-1)).toBe(0);
    let prev = 0;
    for (let t = 1.2; t >= 0.3; t -= 0.05) {
      const v = lookExit(t);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('puts BLADES in the break and groove pools but not the drop pool', () => {
    const blades = PATTERNS.indexOf('BLADES');
    expect(POOLS.low).toContain(blades);
    expect(POOLS.mid).toContain(blades);
    expect(POOLS.high).not.toContain(blades);
  });
});
