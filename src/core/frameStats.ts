/** Rolling frame-time window for FPS and p95 frame time. Fixed-size, no allocation per frame. */
export class FrameStats {
  private samples: Float64Array;
  private count = 0;
  private index = 0;

  constructor(size = 120) {
    this.samples = new Float64Array(size);
  }

  push(frameMs: number): void {
    if (!Number.isFinite(frameMs) || frameMs <= 0) return;
    this.samples[this.index] = frameMs;
    this.index = (this.index + 1) % this.samples.length;
    this.count = Math.min(this.count + 1, this.samples.length);
  }

  get fps(): number {
    if (this.count === 0) return 0;
    let sum = 0;
    for (let i = 0; i < this.count; i++) sum += this.samples[i];
    return 1000 / (sum / this.count);
  }

  get p95(): number {
    if (this.count === 0) return 0;
    const sorted = Array.from(this.samples.subarray(0, this.count)).sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  }
}
