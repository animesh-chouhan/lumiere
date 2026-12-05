import { AutoGain, OnsetDetector } from '../core/beat';
import type { MicState } from '../core/protocol';
import type { AudioSource, ShowSettings } from '../core/settings';
import { lastOnsetIndex, ANALYSIS_FPS, type TrackAnalysis } from '../core/trackAnalysis';
import { musicAt } from '../core/structure';
import { DrumMachine } from './drums';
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
  /** beatCount plus the fraction toward the next expected beat (never reaches it): drives beam movement. */
  beatPos: number;
  bpm: number;
  /** Section energy 0..1 (build-ups rise, drops are 1). */
  energy: number;
  /** 0..1 tension rising into the next drop. */
  build: number;
  /** Beats until the next drop (Infinity when none is known). */
  toDrop: number;
  /** 1 on a drop's first beat, fading over about two beats. */
  impact: number;
  /** How hard the last drop hits, 0.45..1: a re-entry after a one-bar cut is about half (music file only). */
  dropWeight: number;
  /** Drops passed so far: when it goes up, a drop has just landed. */
  drops: number;
  /** 0..1 through the opening before the first drop; 1 after it, and for live sources. */
  intro: number;
  /** Changes whenever a new section starts, so smoothed values can snap to it. */
  section: number;
  /** 0..1 estimated vocal presence (music file only). */
  vocal: number;
  /** 0..1 how exactly the groove repeats bar to bar (hypnotic loops score high). */
  trance: number;
  /** 1 in a break or groove with bass stabs (the light punches on them), else 0. Music file only. */
  stabPassage: number;
  /** 1 on a stab, decaying over about half a beat. */
  stab: number;
}

/** The musical-state part of a frame, for sources that know nothing about it. */
export const NO_STRUCTURE = { build: 0, toDrop: Infinity, impact: 0, dropWeight: 1, drops: 0, intro: 1, section: 0, vocal: 0, trance: 0, stabPassage: 0, stab: 0 } as const;

const smooth = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

/**
 * Fills `f` from a precomputed music-file analysis at position `t` seconds. Pure apart from
 * the level smoothing over `dt`, so the projector and the offline video render share it.
 */
export function trackFrame(f: AudioFrame, a: TrackAnalysis, t: number, dt: number): void {
  const i = Math.min(a.level.length - 1, Math.max(0, Math.floor(t * ANALYSIS_FPS)));
  f.bass = a.bass[i];
  f.mid = a.mid[i];
  f.high = a.high[i];
  f.level = smooth(f.level, a.level[i], 20, dt);
  f.energy = a.energy[i];
  // Beats come from the fitted grid, so counts line up with bars and phrases (the first
  // drop opens a 32-beat phrase). The pulse follows actual onsets and detected kicks.
  const m = musicAt(a.structure, t, ANALYSIS_FPS);
  const k = lastOnsetIndex(a.onsets, t);
  f.beatPos = m.beatPos;
  f.beatCount = Math.floor(m.beatPos);
  f.beat = Math.max(k >= 0 ? Math.exp(-(t - a.onsets[k]) * 6) : 0, m.kick);
  f.bpm = a.bpm;
  f.build = m.build;
  f.toDrop = m.toDrop;
  f.impact = m.impact;
  f.dropWeight = m.dropWeight;
  f.drops = m.dropCount;
  f.intro = m.intro;
  f.section = m.section;
  f.vocal = m.vocal;
  f.trance = m.trance;
  f.stabPassage = m.stabPassage ? 1 : 0;
  f.stab = m.stab;
}

/**
 * Audio input for the projector. The built-in beat always works (no device, no permission).
 * The microphone path falls back to the built-in beat until it is actually running.
 */
export class AudioEngine {
  readonly frame: AudioFrame = { level: 0, bass: 0, mid: 0, high: 0, beat: 0, beatCount: 0, beatPos: 0, bpm: 124, energy: 0.5, ...NO_STRUCTURE };
  micState: MicState = 'off';

  private source: AudioSource = 'synthetic';
  private synthBpm = 124;
  private synthBeats = 0;
  micGain = 1;

