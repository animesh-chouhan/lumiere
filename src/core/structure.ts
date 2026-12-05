// Music structure: what a lighting designer listens for, found once per music file.
//
//  - Beat grid: tempo and phase by autocorrelation, numbered so the first drop starts a
//    32-beat phrase (so 8- and 16-beat looks line up with the music's own phrases).
//  - Drops: the bass slams in after a quieter passage, weighted by how long that passage was
//    (a drop out of a breakdown outweighs the beat returning after a one-bar cut).
//  - Stabs: strong bass hits in a break or groove, e.g. a rap over stop-start 808s.
//  - Sections: intro, build (the two bars before a drop), drop, break (bass out),
//    groove (kick without the full bass, e.g. a rap verse), outro.
//  - Drum pattern: kick, snare and hat strength on every 16th-note step.
//  - Trance: how exactly each bar repeats the bars before it (hypnotic loops score high).
//  - Vocal: harmonic energy in the voice band, high while someone sings or raps.
//
// Everything is a pure function of the file, so every replay gets the same show.
// No imports: this module also runs under plain Node for offline checks.

export const SECTION_KINDS = ['intro', 'build', 'drop', 'break', 'groove', 'outro'] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export interface Section {
  kind: SectionKind;
  /** Seconds. */
  start: number;
  end: number;
}

/** Beat n falls at t0 + n * period seconds. t0 <= 0, so beat positions in the track are >= 0. */
export interface BeatGrid {
  bpm: number;
  period: number;
  t0: number;
}

export interface Structure {
  grid: BeatGrid;
  sections: Section[];
  /** Seconds where a drop lands, ascending. */
  drops: number[];
  /**
   * How big a moment each drop is, 0.45..1 (same order as drops). A drop out of a long quieter
   * passage is 1; the beat coming back after a one-bar cut, as grime and rap tracks do every
   * phrase, is about half, so the big drops still stand out.
   */
  dropWeight: number[];
  /**
   * Seconds of bass stabs in passages without the full bass (break, groove): a rap over
   * stop-start 808s. Only passages with at least STAB_MIN of them, and never closer than
   * STAB_GAP s, so light that punches on each one stays under 3 flashes a second.
   */
  stabs: number[];
  /** 0..1 per analysis frame. */
  vocal: Float32Array;
  /** Seconds where vocals come in after a gap. */
  vocalIn: number[];
  /** Hit strength 0..1 per 16th-note step, step s at t0 + s * period / 4. */
  kick: Float32Array;
  snare: Float32Array;
  hat: Float32Array;
  /** 0..1 per bar (bar m = beats 4m..4m+3). */
  trance: Float32Array;
}

