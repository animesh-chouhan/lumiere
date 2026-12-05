// Audible built-in beat: a small synthesized drum machine for the output window.
// It follows the same 16-bar form as the silent built-in beat (8 bars build, 8 bars drop)
// and is scheduled on the AudioContext clock, which then becomes the visual beat clock,
// so kicks and beam pulses land together. All sounds are synthesized: no samples, no network.

import { GROOVES } from '../core/settings';

const LOOKAHEAD_SEC = 0.12;
const TICK_MS = 25;
const START_DELAY_SEC = 0.06;

/** What plays on one 16th-note step. Exported for tests. */
export interface StepNotes {
  groove: number; // index into GROOVES
  kick: number;
  clap: number;
  snare: number;
  rim: number;
  hat: number;
  hatRoll: number; // hits in this step: 1 normal, 2 or 3 for trap-style rolls
  openHat: number;
  ride: number;
  tom: number; // Hz, 0 = none
  bass: number; // Hz, 0 = none
  bassLen: number; // length in 16ths
  stab: number[]; // chord tones in Hz, empty = none
  lead: number; // Hz, 0 = none
  leadVel: number; // 0..1, also opens the filter
  crash: boolean;
  riser: boolean; // start a 2-bar riser
}

type BassVoice = 'saw' | 'roll' | 'sub' | '808' | 'square';
type LeadVoice = 'acid' | 'bell' | 'pluck';

/** Sound of each groove: bass and lead voices, kick tuning, and swing (delay of odd 16ths, in steps). */
export const GROOVE_SOUND: { bass: BassVoice; lead: LeadVoice; kick: [number, number, number]; swing: number }[] = [
  { bass: 'saw', lead: 'pluck', kick: [150, 48, 0.38], swing: 0.1 }, // HOUSE
  { bass: 'roll', lead: 'acid', kick: [165, 42, 0.5], swing: 0 }, // TECHNO
  { bass: 'sub', lead: 'pluck', kick: [140, 52, 0.3], swing: 0.14 }, // BREAKS
  { bass: '808', lead: 'bell', kick: [190, 50, 0.28], swing: 0 }, // HALFTIME
  { bass: 'square', lead: 'pluck', kick: [155, 50, 0.32], swing: 0.05 }, // ELECTRO
];

// Four-bar chord progressions, as [root in semitones from A, minor?].
const PROGRESSIONS: [number, boolean][][] = [
  [[0, true], [0, true], [-4, false], [-2, false]], // Am Am F G
  [[0, true], [0, true], [0, true], [-2, false]], // A pedal, G turnaround
  [[0, true], [-4, false], [3, false], [-2, false]], // Am F C G
  [[0, true], [0, true], [-4, false], [-5, false]], // Am Am F E
  [[0, true], [-2, false], [-4, false], [-5, false]], // Am G F E
];

const hz = (base: number, semis: number) => base * Math.pow(2, semis / 12);

// 303-style line for TECHNO: semitones above the root, null = rest; accents open the filter.
const ACID: (number | null)[] = [0, 0, 12, null, 3, 0, 7, 12, 0, 15, null, 12, 3, 0, 10, null];
const ACID_ACCENT = [1, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0];
// Sparse bell melody for HALFTIME: [step, chord-tone index].
const BELL: [number, number][] = [[0, 2], [3, 1], [6, 0], [10, 3], [12, 2]];

/**
 * Arrangement for absolute 16th-note `step` (step 0 = beat 0). Pure, deterministic.
 * `groove` is an index into GROOVES, or -1 to change groove every 16-bar form.
 */
