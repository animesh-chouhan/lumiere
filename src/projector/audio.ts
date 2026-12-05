import { AutoGain, OnsetDetector } from '../core/beat';
import type { MicState } from '../core/protocol';
import type { AudioSource } from '../core/settings';
import { lastOnsetIndex, ANALYSIS_FPS } from '../core/trackAnalysis';
import { TrackPlayer } from './track';

/** Per-frame audio features. All bands normalized 0..1. */
export interface AudioFrame {
  level: number;
  bass: number;
  mid: number;
  high: number;
  /** Beat envelope: 1 on a beat, decaying toward 0. */
  beat: number;
  /** Beats counted since start (whole beats). */
  beatCount: number;
  bpm: number;
  /** Section energy 0..1 (build-ups rise, drops are 1). */
  energy: number;
}

const smooth = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

/**
 * Audio input for the projector. The built-in beat always works (no device, no permission).
 * The microphone path falls back to the built-in beat until it is actually running.
 */
export class AudioEngine {
  readonly frame: AudioFrame = { level: 0, bass: 0, mid: 0, high: 0, beat: 0, beatCount: 0, bpm: 124, energy: 0.5 };
  micState: MicState = 'off';

  private source: AudioSource = 'synthetic';
  private synthBpm = 124;
  private synthBeats = 0;
  micGain = 1;

  // Created up front (suspended until a click in this window) so the music file can be decoded at once.
  private ctx: AudioContext = new AudioContext();
  readonly track = new TrackPlayer(this.ctx);
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private spectrum: Float32Array<ArrayBuffer> | null = null;
  private wave: Float32Array<ArrayBuffer> | null = null;
  private gains = { level: new AutoGain(0.003, 0.7), bass: new AutoGain(0.002, 0.7), mid: new AutoGain(0.001, 0.7), high: new AutoGain(0.0005, 0.7) };
  private onsets = new OnsetDetector();
  private micBeats = 0;
  private micEnergy = 0.5;

  setSource(source: AudioSource, bpm: number, micGain: number): void {
    this.synthBpm = bpm;
    this.micGain = micGain;
    if (source === this.source) return;
    const prev = this.source;
    this.source = source;
    if (prev === 'track') this.track.pause();
    if (prev === 'mic') this.stopMic();
    if (source === 'mic') void this.startMic();
  }

  get audioContextRunning(): boolean {
    return this.ctx.state === 'running';
  }

