// Show choreography: when PHOTON changes look, how many beams it lights, when it blinks
// and when the accent colour flips. Rules measured from filmed club laser shows:
//
//  - Looks hold longer in breakdowns and change every bar or two in drops.
//  - Breakdowns use few beams (single beams, one or two small fans); drops fill the room.
//  - Between looks the lasers go dark for about half a beat, and the new look lands on the beat.
//  - In sparse, rhythmic passages the beams blink with the beat (on for the hit, dark after).
//  - Colour is a base hue plus one accent, and in drops the two swap every beat.
//
// Everything is a pure function of beat position and section energy, so a replayed track
// gets the same show.

/** Flashes per second above which blinking is unsafe for photosensitive viewers (WCAG 2.3.1). */
export const MAX_FLASH_HZ = 3;

export type EnergyBand = 'low' | 'mid' | 'high';

export function band(energy: number): EnergyBand {
  if (energy < 0.35) return 'low';
  if (energy < 0.8) return 'mid';
  return 'high';
}

/** Beats a look holds before the next one: long in breakdowns, short in drops. */
export function cueBeats(energy: number): number {
  return { low: 16, mid: 8, high: 4 }[band(energy)];
}

/** Fraction of each pattern's beams that are lit, 0.2..1. */
export function density(energy: number): number {
  const e = Math.min(1, Math.max(0, energy));
  return 0.2 + 0.8 * Math.min(1, e / 0.85);
}

/**
 * Whether beam `i` of `n` is lit at density `d`. Beams light from the centre outward, so a
 * sparse look stays symmetric and growing density adds beams on both sides at once.
 */
export function beamLit(i: number, n: number, d: number): boolean {
  if (n <= 1) return true;
  return Math.abs(i - (n - 1) / 2) <= (litCount(n, d) - 1) / 2 + 1e-6;
}

/** How many of `n` beams are lit at density `d`: same parity as n, so the lit set is centred. */
export function litCount(n: number, d: number): number {
  let count = Math.min(n, Math.max(1, Math.round(d * n)));
  if ((n - count) % 2 !== 0) count += 1;
  return Math.min(n, count);
}

/**
 * Brightness gate 0..1 at beat position `b`.
 *  - The last `gap` beats before a look change are dark, so the new look lands on the beat.
 *  - In mid-energy passages each beat lights for its first part and goes dark after it.
 * Blinks are never faster than MAX_FLASH_HZ: at high tempos they fall back to every other beat.
 */
export function gate(b: number, energy: number, bpm: number, nextChange: number, gap = 0.5): number {
  const toChange = nextChange - b;
  if (toChange > 0 && toChange <= gap) return 0;

  const e = Math.min(1, Math.max(0, energy));
  // Blinking belongs to sparse, rhythmic passages: off in breakdowns and in full drops.
  const amount = smooth(0.3, 0.45, e) * (1 - smooth(0.65, 0.8, e));
  if (amount <= 0) return 1;
  const beatsPerBlink = (bpm / 60) > MAX_FLASH_HZ ? 2 : 1;
  const phase = (((b / beatsPerBlink) % 1) + 1) % 1;
  const on = phase < 0.55 ? 1 : 0;
  return 1 - amount * (1 - on);
}

/**
 * Brightness gate in a passage of bass stabs (a rap over stop-start 808s), in place of gate():
 * the light punches to full on each stab and falls back to a base that rises with the vocal,
 * so it hits with the music instead of blinking on the grid. The analysis keeps stabs at least
 * 1/MAX_FLASH_HZ s apart (STAB_GAP in core/structure.ts). Look changes still go dark first.
 * @param stab 1 on a stab, decaying after it
 * @param vocal 0..1 vocal presence
 */
export function stabGate(b: number, nextChange: number, stab: number, vocal: number, gap = 0.5): number {
  const toChange = nextChange - b;
  if (toChange > 0 && toChange <= gap) return 0;
  const base = 0.2 + 0.5 * Math.min(1, Math.max(0, vocal));
  return base + (1 - base) * Math.min(1, Math.max(0, stab));
}

/** 1 when base and accent colours are swapped this beat (drops only), else 0. */
export function accentFlip(beatCount: number, energy: number): number {
  return band(energy) === 'high' && Math.floor(beatCount) % 2 === 1 ? 1 : 0;
}

/**
 * Pattern pools by energy: sparse looks for breakdowns, full looks for drops. Indices refer
 * to PATTERNS in settings.ts (FAN, CROSSFIRE, STAR, PRISM, TWIN, CHEVRON, BLADES).
 * BLADES (solid sheets) belongs to breaks and grooves, as in filmed shows; drops get line looks.
 */