export function notesAt(step: number, groove: number): StepNotes {
  const s = ((step % 16) + 16) % 16; // 16th within the bar
  const bar = ((Math.floor(step / 16) % 16) + 16) % 16; // bar within the 16-bar form
  const form = Math.floor(step / 256);
  const g = groove >= 0 ? groove % GROOVES.length : ((form % GROOVES.length) + GROOVES.length) % GROOVES.length;
  const drop = bar >= 8;
  const late = bar >= 12; // second half of the drop: the extra layer comes in
  const build = drop ? 1 : bar / 7;
  const onBeat = s % 4 === 0;
  const offEighth = s % 4 === 2;
  const preDropGap = bar === 7 && s >= 12; // last beat before the drop: kick drops out

  const [rootSemi, minor] = PROGRESSIONS[g][bar % 4];
  const chord = [0, minor ? 3 : 4, 7, 12].map((i) => rootSemi + i);
  const root = hz(55, rootSemi); // A1 family

  const n: StepNotes = {
    groove: g, kick: 0, clap: 0, snare: 0, rim: 0, hat: 0, hatRoll: 1, openHat: 0, ride: 0, tom: 0,
    bass: 0, bassLen: 2, stab: [], lead: 0, leadVel: 0, crash: false, riser: false,
  };

  if (g === 0) {
    // HOUSE: four on the floor, claps on 2 and 4, off-beat bass and open hats; chord stabs late in the drop.
    if (onBeat && (drop || bar >= 4 || s === 0 || s === 8)) n.kick = drop ? 1 : 0.8;
    if (drop && (s === 4 || s === 12)) n.clap = 1;
    if (bar === 6 && onBeat) n.snare = 0.35;
    if (drop) n.hat = offEighth ? 0 : s % 2 === 0 ? 0.55 : 0.35;
    else if (bar >= 2 && s % 2 === 0) n.hat = 0.25 + 0.35 * build;
    if (drop && offEighth) n.openHat = 1;
    if (drop && offEighth) n.bass = root;
    if (late && (s === 3 || s === 10)) n.stab = chord.slice(0, 3).map((c) => hz(220, c));
    if (!drop && bar >= 4 && (s === 7 || s === 15)) n.rim = 0.4;
  } else if (g === 1) {
    // TECHNO: relentless kick, rolling bass between kicks, 16th hats, ride in the drop, acid line late.
    if (onBeat) n.kick = drop ? 1 : 0.85;
    if (bar >= 2) n.hat = offEighth ? 0.5 : 0.18 + 0.1 * build;
    if (drop && offEighth) n.ride = 0.7;
    if (drop && (s === 4 || s === 12)) n.clap = 0.55;
    if (bar >= 4 && (s === 7 || s === 13 || (s === 10 && bar % 2 === 1))) n.rim = 0.5;
    if (drop && !onBeat) {
      n.bass = root;
      n.bassLen = 1;
    }
    const a = ACID[s];
    if ((late || (bar >= 4 && !drop)) && a !== null) {
      n.lead = hz(110, rootSemi + a);
      n.leadVel = (late ? 0.6 : 0.25 + 0.25 * build) + 0.4 * ACID_ACCENT[s];
    }
  } else if (g === 2) {
    // BREAKS: syncopated break with ghost notes, sub bass under the kicks, tom fills into each phrase.
    const full = drop || bar >= 4;
    if (s === 0 || (full && s === 10) || (drop && bar % 2 === 1 && s === 2)) n.kick = s === 0 ? 1 : 0.85;
    if (full && (s === 4 || s === 12)) n.snare = 0.9;
    if (drop && (s === 7 || s === 9)) n.snare = 0.22;
    if (drop && s === 15 && bar % 2 === 0) n.snare = 0.3;
    if (s % 2 === 0) n.hat = s % 4 === 0 ? 0.45 : 0.28;
    if (drop && s === 14) n.openHat = 0.8;
    if (drop && n.kick) {
      n.bass = root;
      n.bassLen = s === 0 ? 4 : 3;
    }
    if (late && s === 0) n.stab = chord.slice(0, 3).map((c) => hz(220, c));
    if ((bar === 11 || bar === 15) && s >= 12) {
      n.tom = [220, 185, 150, 120][s - 12];
      n.hat = 0;
    }
  } else if (g === 3) {
    // HALFTIME: snare on beat 3, 808 slides under a sparse kick, rolling 16th hats, a bell melody late.
    if (s === 0 || (bar >= 4 && s === 10) || (drop && (s === 3 || (s === 11 && bar % 2 === 1)))) n.kick = s === 0 ? 1 : 0.8;
    if (bar >= 2 && s === 8) {
      n.clap = 1;
      n.snare = 0.45;
    }
    if (drop) {
      n.hat = onBeat ? 0.5 : 0.3;
      if (bar % 2 === 1 && (s === 6 || s === 14)) n.hatRoll = 3;
      if (s === 11) n.hatRoll = 2;
    } else if (s % 2 === 0) n.hat = 0.2 + 0.3 * build;
    if (drop && n.kick) {
      n.bass = bar % 4 === 3 && s === 11 ? root * 2 : root;
      n.bassLen = s === 0 ? 7 : 4;
    }
    const b = BELL.find(([st]) => st === s);
    if (late && b) {
      n.lead = hz(440, chord[b[1]]);
      n.leadVel = 0.8;
    }
  } else {
    // ELECTRO: four on the floor, octave-bouncing bass, a 16th arpeggio that opens up through the build.
    if (onBeat && (drop || bar >= 4 || s === 0 || s === 8)) n.kick = drop ? 1 : 0.8;
    if ((drop || bar >= 4) && (s === 4 || s === 12)) n.clap = drop ? 0.9 : 0.5;
    if (bar >= 2 && offEighth) n.hat = 0.45;
    else if (drop) n.hat = 0.15;
    if (drop && s % 2 === 0) {
      n.bass = offEighth ? root * 2 : root;
      n.bassLen = 1;
    }
    if (bar >= 4) {
      const up = [0, 1, 2, 3, 2, 1];
      n.lead = hz(440, chord[up[s % up.length]]);
      n.leadVel = drop ? (late ? 0.9 : 0.65) : 0.2 + 0.3 * build;
    }
    if (late && s === 0) n.stab = chord.slice(0, 3).map((c) => hz(220, c));
  }

  // Shared form: snare roll and kick gap into the drop, crash on it, riser before it.
  if (bar === 7) n.snare = s < 8 ? (s % 2 === 0 ? 0.4 + s * 0.03 : 0) : 0.6 + (s - 8) * 0.05;
  if (preDropGap) {
    n.kick = 0;
    n.bass = 0;
  }
  if (bar === 8 && s === 0) n.crash = true;
  if (bar === 6 && s === 0) n.riser = true;
  return n;
}

