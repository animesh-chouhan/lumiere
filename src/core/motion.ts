// Beam movement: how the virtual laser fixtures pan and scan, locked to the beat.
//
// Modelled on how laser shows are programmed (e.g. Pangolin BEYOND live effects):
// every movement is an oscillator whose period is a whole number of beats, and
// multi-beam looks come from giving each beam (or fixture) a phase offset rather
// than independent motion. Speed changes shift phase, so here they only happen on
// phrase boundaries (every 8 beats), where every allowed period (2, 4, 8 beats)
// is back at phase zero, and any change is cross-faded over one beat as well.

export const MOTIONS = ['PAN', 'SCAN', 'STEP', 'MIRROR'] as const;
export type MotionName = (typeof MOTIONS)[number];

export const MOTION_INFO: Record<MotionName, string> = {
  PAN: 'Whole fixture sweeps side to side in unison',
  SCAN: 'Beams sweep one after another in a travelling wave',
  STEP: 'Aim snaps to a new position on the beat, then holds',
  MIRROR: 'Left and right move as mirror images (scissor)',
};

/** Size of the per-beam offset array (the largest beam count of any pattern). */
export const MAX_BEAMS = 24;
/** Beats per phrase: speed and AUTO choices only change on these boundaries. */
export const PHRASE = 8;

/**
 * How a pattern's beams are arranged: `groups` fixtures of `perGroup` beams, beam k = g * perGroup + i.
 * Offsets are screen-space (for angles, positive = anticlockwise). Odd fixtures are the mirror image
 * of even ones, with their beam order reversed, so the mirror of beam i is beam perGroup-1-i, negated.
 */
export interface MotionLayout {
  groups: number;
  perGroup: number;
}

export interface MotionConfig {
  motion: number; // index into MOTIONS
  /** Beats per full oscillation (PAN, SCAN, MIRROR). */
  period: number;
  /** Beats per position (STEP). */
  step: number;
}

/** Authored STEP positions for one phrase, left/right alternation that resolves to centre. */
const STEP_SEQ = [-1, 1, -0.5, 0.5, -1, 1, 0, 0];
const TAU = Math.PI * 2;

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const smoothstep = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** STEP position at beat b: eases quickly to each new target and holds it for the rest of the step. */
function stepPos(b: number, step: number): number {
  const slots = PHRASE / step;
  const n = Math.floor(b / step);
  const target = (k: number) => STEP_SEQ[mod(k, slots)]; // 2-beat steps use the first half: L, R, l, r
  const frac = (b - n * step) / step;
  const move = Math.min(1, (frac * step) / 0.3); // 0.3 beats to arrive, whatever the step length
  return target(n - 1) + (target(n) - target(n - 1)) * easeOutCubic(move);
}

/**
 * Offset of beam `i` in group `g` at beat position `b`, roughly in -1..1.
 * The pattern decides what an offset means (angle, height, rotation) and its scale.
 */
export function beamOffset(cfg: MotionConfig, b: number, g: number, i: number, layout: MotionLayout): number {
  const u = layout.perGroup > 1 ? i / (layout.perGroup - 1) : 0.5; // 0..1 across the group
  const side = g % 2 === 0 ? 1 : -1; // odd fixtures move as the mirror image
  const phase = b / cfg.period;
  switch (MOTIONS[cfg.motion]) {
    case 'PAN':
      return Math.sin(TAU * phase);
    case 'SCAN': {
      // Each beam one slot later than the last, across all fixtures, so the wave runs fixture
      // to fixture and the first and last beams never move in lockstep.
      const along = (g * layout.perGroup + i) / Math.max(1, layout.groups * layout.perGroup);
      return 0.75 * Math.sin(TAU * (phase - along));
    }
    case 'STEP':
      return side * stepPos(b, cfg.step);
    case 'MIRROR':
      // Symmetric about the centre: beam i and its mirror partner get opposite offsets.
      return (u * 2 - 1) * Math.sin(TAU * phase);
    default:
      return 0;
  }
}

/** Fixture-level position at beat b (for single moving elements such as a scanning bar), -1..1. */
export function fixtureOffset(cfg: MotionConfig, b: number): number {
  const name = MOTIONS[cfg.motion];
  if (name === 'STEP') return stepPos(b, cfg.step);
  return Math.sin((TAU * b) / cfg.period);
}

/** Speed for a section energy: half time in breakdowns, double time in drops. */
export function speedFor(energy: number): { period: number; step: number } {
  if (energy < 0.35) return { period: 8, step: 2 };
  if (energy < 0.8) return { period: 4, step: 2 };
  return { period: 2, step: 1 };
}

