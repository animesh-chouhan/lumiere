// Operator-controlled show settings, sent from the studio to the projector.

import { MOTIONS } from './motion';

export const PATTERNS = ['FAN', 'CROSSFIRE', 'STAR', 'PRISM', 'TWIN', 'CHEVRON', 'BLADES'] as const;

/** Styles of the built-in drum machine. All share the 16-bar build and drop. */
export const GROOVES = ['HOUSE', 'TECHNO', 'BREAKS', 'HALFTIME', 'ELECTRO'] as const;
export const GROOVE_INFO: Record<(typeof GROOVES)[number], string> = {
  HOUSE: 'Four on the floor, off-beat bass and open hats, chord stabs late in the drop',
  TECHNO: 'Driving kick, rolling bass, ride and a squelchy acid line',
  BREAKS: 'Syncopated break with ghost snares, sub bass and tom fills',
  HALFTIME: 'Snare on beat 3, sliding 808 bass, hat rolls and a bell melody',
  ELECTRO: 'Bouncing octave bass and a bright arpeggio that opens through the build',
};
export interface Palette {
  name: string;
  /** Two colours the beams blend between. */
  a: readonly [number, number, number];
  b: readonly [number, number, number];
  /** 0 = beams use a..b; 1 = beams take a gradient of laser hues that rotates with the music. */
  spectrum: number;
  /** 0..1: the look snaps to a contrasting hue pair every bar (every beat in drops). */
  scramble: number;
  /** 1 = a contrasting pair: beams take a or b, alternating, since a blend of them is a grey midpoint. */
  split: number;
}

const pal = (name: string, a: Palette['a'], b: Palette['b'], spectrum = 0, scramble = 0, split = 0): Palette =>
  ({ name, a, b, spectrum, scramble, split });

export const PALETTES: readonly Palette[] = [
  // Accents are deep laser colours too, not pastels: pale tints read as washed-out white beams.
  pal('Copper', [1.0, 0.4, 0.05], [1.0, 0.66, 0.06]),
  pal('Ice', [0.05, 0.45, 1.0], [0.08, 0.85, 1.0]),
  pal('Laser green', [0.05, 1.0, 0.2], [0.5, 1.0, 0.05]),
  pal('Neon', [1.0, 0.08, 0.55], [0.1, 0.8, 1.0], 0, 0, 1),
  pal('Red', [1.0, 0.04, 0.03], [1.0, 0.35, 0.08]),
  pal('White', [0.85, 0.9, 1.0], [1.0, 0.92, 0.8]),
  pal('Noel', [1.0, 0.06, 0.08], [1.0, 0.72, 0.1]),
  pal('Violet', [0.5, 0.06, 1.0], [1.0, 0.1, 0.8]),
  pal('Spectrum', [1.0, 0.1, 0.1], [0.2, 0.3, 1.0], 1, 0),
  pal('Rave', [1.0, 0.0, 0.8], [0.0, 1.0, 0.6], 1, 1),
];

/** The hues RGB laser projectors make well, in colour-wheel order (same table as the shader). */
export const LASER_HUES: readonly (readonly [number, number, number])[] = [
  [1.0, 0.02, 0.03], // red
  [1.0, 0.42, 0.0], // amber
  [0.05, 1.0, 0.15], // green
  [0.0, 0.85, 1.0], // cyan
  [0.08, 0.2, 1.0], // blue
  [0.55, 0.08, 1.0], // violet
  [1.0, 0.04, 0.7], // magenta
];

/** Laser hue at h turns around the wheel, blended between neighbours. Same formula as the shader. */
export function laserHue(h: number): [number, number, number] {
  const x = (((h % 1) + 1) % 1) * LASER_HUES.length;
  const k = Math.floor(x);
  const t = x - k, s = t * t * (3 - 2 * t);
  const a = LASER_HUES[k], b = LASER_HUES[(k + 1) % LASER_HUES.length];
  return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * s) as [number, number, number];
}

/** Beats each palette holds when the palette is on auto: 8 bars, one musical phrase. */
export const PALETTE_CYCLE_BEATS = 32;

/** The auto palette at a beat: steps through PALETTES in order, one per PALETTE_CYCLE_BEATS. */
export function autoPalette(beatCount: number): number {
  const n = Math.floor(Math.max(0, beatCount) / PALETTE_CYCLE_BEATS);
  return n % PALETTES.length;
}

/**
 * Colour of beam number i at position t (0..1) across a fixture, for UI swatches. Split palettes
 * give an in-between beam a or b by its parity, as beamCol() does in the shader.
 */
export function paletteColor(p: Palette, t: number, i = 0): [number, number, number] {
  if (p.spectrum > 0) return laserHue(p.scramble > 0 ? (t < 0.5 ? 6 / 7 : 3 / 7) : t * 0.85);
  if (p.split > 0 && t > 0.02 && t < 0.98) return [...(i % 2 === 0 ? p.a : p.b)];
  return [0, 1, 2].map((i) => p.a[i] + (p.b[i] - p.a[i]) * t) as [number, number, number];
}

export type AudioSource = 'synthetic' | 'mic' | 'track';

/**
 * Internal resolution of the scene, as a fraction of the output framebuffer on each side.
 * Lower is faster: 0.75 shades about 56% of the pixels, 0.5 a quarter. The corner-pin pass
 * scales it up to the output; the calibration grid always renders at full resolution.
 */
