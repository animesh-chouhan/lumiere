import * as THREE from 'three';
import { Bus } from '../core/bus';
import { FrameStats } from '../core/frameStats';
import type { Mode } from '../core/protocol';
import { CalibrationGrid } from './calibrationGrid';

// Audience output. Owns the GPU context. Shows no UI: black unless something is
// deliberately rendered. Blackout overrides every layer, including calibration.

const bus = new Bus();
const stats = new FrameStats();

// Safe defaults until the studio sends its state.
let blackout = false;
let mode: Mode = 'AMBIENT';
let contextLost = false;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 1);
renderer.autoClear = true;
document.body.appendChild(renderer.domElement);

const grid = new CalibrationGrid();
const size = new THREE.Vector2();

function resize(): void {
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.getDrawingBufferSize(size);
  grid.resize(size.x, size.y);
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

bus.on((msg) => {
  switch (msg.type) {
    case 'state':
      blackout = msg.blackout;
      mode = msg.mode;
      break;
    case 'blackout':
      blackout = msg.on;
      break;
    case 'mode':
      mode = msg.mode;
      break;
    default:
      return;
  }
  sendStatus();
});

// Browser fullscreen requires a user gesture in this window.
function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => {});
}
window.addEventListener('dblclick', toggleFullscreen);
window.addEventListener('keydown', (e) => {
  if (e.key === 'f' || e.key === 'F') toggleFullscreen();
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
  });
}
setInterval(sendStatus, 500);

let last = performance.now();
function frame(now: number): void {
  stats.push(now - last);
  last = now;

  if (!contextLost) {
    if (blackout) {
      renderer.clear();
    } else if (mode === 'CALIBRATION') {
      renderer.render(grid.scene, grid.camera);
    } else {
      // Scenes (PHOTON, TURBULENCE, CHAOS) are not implemented yet: output stays black.
      renderer.clear();
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

bus.send({ type: 'hello' });
