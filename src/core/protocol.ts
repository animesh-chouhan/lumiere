// Messages exchanged between the studio (operator) and the projector (renderer owner)
// over a same-origin BroadcastChannel. Every message is validated on receipt.

export const CHANNEL_NAME = 'lumiere-control-v1';

export const MODES = ['AMBIENT', 'INTERACTIVE', 'SHOW', 'CALIBRATION'] as const;
export type Mode = (typeof MODES)[number];

/** Studio -> projector. The studio is the source of truth for operator state. */
export type ControlMessage =
  | { type: 'state'; blackout: boolean; mode: Mode }
  | { type: 'blackout'; on: boolean }
  | { type: 'mode'; mode: Mode };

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
}

/** Projector -> studio. */
export type ProjectorMessage = { type: 'hello' } | ProjectorStatus;

export type Message = ControlMessage | ProjectorMessage;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
export const isMode = (v: unknown): v is Mode => typeof v === 'string' && (MODES as readonly string[]).includes(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parseMessage(data: unknown): Message | null {
  if (!isObj(data)) return null;
  switch (data.type) {
    case 'state':
      return typeof data.blackout === 'boolean' && isMode(data.mode)
        ? { type: 'state', blackout: data.blackout, mode: data.mode }
        : null;
    case 'blackout':
      return typeof data.on === 'boolean' ? { type: 'blackout', on: data.on } : null;
    case 'mode':
      return isMode(data.mode) ? { type: 'mode', mode: data.mode } : null;
    case 'hello':
      return { type: 'hello' };
    case 'status':
      return typeof data.backend === 'string' &&
        isNum(data.fps) && isNum(data.frameMsP95) && isNum(data.width) && isNum(data.height) &&
        typeof data.blackout === 'boolean' && isMode(data.mode) && typeof data.contextLost === 'boolean'
        ? {
            type: 'status', backend: data.backend, fps: data.fps, frameMsP95: data.frameMsP95,
            width: data.width, height: data.height, blackout: data.blackout, mode: data.mode,
            contextLost: data.contextLost,
          }
        : null;
    default:
      return null;
  }
}
