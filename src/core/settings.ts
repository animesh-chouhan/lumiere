// Operator-controlled show settings, sent from the studio to the projector.

export const PATTERNS = ['FAN', 'CROSSFIRE', 'STAR', 'SCANNER'] as const;
export const PALETTES = [
  { name: 'Copper', a: [1.0, 0.42, 0.12], b: [1.0, 0.78, 0.45] },
  { name: 'Ice', a: [0.2, 0.6, 1.0], b: [0.75, 0.95, 1.0] },
  { name: 'Laser green', a: [0.05, 1.0, 0.3], b: [0.55, 1.0, 0.25] },
  { name: 'Neon', a: [1.0, 0.08, 0.55], b: [0.1, 0.8, 1.0] },
  { name: 'Red', a: [1.0, 0.04, 0.03], b: [1.0, 0.35, 0.08] },
  { name: 'White', a: [0.85, 0.9, 1.0], b: [1.0, 0.92, 0.8] },
  { name: 'Noel', a: [1.0, 0.06, 0.08], b: [1.0, 0.8, 0.3] },
  { name: 'Violet', a: [0.5, 0.15, 1.0], b: [1.0, 0.45, 0.9] },
] as const;

export type AudioSource = 'synthetic' | 'mic' | 'track';

export interface ShowSettings {
  /** Pattern index into PATTERNS, or -1 to auto-cycle every 8 bars. */
  pattern: number;
  /** Palette index into PALETTES, or -1 to auto-cycle every 16 bars. */
  palette: number;
  /** Overall brightness multiplier, 0..1.5. */
  intensity: number;
  audioSource: AudioSource;
  /** Tempo of the built-in beat. */
  bpm: number;
  /** Microphone sensitivity multiplier, 0.25..4. */
  micGain: number;
  /** Music-file playback volume 0..1, and whether it loops. */
  volume: number;
  loop: boolean;
}

export const DEFAULT_SETTINGS: ShowSettings = {
  pattern: -1,
  palette: -1,
  intensity: 1,
  audioSource: 'synthetic',
  bpm: 124,
  micGain: 1,
  volume: 1,
  loop: true,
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
  return {
    pattern: clamp(Math.round(s.pattern), -1, PATTERNS.length - 1),
    palette: clamp(Math.round(s.palette), -1, PALETTES.length - 1),
    intensity: clamp(s.intensity, 0, 1.5),
    audioSource: s.audioSource,
    bpm: clamp(s.bpm, 60, 200),
    micGain: clamp(s.micGain, 0.25, 4),
    volume,
    loop,
  };
}