  // Created up front (suspended until a click in this window) so the music file can be decoded at once.
  private ctx: AudioContext = new AudioContext();
  readonly track = new TrackPlayer(this.ctx);
  readonly drums = new DrumMachine(this.ctx);
  private beatSound = false;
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
    this.drums.setEnabled(this.beatSound && source === 'synthetic', this.synthBeats);
  }

  /** Applies every audio-related operator setting. */
  apply(s: ShowSettings): void {
    this.setSource(s.audioSource, s.bpm, s.micGain);
    this.track.setVolume(s.volume);
    this.track.setLoop(s.loop);
    this.drums.setVolume(s.volume);
    this.drums.setGroove(s.groove);
    this.setBeatSound(s.beatSound);
  }

  /** True when something should be audible but the browser holds audio until a click in this window. */
  get needsClick(): boolean {
    return this.track.blocked || this.drums.blocked || this.micState === 'needs-click';
  }

  /** Tempo to report: the analysed tempo of a playing music file, else the live estimate. */
  get bpm(): number {
    return this.source === 'track' && this.track.analysis ? this.track.analysis.bpm : this.frame.bpm;
  }

  /** Audible drums for the built-in beat. They only play while the built-in beat is the source. */
  setBeatSound(on: boolean): void {
    this.beatSound = on;
    this.drums.setEnabled(on && this.source === 'synthetic', this.synthBeats);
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
        Object.assign(f, NO_STRUCTURE);
      }
    }
    return this.frame;
  }

  private updateTrack(dt: number): void {
    trackFrame(this.frame, this.track.analysis!, this.track.position, dt);
  }

  private updateSynthetic(dt: number): void {
    const f = this.frame;
    // While the drums are audible, the audio clock is the master and the visuals follow it.
    this.drums.setBpm(this.synthBpm);
    this.drums.schedule();
    if (this.drums.active) this.synthBeats = Math.max(this.synthBeats, this.drums.position());
    else {
      this.synthBeats += (dt * this.synthBpm) / 60;
      this.drums.follow(this.synthBeats);
    }
    const beats = this.synthBeats;
    const phase = beats % 1;
    const bar = Math.floor(beats / 4) % 16; // 16-bar cycle: 8 bars build, 8 bars drop
    const build = bar < 8 ? (bar + (beats % 4) / 4) / 8 : 1;
    const drop = bar >= 8;
    f.bpm = this.synthBpm;
    f.beatCount = Math.floor(beats);
    f.beatPos = beats;
    f.beat = Math.exp(-phase * (drop ? 5 : 7)) * (drop ? 1 : 0.55 + 0.45 * build);
    f.bass = f.beat;
    f.high = Math.exp(-Math.abs(phase - 0.5) * 14) * (0.4 + 0.6 * build);
    f.mid = 0.5 + 0.5 * Math.sin((beats * Math.PI) / 8);
    f.energy = drop ? 1 : 0.25 + 0.6 * build;
    f.level = smooth(f.level, f.energy * (0.6 + 0.4 * f.beat), 10, dt);
    // Same musical state a file gets: tension over bars 7-8, the drop on bar 9, every 16 bars.
    const inCycle = beats % 64;
    f.build = inCycle >= 24 && inCycle < 32 ? (inCycle - 24) / 8 : 0;
    f.toDrop = inCycle < 32 ? 32 - inCycle : 96 - inCycle;
    f.impact = inCycle >= 32 ? Math.exp(-(inCycle - 32)) : 0;
    f.drops = Math.floor((beats + 32) / 64);
    f.intro = 1;
    f.section = Math.floor(beats / 32);
    f.vocal = 0;
    f.trance = drop ? 0.9 : 0.5; // a drum machine loops exactly
    f.dropWeight = 1; // every drop of the built-in beat comes after a full build
    f.stabPassage = 0;
    f.stab = 0;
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
    f.beatPos = f.beatCount + Math.min(0.95, Math.max(0, this.onsets.secondsSinceOnset(timeSec)) * (f.bpm / 60));
    this.micEnergy = smooth(this.micEnergy, f.level, 0.5, dt); // slow: follows sections, not hits
    f.energy = this.micEnergy;
    Object.assign(f, NO_STRUCTURE); // a live input cannot see what is coming
  }

  /** What the studio should report: the active source falls back to built-in until the mic runs. */
  get usingMic(): boolean {
    return this.source === 'mic' && this.micState === 'active';
  }
}