/** Beats over which tension rises before a drop (two bars). */
export const BUILD_BEATS = 8;
/** Beats over which a drop's impact fades. */
export const IMPACT_BEATS = 2;
/** Beats before a drop looked at to weigh it: how much of the last phrase was quieter. */
export const WEIGHT_BEATS = 32;
/** Fewest stabs that make a passage a stab passage. */
export const STAB_MIN = 3;
/** Shortest time between two stabs, in seconds (1 / 3 Hz, the photosensitive flash limit). */
export const STAB_GAP = 1 / 3;
/** 16th-step kick strength (0..1) that counts as a stab. */
const STAB_LEVEL = 0.6;
/** Beats over which the light falls back after a stab (time constant). */
const STAB_DECAY = 0.45;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function percentile(a: ArrayLike<number>, p: number): number {
  if (a.length === 0) return 0;
  const sorted = Float32Array.from(a).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

/** Centred moving average over `radius` samples each side, within [a, b). */
function smoothRange(src: Float32Array, out: Float32Array, a: number, b: number, radius: number): void {
  let sum = 0, count = 0;
  for (let i = a; i < Math.min(a + radius, b); i++) { sum += src[i]; count++; }
  for (let i = a; i < b; i++) {
    const add = i + radius, drop = i - radius - 1;
    if (add < b) { sum += src[add]; count++; }
    if (drop >= a) { sum -= src[drop]; count--; }
    out[i] = sum / Math.max(1, count);
  }
}

/** Positive frame-to-frame rise of an envelope. */
export function rise(env: Float32Array): Float32Array {
  const out = new Float32Array(env.length);
  for (let i = 1; i < env.length; i++) out[i] = Math.max(0, env[i] - env[i - 1]);
  return out;
}

/**
 * Tempo in BPM from an onset-strength signal (autocorrelation). The coarse search scores
 * half, one and two beats ahead: the half-beat term (hats, offbeats) keeps a syncopated
 * bass line from pulling the answer to 2/3 of the tempo. The fine search scores one, four
 * and eight beats ahead, where a small tempo error has added up enough to show.
 */
export function estimateTempo(flux: Float32Array, fps: number, lo = 85, hi = 175): number {
  const n = flux.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += flux[i];
  mean /= Math.max(1, n);
  const z = flux.map((v) => v - mean);
  const at = (x: number) => {
    const i = Math.floor(x), f = x - i;
    return i + 1 < n ? z[i] * (1 - f) + z[i + 1] * f : 0;
  };
  const score = (bpm: number, terms: readonly (readonly [number, number])[]) => {
    const lag = (60 * fps) / bpm;
    const end = Math.floor(n - terms[terms.length - 1][0] * lag - 2);
    if (end <= 0) return -Infinity;
    let s = 0;
    for (let i = 0; i < end; i++) {
      let acc = 0;
      for (const [m, w] of terms) acc += w * at(i + m * lag);
      s += z[i] * acc;
    }
    return s / end;
  };
  const COARSE = [[0.5, 0.5], [1, 1], [2, 0.5]] as const;
  const FINE = [[1, 1], [4, 1], [8, 1]] as const;
  let best = -Infinity, bpm = 120;
  for (let b = lo; b <= hi; b += 0.5) {
    const s = score(b, COARSE);
    if (s > best) { best = s; bpm = b; }
  }
  const coarse = bpm;
  best = -Infinity;
  for (let b = Math.max(lo, coarse - 1.5); b <= Math.min(hi, coarse + 1.5); b += 0.02) {
    const s = score(b, FINE);
    if (s > best) { best = s; bpm = b; }
  }
  return bpm;
}

/** How well a beat comb (period and phase in frames) lines up with the onsets. */
function combScore(flux: Float32Array, P: number, ph: number): number {
  let s = 0;
  for (let x = ph; x < flux.length - 1; x += P) {
    const i = Math.round(x);
    s += flux[i] + 0.5 * ((flux[i - 1] ?? 0) + (flux[i + 1] ?? 0));
  }
  return s;
}

/** Time (0..period s) of the beat comb that best matches the onsets. */
export function beatPhase(flux: Float32Array, fps: number, period: number): number {
  const P = period * fps;
  let best = -1, bestPh = 0;
  for (let ph = 0; ph < P; ph += 0.25) {
    const s = combScore(flux, P, ph);
    if (s > best) { best = s; bestPh = ph; }
  }
  return bestPh / fps;
}

/**
 * Tempo and phase fitted together: over a whole track a tempo error of 0.1 BPM moves the
 * last beats by a large part of a beat, so the comb that stays on the kicks from start to
 * end pins the tempo much more tightly than autocorrelation alone.
 */
export function fitGrid(flux: Float32Array, fps: number, bpm: number, range = 0.4): { bpm: number; phase: number } {
  let best = -1, bestBpm = bpm, bestPh = 0;
  for (let b = bpm - range; b <= bpm + range + 1e-9; b += 0.01) {
    const P = (60 * fps) / b;
    for (let ph = 0; ph < P; ph += 0.5) {
      const s = combScore(flux, P, ph);
      if (s > best) { best = s; bestBpm = b; bestPh = ph; }
    }
  }
  // Finer phase at the chosen tempo.
  const P = (60 * fps) / bestBpm;
  for (let ph = Math.max(0, bestPh - 0.5); ph <= bestPh + 0.5; ph += 0.1) {
    const s = combScore(flux, P, ph);
    if (s > best) { best = s; bestPh = ph; }
  }
  return { bpm: bestBpm, phase: bestPh / fps };
}

export const beatAt = (g: BeatGrid, t: number) => (t - g.t0) / g.period;
export const timeOfBeat = (g: BeatGrid, b: number) => g.t0 + b * g.period;

/** Mean of `env` over each beat [k, k+1) of the grid, for beats 0..count-1. */
function perBeat(env: Float32Array, fps: number, g: BeatGrid, count: number): Float32Array {
  const out = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const a = Math.max(0, Math.round(timeOfBeat(g, k) * fps));
    const b = Math.min(env.length, Math.round(timeOfBeat(g, k + 1) * fps));
    let s = 0;
    for (let i = a; i < b; i++) s += env[i];
    out[k] = b > a ? s / (b - a) : 0;
  }
  return out;
}

