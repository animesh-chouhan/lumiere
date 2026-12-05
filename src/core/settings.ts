// Operator-controlled show settings, sent from the studio to the projector.

import { MOTIONS } from './motion';

export const PATTERNS = ['FAN', 'CROSSFIRE', 'STAR', 'PRISM', 'TWIN', 'CHEVRON'] as const;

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
}

const pal = (name: string, a: Palette['a'], b: Palette['b'], spectrum = 0, scramble = 0): Palette => ({ name, a, b, spectrum, scramble });

export const PALETTES: readonly Palette[] = [
  pal('Copper', [1.0, 0.42, 0.12], [1.0, 0.78, 0.45]),
  pal('Ice', [0.2, 0.6, 1.0], [0.75, 0.95, 1.0]),
  pal('Laser green', [0.05, 1.0, 0.3], [0.55, 1.0, 0.25]),
  pal('Neon', [1.0, 0.08, 0.55], [0.1, 0.8, 1.0]),
  pal('Red', [1.0, 0.04, 0.03], [1.0, 0.35, 0.08]),
  pal('White', [0.85, 0.9, 1.0], [1.0, 0.92, 0.8]),
  pal('Noel', [1.0, 0.06, 0.08], [1.0, 0.8, 0.3]),
  pal('Violet', [0.5, 0.15, 1.0], [1.0, 0.45, 0.9]),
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

/** Colour of the beam at position t (0..1) across a fixture, for UI swatches. */
export function paletteColor(p: Palette, t: number): [number, number, number] {
  if (p.spectrum > 0) return laserHue(p.scramble > 0 ? (t < 0.5 ? 6 / 7 : 3 / 7) : t * 0.85);
  return [0, 1, 2].map((i) => p.a[i] + (p.b[i] - p.a[i]) * t) as [number, number, number];
}

export type AudioSource = 'synthetic' | 'mic' | 'track';

/**
 * Internal resolution of the scene, as a fraction of the output framebuffer on each side.
 * Lower is faster: 0.75 shades about 56% of the pixels, 0.5 a quarter. The corner-pin pass
 * scales it up to the output; the calibration grid always renders at full resolution.
 */
export const RENDER_SCALES = [1, 0.75, 0.5] as const;

export interface ShowSettings {
  /** Pattern index into PATTERNS, or -1 for auto: looks follow the music (see core/choreo.ts). */
  pattern: number;
  /** Palette index into PALETTES, or -1 to auto-cycle every 16 bars. */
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
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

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
  };
}
