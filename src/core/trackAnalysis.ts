import { OnsetDetector } from './beat';
import { analyzeStructure, type Structure } from './structure';

// Offline analysis of a whole music file. Because the full track is known in advance,
// beats and section energy are computed once, so every replay is identical and the
// visuals can even anticipate a drop (the energy curve is centred, not lagging).

export const ANALYSIS_FPS = 60;

export interface TrackAnalysis {
  duration: number;
  /** Normalized 0..1 envelopes, one value per 1/ANALYSIS_FPS s. */
  bass: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  level: Float32Array;
  /** Slow section energy 0..1 (quiet intro ~0, drops ~1). */
  energy: Float32Array;
  /** Onset times in seconds, ascending. */
  onsets: number[];
  bpm: number;
  /** Beat grid, sections, drops, drum pattern, trance and vocal (core/structure.ts). */
  structure: Structure;
}

/** Value below which `p` of the data lies (p in 0..1). */
function percentile(a: Float32Array, p: number): number {
  if (a.length === 0) return 0;
  const sorted = Float32Array.from(a).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function normalize(a: Float32Array, lo = 0, hiP = 0.97): Float32Array {
  const hi = percentile(a, hiP);
  const range = Math.max(hi - lo, 1e-6);
  return a.map((v) => Math.min(1, Math.max(0, (v - lo) / range)));
}

/**
 * Builds the analysis from per-frame RMS envelopes (any scale) and, optionally, the raw
 * vocal score from harmonicFrames().
 */
export function analyzeEnvelopes(env: { bass: Float32Array; mid: Float32Array; high: Float32Array; full: Float32Array; harmonic?: Float32Array }): TrackAnalysis {
  const n = env.full.length;
  const bass = normalize(env.bass);
  const mid = normalize(env.mid);
  const high = normalize(env.high);
  const level = normalize(env.full);

  const detector = new OnsetDetector(43, 1.4, 0.28, 0.03);
  const onsets: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / ANALYSIS_FPS;
    if (detector.push(bass[i] * 0.7 + mid[i] * 0.3, t)) onsets.push(t);
  }

  // Section energy (~3 s average that never crosses a section boundary, so a drop is a step
  // on its first beat), tempo from the fitted beat grid rather than onset spacing.
  const { energy, ...structure } = analyzeStructure({ bass, mid, high, level, harmonic: env.harmonic }, ANALYSIS_FPS);

  return { duration: n / ANALYSIS_FPS, bass, mid, high, level, energy, onsets, bpm: structure.grid.bpm, structure };
}

/** Index of the last onset at or before t, or -1. */
export function lastOnsetIndex(onsets: number[], t: number): number {
  let lo = 0, hi = onsets.length - 1, ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (onsets[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans;
}

/** RMS per analysis frame for one channel of samples. */
export function rmsFrames(samples: Float32Array, sampleRate: number): Float32Array {
  const hop = sampleRate / ANALYSIS_FPS;
  const frames = Math.floor(samples.length / hop);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const a = Math.floor(f * hop), b = Math.floor((f + 1) * hop);
    let s = 0;
    for (let i = a; i < b; i++) s += samples[i] * samples[i];
    out[f] = Math.sqrt(s / Math.max(1, b - a));
  }
  return out;
}