type Level = 0 | 1 | 2; // bass out, kick without full bass, full bass
interface Run { level: Level; start: number; end: number } // beats

/**
 * Splits the track into runs of bass level, one value per beat, then folds away runs too
 * short to be sections: a lone loud beat in a breakdown or one quiet beat in a drop.
 */
function bassRuns(B: Float32Array, first: number): Run[] {
  const ref = percentile(B.subarray(first), 0.9) || 1;
  const lv: Level[] = Array.from(B, (v) => (v >= 0.68 * ref ? 2 : v >= 0.28 * ref ? 1 : 0));
  // A beat between two beats of one level takes that level (the kick may skip a beat).
  for (let k = first + 1; k < lv.length - 1; k++) if (lv[k - 1] === lv[k + 1] && lv[k] !== lv[k - 1]) lv[k] = lv[k - 1];
  let runs: Run[] = [];
  for (let k = first; k < lv.length; k++) {
    const last = runs[runs.length - 1];
    if (last && last.level === lv[k]) last.end = k + 1;
    else runs.push({ level: lv[k], start: k, end: k + 1 });
  }
  // Full bass for under two bars is a fill or a stab, not a drop.
  const minLen = (r: Run) => (r.level === 0 ? 2 : r.level === 2 ? 8 : 4);
  for (;;) {
    let worst = -1;
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      if (runs.length > 1 && r.end - r.start < minLen(r) && (worst < 0 || r.end - r.start < runs[worst].end - runs[worst].start)) worst = i;
    }
    if (worst < 0) break;
    const r = runs[worst];
    const prev = runs[worst - 1], next = runs[worst + 1];
    if (r.level === 2 && r.end - r.start >= 4) {
      r.level = 1; // a short burst of full bass between quieter parts is part of the groove
    } else {
      const into = !prev ? next : !next ? prev : prev.end - prev.start >= next.end - next.start ? prev : next;
      if (into === prev) prev.end = r.end;
      else next.start = r.start;
      runs.splice(worst, 1);
    }
    // Neighbours of the same level join up.
    runs = runs.reduce<Run[]>((acc, x) => {
      const l = acc[acc.length - 1];
      if (l && l.level === x.level) l.end = x.end;
      else acc.push({ ...x });
      return acc;
    }, []);
  }
  return runs;
}

/** Radix-2 FFT in place. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, half = len >> 1;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi;
        re[a] += vr; im[a] += vi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/**
 * Raw vocal score per frame: the share of 250..3500 Hz energy that sits in sharp spectral
 * peaks (the harmonics of a voice). Drums and noise spread energy evenly; pads score in
 * between. One value per 1/fps s, to line up with the other envelopes.
 */
