import { describe, expect, it } from 'vitest';
import { parseMessage } from '../src/core/protocol';

describe('parseMessage', () => {
  it('accepts valid control messages', () => {
    expect(parseMessage({ type: 'blackout', on: true })).toEqual({ type: 'blackout', on: true });
    expect(parseMessage({ type: 'mode', mode: 'CALIBRATION' })).toEqual({ type: 'mode', mode: 'CALIBRATION' });
    expect(parseMessage({ type: 'state', blackout: false, mode: 'AMBIENT' })).toEqual({
      type: 'state', blackout: false, mode: 'AMBIENT',
    });
  });

  it('rejects malformed or unknown messages', () => {
    expect(parseMessage(null)).toBeNull();
    expect(parseMessage('blackout')).toBeNull();
    expect(parseMessage({ type: 'blackout', on: 'yes' })).toBeNull();
    expect(parseMessage({ type: 'mode', mode: 'STROBE' })).toBeNull();
    expect(parseMessage({ type: 'status', fps: NaN })).toBeNull();
    expect(parseMessage({ type: 'nope' })).toBeNull();
  });

  it('strips unexpected fields', () => {
    expect(parseMessage({ type: 'blackout', on: false, extra: 1 })).toEqual({ type: 'blackout', on: false });
  });
});
