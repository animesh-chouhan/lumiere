import { describe, expect, it } from 'vitest';
import { parseMessage } from '../src/core/protocol';
import { DEFAULT_SETTINGS, PATTERNS } from '../src/core/settings';

describe('parseMessage', () => {
  it('accepts valid control messages', () => {
    expect(parseMessage({ type: 'blackout', on: true })).toEqual({ type: 'blackout', on: true });
    expect(parseMessage({ type: 'mode', mode: 'CALIBRATION' })).toEqual({ type: 'mode', mode: 'CALIBRATION' });
    expect(parseMessage({ type: 'state', blackout: false, mode: 'AMBIENT', settings: DEFAULT_SETTINGS })).toEqual({
      type: 'state', blackout: false, mode: 'AMBIENT', settings: DEFAULT_SETTINGS,
    });
    expect(parseMessage({ type: 'pointer', x: 2, y: -1 })).toEqual({ type: 'pointer', x: 1, y: 0 });
  });

  it('rejects malformed or unknown messages', () => {
    expect(parseMessage(null)).toBeNull();
    expect(parseMessage('blackout')).toBeNull();
    expect(parseMessage({ type: 'blackout', on: 'yes' })).toBeNull();
    expect(parseMessage({ type: 'mode', mode: 'STROBE' })).toBeNull();
    expect(parseMessage({ type: 'status', fps: NaN })).toBeNull();
    expect(parseMessage({ type: 'nope' })).toBeNull();
    expect(parseMessage({ type: 'state', blackout: false, mode: 'AMBIENT' })).toBeNull();
    expect(parseMessage({ type: 'settings', settings: { ...DEFAULT_SETTINGS, audioSource: 'radio' } })).toBeNull();
  });

  it('clamps render scale and defaults it when missing', () => {
    const low = parseMessage({ type: 'settings', settings: { ...DEFAULT_SETTINGS, renderScale: 0.1 } });
    expect(low).toEqual({ type: 'settings', settings: { ...DEFAULT_SETTINGS, renderScale: 0.5 } });
    const { renderScale: _omit, ...old } = DEFAULT_SETTINGS;
    expect(parseMessage({ type: 'settings', settings: old })).toEqual({ type: 'settings', settings: DEFAULT_SETTINGS });
  });

  it('defaults effects when missing, partial or malformed', () => {
    const { effects: _omit, ...old } = DEFAULT_SETTINGS;
    expect(parseMessage({ type: 'settings', settings: old })).toEqual({ type: 'settings', settings: DEFAULT_SETTINGS });
    expect(parseMessage({ type: 'settings', settings: { ...DEFAULT_SETTINGS, effects: 'off' } }))
      .toEqual({ type: 'settings', settings: DEFAULT_SETTINGS });
    const partial = parseMessage({ type: 'settings', settings: { ...DEFAULT_SETTINGS, effects: { glow: false, haze: 0, extra: true } } });
    expect(partial).toEqual({ type: 'settings', settings: { ...DEFAULT_SETTINGS, effects: { ...DEFAULT_SETTINGS.effects, glow: false } } });
  });

  it('round-trips every effect switched off', () => {
    const effects = { glow: false, haze: false, smoke: false, pulse: false, shockwave: false };
    expect(parseMessage({ type: 'settings', settings: { ...DEFAULT_SETTINGS, effects } }))
      .toEqual({ type: 'settings', settings: { ...DEFAULT_SETTINGS, effects } });
  });

  it('clamps out-of-range settings', () => {
    const msg = parseMessage({ type: 'settings', settings: { ...DEFAULT_SETTINGS, intensity: 9, pattern: 99, bpm: 5 } });
    expect(msg).toEqual({ type: 'settings', settings: { ...DEFAULT_SETTINGS, intensity: 1.5, pattern: PATTERNS.length - 1, bpm: 60 } });
  });

  it('strips unexpected fields', () => {
    expect(parseMessage({ type: 'blackout', on: false, extra: 1 })).toEqual({ type: 'blackout', on: false });
  });
});