/**
 * AUTO choice for a phrase: slow pans in breakdowns, scans in builds, alternating snaps and
 * mirrors in drops. When the drop is a locked, hypnotic loop (trance >= 0.85) the mirrors
 * give way to rolling waves: the light rolls with the groove for a phrase, then punches it.
 */
export function autoMotion(energy: number, phrase: number, trance = 0): number {
  if (energy < 0.35) return MOTIONS.indexOf('PAN');
  if (energy < 0.8) return MOTIONS.indexOf('SCAN');
  if (trance >= 0.85) return MOTIONS.indexOf(mod(phrase, 2) === 0 ? 'STEP' : 'SCAN');
  return MOTIONS.indexOf(mod(phrase, 2) === 0 ? 'STEP' : 'MIRROR');
}

/**
 * Runs the movement for one renderer. Feed it the audio's beat position every frame;
 * read `offsets` (per beam) and `pan` (per fixture) afterwards.
 */
export class MotionEngine {
  readonly offsets = new Float32Array(MAX_BEAMS);
  pan = 0;
  /** Beat position actually used for movement: follows the audio, never runs backwards, never jumps. */
  beats = 0;

  private cur: MotionConfig = { motion: 0, period: 8, step: 2 };
  private prev: MotionConfig = { ...this.cur };
  private changeBeat = -Infinity;
  private phrase = -1;
  private setting = -2;
  private energy = 0.5;
  private amp = 0;
  private started = false;

  /** Motion index on air now (the AUTO choice when auto). */
  get motion(): number {
    return this.cur.motion;
  }

  /** Jumps the smoothed section energy to `energy` (a new section has just started). */
  snapEnergy(energy: number): void {
    if (Number.isFinite(energy)) this.energy = energy;
  }

  reset(): void {
    this.started = false;
    this.phrase = -1;
    this.changeBeat = -Infinity;
  }

  /**
   * @param target the audio's beat position (whole beats counted + fraction toward the next)
   * @param setting motion index, or -1 for AUTO
   * @param amount operator movement size, 0 = still
   * @param trance 0..1 how hypnotically the groove repeats (steers the AUTO choice in drops)
   */
  update(dt: number, target: number, bpm: number, energy: number, setting: number, amount: number, layout: MotionLayout, trance = 0): void {
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (!Number.isFinite(target)) target = this.beats;
    if (!Number.isFinite(bpm) || bpm <= 0) bpm = 120;
    if (!Number.isFinite(energy)) energy = 0.5;

    // Beat follower: advances at tempo and is pulled toward the audio's position. Onsets
    // that arrive early or late bend the speed slightly instead of making beams jump.
    const err = target - this.beats;
    if (!this.started || Math.abs(err) > 4) {
      this.beats = target; // first frame, replay or seek
      this.started = true;
      this.changeBeat = -Infinity;
      this.energy = energy;
    } else {
      this.beats += Math.max(0, (dt * bpm) / 60 + err * (1 - Math.exp(-dt * 3)));
    }
    this.energy += (energy - this.energy) * (1 - Math.exp(-dt * 1.5));

    const b = this.beats;
    const phrase = Math.floor(b / PHRASE);
    if (phrase !== this.phrase || setting !== this.setting) {
      const next: MotionConfig = {
        motion: setting >= 0 && setting < MOTIONS.length ? setting : autoMotion(this.energy, phrase, trance),
        ...speedFor(this.energy),
      };
      const changed = next.motion !== this.cur.motion || next.period !== this.cur.period || next.step !== this.cur.step;
      if (changed) {
        // Cross-fade from what is on screen now; at a fresh start there is nothing to fade from.
        this.prev = this.phrase === -1 ? next : this.cur;
        this.cur = next;
        this.changeBeat = b;
      }
      this.phrase = phrase;
      this.setting = setting;
    }

    // Movement grows with the music: restrained in breakdowns, full size in drops.
    const ampTarget = Math.max(0, amount) * (0.45 + 0.55 * Math.min(1, Math.max(0, this.energy)));
    this.amp += (ampTarget - this.amp) * (1 - Math.exp(-dt * 3));

    const w = smoothstep(b - this.changeBeat);
    const k = this.amp;
    for (let g = 0, idx = 0; g < layout.groups; g++) {
      for (let i = 0; i < layout.perGroup && idx < MAX_BEAMS; i++, idx++) {
        const from = w < 1 ? beamOffset(this.prev, b, g, i, layout) : 0;
        this.offsets[idx] = k * (from + (beamOffset(this.cur, b, g, i, layout) - from) * w);
      }
    }
    const from = w < 1 ? fixtureOffset(this.prev, b) : 0;
    this.pan = k * (from + (fixtureOffset(this.cur, b) - from) * w);
  }
}
