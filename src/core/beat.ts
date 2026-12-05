// Pure, testable audio-analysis helpers: adaptive gain and onset (beat) detection.

/** Normalizes a signal against a slowly decaying running peak, so quiet and loud rooms both use the full 0..1 range. */
export class AutoGain {
  private peak: number;
  constructor(private floor = 1e-4, private decayPerSec = 0.25) {
    this.peak = floor;
  }
  push(v: number, dt: number): number {
    if (!Number.isFinite(v) || v < 0) v = 0;
    this.peak = Math.max(v, this.floor, this.peak * Math.pow(this.decayPerSec, dt));
    return Math.min(1, v / this.peak);
  }
}

/**
 * Detects onsets from positive energy flux against an adaptive threshold
 * (mean + k * std of recent flux), with a refractory period. Also estimates tempo
 * from the median inter-onset interval.
 */
export class OnsetDetector {
  private history: number[] = [];
  private prev = 0;
  private lastOnset = -Infinity;
  private intervals: number[] = [];

  constructor(
    private windowSize = 43, // ~0.7 s at 60 Hz
    private k = 1.5,
    private minGapSec = 0.28, // caps detection at ~214 BPM
    private minFlux = 0.02,
  ) {}

  /** Feed one frame of (normalized) energy. Returns true on an onset. */
  push(energy: number, timeSec: number): boolean {
    if (!Number.isFinite(energy)) energy = 0;
    const flux = Math.max(0, energy - this.prev);
    this.prev = energy;

    const h = this.history;
    let mean = 0;
    for (const x of h) mean += x;
    mean = h.length ? mean / h.length : 0;
    let variance = 0;
    for (const x of h) variance += (x - mean) * (x - mean);
    const std = h.length ? Math.sqrt(variance / h.length) : 0;

    h.push(flux);
    if (h.length > this.windowSize) h.shift();

    const ready = h.length >= Math.min(10, this.windowSize);
    const isOnset = ready && flux > this.minFlux && flux > mean + this.k * std && timeSec - this.lastOnset >= this.minGapSec;
    if (isOnset) {
      const gap = timeSec - this.lastOnset;
      if (gap < 2) {
        this.intervals.push(gap);
        if (this.intervals.length > 16) this.intervals.shift();
      }
      this.lastOnset = timeSec;
    }
    return isOnset;
  }

  /** Tempo estimate in BPM from recent onsets, folded into 80..170, or null if too few. */
  get bpm(): number | null {
    if (this.intervals.length < 4) return null;
    const sorted = [...this.intervals].sort((a, b) => a - b);
    let bpm = 60 / sorted[Math.floor(sorted.length / 2)];
    while (bpm < 80) bpm *= 2;
    while (bpm > 170) bpm /= 2;
    return bpm;
  }

  secondsSinceOnset(timeSec: number): number {
    return timeSec - this.lastOnset;
  }
}