export const RENDER_SCALES = [1, 0.75, 0.5] as const;

/**
 * Atmosphere layers of the PHOTON scene the operator can switch off for a cleaner, sharper
 * picture (projectors in a bright room, or a surface that already softens the image).
 * All on by default. The beam cores themselves are never switched off.
 */
export const EFFECTS = ['glow', 'haze', 'smoke', 'pulse', 'shockwave'] as const;
export type Effect = (typeof EFFECTS)[number];
export type Effects = Record<Effect, boolean>;
export const EFFECT_INFO: Record<Effect, { label: string; info: string }> = {
  glow: { label: 'Glow', info: 'Halo of scattered light hugging each beam. Off: hard-edged lines.' },
  haze: { label: 'Haze', info: 'Light filling the room: soft light sheets, emitter clouds and the tint each beam spreads. Off: black between beams.' },
  smoke: { label: 'Smoke', info: 'Billowing smoke the beams flare and fade through, with film grain. Off: even, still air.' },
  pulse: { label: 'Pulse', info: 'Beams thicken on the kick and at drops. Off: constant width.' },
  shockwave: { label: 'Shock', info: "Shockwave ring and room flash on a drop's first beat." },
};

export interface ShowSettings {
  /** Pattern index into PATTERNS, or -1 for auto: looks follow the music (see core/choreo.ts). */
  pattern: number;
  /** Palette index into PALETTES, or -1 to auto-cycle every 8 bars (see autoPalette). */
  palette: number;
  /** Overall brightness multiplier, 0..1.5. */
  intensity: number;
  /** Beam movement: index into MOTIONS, or -1 for AUTO (chosen per phrase from section energy). */
  motion: number;
  /** Size of beam movement, 0 (still) ..1.5. */
  motionAmount: number;
  audioSource: AudioSource;
  /** Tempo of the built-in beat. */
  bpm: number;
  /** Microphone sensitivity multiplier, 0.25..4. */
  micGain: number;
  /** Music-file playback volume 0..1, and whether it loops. */
  volume: number;
  loop: boolean;
  /** Play the built-in beat as audible drums through the output window. */
  beatSound: boolean;
  /** Drum machine style: index into GROOVES, or -1 to change style every 16 bars. */
  groove: number;
  /** Scene resolution as a fraction of the output (see RENDER_SCALES), 0.5..1. */
  renderScale: number;
  /** Atmosphere layers switched on (see EFFECTS). */
  effects: Effects;
}

export const DEFAULT_SETTINGS: ShowSettings = {
  pattern: -1,
  palette: -1,
  intensity: 1,
  motion: -1,
  motionAmount: 1,
  audioSource: 'synthetic',
  bpm: 124,
  micGain: 1,
  volume: 1,
  loop: true,
  beatSound: false,
  groove: -1,
  renderScale: 1,
  effects: { glow: true, haze: true, smoke: true, pulse: true, shockwave: true },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Missing or malformed effect flags keep their defaults, so settings saved before a flag existed still parse. */
function parseEffects(v: unknown): Effects {
  const e = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  const out = { ...DEFAULT_SETTINGS.effects };
  for (const k of EFFECTS) if (typeof e[k] === 'boolean') out[k] = e[k];
  return out;
}

/** Validates and clamps untrusted settings. Returns null if any field is missing or the wrong type. */
export function parseSettings(v: unknown): ShowSettings | null {
  if (typeof v !== 'object' || v === null) return null;
  const s = v as Record<string, unknown>;
  if (!isNum(s.pattern) || !isNum(s.palette) || !isNum(s.intensity) || !isNum(s.bpm) || !isNum(s.micGain)) return null;
  if (s.audioSource !== 'synthetic' && s.audioSource !== 'mic' && s.audioSource !== 'track') return null;
  const volume = isNum(s.volume) ? clamp(s.volume, 0, 1) : DEFAULT_SETTINGS.volume;
  const loop = typeof s.loop === 'boolean' ? s.loop : DEFAULT_SETTINGS.loop;
  const beatSound = typeof s.beatSound === 'boolean' ? s.beatSound : DEFAULT_SETTINGS.beatSound;
  const groove = isNum(s.groove) ? clamp(Math.round(s.groove), -1, GROOVES.length - 1) : DEFAULT_SETTINGS.groove;
  const motion = isNum(s.motion) ? clamp(Math.round(s.motion), -1, MOTIONS.length - 1) : DEFAULT_SETTINGS.motion;
  const motionAmount = isNum(s.motionAmount) ? clamp(s.motionAmount, 0, 1.5) : DEFAULT_SETTINGS.motionAmount;
  const renderScale = isNum(s.renderScale) ? clamp(s.renderScale, 0.5, 1) : DEFAULT_SETTINGS.renderScale;
  return {
    pattern: clamp(Math.round(s.pattern), -1, PATTERNS.length - 1),
    palette: clamp(Math.round(s.palette), -1, PALETTES.length - 1),
    intensity: clamp(s.intensity, 0, 1.5),
    motion,
    motionAmount,
    audioSource: s.audioSource,
    bpm: clamp(s.bpm, 60, 200),
    micGain: clamp(s.micGain, 0.25, 4),
    volume,
    loop,
    beatSound,
    groove,
    renderScale,
    effects: parseEffects(s.effects),
  };
}
