// Operator-side tempo helpers: tap tempo, and a local beat clock that follows the
// projector's coarse status updates so the studio can animate beat lamps and the
// preview smoothly between them.

export const BPM_MIN = 60;
export const BPM_MAX = 200;

const clampBpm = (bpm: number) => Math.min(BPM_MAX, Math.max(BPM_MIN, bpm));

/**
 * Tap tempo. Averages recent tap intervals; a pause longer than `resetSec` starts a new
 * measurement, and a tap far off the running average restarts from that interval so one
 * stray tap does not drag the estimate.
 */
export class TapTempo {
  private last = -Infinity;
  private intervals: number[] = [];

  constructor(private resetSec = 2, private maxIntervals = 8, private outlier = 0.3) {}

  /** Registers a tap at `timeSec`. Returns the BPM estimate, or null until there are two taps. */
  tap(timeSec: number): number | null {
    const gap = timeSec - this.last;
    this.last = timeSec;
    if (!(gap > 0) || gap > this.resetSec) {
      this.intervals = [];
      return null;
    }
    const avg = this.average();
    if (avg !== null && Math.abs(gap - avg) / avg > this.outlier) this.intervals = [];
    this.intervals.push(gap);
    if (this.intervals.length > this.maxIntervals) this.intervals.shift();
    return clampBpm(60 / this.average()!);
  }

  /** Number of intervals in the current measurement. */
  get count(): number {
    return this.intervals.length;
  }

  reset(): void {
    this.last = -Infinity;
    this.intervals = [];
  }

  private average(): number | null {
    if (!this.intervals.length) return null;
    return this.intervals.reduce((a, b) => a + b, 0) / this.intervals.length;
  }
}

/**
 * Free-running beat position that is pulled toward the projector's reported whole-beat
 * count. Between updates it advances at the reported BPM; a large disagreement snaps.
 */
export class BeatClock {
  private beats = 0;
  private bpm = 120;
  private lastTime: number | null = null;
  private synced = false;

  /** Feed a status update: the projector's whole-beat count and tempo at `timeSec`. */
  sync(beatCount: number, bpm: number, timeSec: number): void {
    this.advance(timeSec);
    if (Number.isFinite(bpm) && bpm > 0) this.bpm = bpm;
    if (!Number.isFinite(beatCount)) return;
    const error = beatCount - Math.floor(this.beats);
    if (!this.synced || Math.abs(error) > 1) {
      this.beats = beatCount; // snap: first sync, reset, or a long stall
      this.synced = true;
    } else if (error !== 0) {
      // Off by one whole beat: land just inside the reported beat rather than jumping.
      this.beats = error > 0 ? beatCount : beatCount + 0.999;
    }
  }

  /** Changes tempo without touching the position (used while no projector reports one). */
  setTempo(bpm: number, timeSec: number): void {
    this.advance(timeSec);
    if (Number.isFinite(bpm) && bpm > 0) this.bpm = bpm;
  }

  /** Current tempo in BPM. */
  get tempo(): number {
    return this.bpm;
  }

  /** Beat position (fractional) at `timeSec`. */
  position(timeSec: number): number {
    this.advance(timeSec);
    return this.beats;
  }

  private advance(timeSec: number): void {
    if (this.lastTime !== null) {
      const dt = Math.min(Math.max(timeSec - this.lastTime, 0), 0.5);
      this.beats += (dt * this.bpm) / 60;
    }
    this.lastTime = timeSec;
  }
}
