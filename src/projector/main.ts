import * as THREE from 'three';
import { Bus } from '../core/bus';
import { FrameStats } from '../core/frameStats';
import type { Mode } from '../core/protocol';
import { DEFAULT_SETTINGS, type ShowSettings } from '../core/settings';
import { loadTrack } from '../core/trackStore';
import { AudioEngine } from './audio';
import { CalibrationGrid } from './calibrationGrid';
import { Mapper } from './mapper';
import { Photon } from './photon';

// Audience output. Owns the GPU context. Shows no UI: black unless something is
// deliberately rendered. Blackout overrides every layer, including calibration.
// Pipeline: scene -> offscreen target -> corner-pin warp -> screen.

const bus = new Bus();
const stats = new FrameStats();

// Safe defaults until the studio sends its state: PHOTON runs on the built-in beat.
let blackout = false;
let mode: Mode = 'AMBIENT';
let settings: ShowSettings = { ...DEFAULT_SETTINGS };
let contextLost = false;
const pointer = { x: 0.5, y: 0.5 };

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 1);
renderer.autoClear = true;
document.body.appendChild(renderer.domElement);

const grid = new CalibrationGrid();
const photon = new Photon();
const mapper = new Mapper(renderer.domElement);
const audio = new AudioEngine();
const size = new THREE.Vector2();

function resize(): void {
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.getDrawingBufferSize(size);
  grid.resize(size.x, size.y);
  mapper.resize(size.x, size.y);
  applyRenderSize();
}

// The scene renders below output resolution when the operator lowers the render scale; the
// corner-pin pass scales it up. Calibration always renders at full size so the grid stays pixel-exact.
function applyRenderSize(): void {
  const s = mode === 'CALIBRATION' ? 1 : settings.renderScale;
  const w = Math.max(1, Math.round(size.x * s));
  const h = Math.max(1, Math.round(size.y * s));
  mapper.setSourceSize(w, h);
  photon.resize(w, h, size.y);
}
window.addEventListener('resize', resize);
resize();

renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
  sendStatus();
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  resize();
  sendStatus();
});

function applySettings(s: ShowSettings): void {
  settings = s;
  audio.apply(s);
  photon.setEffects(s.effects);
  applyRenderSize();
}
applySettings(settings);

async function reloadTrack(): Promise<void> {
  try {
    const t = await loadTrack();
    if (t) await audio.track.load(t.blob, t.name);
  } catch (e) {
    console.warn('[LUMIERE] track store unavailable:', e);
  }
  sendStatus();
}
void reloadTrack();
let lastEpoch = audio.track.epoch;

function applyMode(m: Mode): void {
  mode = m;
  mapper.editing = m === 'CALIBRATION';
  document.body.style.cursor = mapper.editing ? 'crosshair' : 'none';
  applyRenderSize();
}

bus.on((msg) => {
  switch (msg.type) {
    case 'state':
      blackout = msg.blackout;
      applyMode(msg.mode);
      applySettings(msg.settings);
      break;
    case 'blackout':
      blackout = msg.on;
      break;
    case 'mode':
      applyMode(msg.mode);
      break;
    case 'settings':
      applySettings(msg.settings);
      break;
    case 'pointer':
      pointer.x = msg.x;
      pointer.y = msg.y;
      return;
    case 'resetMapping':
      mapper.reset();
      break;
    case 'trackChanged':
      void reloadTrack();
      break;
    case 'transport':
      if (msg.action === 'play') audio.track.play();
      else if (msg.action === 'pause') audio.track.pause();
      else audio.track.restart();
      break;
    default:
      return;
  }
  sendStatus();
});

// Browser fullscreen and audio both require a user gesture in this window.
function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => {});
}
window.addEventListener('dblclick', toggleFullscreen);
window.addEventListener('pointerdown', () => audio.resumeFromGesture());
// The mouse over the output window does not steer the beams: only the studio's steering pad does.
window.addEventListener('keydown', (e) => {
  audio.resumeFromGesture();
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'f' || e.key === 'F') toggleFullscreen();
  else if (e.key === 'b' || e.key === 'B') {
    // Apply locally at once, then tell the studio (the source of truth) so its button agrees.
    blackout = !blackout;
    bus.send({ type: 'blackout', on: blackout });
    sendStatus();
  }
});

function sendStatus(): void {
  bus.send({
    type: 'status',
    backend: 'WebGL2 (three r' + THREE.REVISION + ')',
    fps: Math.round(stats.fps * 10) / 10,
    frameMsP95: Math.round(stats.p95 * 10) / 10,
    width: size.x,
    height: size.y,
    blackout,
    mode,
    contextLost,
    audioLevel: Math.round(audio.frame.level * 100) / 100,
    bpm: Math.round(audio.bpm),
    beatCount: audio.frame.beatCount,
    mic: audio.micState,
    pattern: photon.pattern,
    palette: photon.palette,
    motion: photon.motion,
    mapped: mapper.mapped,
    track: audio.track.state,
    trackName: audio.track.name,
    trackPos: Math.round(audio.track.position * 10) / 10,
    trackDur: Math.round(audio.track.duration * 10) / 10,
    playing: audio.track.playing,
    needsClick: audio.needsClick,
  });
}
setInterval(sendStatus, 250);

let last = performance.now();
function frame(now: number): void {
  const dtMs = now - last;
  last = now;
  stats.push(dtMs);
  const dt = Math.min(dtMs / 1000, 0.1);

  try {
    const a = audio.update(dt, now / 1000);
    if (audio.track.epoch !== lastEpoch) {
      lastEpoch = audio.track.epoch;
      photon.reset(); // replay of the track gets the same show from the top
    }
    photon.update(dt, a, pointer, settings.pattern, settings.palette, settings.intensity, settings.motion, settings.motionAmount);

    if (!contextLost) {
      if (blackout) {
        renderer.setRenderTarget(null);
        renderer.clear();
      } else {
        renderer.setRenderTarget(mapper.target);
        if (mode === 'CALIBRATION') renderer.render(grid.scene, grid.camera);
        else renderer.render(photon.scene, photon.camera);
        mapper.render(renderer);
      }
    }
  } catch (err) {
    // Never let one bad frame stop the loop; show black and keep going.
    console.error('[LUMIERE] frame error', err);
    renderer.setRenderTarget(null);
    renderer.clear();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

bus.send({ type: 'hello' });
