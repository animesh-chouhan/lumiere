// Console audio: the same AudioEngine the output window runs, used by the studio while no
// output window is open. Only one side is ever audible: the studio parks this engine as soon
// as an output window reports in, and takes over again when it goes away.

import type { ProjectorStatus } from '../core/protocol';
import type { ShowSettings } from '../core/settings';
import { loadTrack } from '../core/trackStore';
import { AudioEngine } from '../projector/audio';

/** The audio fields of a projector status, so the UI can show either source the same way. */
export type AudioSnapshot = Pick<
  ProjectorStatus,
  'audioLevel' | 'bpm' | 'beatCount' | 'mic' | 'track' | 'trackName' | 'trackPos' | 'trackDur' | 'playing' | 'needsClick'
>;

let engine: AudioEngine | null = null;

/** One engine per page (an AudioContext is a scarce resource; React may mount twice in development). */
export function getLocalAudio(): AudioEngine {
  if (!engine) {
    engine = new AudioEngine();
    void loadTrack()
      .then((t) => t && engine!.track.load(t.blob, t.name))
      .catch((e) => console.warn('[LUMIERE] track store unavailable:', e));
  }
  return engine;
}

export function snapshot(a: AudioEngine): AudioSnapshot {
  return {
    audioLevel: Math.round(a.frame.level * 100) / 100,
    bpm: Math.round(a.bpm),
    beatCount: a.frame.beatCount,
    mic: a.micState,
    track: a.track.state,
    trackName: a.track.name,
    trackPos: Math.round(a.track.position * 10) / 10,
    trackDur: Math.round(a.track.duration * 10) / 10,
    playing: a.track.playing,
    needsClick: a.needsClick,
  };
}

/** Plays the operator's settings here, or parks the engine silently while the output window has the audio. */
export function applyLocal(a: AudioEngine, s: ShowSettings, active: boolean): void {
  if (active) {
    a.apply(s);
    return;
  }
  a.track.pause();
  a.apply({ ...s, audioSource: 'synthetic', beatSound: false });
}