  /** Call from a user gesture in this window: browsers keep audio suspended until one happens. */
  resumeFromGesture(): void {
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().then(() => {
        if (this.micState === 'needs-click' && this.ctx.state === 'running') this.micState = 'active';
        this.track.unblock();
      });
    }
    if (this.source === 'mic' && (this.micState === 'denied' || this.micState === 'error')) void this.startMic();
  }

  private async startMic(): Promise<void> {
    this.micState = 'starting';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no getUserMedia');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (this.source !== 'mic') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.5;
      this.ctx.createMediaStreamSource(stream).connect(analyser);
      this.analyser = analyser;
      this.spectrum = new Float32Array(analyser.frequencyBinCount);
      this.wave = new Float32Array(analyser.fftSize);
      stream.getAudioTracks().forEach((t) =>
        t.addEventListener('ended', () => {
          if (this.stream === stream) this.micState = 'error';
        }),
      );
      if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
      this.micState = this.ctx.state === 'running' ? 'active' : 'needs-click';
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      this.micState = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error';
      console.warn('[LUMIERE] microphone unavailable, using built-in beat:', e);
    }
  }

  private stopMic(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.analyser?.disconnect();
    this.analyser = null;
    this.micState = 'off';
  }

  update(dt: number, timeSec: number): AudioFrame {
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.track.tick();
    if (this.source === 'track' && this.track.analysis && this.track.playing) this.updateTrack(dt);
    else if (this.source === 'mic' && this.micState === 'active' && this.analyser) this.updateMic(dt, timeSec);
    else {
      this.updateSynthetic(dt);
      if (this.source === 'track') {
        // Music file loaded but not playing: keep a calm idle look rather than a dead screen.
        const f = this.frame;
        f.beat *= 0.25;
        f.energy *= 0.3;
        f.level *= 0.4;
      }
    }
    return this.frame;
  }

  private updateTrack(dt: number): void {
    const f = this.frame;
    const a = this.track.analysis!;
    const t = this.track.position;
    const i = Math.min(a.level.length - 1, Math.max(0, Math.floor(t * ANALYSIS_FPS)));
    f.bass = a.bass[i];
    f.mid = a.mid[i];
    f.high = a.high[i];
    f.level = smooth(f.level, a.level[i], 20, dt);
    f.energy = a.energy[i];
    const k = lastOnsetIndex(a.onsets, t);
    f.beatCount = k + 1;
    f.beat = k >= 0 ? Math.exp(-(t - a.onsets[k]) * 6) : 0;
    f.bpm = a.bpm;
  }

  private updateSynthetic(dt: number): void {
    const f = this.frame;
    this.synthBeats += (dt * this.synthBpm) / 60;
    const beats = this.synthBeats;
    const phase = beats % 1;
    const bar = Math.floor(beats / 4) % 16; // 16-bar cycle: 8 bars build, 8 bars drop
    const build = bar < 8 ? (bar + (beats % 4) / 4) / 8 : 1;
    const drop = bar >= 8;
    f.bpm = this.synthBpm;
    f.beatCount = Math.floor(beats);
    f.beat = Math.exp(-phase * (drop ? 5 : 7)) * (drop ? 1 : 0.55 + 0.45 * build);
    f.bass = f.beat;
    f.high = Math.exp(-Math.abs(phase - 0.5) * 14) * (0.4 + 0.6 * build);
    f.mid = 0.5 + 0.5 * Math.sin((beats * Math.PI) / 8);
    f.energy = drop ? 1 : 0.25 + 0.6 * build;
    f.level = smooth(f.level, f.energy * (0.6 + 0.4 * f.beat), 10, dt);
  }

  private updateMic(dt: number, timeSec: number): void {
    const f = this.frame;
    const analyser = this.analyser!;
    const spec = this.spectrum!;
    const wave = this.wave!;
    analyser.getFloatFrequencyData(spec);
    analyser.getFloatTimeDomainData(wave);
    const hzPerBin = this.ctx.sampleRate / analyser.fftSize;
    const band = (lo: number, hi: number) => {
      const a = Math.max(1, Math.floor(lo / hzPerBin)), b = Math.min(spec.length - 1, Math.ceil(hi / hzPerBin));
      let sum = 0;
      for (let i = a; i <= b; i++) sum += Math.pow(10, spec[i] / 20);
      return (sum / (b - a + 1)) * this.micGain;
    };
    let rms = 0;
    for (let i = 0; i < wave.length; i++) rms += wave[i] * wave[i];
    rms = Math.sqrt(rms / wave.length) * this.micGain;

    const bass = this.gains.bass.push(band(30, 150), dt);
    const mid = this.gains.mid.push(band(150, 2000), dt);
    const high = this.gains.high.push(band(2000, 10000), dt);
    const level = this.gains.level.push(rms, dt);
    // Below this absolute level the room is effectively silent: do not let auto-gain amplify noise into beats.
    const audible = rms > 0.004;

    f.bass = smooth(f.bass, audible ? bass : 0, 25, dt);
    f.mid = smooth(f.mid, audible ? mid : 0, 15, dt);
    f.high = smooth(f.high, audible ? high : 0, 25, dt);
    f.level = smooth(f.level, audible ? level : 0, 12, dt);

    const onset = this.onsets.push(audible ? bass * 0.7 + mid * 0.3 : 0, timeSec);
    if (onset) {
      this.micBeats++;
      f.beat = 1;
    } else {
      f.beat *= Math.exp(-dt * 6);
    }
    f.beatCount = this.micBeats;
    f.bpm = this.onsets.bpm ?? f.bpm;
    this.micEnergy = smooth(this.micEnergy, f.level, 0.5, dt); // slow: follows sections, not hits
    f.energy = this.micEnergy;
  }

  /** What the studio should report: the active source falls back to built-in until the mic runs. */
  get usingMic(): boolean {
    return this.source === 'mic' && this.micState === 'active';
  }
}