export function harmonicFrames(samples: Float32Array, sampleRate: number, fps: number, every = 3): Float32Array {
  const N = 2048;
  const hop = sampleRate / fps;
  const frames = Math.floor(samples.length / hop);
  const out = new Float32Array(frames);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float64Array(N), im = new Float64Array(N), mag = new Float64Array(N / 2);
  const hz = sampleRate / N;
  const k0 = Math.max(4, Math.ceil(250 / hz)), k1 = Math.min(N / 2 - 4, Math.floor(3500 / hz));
  // The vocal score is smoothed over ~0.4 s later, so every third frame is plenty.
  for (let f = 0; f < frames; f += every) {
    const o = Math.floor(f * hop + hop / 2 - N / 2);
    for (let i = 0; i < N; i++) {
      const j = o + i;
      re[i] = j >= 0 && j < samples.length ? samples[j] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = k0 - 3; k <= k1 + 3; k++) mag[k] = Math.hypot(re[k], im[k]);
    let band = 0, peaks = 0;
    for (let k = k0; k <= k1; k++) {
      const e = mag[k] * mag[k];
      band += e;
      if (mag[k] > mag[k - 1] && mag[k] > mag[k + 1] && mag[k] > mag[k - 3] + mag[k + 3]) peaks += e;
    }
    const v = band > 1e-10 ? peaks / band : 0;
    for (let j = f; j < Math.min(frames, f + every); j++) out[j] = v;
  }
  return out;
}

export interface StructureInput {
  /** Normalized 0..1 envelopes at `fps`. */
  bass: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  level: Float32Array;
  /** Raw output of harmonicFrames, if available. */
  harmonic?: Float32Array;
}

