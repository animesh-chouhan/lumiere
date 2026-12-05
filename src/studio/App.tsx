import { useEffect, useRef, useState } from 'react';
import { Bus } from '../core/bus';
import type { Mode, ProjectorStatus } from '../core/protocol';

const STALE_MS = 1500;
// Modes listed here are selectable; the others arrive with later milestones.
const AVAILABLE: Mode[] = ['AMBIENT', 'CALIBRATION'];
const PLANNED: Mode[] = ['INTERACTIVE', 'SHOW'];

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}

export function App() {
  const busRef = useRef<Bus | null>(null);
  const [blackout, setBlackout] = useState(false);
  const [mode, setMode] = useState<Mode>('AMBIENT');
  const [status, setStatus] = useState<ProjectorStatus | null>(null);
  const [lastSeen, setLastSeen] = useState(0);
  const [now, setNow] = useState(() => performance.now());
  const stateRef = useRef({ blackout, mode });
  stateRef.current = { blackout, mode };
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
      }
    });
    const tick = setInterval(() => setNow(performance.now()), 500);
    return () => {
      off();
      clearInterval(tick);
      bus.close();
      busRef.current = null;
    };
  }, []);

  // The studio is the source of truth: push full state whenever it changes.
  useEffect(() => {
    busRef.current?.send({ type: 'state', blackout, mode });
  }, [blackout, mode]);

  const toggleCalibration = () =>
    setMode((m) => {
      if (m === 'CALIBRATION') return lastNonCalibration.current;
      lastNonCalibration.current = m;
      return 'CALIBRATION';
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        setBlackout((b) => !b);
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        toggleCalibration();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const connected = status !== null && now - lastSeen < STALE_MS;

  const openProjector = () => {
    window.open(`${import.meta.env.BASE_URL}projector.html`, 'lumiere-projector', 'popup,width=960,height=540');
  };

  return (
    <div className="studio">
      <header className="bar">
        <span className="brand">LUMIERE</span>
        <Stat label="Output" value={connected ? 'connected' : 'not connected'} tone={connected ? 'ok' : 'warn'} />
        <Stat label="Backend" value={connected ? status!.backend : '–'} />
        <Stat label="FPS" value={connected ? status!.fps.toFixed(1) : '–'} />
        <Stat label="p95" value={connected ? `${status!.frameMsP95.toFixed(1)} ms` : '–'} />
        <Stat label="Size" value={connected ? `${status!.width}×${status!.height}` : '–'} />
        <Stat label="Mode" value={mode} />
        {connected && status!.contextLost && <Stat label="GPU" value="context lost" tone="warn" />}
        <button
          className={`blackout ${blackout ? 'on' : ''}`}
          onClick={() => setBlackout((b) => !b)}
          title="Blackout (B)"
        >
          {blackout ? 'BLACKOUT ON (release)' : 'BLACKOUT'}
        </button>
      </header>

      <main className="panels">
        <section className="panel">
          <h2>Output</h2>
          <p>
            Open the output window, drag it onto the projector display, then double-click it or press{' '}
            <kbd>F</kbd> inside it to go fullscreen. Browsers require that click to happen in the output window
            itself.
          </p>
          <button onClick={openProjector}>Open output window</button>
        </section>

        <section className="panel">
          <h2>Mode</h2>
          <div className="modes">
            {AVAILABLE.map((m) => (
              <button
                key={m}
                className={mode === m ? 'active' : ''}
                onClick={() => (m === 'CALIBRATION' ? mode !== m && toggleCalibration() : setMode(m))}
              >
                {m}
              </button>
            ))}
            {PLANNED.map((m) => (
              <button key={m} disabled title="Not implemented yet">
                {m}
              </button>
            ))}
          </div>
          <p className="note">
            AMBIENT renders black until the first scene (PHOTON) lands. CALIBRATION shows a full-frame test grid.
          </p>
        </section>

        <section className="panel">
          <h2>Shortcuts</h2>
          <ul className="keys">
            <li><kbd>B</kbd> blackout toggle (overrides everything, held until released)</li>
            <li><kbd>C</kbd> calibration grid toggle</li>
            <li><kbd>F</kbd> / double-click: fullscreen (in the output window)</li>
          </ul>
        </section>
      </main>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' }) {
  return (
    <span className={`stat ${tone ?? ''}`}>
      <span className="label">{label}</span> {value}
    </span>
  );
}
