import { useEffect, useMemo, useRef, useState } from 'react';
import { Bus } from '../core/bus';
import type { MicState, Mode, ProjectorStatus } from '../core/protocol';
import { DEFAULT_SETTINGS, PALETTES, PATTERNS, parseSettings, type ShowSettings } from '../core/settings';
import { BPM_MAX, BPM_MIN, BeatClock, TapTempo } from '../core/tempo';
import { CueMatrix } from './components/CueMatrix';
import { Knob } from './components/Knob';
import { BeatLamps, HISTORY_COLUMNS, LevelHistory } from './components/Meters';
import { Preview, type PreviewState } from './components/Preview';
import { XYPad } from './components/XYPad';

const STALE_MS = 1500;
const SETTINGS_KEY = 'lumiere.settings.v1';

const MIC_TEXT: Record<MicState, string> = {
  off: 'Off',
  'needs-click': 'Click once in the output window to start audio',
  starting: 'Starting. Allow the microphone prompt in the output window',
  active: 'Listening',
  denied: 'Blocked. Allow the microphone for this site, then click the output window',
  error: 'No microphone found. Using the built-in beat',
};

const SHORTCUTS: [string, string][] = [
  ['B', 'Blackout (either window)'],
  [`1–${PATTERNS.length}`, 'Select pattern'],
  ['A', 'Auto pattern'],
  ['P', 'Next palette'],
  ['T', 'Tap tempo'],
  ['C', 'Calibrate mapping'],
  ['F', 'Fullscreen (output window)'],
];

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}

function loadSettings(): ShowSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return (raw && parseSettings(JSON.parse(raw))) || { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

const clampBpm = (v: number) => Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(v)));
const patternName = (i: number) => (i < 0 ? 'Auto' : PATTERNS[i] ?? '–');
const paletteName = (i: number) => (i < 0 ? 'Auto' : PALETTES[i]?.name ?? '–');

