import * as THREE from 'three';
import { DEFAULT_SETTINGS } from '../core/settings';
import { NO_STRUCTURE, trackFrame, type AudioFrame } from '../projector/audio';
import { Mapper } from '../projector/mapper';
import { Photon } from '../projector/photon';
import { analyze } from '../projector/track';

// Offline video render. scripts/render.mjs serves this page, the music file and a frame sink.
// The show is a pure function of the file and beat position, so stepping it at exactly 1/fps
// gives the same show a live replay would, frame-exact and at any resolution, whatever the GPU speed.
// Pipeline matches the projector: analysis -> Photon -> offscreen target -> mapper -> canvas.

const q = new URLSearchParams(location.search);
const W = Number(q.get('w') ?? 1920);
const H = Number(q.get('h') ?? 1080);
const FPS = Number(q.get('fps') ?? 60);
const START = Number(q.get('start') ?? 0);
const LIMIT = q.has('seconds') ? Number(q.get('seconds')) : Infinity;
const MBPS = Number(q.get('mbps') ?? 40);

const log = (msg: string) => void fetch('/__render/log', { method: 'POST', body: msg });

async function main(): Promise<void> {
  const file = await (await fetch('/__render/audio')).arrayBuffer();
  const decoder = new OfflineAudioContext(2, 1, 48000);
  const buffer = await decoder.decodeAudioData(file);
  const t0 = performance.now();
  const analysis = await analyze(buffer);
  const s = analysis.structure;
  log(`analysed ${buffer.duration.toFixed(1)} s in ${((performance.now() - t0) / 1000).toFixed(1)} s: ` +
    `${analysis.bpm.toFixed(2)} BPM, ${analysis.onsets.length} onsets, ${s.sections.length} sections, ${s.drops.length} drops`);
  log(`  sections: ${s.sections.map((x) => `${x.kind} ${x.start.toFixed(1)}-${x.end.toFixed(1)}`).join(', ')}`);
  log(`  drops at: ${s.drops.map((t) => t.toFixed(2)).join(', ') || 'none'}; vocals in at: ${s.vocalIn.map((t) => t.toFixed(1)).join(', ') || 'none'}`);
  const bars = Array.from(s.trance);
  log(`  trance: mean ${(bars.reduce((x, y) => x + y, 0) / Math.max(1, bars.length)).toFixed(2)}, ${bars.filter((v) => v >= 0.85).length}/${bars.length} bars locked (>= 0.85)`);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  document.body.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0x000000, 1);
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  log(`GPU: ${dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)}`);

  const photon = new Photon();
  const mapper = new Mapper(canvas);
  mapper.reset(); // identity corner-pin: a flat video, not a projector mapping
  mapper.resize(W, H);
  mapper.setSourceSize(W, H);
  photon.resize(W, H, H);
  photon.reset();

  const set = DEFAULT_SETTINGS; // auto pattern, palette and motion: the show follows the music
  const pointer = { x: 0.5, y: 0.5 };
  const dt = 1 / FPS;
  const frame: AudioFrame = { level: 0, bass: 0, mid: 0, high: 0, beat: 0, beatCount: 0, beatPos: 0, bpm: analysis.bpm, energy: 0, ...NO_STRUCTURE };
  const end = Math.min(buffer.duration, START + LIMIT);
  const total = Math.floor((end - START) * FPS);
  // Simulate from the top even when starting later, so smoothed and choreographed state is right.
  const skip = Math.round(START * FPS);
  await fetch('/__render/begin', { method: 'POST', body: JSON.stringify({ width: W, height: H, fps: FPS, frames: total, start: START }) });

  // Encode in the page (WebCodecs, hardware H.264) and send only the compressed stream:
  // raw 1080p frames are 8 MB each, which is far slower to move out of the browser than to render.
  // Hardware encoding where the browser has it (macOS); otherwise Chrome's software encoder
  // (Linux), stepping down profiles until one is supported. Level 5.1 covers 1080p60.
  const candidates: [string, HardwareAcceleration][] = [
    ['avc1.640033', 'prefer-hardware'], // High
    ['avc1.640033', 'no-preference'],
    ['avc1.4d0033', 'no-preference'], // Main
    ['avc1.42e033', 'no-preference'], // Constrained Baseline
  ];
  let config: VideoEncoderConfig | null = null;
  for (const [codec, hardwareAcceleration] of candidates) {
    const c: VideoEncoderConfig = {
      codec, width: W, height: H, bitrate: MBPS * 1e6, bitrateMode: 'variable', framerate: FPS,
      latencyMode: 'quality', hardwareAcceleration, avc: { format: 'annexb' },
    };
    if ((await VideoEncoder.isConfigSupported(c)).supported) { config = c; break; }
  }
  if (!config) throw new Error(`no H.264 encoder config supported at ${W}x${H} ${FPS} fps`);
  log(`encoder: ${config.codec} (${config.hardwareAcceleration})`);
  let sending = Promise.resolve();
  let batch: Uint8Array[] = [];
  let batchBytes = 0;
  const sendBatch = () => {
    if (!batch.length) return;
    const body = new Uint8Array(batchBytes);
    let o = 0;
    for (const c of batch) { body.set(c, o); o += c.byteLength; }
    batch = [];
    batchBytes = 0;
    sending = sending.then(async () => {
      const r = await fetch('/__render/chunk', { method: 'POST', body });
      if (!r.ok) throw new Error(`chunk: HTTP ${r.status}`);
    });
  };
  let encodeError: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      batch.push(b);
      batchBytes += b.byteLength;
      if (batchBytes > 4 << 20) sendBatch();
    },
    error: (e) => (encodeError = e),
  });
  encoder.configure(config);

  const t1 = performance.now();
  for (let i = 0; i < skip + total; i++) {
    trackFrame(frame, analysis, i / FPS, dt);
    photon.update(dt, frame, pointer, set.pattern, set.palette, set.intensity, set.motion, set.motionAmount);
    if (i < skip) continue;
    if (encodeError) throw encodeError;
    renderer.setRenderTarget(mapper.target);
    renderer.render(photon.scene, photon.camera);
    mapper.render(renderer);

    const n = i - skip;
    while (encoder.encodeQueueSize > 6) await new Promise((r) => encoder.addEventListener('dequeue', r, { once: true }));
    const vf = new VideoFrame(canvas, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    encoder.encode(vf, { keyFrame: n % (FPS * 2) === 0 });
    vf.close();
    if (n % (FPS * 10) === 0) {
      const el = (performance.now() - t1) / 1000;
      log(`frame ${n}/${total}  t=${(i / FPS).toFixed(1)}s  ${(n / Math.max(el, 1e-3)).toFixed(1)} fps  pattern=${photon.pattern} palette=${photon.palette} motion=${photon.motion}`);
    }
  }
  await encoder.flush();
  if (encodeError) throw encodeError;
  sendBatch();
  await sending;
  log(`encoded ${total} frames in ${((performance.now() - t1) / 1000).toFixed(1)} s`);
  await fetch('/__render/done', { method: 'POST', body: String(total) });
}

main().catch((e) => {
  void fetch('/__render/fail', { method: 'POST', body: String(e instanceof Error ? e.stack ?? e.message : e) });
});
