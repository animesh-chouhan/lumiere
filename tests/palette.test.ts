import { describe, expect, it } from 'vitest';
import { PALETTE_CYCLE_BEATS, PALETTES, autoPalette, paletteColor } from '../src/core/settings';

const byName = (name: string) => PALETTES.find((p) => p.name === name)!;
const saturation = (c: readonly number[]) => (Math.max(...c) - Math.min(...c)) / Math.max(...c);

describe('palettes', () => {
  it('keeps colour palettes saturated, so beams never read as washed-out white', () => {
    for (const p of PALETTES) {
      if (p.name === 'White' || p.spectrum > 0) continue;
      expect(saturation(p.a), `${p.name} a`).toBeGreaterThanOrEqual(0.85);
      expect(saturation(p.b), `${p.name} b`).toBeGreaterThanOrEqual(0.85);
    }
  });

  it('auto-cycles to the next palette every 8 bars, on the bar line', () => {
    expect(PALETTE_CYCLE_BEATS).toBe(32);
    expect(autoPalette(0)).toBe(0);
    expect(autoPalette(31)).toBe(0);
    expect(autoPalette(32)).toBe(1);
    expect(autoPalette(32 * PALETTES.length)).toBe(0); // wraps around
    expect(autoPalette(-4)).toBe(0); // count-in before the first beat
  });

  it('blends between the two colours across a fixture', () => {
    const p = byName('Copper');
    const mid = paletteColor(p, 0.5);
    for (let k = 0; k < 3; k++) expect(mid[k]).toBeCloseTo((p.a[k] + p.b[k]) / 2);
  });

  it('gives split palettes (Neon) one colour or the other, alternating, never the grey midpoint', () => {
    const p = byName('Neon');
    expect(p.split).toBe(1);
    expect(paletteColor(p, 0.5, 0)).toEqual([...p.a]);
    expect(paletteColor(p, 0.5, 1)).toEqual([...p.b]);
    expect(paletteColor(p, 0.3, 4)).toEqual([...p.a]);
    // A beam drawn in a pure colour keeps it, whatever its parity.
    paletteColor(p, 0, 1).forEach((v, k) => expect(v).toBeCloseTo(p.a[k]));
    paletteColor(p, 1, 0).forEach((v, k) => expect(v).toBeCloseTo(p.b[k]));
  });
});