export function analyzeStructure(env: StructureInput, fps: number): Structure & { energy: Float32Array } {
  const n = env.level.length;
  const duration = n / fps;
  const bassRise = rise(env.bass), midRise = rise(env.mid), highRise = rise(env.high);
  const flux = bassRise.map((v, i) => v + 0.5 * midRise[i] + 0.5 * highRise[i]);

  // Beat grid. Phase from the bass where there is any (kicks are the clearest beat marker).
  let bassSum = 0;
  for (let i = 0; i < n; i++) bassSum += env.bass[i];
  const fit = fitGrid(bassSum / Math.max(1, n) > 0.05 ? bassRise : flux, fps, estimateTempo(flux, fps));
  const bpm = fit.bpm;
  const period = 60 / bpm;
  const phase = fit.phase;
  let grid: BeatGrid = { bpm, period, t0: phase - Math.ceil(phase / period) * period };

  const beatsIn = (g: BeatGrid) => Math.max(0, Math.floor(beatAt(g, duration)));
  let count = beatsIn(grid);
  let first = Math.max(0, Math.ceil(beatAt(grid, 0)));
  let runs = bassRuns(perBeat(env.bass, fps, grid, count), first);

  // Renumber so the first drop (or, without one, the loudest beat of the bar) opens a 32-beat phrase.
  const firstDrop = runs.findIndex((r, i) => i > 0 && r.level === 2 && runs[i - 1].level < 2);
  let anchor: number;
  if (firstDrop >= 0) anchor = runs[firstDrop].start;
  else {
    const B = perBeat(env.bass, fps, grid, count);
    const sums = [0, 0, 0, 0];
    for (let k = first; k < count; k++) sums[k % 4] += B[k];
    anchor = sums.indexOf(Math.max(...sums));
  }
  const tAnchor = timeOfBeat(grid, anchor);
  const phrase = 32 * period;
  grid = { bpm, period, t0: tAnchor - Math.ceil(Math.max(0, tAnchor) / phrase + 1e-9) * phrase };
  if (grid.t0 > 0) grid.t0 -= phrase;
  count = beatsIn(grid);
  first = Math.max(0, Math.ceil(beatAt(grid, 0) - 1e-6));
  runs = bassRuns(perBeat(env.bass, fps, grid, count), first);

  // Sections from runs, with the two bars before each drop carved out as the build.
  const sec: { kind: SectionKind; start: number; end: number }[] = []; // in beats
  const dropBeats: number[] = [];
  runs.forEach((r, i) => {
    let kind: SectionKind = r.level === 2 ? 'drop' : r.level === 1 ? 'groove' : 'break';
    if (r.level === 0 && i === 0) kind = 'intro';
    else if (r.level === 0 && i === runs.length - 1) kind = 'outro';
    const next = runs[i + 1];
    if (r.level === 2 && i > 0) dropBeats.push(r.start);
    if (next && next.level === 2 && r.level < 2 && kind !== 'break' && r.end - r.start > BUILD_BEATS + 2) {
      sec.push({ kind, start: r.start, end: r.end - BUILD_BEATS });
      sec.push({ kind: 'build', start: r.end - BUILD_BEATS, end: r.end });
    } else sec.push({ kind, start: r.start, end: r.end });
  });
  const toTime = (b: number) => clamp01(timeOfBeat(grid, b) / duration) * duration;
  const sections: Section[] = sec.map((s, i) => ({
    kind: s.kind,
    start: i === 0 ? 0 : toTime(s.start),
    end: i === sec.length - 1 ? duration : toTime(s.end),
  }));
  const drops = dropBeats.map((b) => timeOfBeat(grid, b));
  // Drop weight: how much of the phrase before each drop was not a drop. Beats before the track
  // starts count as quiet, so a drop after a short intro is still a full drop.
  const dropWeight = dropBeats.map((db) => {
    let loud = 0;
    for (const x of sec) if (x.kind === 'drop') loud += Math.max(0, Math.min(x.end, db) - Math.max(x.start, db - WEIGHT_BEATS));
    const q = clamp01((1 - loud / WEIGHT_BEATS - 0.1) / 0.65);
    return 0.45 + 0.55 * q * q * (3 - 2 * q);
  });

  // Section energy: level smoothed within each section, never across a boundary, so a drop
  // reads as a step on its first beat rather than a ramp that starts early.
  const smoothed = new Float32Array(n);
  const bounds = [0];
  for (const s of sections) if (s.kind !== 'build' && s.start > 0) bounds.push(Math.round(s.start * fps));
  bounds.push(n);
  for (let i = 0; i + 1 < bounds.length; i++) smoothRange(env.level, smoothed, bounds[i], bounds[i + 1], Math.round(fps * 1.5));
  const lo = percentile(smoothed, 0.05), hi = percentile(smoothed, 0.95);
  const energy = smoothed.map((v) => clamp01((v - lo) / Math.max(1e-6, hi - lo)));
  // Every drop plays as a drop (0.82..1), even a quieter first one, and nothing else does
  // (<= 0.78): the choreography's top band is reserved for the sections that earn it.
  for (const s of sections) {
    const a = Math.round(s.start * fps), b = Math.min(n, Math.round(s.end * fps));
    for (let i = a; i < b; i++) energy[i] = s.kind === 'drop' ? 0.82 + 0.18 * energy[i] : Math.min(0.78, energy[i]);
  }

  // Drum pattern: strongest rise of each band around each 16th-note step.
  const stepLen = period / 4;
  const steps = Math.max(0, Math.floor((duration - grid.t0) / stepLen));
  const hits = (r: Float32Array) => {
    const out = new Float32Array(steps);
    for (let s = 0; s < steps; s++) {
      const t = grid.t0 + s * stepLen;
      const a = Math.max(0, Math.floor((t - 0.3 * stepLen) * fps)), b = Math.min(n, Math.ceil((t + 0.6 * stepLen) * fps));
      let m = 0;
      for (let i = a; i < b; i++) m = Math.max(m, r[i]);
      out[s] = m;
    }
    const ref = percentile(out.filter((v) => v > 0), 0.9) || 1;
    return out.map((v) => clamp01(v / ref));
  };
  const kick = hits(bassRise), snare = hits(midRise), hat = hits(highRise);

  // Stabs: strong bass hits in passages without the full bass, at most one per STAB_GAP, kept
  // only where a passage has enough of them to be a rhythm rather than a stray hit.
  const stabs: number[] = [];
  for (const x of sections) {
    if (x.kind !== 'break' && x.kind !== 'groove') continue;
    const found: number[] = [];
    const s0 = Math.max(0, Math.ceil((x.start - grid.t0) / stepLen)), s1 = Math.min(steps, Math.ceil((x.end - grid.t0) / stepLen));
    for (let st = s0; st < s1; st++) {
      const t = grid.t0 + st * stepLen;
      if (kick[st] >= STAB_LEVEL && (found.length === 0 || t - found[found.length - 1] >= STAB_GAP - 1e-9)) found.push(t);
    }
    if (found.length >= STAB_MIN) stabs.push(...found);
  }

  // Trance: similarity of each bar's drum pattern to the bar before and the bar two back
  // (two-bar loops), averaged over four bars. Silence and near-empty bars score zero.
  const bars = Math.floor(steps / 16);
  const vec = (m: number) => {
    const v = new Float32Array(48);
    for (let j = 0; j < 16; j++) {
      const s = m * 16 + j;
      v[j] = kick[s] ?? 0; v[16 + j] = snare[s] ?? 0; v[32 + j] = hat[s] ?? 0;
    }
    return v;
  };
  const cos = (a: Float32Array, b: Float32Array) => {
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
    return aa < 0.5 || bb < 0.5 ? 0 : ab / Math.sqrt(aa * bb);
  };
  const sim = new Float32Array(bars);
  for (let m = 1; m < bars; m++) sim[m] = Math.max(cos(vec(m), vec(m - 1)), m > 1 ? cos(vec(m), vec(m - 2)) : 0);
  const trance = new Float32Array(bars);
  for (let m = 0; m < bars; m++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, m - 3); j <= m; j++) { s += sim[j]; c++; }
    // Map typical similarities (0.5 = loosely related, 0.95 = a locked loop) onto 0..1.
    trance[m] = clamp01((s / c - 0.5) / 0.45);
  }

  // Vocal presence: harmonic share, smoothed and stretched between this track's quiet and
  // vocal-heavy passages; zero in near-silence.
  const vocal = new Float32Array(n);
  const vocalIn: number[] = [];
  if (env.harmonic && env.harmonic.length > 0) {
    const h = new Float32Array(n);
    for (let i = 0; i < n; i++) h[i] = env.harmonic[Math.min(i, env.harmonic.length - 1)];
    const hs = new Float32Array(n);
    smoothRange(h, hs, 0, n, Math.round(fps * 0.4));
    const vlo = percentile(hs, 0.3), vhi = percentile(hs, 0.97);
    for (let i = 0; i < n; i++) vocal[i] = clamp01((hs[i] - vlo) / Math.max(1e-6, vhi - vlo)) * clamp01((env.level[i] - 0.03) / 0.1);
    // Entries: rises above 0.5 after 1.5 s mostly below 0.35, stays up for a second, and is
    // at least 4 s after the last entry.
    let lastIn = -Infinity;
    for (let i = 1; i < n; i++) {
      if (vocal[i] < 0.5 || vocal[i - 1] >= 0.5 || i / fps - lastIn < 4) continue;
      let below = 0;
      for (let j = Math.max(0, i - Math.round(1.5 * fps)); j < i; j++) if (vocal[j] < 0.35) below++;
      let held = 0;
      for (let j = i; j < Math.min(n, i + fps); j++) held += vocal[j];
      if (below > 0.75 * fps && held / fps > 0.45) {
        vocalIn.push(i / fps);
        lastIn = i / fps;
      }
    }
  }

  return { grid, sections, drops, dropWeight, stabs, vocal, vocalIn, kick, snare, hat, trance, energy };
}

