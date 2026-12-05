import * as THREE from 'three';
import { Bus } from '../core/bus';
import { FrameStats } from '../core/frameStats';
import type { Mode } from '../core/protocol';
import { DEFAULT_SETTINGS, type ShowSettings } from '../core/settings';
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
  photon.resize(size.x, size.y);
  mapper.resize(size.x, size.y);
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
  audio.setSource(s.audioSource, s.bpm, s.micGain);
}
applySettings(settings);

function applyMode(m: Mode): void {
  mode = m;
  mapper.editing = m === 'CALIBRATION';
  document.body.style.cursor = mapper.editing ? 'crosshair' : 'none';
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
window.addEventListener('pointermove', (e) => {
  if (mapper.editing) return;
  pointer.x = e.clientX / window.innerWidth;
  pointer.y = e.clientY / window.innerHeight;
});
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
    bpm: Math.round(audio.frame.bpm),
    beatCount: audio.frame.beatCount,
    mic: audio.micState,
    pattern: photon.pattern,
    palette: photon.palette,
    mapped: mapper.mapped,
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
    photon.update(dt, a, pointer, settings.pattern, settings.palette, settings.intensity);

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