export function App() {
  const busRef = useRef<Bus | null>(null);
  const [blackout, setBlackout] = useState(false);
  const [mode, setMode] = useState<Mode>('AMBIENT');
  const [settings, setSettings] = useState<ShowSettings>(loadSettings);
  const [status, setStatus] = useState<ProjectorStatus | null>(null);
  const [lastSeen, setLastSeen] = useState(0);
  const [now, setNow] = useState(() => performance.now());
  const [levels, setLevels] = useState<number[]>([]);
  const [pointer, setPointer] = useState({ x: 0.5, y: 0.5 });
  const stateRef = useRef({ blackout, mode, settings });
  stateRef.current = { blackout, mode, settings };
  const lastNonCalibration = useRef<Mode>('AMBIENT');
  const clock = useMemo(() => new BeatClock(), []);
  const tapper = useMemo(() => new TapTempo(), []);

  useEffect(() => {
    const bus = new Bus();
    busRef.current = bus;
    const off = bus.on((msg) => {
      if (msg.type === 'hello') {
        bus.send({ type: 'state', ...stateRef.current });
      } else if (msg.type === 'status') {
        const t = performance.now();
        setStatus(msg);
        setLastSeen(t);
        clock.sync(msg.beatCount, msg.bpm, t / 1000);
        setLevels((l) => [...l.slice(-(HISTORY_COLUMNS - 1)), msg.audioLevel]);
      } else if (msg.type === 'blackout') {
        setBlackout(msg.on); // B pressed in the output window
      }
    });
    const tick = setInterval(() => setNow(performance.now()), 250);
    return () => {
      off();
      clearInterval(tick);
      bus.close();
      busRef.current = null;
    };
  }, [clock]);

  // The studio is the source of truth: push full state whenever it changes.
  useEffect(() => {
    busRef.current?.send({ type: 'state', blackout, mode, settings });
  }, [blackout, mode, settings]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage full or disabled: settings still apply for this session */
    }
  }, [settings]);

  const connected = status !== null && now - lastSeen < STALE_MS;
  const st = connected ? status! : null;

  // Without an output to follow, the local clock runs at the operator's tempo.
  useEffect(() => {
    if (!connected) clock.setTempo(settings.bpm, performance.now() / 1000);
  }, [connected, settings.bpm, clock]);

  const set = (patch: Partial<ShowSettings>) => setSettings((s) => ({ ...s, ...patch }));

  const toggleCalibration = () =>
    setMode((m) => {
      if (m === 'CALIBRATION') return lastNonCalibration.current;
      lastNonCalibration.current = m;
      return 'CALIBRATION';
    });

  const tap = () => {
    if (stateRef.current.settings.audioSource !== 'synthetic') return;
    const bpm = tapper.tap(performance.now() / 1000);
    if (bpm !== null) set({ bpm: clampBpm(bpm) });
  };

  const steer = (p: { x: number; y: number }) => {
    setPointer(p);
    busRef.current?.send({ type: 'pointer', ...p });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'b') setBlackout((b) => !b);
      else if (k === 'c') toggleCalibration();
      else if (k === 'a') set({ pattern: -1 });
      else if (k === 't') {
        if (!e.repeat) tap();
      } else if (k >= '1' && k <= String(PATTERNS.length)) set({ pattern: Number(k) - 1 });
      else if (k === 'p') setSettings((s) => ({ ...s, palette: s.palette < 0 ? 0 : s.palette >= PALETTES.length - 1 ? -1 : s.palette + 1 }));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // Handlers only use setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openProjector = () => {
    window.open(`${import.meta.env.BASE_URL}projector.html`, 'lumiere-projector', 'popup,width=960,height=540');
  };
  const resetMapping = () => {
    if (window.confirm('Reset the mapping to full frame? The current corner positions will be lost.')) {
      busRef.current?.send({ type: 'resetMapping' });
    }
  };

  // Preview reads this every frame without re-rendering React.
  const previewRef = useRef<PreviewState>(null!);
  previewRef.current = {
    blackout,
    mode,
    pattern: st ? st.pattern : settings.pattern,
    palette: st ? st.palette : settings.palette,
    intensity: settings.intensity,
    level: st?.audioLevel ?? 0,
    simulate: !st,
    pointer,
  };

  const synthetic = settings.audioSource === 'synthetic';
  const micLive = !synthetic && st?.mic === 'active';
  const aspect = st && st.height > 0 ? st.width / st.height : 16 / 9;
  const level = st?.audioLevel ?? 0;

  return (
    <div className={`studio ${blackout ? 'is-blackout' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-name">LUMIERE</span>
          <span className="brand-sub">Studio</span>
        </div>
        <div className="readouts">
          <Readout label="Output" value={st ? 'Connected' : 'Offline'} tone={st ? 'ok' : 'warn'} led />
          <Readout label="Frame rate" value={st ? `${st.fps.toFixed(1)} fps` : '—'} tone={st && st.fps < 50 ? 'warn' : undefined} />
          <Readout label="Frame p95" value={st ? `${st.frameMsP95.toFixed(1)} ms` : '—'} tone={st && st.frameMsP95 > 20 ? 'warn' : undefined} />
          <Readout label="Raster" value={st ? `${st.width} × ${st.height}` : '—'} />
          <Readout label="Mode" value={mode === 'CALIBRATION' ? 'Calibration' : 'Ambient'} tone={mode === 'CALIBRATION' ? 'warn' : undefined} />
          <Readout label="Tempo" value={st ? `${st.bpm} BPM` : `${settings.bpm} BPM`} />
          {st?.contextLost && <Readout label="GPU" value="Context lost" tone="danger" led />}
        </div>
        <button
          className={`blackout ${blackout ? 'on' : ''}`}
          onClick={() => setBlackout((b) => !b)}
          aria-pressed={blackout}
          title="Blackout (B). Suppresses every output layer until released."
        >
          <span className="blackout-label">{blackout ? 'Blackout active' : 'Blackout'}</span>
          <span className="blackout-hint">{blackout ? 'Click or B to release' : 'B'}</span>
        </button>
      </header>

      <div className="workspace">
        {/* Program column */}
        <section className="col col-program">
          <Panel title="Program" meta={st ? `${st.backend}` : 'Local simulation'}>
            <Preview stateRef={previewRef} clock={clock} aspect={aspect}>
              <div className="preview-tags">
                <span className={`tag ${st ? 'tag-live' : ''}`}>{st ? 'Following output' : 'No output'}</span>
                <span className="tag">Pre-mapping</span>
              </div>
              {blackout && <div className="preview-blackout">Blackout</div>}
              {mode === 'CALIBRATION' && !blackout && <div className="preview-caption">Calibration grid</div>}
            </Preview>
            <div className="program-meta mono">
              <span>{patternName(st ? st.pattern : settings.pattern)}</span>
              <span className="sep" />
              <span>{paletteName(st ? st.palette : settings.palette)}</span>
              <span className="grow" />
              <span>{Math.round(settings.intensity * 100)}%</span>
            </div>
          </Panel>

          <Panel title="Transport" meta={synthetic ? 'Built-in beat' : micLive ? 'Detected from microphone' : 'Waiting for microphone'}>
            <div className="transport">
              <div className="tempo">
                <span className="tempo-value mono">{st ? st.bpm : settings.bpm}</span>
                <span className="tempo-unit">BPM</span>
              </div>
              <BeatLamps clock={clock} />
              <button className="tap" onClick={tap} disabled={!synthetic} title={synthetic ? 'Tap tempo (T)' : 'Tempo follows the microphone'}>
                Tap
              </button>
            </div>
            <div className="nudge">
              <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm / 2) })}>÷2</button>
              <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm - 1) })}>−1</button>
              <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm + 1) })}>+1</button>
              <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm * 2) })}>×2</button>
            </div>
            <div className="history">
              <div className="history-head">
                <span>Level</span>
                <span className="mono">{st ? `${Math.round(level * 100)}%` : '—'}</span>
              </div>
              <LevelHistory samples={levels} />
              <div className="history-axis mono"><span>−16 s</span><span>now</span></div>
            </div>
          </Panel>
        </section>

        {/* Performance column */}
        <section className="col col-perform">
          <Panel
            title="Cue matrix"
            meta={`Selected ${patternName(settings.pattern)} · ${paletteName(settings.palette)}`}
            className="grow-panel"
          >
            <CueMatrix
              pattern={settings.pattern}
              palette={settings.palette}
              onAir={st && !blackout ? { pattern: st.pattern, palette: st.palette } : null}
              onSelect={set}
            />
          </Panel>

          <div className="split">
            <Panel title="Master">
              <div className="knobs">
                <Knob
                  label="Intensity"
                  value={settings.intensity}
                  min={0}
                  max={1.5}
                  step={0.01}
                  defaultValue={DEFAULT_SETTINGS.intensity}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => set({ intensity: v })}
                  title="Overall brightness. Double-click to reset to 100%."
                />
                <Knob
                  label="Tempo"
                  value={settings.bpm}
                  min={BPM_MIN}
                  max={BPM_MAX}
                  step={1}
                  defaultValue={DEFAULT_SETTINGS.bpm}
                  format={(v) => `${Math.round(v)}`}
                  onChange={(v) => set({ bpm: v })}
                  disabled={!synthetic}
                  title={synthetic ? 'Built-in beat tempo. Double-click to reset.' : 'Tempo follows the microphone'}
                />
                <Knob
                  label="Mic gain"
                  value={settings.micGain}
                  min={0.25}
                  max={4}
                  step={0.05}
                  defaultValue={DEFAULT_SETTINGS.micGain}
                  format={(v) => `×${v.toFixed(2)}`}
                  onChange={(v) => set({ micGain: v })}
                  disabled={synthetic}
                  title={synthetic ? 'Applies when the microphone is the source' : 'Microphone sensitivity. Double-click to reset.'}
                />
              </div>
            </Panel>
            <Panel title="Steer" meta="Beam origin and tilt">
              <XYPad value={pointer} onChange={steer} />
            </Panel>
          </div>
        </section>

        {/* System column */}
        <aside className="col col-system">
          <Panel title="Output">
            <div className="kv">
              <span>Window</span>
              <span className={st ? 'ok' : 'warn'}>{st ? 'Running' : 'Not open'}</span>
              <span>Renderer</span>
              <span className="mono">{st?.backend ?? '—'}</span>
            </div>
            <button className="wide" onClick={openProjector}>Open output window</button>
            <p className="help">
              Drag the window onto the projector display (macOS: extended display), then double-click it or press{' '}
              <kbd>F</kbd> inside it for fullscreen.
            </p>
          </Panel>

          <Panel title="Mapping">
            <div className="kv">
              <span>Surface</span>
              <span>{st ? (st.mapped ? 'Corner-pinned' : 'Full frame') : '—'}</span>
            </div>
            <div className="btn-row">
              <button className={mode === 'CALIBRATION' ? 'active' : ''} onClick={toggleCalibration} aria-pressed={mode === 'CALIBRATION'}>
                {mode === 'CALIBRATION' ? 'Finish calibration' : 'Calibrate'} <kbd>C</kbd>
              </button>
              <button onClick={resetMapping}>Reset</button>
            </div>
            <p className="help">
              In calibration, drag the four corner rings <b>in the output window</b> onto your surface. <kbd>Tab</kbd>{' '}
              selects a corner, arrow keys nudge (<kbd>Shift</kbd> ×10). Saved automatically.
            </p>
          </Panel>

          <Panel title="Audio input">
            <div className="segmented" role="radiogroup" aria-label="Audio source">
              <button role="radio" aria-checked={synthetic} className={synthetic ? 'active' : ''} onClick={() => set({ audioSource: 'synthetic' })}>
                Built-in beat
              </button>
              <button role="radio" aria-checked={!synthetic} className={!synthetic ? 'active' : ''} onClick={() => set({ audioSource: 'mic' })}>
                Microphone
              </button>
            </div>
            <div className="kv">
              <span>Microphone</span>
              <span className={micLive ? 'ok' : synthetic ? '' : 'warn'}>{synthetic ? 'Not in use' : st ? MIC_TEXT[st.mic] : '—'}</span>
            </div>
            <div className="meter" role="meter" aria-label="Audio level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
              <div className="meter-fill" style={{ width: `${Math.round(level * 100)}%` }} />
              <div className="meter-ticks" />
            </div>
            {!synthetic && st && st.mic !== 'active' && <p className="help warn">Built-in beat runs until the microphone starts.</p>}
          </Panel>

          <Panel title="Keyboard">
            <dl className="keys">
              {SHORTCUTS.map(([k, v]) => (
                <div key={k}>
                  <dt><kbd>{k}</kbd></dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        </aside>
      </div>

      <footer className="statusbar mono">
        <span>
          On air <b>{st ? `${patternName(st.pattern)} · ${paletteName(st.palette)}` : '—'}</b>
        </span>
        <span>
          Beat <b>{st ? st.beatCount : '—'}</b>
        </span>
        <span className="grow" />
        <span>Settings saved on this machine</span>
      </footer>
    </div>
  );
}

function Panel({ title, meta, className, children }: { title: string; meta?: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={`panel ${className ?? ''}`}>
      <header className="panel-head">
        <h2>{title}</h2>
        {meta && <span className="panel-meta">{meta}</span>}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

function Readout({ label, value, tone, led }: { label: string; value: string; tone?: 'ok' | 'warn' | 'danger'; led?: boolean }) {
  return (
    <div className={`readout-cell ${tone ?? ''}`}>
      <span className="readout-label">{label}</span>
      <span className="readout-value mono">
        {led && <i className="led" />}
        {value}
      </span>
    </div>
  );
}
