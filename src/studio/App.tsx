import { useEffect, useMemo, useRef, useState } from 'react';
import { Bus } from '../core/bus';
import { MOTION_INFO, MOTIONS } from '../core/motion';
import type { MicState, Mode, ProjectorStatus, TrackState, TransportAction } from '../core/protocol';
import { DEFAULT_SETTINGS, EFFECT_INFO, EFFECTS, GROOVE_INFO, GROOVES, PALETTES, PATTERNS, RENDER_SCALES, parseSettings, type ShowSettings } from '../core/settings';
import { BPM_MAX, BPM_MIN, BeatClock, TapTempo } from '../core/tempo';
import { saveTrack } from '../core/trackStore';
import { applyLocal, getLocalAudio, snapshot, type AudioSnapshot } from './localAudio';
import { ShowControls } from './components/ShowControls';
import { Splitter } from './components/Splitter';
import { clamp, readLayout, writeLayout } from './layout';
import { CueMatrix } from './components/CueMatrix';
import { Knob } from './components/Knob';
import { BeatLamps, HISTORY_COLUMNS, LevelHistory } from './components/Meters';
import { MusicMap } from './components/MusicMap';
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

const TRACK_TEXT: Record<TrackState, string> = {
  none: 'No file loaded',
  loading: 'Decoding and analysing…',
  ready: 'Ready',
  error: 'Could not decode this file',
};

