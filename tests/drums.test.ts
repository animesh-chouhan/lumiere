import { describe, expect, it } from 'vitest';
import { GROOVES } from '../src/core/settings';
import { notesAt } from '../src/projector/drums';

const HOUSE = 0;
const bar = (b: number, g = HOUSE) => Array.from({ length: 16 }, (_, s) => notesAt(b * 16 + s, g));
const hits = (steps: { kick: number }[]) => steps.map((n, s) => (n.kick ? s : -1)).filter((s) => s >= 0);

describe('drum arrangement', () => {
  it('house drop bars are four-on-the-floor with claps on 2 and 4 and off-beat bass', () => {
    const steps = bar(8);
    expect(hits(steps)).toEqual([0, 4, 8, 12]);
    expect(steps.map((n, s) => (n.clap ? s : -1)).filter((s) => s >= 0)).toEqual([4, 12]);
    expect(steps.filter((n) => n.bass > 0)).toHaveLength(4);
    expect(steps[0].crash).toBe(true);
  });

  it('the house build starts sparse and the kick drops out right before the drop', () => {
    expect(bar(0).filter((n) => n.kick).length).toBe(2);
    expect(bar(0).every((n) => n.bass === 0 && n.clap === 0)).toBe(true);
    const last = bar(7);
    expect(last.slice(12).every((n) => n.kick === 0)).toBe(true);
    expect(last.slice(12).every((n) => n.snare > 0)).toBe(true); // snare roll into the drop
  });

  it('every groove repeats every 16 bars and handles negative steps', () => {
    GROOVES.forEach((_, g) => {
      for (let s = 0; s < 256; s += 7) expect(notesAt(s + 256, g)).toEqual(notesAt(s, g));
      expect(notesAt(-16, g)).toEqual(notesAt(240, g));
    });
  });

  it('auto changes groove every 16-bar form and visits them all', () => {
    const seen = GROOVES.map((_, f) => notesAt(f * 256, -1).groove);
    expect(seen).toEqual(GROOVES.map((_, g) => g));
    expect(notesAt(255, -1).groove).toBe(0);
    expect(notesAt(GROOVES.length * 256, -1).groove).toBe(0);
    expect(notesAt(-1, -1).groove).toBe(GROOVES.length - 1);
  });

  it('every groove keeps the shared form, so drums and visuals agree', () => {
    GROOVES.forEach((_, g) => {
      const drop = bar(8, g);
      expect(drop[0].kick, `groove ${g} kicks on the drop`).toBeGreaterThan(0);
      expect(drop[0].crash).toBe(true);
      expect(drop.some((n) => n.bass > 0), `groove ${g} has bass in the drop`).toBe(true);
      expect(bar(7, g).slice(12).every((n) => n.kick === 0 && n.snare > 0)).toBe(true);
      expect(bar(6, g)[0].riser).toBe(true);
    });
  });

  it('grooves actually differ, and each brings a melodic layer late in the drop', () => {
    const drops = GROOVES.map((_, g) => JSON.stringify(bar(12, g).map((n) => [n.kick, n.snare, n.clap, n.bass > 0])));
    expect(new Set(drops).size).toBe(GROOVES.length);
    GROOVES.forEach((_, g) => {
      const late = [12, 13, 14, 15].flatMap((b) => bar(b, g));
      expect(late.some((n) => n.lead > 0 || n.stab.length > 0), `groove ${g}`).toBe(true);
    });
  });

  it('notes stay in a sane range', () => {
    GROOVES.forEach((_, g) => {
      for (let s = 0; s < 256; s++) {
        const n = notesAt(s, g);
        for (const f of [n.bass, n.lead, n.tom, ...n.stab].filter((f) => f > 0)) {
          expect(f).toBeGreaterThan(30);
          expect(f).toBeLessThan(2000);
        }
        expect(n.leadVel).toBeLessThanOrEqual(1);
        expect([1, 2, 3]).toContain(n.hatRoll);
      }
    });
  });
});
