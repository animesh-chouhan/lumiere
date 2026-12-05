// Messages exchanged between the studio (operator) and the projector (renderer owner)
// over a same-origin BroadcastChannel. Every message is validated on receipt.

import { parseSettings, type ShowSettings } from './settings';

export const CHANNEL_NAME = 'lumiere-control-v1';

export const MODES = ['AMBIENT', 'INTERACTIVE', 'SHOW', 'CALIBRATION'] as const;
export type Mode = (typeof MODES)[number];

export const MIC_STATES = ['off', 'needs-click', 'starting', 'active', 'denied', 'error'] as const;
export type MicState = (typeof MIC_STATES)[number];

export const TRANSPORT_ACTIONS = ['play', 'pause', 'restart'] as const;
export type TransportAction = (typeof TRANSPORT_ACTIONS)[number];

export const TRACK_STATES = ['none', 'loading', 'ready', 'error'] as const;
export type TrackState = (typeof TRACK_STATES)[number];

/** Studio -> projector. The studio is the source of truth for operator state. */
export type ControlMessage =
  | { type: 'state'; blackout: boolean; mode: Mode; settings: ShowSettings }
  | { type: 'blackout'; on: boolean } // also sent projector -> studio when B is pressed in the output window
  | { type: 'mode'; mode: Mode }
  | { type: 'settings'; settings: ShowSettings }
  | { type: 'pointer'; x: number; y: number } // normalized 0..1, origin top-left
  | { type: 'resetMapping' }
  | { type: 'transport'; action: TransportAction }
  | { type: 'trackChanged' }; // a new music file was saved to the track store

export interface ProjectorStatus {
  type: 'status';
  backend: string;
  fps: number;
  frameMsP95: number;
  width: number;
  height: number;
  blackout: boolean;
  mode: Mode;
  contextLost: boolean;
  audioLevel: number;
  bpm: number;
  beatCount: number;
  mic: MicState;
  pattern: number;
  palette: number;
  /** Beam movement on air (index into MOTIONS; the AUTO choice when auto). */
  motion: number;
  mapped: boolean;
  track: TrackState;
  trackName: string;
  trackPos: number;
  trackDur: number;
  playing: boolean;
  /** Playback is blocked until someone clicks the output window (browser autoplay rule). */
  needsClick: boolean;
}

/** Projector -> studio. */
export type ProjectorMessage = { type: 'hello' } | ProjectorStatus;

export type Message = ControlMessage | ProjectorMessage;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
export const isMode = (v: unknown): v is Mode => typeof v === 'string' && (MODES as readonly string[]).includes(v);
const isMic = (v: unknown): v is MicState => typeof v === 'string' && (MIC_STATES as readonly string[]).includes(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function parseMessage(data: unknown): Message | null {
  if (!isObj(data)) return null;
  switch (data.type) {
    case 'state': {
      const settings = parseSettings(data.settings);
      return typeof data.blackout === 'boolean' && isMode(data.mode) && settings
        ? { type: 'state', blackout: data.blackout, mode: data.mode, settings }
        : null;
    }
    case 'blackout':
      return typeof data.on === 'boolean' ? { type: 'blackout', on: data.on } : null;
    case 'mode':
      return isMode(data.mode) ? { type: 'mode', mode: data.mode } : null;
    case 'settings': {
      const settings = parseSettings(data.settings);
      return settings ? { type: 'settings', settings } : null;
    }
    case 'pointer':
      return isNum(data.x) && isNum(data.y) ? { type: 'pointer', x: clamp01(data.x), y: clamp01(data.y) } : null;
    case 'resetMapping':
      return { type: 'resetMapping' };
    case 'trackChanged':
      return { type: 'trackChanged' };
    case 'transport':
      return typeof data.action === 'string' && (TRANSPORT_ACTIONS as readonly string[]).includes(data.action)
        ? { type: 'transport', action: data.action as TransportAction }
        : null;
    case 'hello':
      return { type: 'hello' };
    case 'status': {
      const nums = ['fps', 'frameMsP95', 'width', 'height', 'audioLevel', 'bpm', 'beatCount', 'pattern', 'palette', 'motion', 'trackPos', 'trackDur'] as const;
      if (typeof data.backend !== 'string' || !nums.every((k) => isNum(data[k]))) return null;
      if (typeof data.blackout !== 'boolean' || !isMode(data.mode) || typeof data.contextLost !== 'boolean') return null;
      if (!isMic(data.mic) || typeof data.mapped !== 'boolean') return null;
      if (typeof data.track !== 'string' || !(TRACK_STATES as readonly string[]).includes(data.track)) return null;
      if (typeof data.trackName !== 'string' || typeof data.playing !== 'boolean' || typeof data.needsClick !== 'boolean') return null;
      return {
        type: 'status', backend: data.backend,
        fps: data.fps as number, frameMsP95: data.frameMsP95 as number,
        width: data.width as number, height: data.height as number,
        blackout: data.blackout, mode: data.mode, contextLost: data.contextLost,
        audioLevel: data.audioLevel as number, bpm: data.bpm as number, beatCount: data.beatCount as number,
        mic: data.mic, pattern: data.pattern as number, palette: data.palette as number, motion: data.motion as number, mapped: data.mapped,
        track: data.track as TrackState, trackName: data.trackName.slice(0, 200),
        trackPos: data.trackPos as number, trackDur: data.trackDur as number,
        playing: data.playing, needsClick: data.needsClick,
      };
    }
    default:
      return null;
  }
}