const SHORTCUTS: [string, string][] = [
  ['B', 'Blackout (either window)'],
  ['Space', 'Play / pause music file'],
  [`1–${PATTERNS.length}`, 'Select pattern'],
  ['A', 'Auto pattern'],
  ['P', 'Next palette'],
  ['Q–R', 'Pan / scan / step / mirror'],
  ['S', 'Auto movement'],
  ['T', 'Tap tempo'],
  ['M', 'Drums on / off'],
  ['G', 'Next groove'],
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

const clock2 = (sec: number) => {
  const t = Math.max(0, Math.floor(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
const clampBpm = (v: number) => Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(v)));
const patternName = (i: number) => (i < 0 ? 'Auto' : PATTERNS[i] ?? '–');
const paletteName = (i: number) => (i < 0 ? 'Auto' : PALETTES[i]?.name ?? '–');
const motionName = (i: number) => (i < 0 ? 'Auto' : MOTIONS[i] ?? '–');
const MOTION_KEYS = ['q', 'w', 'e', 'r'];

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
  const [expanded, setExpanded] = useState(false);
  // Column widths (px) set by dragging the column handles; null = stylesheet default.
  const [cols, setCols] = useState(() => {
    const l = readLayout();
    return { left: l.left, right: l.right };
  });
  const workspaceRef = useRef<HTMLDivElement>(null);
  const leftColRef = useRef<HTMLElement>(null);
  const rightColRef = useRef<HTMLElement>(null);
  const MIN_CENTER = 600; // the cue matrix needs this to show every palette column legibly
  const resizeCol = (side: 'left' | 'right', px: number) => {
    const total = workspaceRef.current?.clientWidth ?? window.innerWidth;
    const other = side === 'left' ? rightColRef.current?.offsetWidth ?? 290 : leftColRef.current?.offsetWidth ?? 420;
    const [lo, hi] = side === 'left' ? [300, total - other - MIN_CENTER - 10] : [240, Math.min(560, total - other - MIN_CENTER - 10)];
    const w = Math.round(clamp(px, lo, Math.max(lo, hi)));
    setCols((c) => ({ ...c, [side]: w }));
    writeLayout({ [side]: w });
  };
  const resetCol = (side: 'left' | 'right') => {
    setCols((c) => ({ ...c, [side]: null }));
    writeLayout({ [side]: null });
  };
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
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
        if (!localActiveRef.current) {
          // Meters and beat lamps follow whichever side is audible.
          clock.sync(msg.beatCount, msg.bpm, t / 1000);
          setLevels((l) => [...l.slice(-(HISTORY_COLUMNS - 1)), msg.audioLevel]);
        }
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
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const localActiveRef = useRef(true);

  // Console audio: runs while no output window is open, so the operator can always hear the show.
  const local = getLocalAudio();
  const [localSnap, setLocalSnap] = useState<AudioSnapshot>(() => snapshot(local));
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      local.update(Math.min((t - last) / 1000, 0.1), t / 1000);
      last = t;
    };
    raf = requestAnimationFrame(loop);
    const tick = setInterval(() => {
      if (!localActiveRef.current) return; // the output window's status drives the meters
      const snap = snapshot(local);
      setLocalSnap(snap);
      clock.sync(local.frame.beatCount, local.bpm, performance.now() / 1000);
      setLevels((l) => [...l.slice(-(HISTORY_COLUMNS - 1)), snap.audioLevel]);
    }, 250);
    // Browsers start audio only after a click or key press in this window.
    const unlock = () => local.resumeFromGesture();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(tick);
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
  }, [local, clock]);

  // Exactly one side is audible: the console while no output is open, else the output window.
  // A just-opened output cannot play until it is clicked, so the console keeps the drums
  // going until then rather than dropping to silence.
  const outputLocked = connected && status!.needsClick;
  const localActive = !connected || (outputLocked && settings.audioSource === 'synthetic');
  localActiveRef.current = localActive;
  useEffect(() => applyLocal(local, settings, localActive), [local, settings, localActive]);

  /** Audio state from whichever side is playing. */
  const au: AudioSnapshot = st && !localActive ? st : localSnap;
  const where = localActive ? 'this console' : 'output window';

  const set = (patch: Partial<ShowSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const toggleEffect = (k: (typeof EFFECTS)[number]) => setSettings((s) => ({ ...s, effects: { ...s.effects, [k]: !s.effects[k] } }));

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
      if (k === 'escape') {
        setExpanded(false);
        return;
      }
      if (k === ' ') {
        // A focused button already handles Space itself.
        if (e.target instanceof HTMLButtonElement || stateRef.current.settings.audioSource !== 'track') return;
        transport(playingRef.current ? 'pause' : 'play');
      } else if (k === 'b') setBlackout((b) => !b);
      else if (k === 'm') setSettings((s) => (s.audioSource === 'synthetic' ? { ...s, beatSound: !s.beatSound } : s));
      else if (k === 'g') setSettings((s) => ({ ...s, groove: s.groove >= GROOVES.length - 1 ? -1 : s.groove + 1 }));
      else if (k === 'c') toggleCalibration();
      else if (k === 'a') set({ pattern: -1 });
      else if (k === 's') set({ motion: -1 });
      else if (MOTION_KEYS.includes(k)) set({ motion: MOTION_KEYS.indexOf(k) });
      else if (k === 't') {
        if (!e.repeat) tap();
      } else if (k >= '1' && k <= String(PATTERNS.length)) set({ pattern: Number(k) - 1 });
      else if (k === 'p') setSettings((s) => ({ ...s, palette: s.palette < 0 ? 0 : s.palette >= PALETTES.length - 1 ? -1 : s.palette + 1 }));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // Handlers only use state setters and refs, so binding once is safe.
  }, []);

  const transport = (action: TransportAction) => {
    if (connectedRef.current) busRef.current?.send({ type: 'transport', action });
    else if (action === 'play') local.track.play();
    else if (action === 'pause') local.track.pause();
    else local.track.restart();
  };
  const playingRef = useRef(false);
  playingRef.current = au.playing;

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    setFileError('');
    try {
      await saveTrack({ name: file.name, blob: file });
      set({ audioSource: 'track' });
      busRef.current?.send({ type: 'trackChanged' });
      void local.track.load(file, file.name); // the console has it too, for when no output is open
    } catch (e) {
      setFileError(`Could not store the file in this browser (${e instanceof Error ? e.message : 'unknown error'}).`);
    }
  };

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
    motion: st ? st.motion : settings.motion,
    motionAmount: settings.motionAmount,
    intensity: settings.intensity,
    effects: settings.effects,
    level: au.audioLevel,
    frame: localActive ? local.frame : null,
    pointer,
  };

  const source = settings.audioSource;
  const synthetic = source === 'synthetic';
  const isMic = source === 'mic';
  const isTrack = source === 'track';
  const micLive = isMic && au.mic === 'active';
  const trackReady = au.track === 'ready';
  // One place that says whether the audience can hear anything, and why not.
  const sound: { tone: 'ok' | 'warn' | 'off'; label: string; hint: string } = outputLocked && !localActive
    ? { tone: 'warn', label: 'Click output', hint: 'Audio needs one click inside the output window' }
    : au.needsClick
    ? st && !localActive
      ? { tone: 'warn', label: 'Click output', hint: 'Audio needs one click inside the output window' }
      : { tone: 'warn', label: 'Click to start', hint: 'The browser starts audio after a click here' }
    : isMic
        ? { tone: 'off', label: 'Mic input', hint: 'Listening only. Click to play drums instead' }
        : isTrack && trackReady
          ? au.playing
            ? settings.volume > 0 ? { tone: 'ok', label: 'Music playing', hint: 'Click to pause' } : { tone: 'warn', label: 'Muted', hint: 'Volume is 0%. Click to unmute' }
            : { tone: 'off', label: 'Music paused', hint: 'Click to play' }
          : isTrack
            ? { tone: 'off', label: 'No music', hint: 'No file loaded. Click to play drums instead' }
            : !settings.beatSound
              ? { tone: 'off', label: 'Sound off', hint: 'Click to play drums' }
              : settings.volume === 0
                ? { tone: 'warn', label: 'Muted', hint: 'Volume is 0%. Click to unmute' }
                : { tone: 'ok', label: 'Drums playing', hint: 'Click to mute (M)' };
  const soundHint =
    sound.tone !== 'ok' ? sound.hint
    : outputLocked ? `In this console until the output window is clicked`
    : `In ${where} · ${sound.hint.charAt(0).toLowerCase()}${sound.hint.slice(1)}`;

  const onSoundClick = () => {
    if (st?.needsClick) {
      window.open('', 'lumiere-projector')?.focus(); // bring the output window forward to click it
      return;
    }
    // In the console, this click itself unlocks audio (see the pointerdown listener).
    if (isTrack && trackReady) {
      if (settings.volume === 0) set({ volume: DEFAULT_SETTINGS.volume });
      else transport(au.playing ? 'pause' : 'play');
      return;
    }
    if (!synthetic) return set({ audioSource: 'synthetic', beatSound: true });
    if (settings.volume === 0) return set({ volume: DEFAULT_SETTINGS.volume, beatSound: true });
    set({ beatSound: !settings.beatSound });
  };

  const transportMeta = synthetic
    ? settings.beatSound ? 'Built-in beat · drums audible' : 'Built-in beat · silent'
    : isTrack ? (trackReady ? 'Tempo detected from music file' : 'Music file') : micLive ? 'Detected from microphone' : 'Waiting for microphone';
  const aspect = st && st.height > 0 ? st.width / st.height : 16 / 9;
  const level = au.audioLevel;

  return (
    <div className={`studio ${blackout ? 'is-blackout' : ''} ${expanded ? 'is-expanded' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-name">LUMIÈRE</span>
          <span className="brand-sub">Studio</span>
        </div>
        <div className="readouts">
          <Readout label="Output" value={st ? 'Connected' : 'Offline'} tone={st ? 'ok' : 'warn'} led />
          <Readout label="Frame rate" value={st ? `${st.fps.toFixed(1)} fps` : '—'} tone={st && st.fps < 50 ? 'warn' : undefined} />
          <Readout label="Frame p95" value={st ? `${st.frameMsP95.toFixed(1)} ms` : '—'} tone={st && st.frameMsP95 > 20 ? 'warn' : undefined} />
          <Readout label="Raster" value={st ? `${st.width} × ${st.height}` : '—'} />
          <Readout label="Mode" value={mode.charAt(0) + mode.slice(1).toLowerCase()} tone={mode === 'CALIBRATION' ? 'warn' : undefined} />
          {st?.contextLost && <Readout label="GPU" value="Context lost" tone="danger" led />}
        </div>
        <button className={`sound ${sound.tone}`} onClick={onSoundClick} title={soundHint} aria-label={`Sound: ${sound.label}. ${soundHint}`}>
          <span className="sound-label">
            <i className="led" />
            {sound.label}
          </span>
          <span className="sound-hint">{soundHint}</span>
        </button>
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

      <div
        className="workspace"
        ref={workspaceRef}
        style={{
          ...(cols.left ? { ['--w-left' as string]: `${cols.left}px` } : {}),
          ...(cols.right ? { ['--w-right' as string]: `${cols.right}px` } : {}),
        }}
      >
        {/* Program column */}
        <section className="col col-program" ref={leftColRef}>
          <Panel
            title="Program"
            meta={st ? 'Approximate monitor' : 'Console audio · no output open'}
            className="program-panel"
            action={
              <button className="panel-action" onClick={() => setExpanded((x) => !x)} title={expanded ? 'Back to console (Esc)' : 'Enlarge the monitor'}>
                {expanded ? 'Close' : 'Expand'}
              </button>
            }
          >
            <div className="program-main">
            <Preview stateRef={previewRef} clock={clock} aspect={aspect}>
              <div className="preview-tags">
                <span className={`tag ${st ? 'tag-live' : ''}`}>{st ? 'Following output' : 'Console'}</span>
                <span className="tag">Pre-mapping</span>
              </div>
              {blackout && <div className="preview-blackout">Blackout</div>}
              {mode === 'CALIBRATION' && !blackout && <div className="preview-caption">Calibration grid</div>}
            </Preview>
            <div className="program-meta mono">
              <span>{patternName(st ? st.pattern : settings.pattern)}</span>
              <span className="sep" />
              <span>{paletteName(st ? st.palette : settings.palette)}</span>
              <span className="sep" />
              <span>{motionName(st ? st.motion : settings.motion)}</span>
              <span className="grow" />
              <span>{Math.round(settings.intensity * 100)}%</span>
            </div>
            </div>
            {expanded && (
              <ShowControls
                settings={settings}
                set={set}
                onAir={st ? { pattern: st.pattern, palette: st.palette, motion: st.motion } : null}
                bpm={au.bpm}
                clock={clock}
                canTap={synthetic}
                onTap={tap}
              />
            )}
          </Panel>

          <Panel title="Transport" meta={transportMeta}>
            {st?.needsClick && (
              <div className="notice warn" role="status">
                Audio is waiting for permission. Click once anywhere in the output window.
              </div>
            )}
            <div className="transport">
              <div className="tempo">
                <span className="tempo-value mono">{au.bpm}</span>
                <span className="tempo-unit">BPM</span>
              </div>
              <BeatLamps clock={clock} />
              <button className="tap" onClick={tap} disabled={!synthetic} title={synthetic ? 'Tap tempo (T)' : 'Tempo follows the microphone'}>
                Tap
              </button>
            </div>
            {isTrack ? (
              <div className="track-transport">
                <div className="btn-row">
                  <button
                    className={au.playing ? 'active' : ''}
                    disabled={!trackReady}
                    onClick={() => transport(au.playing ? 'pause' : 'play')}
                    title="Play / pause (Space)"
                  >
                    {au.playing ? 'Pause' : 'Play'}
                  </button>
                  <button disabled={!trackReady} onClick={() => transport('restart')} title="Play from the start">Restart</button>
                  <button className={settings.loop ? 'active' : ''} aria-pressed={settings.loop} onClick={() => set({ loop: !settings.loop })}>
                    Loop
                  </button>
                </div>
                <div className="progress" aria-label="Playback position">
                  <div className="progress-fill" style={{ width: `${au.trackDur > 0 ? (au.trackPos / au.trackDur) * 100 : 0}%` }} />
                </div>
                <div className="history-axis mono">
                  <span>{clock2(au.trackPos)}</span>
                  <span>{clock2(au.trackDur)}</span>
                </div>
              </div>
            ) : (
              <div className="nudge">
                <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm / 2) })} title="Halve tempo">Half</button>
                <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm - 1) })} title="Tempo −1">−1</button>
                <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm + 1) })} title="Tempo +1">+1</button>
                <button disabled={!synthetic} onClick={() => set({ bpm: clampBpm(settings.bpm * 2) })} title="Double tempo">Double</button>
              </div>
            )}
            <div className="history">
              <div className="history-head">
                <span>Level</span>
                <span className="mono">{Math.round(level * 100)}%</span>
              </div>
              <LevelHistory samples={levels} />
              <div className="history-axis mono"><span>−16 s</span><span>now</span></div>
            </div>
            <MusicMap
              // The console decodes and analyses the same file as the output window (same result).
              getAnalysis={() => (isTrack ? local.track.analysis : null)}
              getPosition={() => {
                if (localActive || !st) return local.track.position;
                // Status arrives every 250 ms: carry the position forward between reports.
                const p = st.trackPos + (st.playing ? (performance.now() - lastSeen) / 1000 : 0);
                return st.trackDur > 0 ? (settings.loop ? p % st.trackDur : Math.min(p, st.trackDur)) : 0;
              }}
            />
          </Panel>
        </section>

        <Splitter
          orientation="vertical"
          label="Resize program column"
          measure={() => leftColRef.current?.offsetWidth ?? 420}
          onResize={(w) => resizeCol('left', w)}
          onReset={() => resetCol('left')}
        />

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

          <Panel
            title="Movement"
            meta={settings.motion < 0 ? `Auto · on air ${st ? motionName(st.motion) : '—'}` : 'Locked to the beat'}
          >
            <div className="movement">
              <div className="movement-main">
                <div className="segmented five" role="radiogroup" aria-label="Beam movement">
                  {[-1, ...MOTIONS.map((_, i) => i)].map((i) => {
                    const live = st !== null && !blackout && st.motion === i;
                    const key = i < 0 ? 'S' : MOTION_KEYS[i].toUpperCase();
                    return (
                      <button
                        key={i}
                        role="radio"
                        aria-checked={settings.motion === i}
                        className={settings.motion === i ? 'active' : ''}
                        onClick={() => set({ motion: i })}
                        title={`${i < 0 ? 'Auto: slow pans in breakdowns, scans in builds, steps and mirrors in drops' : MOTION_INFO[MOTIONS[i]]} (${key})`}
                      >
                        {i < 0 ? 'AUTO' : MOTIONS[i]}
                        {live && <span className="dot" aria-label="on air" />}
                      </button>
                    );
                  })}
                </div>
                <p className="help">
                  {settings.motion < 0
                    ? st ? `${MOTION_INFO[MOTIONS[st.motion]] ?? ''}. Changes every 8 beats with the music.` : 'Chooses pan, scan, step or mirror every 8 beats from the music.'
                    : `${MOTION_INFO[MOTIONS[settings.motion]]}. Speed follows the music: half time in breakdowns, double in drops.`}
                </p>
              </div>
              <Knob
                label="Size"
                value={settings.motionAmount}
                min={0}
                max={1.5}
                step={0.01}
                defaultValue={DEFAULT_SETTINGS.motionAmount}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => set({ motionAmount: v })}
                title="How far beams travel. 0% holds them still. Double-click to reset."
              />
            </div>
          </Panel>

          <Panel title="Effects" meta={effectsMeta(settings.effects)}>
            <div className="fx-toggles" role="group" aria-label="Effects">
              {EFFECTS.map((k) => (
                <button
                  key={k}
                  aria-pressed={settings.effects[k]}
                  className={settings.effects[k] ? 'active' : ''}
                  onClick={() => toggleEffect(k)}
                  title={EFFECT_INFO[k].info}
                >
                  {EFFECT_INFO[k].label}
                </button>
              ))}
            </div>
            <p className="help">Sharpest lines: switch off Glow and Haze, and Pulse to keep beams one width. Beam cores always stay on.</p>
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
                  disabled={!isMic}
                  title={isMic ? 'Microphone sensitivity. Double-click to reset.' : 'Applies when the microphone is the source'}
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
                  disabled={isMic}
                  title="Output window volume for the music file and the drums. Double-click to reset."
                />
              </div>
            </Panel>
            <Panel title="Steer" meta="Beam origin and tilt">
              <XYPad value={pointer} onChange={steer} />
            </Panel>
          </div>
        </section>

        <Splitter
          orientation="vertical"
          label="Resize system column"
          invert
          measure={() => rightColRef.current?.offsetWidth ?? 290}
          onResize={(w) => resizeCol('right', w)}
          onReset={() => resetCol('right')}
        />

        {/* System column */}
        <aside className="col col-system" ref={rightColRef}>
          <Panel title="Output">
            <div className="kv">
              <span>Window</span>
              <span className={st ? 'ok' : 'warn'}>{st ? 'Running' : 'Not open'}</span>
              <span>Renderer</span>
              <span className="mono">{st?.backend ?? '—'}</span>
            </div>
            <div className="kv">
              <span>Render</span>
              <span className="mono">
                {st ? `${Math.round(st.width * settings.renderScale)} × ${Math.round(st.height * settings.renderScale)}` : '—'}
              </span>
            </div>
            <div className="segmented three" role="radiogroup" aria-label="Render scale">
              {RENDER_SCALES.map((v) => (
                <button
                  key={v}
                  role="radio"
                  aria-checked={settings.renderScale === v}
                  className={settings.renderScale === v ? 'active' : ''}
                  onClick={() => set({ renderScale: v })}
                  title={v === 1 ? 'Full output resolution' : `Render at ${v * 100}% and scale up: faster, slightly softer`}
                >
                  {v * 100}%
                </button>
              ))}
            </div>
            <p className="help">Lower the render scale if the frame rate drops below the projector's refresh rate. Calibration always renders at full size.</p>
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

          <Panel title="Audio source">
            <div className="segmented three" role="radiogroup" aria-label="Audio source">
              {([['synthetic', 'Beat'], ['track', 'Music file'], ['mic', 'Microphone']] as const).map(([v, label]) => (
                <button key={v} role="radio" aria-checked={source === v} className={source === v ? 'active' : ''} onClick={() => set({ audioSource: v })}>
                  {label}
                </button>
              ))}
            </div>

            {synthetic && (
              <>
                <div className="kv">
                  <span>Drums</span>
                  <span className={settings.beatSound ? 'ok' : ''}>{settings.beatSound ? 'Audible in output window' : 'Silent (visuals only)'}</span>
                </div>
                <button
                  className={`wide ${settings.beatSound ? 'active' : ''}`}
                  aria-pressed={settings.beatSound}
                  onClick={() => set({ beatSound: !settings.beatSound })}
                >
                  {settings.beatSound ? 'Mute drums' : 'Play drums'}
                </button>
                <div className="segmented grid3" role="radiogroup" aria-label="Groove">
                  {[-1, ...GROOVES.map((_, i) => i)].map((i) => (
                    <button
                      key={i}
                      role="radio"
                      aria-checked={settings.groove === i}
                      className={settings.groove === i ? 'active' : ''}
                      onClick={() => set({ groove: i })}
                      title={`${i < 0 ? 'Auto: a different groove every 16 bars' : GROOVE_INFO[GROOVES[i]]} (G steps through)`}
                    >
                      {i < 0 ? 'AUTO' : GROOVES[i]}
                    </button>
                  ))}
                </div>
                <p className="help">
                  {settings.groove < 0 ? 'A different groove every 16 bars: house, techno, breaks, halftime, electro.' : GROOVE_INFO[GROOVES[settings.groove]] + '.'}
                </p>
              </>
            )}

            {isTrack && (
              <>
                <div className="kv">
                  <span>File</span>
                  <span className="mono" title={au.trackName}>{au.trackName || '—'}</span>
                  <span>State</span>
                  <span className={au.track === 'error' ? 'warn' : au.track === 'ready' ? 'ok' : ''}>{TRACK_TEXT[au.track]}</span>
                </div>
                <input
                  ref={fileInput}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac"
                  hidden
                  onChange={(e) => {
                    void loadFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <button className="wide" onClick={() => fileInput.current?.click()}>
                  {au.track === 'ready' ? 'Replace music file…' : 'Load music file…'}
                </button>
                {fileError && <p className="help warn">{fileError}</p>}
                <p className="help">Analysed once on load so every replay gives the same show. Stored in this browser; nothing is uploaded.</p>
              </>
            )}

            {isMic && (
              <>
                <div className="kv">
                  <span>Microphone</span>
                  <span className={micLive ? 'ok' : 'warn'}>{MIC_TEXT[au.mic]}</span>
                </div>
                {au.mic !== 'active' && <p className="help warn">Built-in beat runs until the microphone starts.</p>}
              </>
            )}

            <div className="meter" role="meter" aria-label="Audio level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
              <div className="meter-cover" style={{ width: `${100 - Math.round(level * 100)}%` }} />
              <div className="meter-ticks" />
            </div>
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
          On air <b>{st ? `${patternName(st.pattern)} · ${paletteName(st.palette)} · ${motionName(st.motion)}` : '—'}</b>
        </span>
        <span>
          Beat <b>{au.beatCount}</b>
        </span>
        <span className="grow" />
        <span>Settings saved on this machine</span>
      </footer>
    </div>
  );
}

interface PanelProps {
  title: string;
  meta?: string;
  className?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}

// Collapsed panels are remembered per panel (keyed by title) across reloads.
const PANELS_KEY = 'lumiere.panels.v1';
function readCollapsed(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(PANELS_KEY) ?? '{}');
    return typeof v === 'object' && v !== null ? v : {};
  } catch {
    return {};
  }
}

function usePanelCollapsed(id: string): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => readCollapsed()[id] === true);
  const toggle = () =>
    setCollapsed((c) => {
      const all = readCollapsed();
      if (c) delete all[id];
      else all[id] = true;
      try {
        localStorage.setItem(PANELS_KEY, JSON.stringify(all));
      } catch {
        /* storage unavailable: still collapses for this session */
      }
      return !c;
    });
  return [collapsed, toggle];
}

const MIN_PANEL_PX = 72;

function effectsMeta(e: ShowSettings['effects']): string {
  const on = EFFECTS.filter((k) => e[k]).length;
  return on === EFFECTS.length ? 'All on' : on === 0 ? 'Clean: beam cores only' : `${on} of ${EFFECTS.length} on`;
}

/**
 * Titled panel. Click the title (or focus it and press Enter) to collapse or expand it;
 * drag the bottom edge to set its height (double-click the edge for natural height).
 */
function Panel({ title, meta, className, action, children }: PanelProps) {
  const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const [collapsed, toggle] = usePanelCollapsed(id);
  const ref = useRef<HTMLElement>(null);
  const [height, setHeight] = useState<number | null>(() => readLayout().heights[id] ?? null);
  const storeHeight = (h: number | null) => {
    setHeight(h);
    const heights = { ...readLayout().heights };
    if (h === null) delete heights[id];
    else heights[id] = h;
    writeLayout({ heights });
  };
  const sized = height !== null && !collapsed;
  return (
    <section
      ref={ref}
      className={`panel ${className ?? ''} ${collapsed ? 'collapsed' : ''} ${sized ? 'sized' : ''}`}
      style={sized ? { flex: `0 0 ${height}px`, height, ['--panel-h' as string]: `${height}px` } : undefined}
    >
      <header className="panel-head">
        <button
          className="panel-toggle"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-controls={`panel-${id}`}
          title={collapsed ? `Show ${title}` : `Hide ${title}`}
        >
          <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 3.5 L5 6.5 L8 3.5" />
          </svg>
          <h2>{title}</h2>
        </button>
        {meta && <span className="panel-meta">{meta}</span>}
        {!collapsed && action}
      </header>
      {!collapsed && (
        <div className="panel-body" id={`panel-${id}`}>
          {children}
        </div>
      )}
      {!collapsed && (
        <Splitter
          orientation="horizontal"
          className="panel-resize"
          label={`Resize ${title}`}
          measure={() => ref.current?.offsetHeight ?? 200}
          onResize={(h) => storeHeight(Math.round(Math.max(MIN_PANEL_PX, h)))}
          onReset={() => storeHeight(null)}
        />
      )}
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
