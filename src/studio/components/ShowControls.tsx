import { MOTIONS } from '../../core/motion';
import { DEFAULT_SETTINGS, EFFECT_INFO, EFFECTS, PALETTES, PATTERNS, type ShowSettings } from '../../core/settings';
import type { BeatClock } from '../../core/tempo';
import { rgb } from './CueMatrix';
import { Knob } from './Knob';
import { BeatLamps } from './Meters';

// The controls an operator needs while watching the enlarged program monitor: look
// (pattern, palette, movement, effects), level (intensity, volume) and tempo. Blackout and sound
// stay in the top bar, which the expanded view never covers.

interface ShowControlsProps {
  settings: ShowSettings;
  set: (patch: Partial<ShowSettings>) => void;
  /** What the output (or console) is drawing now, for the on-air markers. */
  onAir: { pattern: number; palette: number; motion: number } | null;
  bpm: number;
  clock: BeatClock;
  canTap: boolean;
  onTap: () => void;
}

export function ShowControls({ settings, set, onAir, bpm, clock, canTap, onTap }: ShowControlsProps) {
  const option = (active: boolean, live: boolean) => `opt ${active ? 'active' : ''} ${live ? 'live' : ''}`;

  return (
    <aside className="show-controls" aria-label="Show controls">
      <section>
        <h3>Pattern</h3>
        <div className="opt-grid two">
          {[-1, ...PATTERNS.map((_, i) => i)].map((i) => (
            <button
              key={i}
              className={option(settings.pattern === i, i >= 0 && onAir?.pattern === i)}
              aria-pressed={settings.pattern === i}
              onClick={() => set({ pattern: i })}
            >
              <span>{i < 0 ? 'Auto' : PATTERNS[i]}</span>
              <kbd>{i < 0 ? 'A' : i + 1}</kbd>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>Palette</h3>
        <div className="swatch-grid">
          <button
            className={`sw auto ${settings.palette === -1 ? 'active' : ''}`}
            aria-pressed={settings.palette === -1}
            title="Auto palette (P steps through)"
            onClick={() => set({ palette: -1 })}
          >
            Auto
          </button>
          {PALETTES.map((p, i) => (
            <button
              key={p.name}
              className={`sw ${settings.palette === i ? 'active' : ''} ${onAir?.palette === i ? 'live' : ''}`}
              aria-pressed={settings.palette === i}
              aria-label={p.name}
              title={p.name}
              onClick={() => set({ palette: i })}
            >
              <span style={{ background: rgb(p.a) }} />
              <span style={{ background: rgb(p.b) }} />
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>Movement</h3>
        <div className="opt-grid three">
          {[-1, ...MOTIONS.map((_, i) => i)].map((i) => (
            <button
              key={i}
              className={option(settings.motion === i, i >= 0 && onAir?.motion === i)}
              aria-pressed={settings.motion === i}
              onClick={() => set({ motion: i })}
            >
              <span>{i < 0 ? 'Auto' : MOTIONS[i]}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>Effects</h3>
        <div className="opt-grid three">
          {EFFECTS.map((k) => (
            <button
              key={k}
              className={option(settings.effects[k], false)}
              aria-pressed={settings.effects[k]}
              title={EFFECT_INFO[k].info}
              onClick={() => set({ effects: { ...settings.effects, [k]: !settings.effects[k] } })}
            >
              <span>{EFFECT_INFO[k].label}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>Level</h3>
        <div className="knob-pair">
          <Knob
            label="Intensity"
            value={settings.intensity}
            min={0}
            max={1.5}
            step={0.01}
            defaultValue={DEFAULT_SETTINGS.intensity}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => set({ intensity: v })}
          />
          <Knob
            label="Volume"
            value={settings.volume}
            min={0}
            max={1}
            step={0.01}
            defaultValue={DEFAULT_SETTINGS.volume}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => set({ volume: v })}
          />
        </div>
      </section>

      <section>
        <h3>Tempo</h3>
        <div className="side-tempo">
          <span className="tempo-value mono">{bpm}</span>
          <span className="tempo-unit">BPM</span>
          <button className="tap" onClick={onTap} disabled={!canTap} title={canTap ? 'Tap tempo (T)' : 'Tempo follows the audio source'}>
            Tap
          </button>
        </div>
        <BeatLamps clock={clock} />
      </section>
    </aside>
  );
}