export class DrumMachine {
  private master: GainNode;
  private bus: DynamicsCompressorNode;
  private noise: AudioBuffer;
  private enabled = false;
  private started = false;
  private bpm = 124;
  private anchorTime = 0; // ctx time at which the beat position equals anchorBeat
  private anchorBeat = 0;
  private nextStep = 0;
  private pendingBeat = 0; // where to start when audio unlocks
  private groove = -1; // index into GROOVES, -1 = change every 16-bar form
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private ctx: AudioContext) {
    this.bus = ctx.createDynamicsCompressor();
    this.bus.threshold.value = -14;
    this.bus.ratio.value = 4;
    this.bus.attack.value = 0.003;
    this.bus.release.value = 0.12;
    this.master = ctx.createGain();
    this.master.gain.value = 1;
    this.bus.connect(this.master).connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let seed = 0x2f6b1d; // deterministic noise so every run sounds the same
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      d[i] = (seed / 0xffffffff) * 2 - 1;
    }
  }

  /** True when the operator wants sound but the browser holds audio until a click in this window. */
  get blocked(): boolean {
    return this.enabled && this.ctx.state !== 'running';
  }

  /** True when the drums are audible and own the beat clock. */
  get active(): boolean {
    return this.enabled && this.started && this.ctx.state === 'running';
  }

  setVolume(v: number): void {
    this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), this.ctx.currentTime, 0.05);
  }

  /** Groove to play: index into GROOVES, or -1 to change groove every 16-bar form. */
  setGroove(g: number): void {
    this.groove = g;
  }

  /** Groove of the step being scheduled now. */
  get currentGroove(): number {
    return notesAt(this.nextStep, this.groove).groove;
  }

  setBpm(bpm: number): void {
    if (bpm === this.bpm) return;
    if (this.started) {
      // Re-anchor at the current position so a tempo change never jumps the beat.
      this.anchorBeat = this.beatAt(this.ctx.currentTime);
      this.anchorTime = this.ctx.currentTime;
    }
    this.bpm = bpm;
  }

  /**
   * Turns sound on or off. `fromBeat` is the visual beat position now, so the drums
   * pick up exactly where the silent clock is instead of restarting the form.
   */
  setEnabled(on: boolean, fromBeat: number): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
      this.pendingBeat = fromBeat;
      this.timer ??= setInterval(() => this.schedule(), TICK_MS);
    } else {
      this.started = false;
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    }
  }

  /** Keep the silent clock's position for when audio unlocks. */
  follow(beat: number): void {
    if (!this.started) this.pendingBeat = beat;
  }

  /** Beat position as heard now (output latency compensated). Valid while `active`. */
  position(): number {
    const latency = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    return Math.max(this.anchorBeat, this.beatAt(this.ctx.currentTime - latency));
  }

  /** Schedules notes up to the lookahead. Safe to call often (timer and every frame). */
  schedule(): void {
    if (!this.enabled || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (!this.started) {
      this.started = true;
      this.anchorTime = now + START_DELAY_SEC;
      this.anchorBeat = this.pendingBeat;
      this.nextStep = Math.ceil(this.anchorBeat * 4);
    }
    // After a stall (tab throttled, machine slept) skip missed notes instead of firing them all.
    if (this.timeOfStep(this.nextStep) < now - 0.05) this.nextStep = Math.ceil(this.beatAt(now) * 4);
    let guard = 0;
    while (this.timeOfStep(this.nextStep) < now + LOOKAHEAD_SEC && guard++ < 64) {
      const n = notesAt(this.nextStep, this.groove);
      const swing = this.nextStep % 2 ? GROOVE_SOUND[n.groove].swing * this.stepSec : 0;
      this.play(n, Math.max(now, this.timeOfStep(this.nextStep) + swing));
      this.nextStep++;
    }
  }

  dispose(): void {
    this.setEnabled(false, 0);
    this.master.disconnect();
  }

  private beatAt(time: number): number {
    return this.anchorBeat + ((time - this.anchorTime) * this.bpm) / 60;
  }

  private get stepSec(): number {
    return 15 / this.bpm;
  }

  private timeOfStep(step: number): number {
    return this.anchorTime + ((step / 4 - this.anchorBeat) * 60) / this.bpm;
  }

  private play(n: StepNotes, t: number): void {
    const sound = GROOVE_SOUND[n.groove];
    if (n.kick) this.kick(t, n.kick, sound.kick);
    if (n.clap) this.clap(t, n.clap);
    if (n.snare) this.snare(t, n.snare);
    if (n.rim) this.rim(t, n.rim);
    for (let k = 0; k < n.hatRoll && n.hat; k++) this.hat(t + (k * this.stepSec) / n.hatRoll, n.hat * (k ? 0.75 : 1), 0.04);
    if (n.openHat) this.hat(t, 0.5 * n.openHat, 0.22);
    if (n.ride) this.ride(t, n.ride);
    if (n.tom) this.tom(t, n.tom);
    if (n.bass) this.bass(t, n.bass, n.bassLen * this.stepSec, sound.bass);
    if (n.stab.length) this.stab(t, n.stab);
    if (n.lead) this.lead(t, n.lead, n.leadVel, sound.lead);
    if (n.crash) this.crash(t);
    if (n.riser) this.riser(t, (8 * 60) / this.bpm);
  }

  // ----- voices -----

  private env(t: number, peak: number, attack: number, decay: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(this.bus);
    return g;
  }

  private noiseSource(t: number, dur: number): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur);
    return src;
  }

  private filter(type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  private osc(type: OscillatorType, freq: number, t: number, dur: number): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private kick(t: number, v: number, [from, to, decay]: [number, number, number]): void {
    const osc = this.osc('sine', from, t, decay + 0.07);
    osc.frequency.exponentialRampToValueAtTime(to, t + 0.11);
    osc.connect(this.env(t, 0.95 * v, 0.002, decay));
    // Short click for definition on small speakers.
    const click = this.noiseSource(t, 0.01);
    click.connect(this.filter('highpass', 3000)).connect(this.env(t, 0.12 * v, 0.0005, 0.008));
  }

  private clap(t: number, v: number): void {
    // Three quick noise bursts, each with its own envelope, read as one hand clap.
    for (const [dt, peak, decay] of [[0, 0.32, 0.012], [0.011, 0.28, 0.012], [0.022, 0.38, 0.16]] as const) {
      this.noiseSource(t + dt, decay + 0.02).connect(this.filter('bandpass', 1400, 0.9)).connect(this.env(t + dt, peak * v, 0.001, decay));
    }
  }

  private snare(t: number, v: number): void {
    this.noiseSource(t, 0.14).connect(this.filter('bandpass', 2200, 0.8)).connect(this.env(t, 0.32 * v, 0.001, 0.1));
    const body = this.ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(220, t);
    body.frequency.exponentialRampToValueAtTime(160, t + 0.06);
    body.connect(this.env(t, 0.18 * v, 0.001, 0.07));
    body.start(t);
    body.stop(t + 0.1);
  }

  private hat(t: number, v: number, decay: number): void {
    this.noiseSource(t, decay + 0.03).connect(this.filter('highpass', 7500)).connect(this.env(t, 0.16 * v, 0.001, decay));
  }

  private rim(t: number, v: number): void {
    this.osc('triangle', 1750, t, 0.04).connect(this.filter('bandpass', 1750, 3)).connect(this.env(t, 0.3 * v, 0.0005, 0.03));
    this.noiseSource(t, 0.03).connect(this.filter('bandpass', 3500, 2)).connect(this.env(t, 0.1 * v, 0.0005, 0.02));
  }

  private ride(t: number, v: number): void {
    // Inharmonic square partials through a highpass read as metal; noise adds the wash.
    const out = this.env(t, 0.035 * v, 0.001, 0.4);
    const hp = this.filter('highpass', 6500);
    hp.connect(out);
    for (const f of [297, 418, 537, 803]) this.osc('square', f * 2.1, t, 0.45).connect(hp);
    this.noiseSource(t, 0.45).connect(this.filter('bandpass', 9000, 1)).connect(this.env(t, 0.07 * v, 0.001, 0.35));
  }

  private tom(t: number, freq: number): void {
    const o = this.osc('sine', freq * 1.6, t, 0.3);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.12);
    o.connect(this.env(t, 0.5, 0.002, 0.26));
  }

  private bass(t: number, freq: number, len: number, voice: BassVoice): void {
    if (voice === 'sub' || voice === '808') {
      const o = this.osc('sine', voice === '808' ? freq * 2 : freq, t, len);
      if (voice === '808') o.frequency.exponentialRampToValueAtTime(freq, t + 0.05);
      o.connect(this.env(t, voice === '808' ? 0.55 : 0.45, 0.006, len));
      // A quiet upper harmonic so the bass is heard on laptop speakers too.
      this.osc('triangle', freq * 2, t, len).connect(this.env(t, 0.06, 0.006, len * 0.7));
      return;
    }
    const o = this.osc(voice === 'square' ? 'square' : 'sawtooth', freq, t, len);
    const lp = this.filter('lowpass', 900, voice === 'roll' ? 2 : 4);
    if (voice === 'roll') lp.frequency.setValueAtTime(260, t);
    else {
      lp.frequency.setValueAtTime(voice === 'square' ? 1400 : 900, t);
      lp.frequency.exponentialRampToValueAtTime(160, t + len);
    }
    o.connect(lp).connect(this.env(t, voice === 'square' ? 0.16 : voice === 'roll' ? 0.34 : 0.26, 0.004, len * (voice === 'saw' ? 1 : 0.85)));
  }

  private stab(t: number, freqs: number[]): void {
    const lp = this.filter('lowpass', 3200, 2);
    lp.frequency.setValueAtTime(3200, t);
    lp.frequency.exponentialRampToValueAtTime(500, t + 0.2);
    lp.connect(this.env(t, 0.1, 0.003, 0.24));
    for (const f of freqs) for (const cents of [-8, 8]) {
      const o = this.osc('sawtooth', f, t, 0.3);
      o.detune.value = cents;
      o.connect(lp);
    }
  }

  private lead(t: number, freq: number, v: number, voice: LeadVoice): void {
    if (voice === 'bell') {
      // Sine plus an inharmonic partial that dies faster: an FM-ish bell.
      this.osc('sine', freq, t, 0.9).connect(this.env(t, 0.11 * v, 0.002, 0.85));
      this.osc('sine', freq * 3.01, t, 0.3).connect(this.env(t, 0.04 * v, 0.001, 0.25));
      return;
    }
    const len = this.stepSec * (voice === 'acid' ? 0.95 : 0.8);
    const o = this.osc(voice === 'acid' ? 'sawtooth' : 'square', freq, t, len);
    const lp = this.filter('lowpass', 1000, voice === 'acid' ? 14 : 3);
    const open = voice === 'acid' ? 300 + 3200 * v * v : 800 + 3000 * v;
    lp.frequency.setValueAtTime(open, t);
    lp.frequency.exponentialRampToValueAtTime(voice === 'acid' ? 220 : 500, t + len);
    o.connect(lp).connect(this.env(t, (voice === 'acid' ? 0.1 : 0.07) * (0.5 + 0.5 * v), 0.002, len));
  }

  private crash(t: number): void {
    this.noiseSource(t, 1.6).connect(this.filter('highpass', 4500)).connect(this.env(t, 0.22, 0.002, 1.5));
  }

  private riser(t: number, dur: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = this.filter('bandpass', 400, 2.5);
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(7000, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + dur * 0.97);
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(bp).connect(g).connect(this.bus);
    src.start(t);
    src.stop(t + dur);
  }
}
