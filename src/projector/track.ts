import { analyzeEnvelopes, ANALYSIS_FPS, rmsFrames, type TrackAnalysis } from '../core/trackAnalysis';
import { harmonicFrames } from '../core/structure';
import type { TrackState } from '../core/protocol';

const ANALYSIS_RATE = 22050;

/** Decodes a music file and renders band-filtered copies offline to build envelopes. */
export async function analyze(buffer: AudioBuffer): Promise<TrackAnalysis> {
  const length = Math.ceil(buffer.duration * ANALYSIS_RATE);
  const off = new OfflineAudioContext(4, length, ANALYSIS_RATE);
  const src = off.createBufferSource();
  src.buffer = buffer;
  const merger = off.createChannelMerger(4); // each input is downmixed to mono
  const filter = (type: BiquadFilterType, freq: number, q = 0.7) => {
    const f = off.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  };
  const low = filter('lowpass', 150);
  const band = filter('bandpass', 550, 0.6);
  const highF = filter('highpass', 2000);
  src.connect(low).connect(merger, 0, 0);
  src.connect(band).connect(merger, 0, 1);
  src.connect(highF).connect(merger, 0, 2);
  src.connect(merger, 0, 3);
  merger.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return analyzeEnvelopes({
    bass: rmsFrames(rendered.getChannelData(0), ANALYSIS_RATE),
    mid: rmsFrames(rendered.getChannelData(1), ANALYSIS_RATE),
    high: rmsFrames(rendered.getChannelData(2), ANALYSIS_RATE),
    full: rmsFrames(rendered.getChannelData(3), ANALYSIS_RATE),
    harmonic: harmonicFrames(rendered.getChannelData(3), ANALYSIS_RATE, ANALYSIS_FPS),
  });
}

/**
 * Plays one music file through the output window and reports a position that is
 * compensated for output latency, so visuals line up with what the audience hears.
 */
export class TrackPlayer {
  state: TrackState = 'none';
  name = '';
  analysis: TrackAnalysis | null = null;
  /** Increments each time playback starts over (restart or loop), so visuals can reset. */
  epoch = 0;
  loop = true;

  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode;
  private startedAt = 0; // ctx time corresponding to position 0 of the current pass
  private offset = 0; // position when paused
  private wantPlaying = false;
  private lastPos = 0;
  private loadId = 0;

  constructor(private ctx: AudioContext) {
    this.gain = ctx.createGain();
    this.gain.connect(ctx.destination);
  }

  get playing(): boolean {
    return this.wantPlaying && this.source !== null;
  }

  /** True when the user wants playback but the browser is holding audio until a click in this window. */
  get blocked(): boolean {
    return this.wantPlaying && this.ctx.state !== 'running';
  }

  get duration(): number {
    return this.buffer?.duration ?? 0;
  }

  setVolume(v: number): void {
    this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  setLoop(loop: boolean): void {
    this.loop = loop;
    if (this.source) this.source.loop = loop;
  }

  async load(blob: Blob, name: string): Promise<void> {
    const id = ++this.loadId;
    this.stop();
    this.state = 'loading';
    this.name = name;
    this.buffer = null;
    this.analysis = null;
    try {
      const buffer = await this.ctx.decodeAudioData(await blob.arrayBuffer());
      const analysis = await analyze(buffer);
      if (id !== this.loadId) return; // superseded by a newer file
      this.buffer = buffer;
      this.analysis = analysis;
      this.offset = 0;
      this.state = 'ready';
    } catch (e) {
      if (id !== this.loadId) return;
      console.warn('[LUMIERE] could not decode music file:', e);
      this.state = 'error';
    }
  }

  play(): void {
    if (!this.buffer) return;
    this.wantPlaying = true;
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().then(() => this.startSource()).catch(() => {});
      return;
    }
    this.startSource();
  }

  /** Called after a click in this window unlocks audio. */
  unblock(): void {
    if (this.wantPlaying && !this.source) this.startSource();
  }

  pause(): void {
    if (this.source) this.offset = this.position;
    this.wantPlaying = false;
    this.killSource();
  }

  restart(): void {
    this.killSource();
    this.offset = 0;
    this.epoch++;
    this.play();
  }

  stop(): void {
    this.wantPlaying = false;
    this.killSource();
    this.offset = 0;
  }

  /** Playback position in seconds, as heard (latency-compensated). */
  get position(): number {
    if (!this.buffer) return 0;
    if (!this.source) return this.offset;
    const latency = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    let p = this.ctx.currentTime - this.startedAt - latency;
    if (this.loop) p = ((p % this.buffer.duration) + this.buffer.duration) % this.buffer.duration;
    return Math.min(Math.max(p, 0), this.buffer.duration);
  }

  /** Call once per frame; detects loop wrap-around and natural end. */
  tick(): void {
    const p = this.position;
    if (this.source && p + 0.5 < this.lastPos) this.epoch++; // wrapped to the start
    this.lastPos = p;
  }

  private startSource(): void {
    if (!this.buffer || this.source || this.ctx.state !== 'running' || !this.wantPlaying) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = this.loop;
    src.connect(this.gain);
    const offset = this.offset >= this.buffer.duration - 0.05 ? 0 : this.offset;
    if (offset === 0) this.epoch++;
    src.start(0, offset);
    this.startedAt = this.ctx.currentTime - offset;
    this.lastPos = offset;
    src.onended = () => {
      if (this.source !== src) return; // stopped deliberately
      this.source = null;
      this.wantPlaying = false;
      this.offset = 0; // ready to replay from the top
    };
    this.source = src;
  }

  private killSource(): void {
    const s = this.source;
    this.source = null;
    if (s) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
      s.disconnect();
    }
  }
}
