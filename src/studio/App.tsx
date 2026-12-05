import { useEffect, useRef, useState } from 'react';
import { Bus } from '../core/bus';
import type { MicState, Mode, ProjectorStatus } from '../core/protocol';
import { DEFAULT_SETTINGS, PALETTES, PATTERNS, parseSettings, type ShowSettings } from '../core/settings';

const STALE_MS = 1500;
const SETTINGS_KEY = 'lumiere.settings.v1';
// Modes listed here are selectable; the others arrive with later milestones.
const AVAILABLE: Mode[] = ['AMBIENT', 'CALIBRATION'];

const MIC_TEXT: Record<MicState, string> = {
  off: 'off',
  'needs-click': 'click once in the output window',
  starting: 'starting… allow the mic prompt in the output window',
  active: 'listening',
  denied: 'blocked: allow microphone for this site, then click the output window',
  error: 'no microphone found: using built-in beat',
};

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

export function App() {
  const busRef = useRef<Bus | null>(null);
  const [blackout, setBlackout] = useState(false);
  const [mode, setMode] = useState<Mode>('AMBIENT');
  const [settings, setSettings] = useState<ShowSettings>(loadSettings);
  const [status, setStatus] = useState<ProjectorStatus | null>(null);
  const [lastSeen, setLastSeen] = useState(0);
  const [now, setNow] = useState(() => performance.now());
  const stateRef = useRef({ blackout, mode, settings });
  stateRef.current = { blackout, mode, settings };
  const lastNonCalibration = useRef<Mode>('AMBIENT');

  useEffect(() => {
    const bus = new Bus();
    busRef.current = bus;
    const off = bus.on((msg) => {
      if (msg.type === 'hello') {
        bus.send({ type: 'state', ...stateRef.current });
      } else if (msg.type === 'status') {
        setStatus(msg);
        setLastSeen(performance.now());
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
  }, []);

  // The studio is the source of truth: push full state whenever it changes.
  useEffect(() => {
    busRef.current?.send({ type: 'state', blackout, mode, settings });
  }, [blackout, mode, settings]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  }, [settings]);

  const set = (patch: Partial<ShowSettings>) => setSettings((s) => ({ ...s, ...patch }));

  const toggleCalibration = () =>
    setMode((m) => {
      if (m === 'CALIBRATION') return lastNonCalibration.current;
      lastNonCalibration.current = m;
      return 'CALIBRATION';
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'b') setBlackout((b) => !b);
      else if (k === 'c') toggleCalibration();
      else if (k === 'a') set({ pattern: -1 });
      else if (k >= '1' && k <= String(PATTERNS.length)) set({ pattern: Number(k) - 1 });
      else if (k === 'p') setSettings((s) => ({ ...s, palette: s.palette < 0 ? 0 : s.palette >= PALETTES.length - 1 ? -1 : s.palette + 1 }));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const connected = status !== null && now - lastSeen < STALE_MS;
  const st = connected ? status! : null;

  const openProjector = () => {
    window.open(`${import.meta.env.BASE_URL}projector.html`, 'lumiere-projector', 'popup,width=960,height=540');
  };

  const sendPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons === 0 && e.type === 'pointermove') return;
    const r = e.currentTarget.getBoundingClientRect();
    busRef.current?.send({ type: 'pointer', x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };

  return (
    <div className="studio">
      <header className="bar">
        <span className="brand">LUMIERE</span>
        <Stat label="Output" value={st ? 'connected' : 'not connected'} tone={st ? 'ok' : 'warn'} />
        <Stat label="FPS" value={st ? st.fps.toFixed(1) : '–'} tone={st && st.fps < 50 ? 'warn' : undefined} />
        <Stat label="p95" value={st ? `${st.frameMsP95.toFixed(1)} ms` : '–'} />
        <Stat label="Size" value={st ? `${st.width}×${st.height}` : '–'} />
        <Stat label="Mode" value={mode} />
        {st?.contextLost && <Stat label="GPU" value="context lost" tone="warn" />}
        <button className={`blackout ${blackout ? 'on' : ''}`} onClick={() => setBlackout((b) => !b)} title="Blackout (B)">
          {blackout ? 'BLACKOUT ON (release)' : 'BLACKOUT'}
        </button>
      </header>

      <main className="panels">
        <section className="panel">
          <h2>1 · Output</h2>
          <p>
            Open the output window, drag it onto the projector display, then double-click it or press <kbd>F</kbd>{' '}
            inside it to go fullscreen.
          </p>
          <button onClick={openProjector}>Open output window</button>
        </section>

        <section className="panel">
          <h2>2 · Mapping</h2>
          <p>
            Turn on calibration, then drag the four corner rings <b>in the output window</b> onto the corners of your
            surface. <kbd>Tab</kbd> picks a corner, arrow keys nudge it (<kbd>Shift</kbd> for ×10). Saved automatically.
          </p>
          <div className="row">
            <button className={mode === 'CALIBRATION' ? 'active' : ''} onClick={toggleCalibration}>
              {mode === 'CALIBRATION' ? 'Done calibrating (C)' : 'Calibrate (C)'}
            </button>
            <button onClick={() => window.confirm('Reset the mapping to full frame?') && busRef.current?.send({ type: 'resetMapping' })}>
              Reset mapping
            </button>
            <span className="note">{st ? (st.mapped ? 'corner-pinned' : 'full frame') : ''}</span>
          </div>
        </section>

        <section className="panel">
          <h2>3 · Audio</h2>
          <div className="row">
            <button className={settings.audioSource === 'synthetic' ? 'active' : ''} onClick={() => set({ audioSource: 'synthetic' })}>
              Built-in beat
            </button>
            <button className={settings.audioSource === 'mic' ? 'active' : ''} onClick={() => set({ audioSource: 'mic' })}>
              Microphone
            </button>
          </div>
          {settings.audioSource === 'synthetic' ? (
            <label className="slider">
              <span>BPM {settings.bpm}</span>
              <input type="range" min={70} max={180} step={1} value={settings.bpm} onChange={(e) => set({ bpm: Number(e.target.value) })} />
            </label>
          ) : (
            <>
              <p className={`note ${st?.mic === 'active' ? 'ok' : 'warn'}`}>Mic: {st ? MIC_TEXT[st.mic] : '–'}</p>
              <label className="slider">
                <span>Sensitivity ×{settings.micGain.toFixed(2)}</span>
                <input type="range" min={0.25} max={4} step={0.05} value={settings.micGain} onChange={(e) => set({ micGain: Number(e.target.value) })} />
              </label>
            </>
          )}
          <div className="meter">
            <div className="fill" style={{ width: `${Math.round((st?.audioLevel ?? 0) * 100)}%` }} />
          </div>
          <p className="note">
            {st ? `${st.bpm} BPM · beat ${st.beatCount}` : '–'}
            {settings.audioSource === 'mic' && st && st.mic !== 'active' ? ' · built-in beat until mic runs' : ''}
          </p>
        </section>

        <section className="panel">
          <h2>4 · Look</h2>
          <div className="row">
            <button className={settings.pattern === -1 ? 'active' : ''} onClick={() => set({ pattern: -1 })}>Auto (A)</button>
            {PATTERNS.map((p, i) => (
              <button key={p} className={settings.pattern === i ? 'active' : ''} onClick={() => set({ pattern: i })}>
                {p} ({i + 1})
              </button>
            ))}
          </div>
          <div className="row swatches">
            <button className={settings.palette === -1 ? 'active' : ''} onClick={() => set({ palette: -1 })}>Auto</button>
            {PALETTES.map((p, i) => (
              <button
                key={p.name}
                title={p.name}
                className={`swatch ${settings.palette === i ? 'active' : ''}`}
                style={{ background: `linear-gradient(90deg, ${rgb(p.a)}, ${rgb(p.b)})` }}
                onClick={() => set({ palette: i })}
              />
            ))}
          </div>
          <label className="slider">
            <span>Intensity {Math.round(settings.intensity * 100)}%</span>
            <input type="range" min={0} max={1.5} step={0.01} value={settings.intensity} onChange={(e) => set({ intensity: Number(e.target.value) })} />
          </label>
          <p className="note">
            Now: {st ? `${PATTERNS[st.pattern] ?? '–'} · ${PALETTES[st.palette]?.name ?? '–'}` : '–'}
          </p>
        </section>

        <section className="panel">
          <h2>5 · Steer</h2>
          <p className="note">Drag here to move the beam source (FAN, STAR) and tilt (CROSSFIRE, SCANNER).</p>
          <div className="pad" onPointerDown={sendPointer} onPointerMove={sendPointer} />
        </section>

        <section className="panel">
          <h2>Shortcuts</h2>
          <ul className="keys">
            <li><kbd>B</kbd> blackout (works in either window)</li>
            <li><kbd>1</kbd>–<kbd>{PATTERNS.length}</kbd> pattern · <kbd>A</kbd> auto · <kbd>P</kbd> next palette</li>
            <li><kbd>C</kbd> calibrate mapping</li>
            <li><kbd>F</kbd> / double-click: fullscreen (in the output window)</li>
          </ul>
          <div className="row">
            {AVAILABLE.map((m) => (
              <span key={m} className={`note ${mode === m ? 'ok' : ''}`}>{m}</span>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

const rgb = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' }) {
  return (
    <span className={`stat ${tone ?? ''}`}>
      <span className="label">{label}</span> {value}
    </span>
  );
}