/** What is going on at one moment of the track. */
export interface MusicState {
  beatPos: number;
  /** Index into sections, or -1. */
  section: number;
  kind: SectionKind;
  /** 0..1 through the current section. */
  sectionProgress: number;
  /** Beats until the next drop (Infinity if none). */
  toDrop: number;
  /** Beats since the last drop (Infinity if none yet). */
  sinceDrop: number;
  /** Number of drops passed. */
  dropCount: number;
  /** 0..1 tension rising into a drop. */
  build: number;
  /** 1 on a drop's first beat, fading over IMPACT_BEATS. */
  impact: number;
  /** Weight of the last drop (see Structure.dropWeight): how hard its impact should hit. 1 before any drop. */
  dropWeight: number;
  /** True in a break or groove that has stabs: the light should punch on them. */
  stabPassage: boolean;
  /** 1 on a stab, decaying over about half a beat (0 outside stab passages). */
  stab: number;
  /** 0..1 through the opening before the first drop; 1 after it (or with no drop). */
  intro: number;
  vocal: number;
  trance: number;
  /** Hit envelopes 0..1: jump on a detected hit, decay after it. */
  kick: number;
  snare: number;
  hat: number;
  /** 16th step 0..15 within the bar. */
  step: number;
}

function lastIndexAtOrBefore(a: number[], t: number): number {
  let lo = 0, hi = a.length - 1, ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (a[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans;
}

export function musicAt(s: Structure, t: number, fps: number): MusicState {
  const g = s.grid;
  const beatPos = Math.max(0, beatAt(g, t));
  const secIdx = s.sections.findIndex((x) => t >= x.start && t < x.end);
  const sec = s.sections[secIdx] ?? s.sections[s.sections.length - 1];
  const kind: SectionKind = sec?.kind ?? 'groove';

  const di = lastIndexAtOrBefore(s.drops, t);
  const sinceDrop = di >= 0 ? (t - s.drops[di]) / g.period : Infinity;
  const next = s.drops[di + 1];
  const toDrop = next !== undefined ? (next - t) / g.period : Infinity;

  // Tension builds through the quieter passage before a drop: over its last two bars, or
  // all of it when it is shorter (a one-bar break).
  let build = 0;
  if (next !== undefined && kind !== 'drop') {
    let runStart = 0;
    for (const x of s.sections) if (x.kind === 'drop' && x.end <= t + 1e-6) runStart = Math.max(runStart, x.end);
    const len = Math.min(BUILD_BEATS, (next - runStart) / g.period);
    if (len > 0) build = clamp01(1 - toDrop / len);
  }
  const impact = sinceDrop < IMPACT_BEATS * 3 ? Math.exp(-sinceDrop / (IMPACT_BEATS * 0.5)) : 0;

  // Stab passage: the break or groove on now has stabs. The envelope jumps on each one.
  let stab = 0, stabPassage = false;
  if (sec && (kind === 'break' || kind === 'groove')) {
    const si = lastIndexAtOrBefore(s.stabs, t);
    const last = si >= 0 && s.stabs[si] >= sec.start ? s.stabs[si] : -Infinity;
    const next = s.stabs[si + 1];
    stabPassage = last > -Infinity || (next !== undefined && next < sec.end);
    if (last > -Infinity) stab = Math.exp(-(t - last) / (STAB_DECAY * g.period));
  }
  const intro = s.drops.length > 0 && t < s.drops[0] ? clamp01(t / s.drops[0]) : 1;

  const fi = Math.min(s.vocal.length - 1, Math.max(0, Math.floor(t * fps)));
  const bar = Math.floor(beatPos / 4);
  const trance = s.trance.length ? s.trance[Math.min(s.trance.length - 1, Math.max(0, bar))] : 0;

  const stepLen = g.period / 4;
  const stepF = (t - g.t0) / stepLen;
  const env = (arr: Float32Array) => {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const st = Math.floor(stepF) - k;
      if (st < 0 || st >= arr.length) continue;
      const strength = arr[st];
      if (strength < 0.3) continue;
      v = Math.max(v, strength * Math.exp(-(stepF - st) * 1.6));
    }
    return v;
  };

  return {
    beatPos,
    section: secIdx,
    kind,
    sectionProgress: sec ? clamp01((t - sec.start) / Math.max(1e-6, sec.end - sec.start)) : 0,
    toDrop,
    sinceDrop,
    dropCount: di + 1,
    build,
    impact,
    dropWeight: di >= 0 ? s.dropWeight[di] ?? 1 : 1,
    stabPassage,
    stab,
    intro,
    vocal: s.vocal.length ? s.vocal[fi] : 0,
    trance,
    kick: env(s.kick),
    snare: env(s.snare),
    hat: env(s.hat),
    step: ((Math.floor(stepF) % 16) + 16) % 16,
  };
}