export const POOLS: Record<EnergyBand, readonly number[]> = {
  low: [5, 0, 6],
  mid: [5, 0, 6, 1, 3],
  high: [4, 3, 2, 1],
};

/**
 * The look for cue number `cue` at this energy. Deterministic, and never the same as the
 * previous look when the pool has another choice.
 */
export function pickPattern(cue: number, energy: number, previous: number): number {
  const pool = POOLS[band(energy)];
  let p = pool[((cue % pool.length) + pool.length) % pool.length];
  if (p === previous && pool.length > 1) p = pool[(((cue + 1) % pool.length) + pool.length) % pool.length];
  return p;
}

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Superposition: the look layered on top of each pattern in drops, chosen so the two
 * complement each other (a centre look over an edge look, radial over linear).
 * Indexed by pattern: FAN, CROSSFIRE, STAR, PRISM, TWIN, CHEVRON, BLADES.
 */
export const LAYER_OF: readonly number[] = [3, 3, 1, 1, 3, 0, 1];

/** Second look to draw over `pattern` at this energy, or -1 for none (only in drops). */
export function layerFor(pattern: number, energy: number): number {
  if (band(energy) !== 'high') return -1;
  return LAYER_OF[pattern] ?? -1;
}

/** Bundle variation for look number `n`: 0 = parallel lines, 1 = fanned from one point. Alternates. */
export function variantFor(n: number): 0 | 1 {
  return (((Math.floor(n) % 2) + 2) % 2) as 0 | 1;
}

/**
 * How far a look has gone into its exit, 0..1, with `toChange` beats left before the next
 * look. Filmed shows end an accent look by folding it flat over the half beat before the dark
 * gap (gate()), so the light collapses into the black rather than just switching off.
 */
export function lookExit(toChange: number, gap = 0.5): number {
  if (!(toChange > 0)) return 0; // no change coming (operator look), or already past it
  return 1 - smooth(gap, gap + 0.5, toChange);
}

/**
 * BLADES arrives in steps on a new look: the lower pair on the beat, the side pair on the half
 * beat, the upper pair on the next beat. Returns the beats after the look starts at which a
 * blade on `tier` (-1 lower, 0 side, 1 upper) lights.
 */
export function bladeEntry(tier: -1 | 0 | 1): number {
  return (tier + 1) * 0.5;
}

// ---------------------------------------------------------------------------------------
// Drops and the opening. The music file is analysed in advance (core/structure.ts), so the
// show can see a drop coming: tension builds over the two bars before it, the light goes
// dark for half a beat, and the drop lands with a burst on its first beat.

/** How the opening looks at one moment (see introLook). */
export interface IntroLook {
  /** How far the beams reach from their emitters, screen units (4 = off screen). */
  reach: number;
  /** Multiplier on the fan's spread, 0 = all beams on one line. */
  spread: number;
  /** Fraction of beams lit. */
  density: number;
  /** Strength of the corner fixtures layered on top. */
  layerGain: number;
}

/**
 * The opening before the first drop, as a story told by one fixture:
 *  1. A single beam draws itself up out of the dark (reach grows from the emitter).
 *  2. It splits into a fan that opens beam by beam (spread and density grow).
 *  3. Corner fixtures join in, faintly (layer).
 *  4. Build: the fan closes back into one tight beam; the corners drop out.
 * @param p 0..1 through the intro
 * @param build 0..1 tension before the drop
 */
export function introLook(p: number, build: number): IntroLook {
  p = Math.min(1, Math.max(0, p));
  build = Math.min(1, Math.max(0, build));
  const reach = 0.05 + 3.95 * Math.pow(smooth(0, 0.16, p), 1.6);
  return {
    reach,
    spread: smooth(0.12, 0.6, p) * buildSpread(build),
    density: 0.12 + 0.88 * smooth(0.15, 0.75, p),
    layerGain: smooth(0.4, 0.6, p) * 0.45 * (1 - smooth(0, 0.6, build)),
  };
}

/** Multiplier on beam spread while tension builds: the look closes to a single line. */
export function buildSpread(build: number): number {
  const b = Math.min(1, Math.max(0, build));
  return 1 - 0.88 * Math.pow(b, 1.5);
}

/** True in the dark gap just before a drop, so the drop lands out of black. */
export function dropGap(toDrop: number, gap = 0.5): boolean {
  return toDrop > 0 && toDrop <= gap;
}

/** Look a drop lands on, by drop number (1 = first): an explosion, then varied. */
export const IMPACT_LOOKS: readonly number[] = [2, 4, 3, 1]; // STAR, TWIN, PRISM, CROSSFIRE

export function impactLook(drop: number): number {
  const n = IMPACT_LOOKS.length;
  return IMPACT_LOOKS[(((Math.floor(drop) - 1) % n) + n) % n];
}
