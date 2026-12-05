#!/usr/bin/env node
// Offline video render of the PHOTON show for a music file.
//
//   node scripts/render.mjs <music file> [--out renders/name.mp4] [--w 1920] [--h 1080] [--fps 60]
//                           [--start 0] [--seconds N] [--mbps 40]
//
// Starts the Vite dev server with a small sink, opens render.html in headless Chrome (on the
// real GPU), which steps the show at exactly 1/fps and encodes H.264 in the page (WebCodecs).
// The stream is written to disk, then ffmpeg muxes it with the original audio (AAC) without
// re-encoding the video. Nothing leaves the machine. Needs ffmpeg on PATH and Google Chrome.

import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const root = resolve(import.meta.dirname, '..');
const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    w: { type: 'string', default: '1920' },
    h: { type: 'string', default: '1080' },
    fps: { type: 'string', default: '60' },
    start: { type: 'string', default: '0' },
    seconds: { type: 'string' },
    mbps: { type: 'string', default: '40' },
    chrome: { type: 'string', default: process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome' },
  },
});
const audioPath = positionals[0] && resolve(positionals[0]);
if (!audioPath || !existsSync(audioPath)) {
  console.error('usage: node scripts/render.mjs <music file> [--out file.mp4] [--seconds N] ...');
  process.exit(2);
}
const W = Number(opt.w), H = Number(opt.h), FPS = Number(opt.fps);
const out = resolve(opt.out ?? join(root, 'renders', `${basename(audioPath, extname(audioPath))} ${H}p${FPS}.mp4`));
mkdirSync(dirname(out), { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'lumiere-render-'));
const videoPath = join(work, 'video.h264');

let video = null;
let info = null;
let finish;
const finished = new Promise((res, rej) => (finish = { res, rej }));
const t0 = Date.now();

const run = (cmd, args) => new Promise((res, rej) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  p.on('error', rej);
  p.on('exit', (code) => (code === 0 ? res() : rej(new Error(`${cmd} exited ${code}`))));
});

/**
 * Wraps the page's H.264 stream (copied, not re-encoded) with the matching span of the original audio.
 * A raw H.264 stream carries no timestamps, so it is first put in an MP4 at a constant frame rate:
 * muxed straight with the audio, the untimed packets make -shortest stop before any audio is written.
 */
async function mux(meta) {
  const timed = join(work, 'video.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-r', String(meta.fps), '-i', videoPath, '-c', 'copy',
    // Tag BT.709 limited range (what the browser's RGB->YUV conversion produces) so players agree.
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
    timed,
  ]);
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'warning', '-y',
    '-i', timed,
    '-ss', String(meta.start), '-t', String(meta.frames / meta.fps), '-i', audioPath,
    '-map', '0:v', '-map', '1:a',
    '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '320k',
    '-movflags', '+faststart', '-shortest',
    out,
  ]);
}

const body = (req) => new Promise((res, rej) => {
  const parts = [];
  req.on('data', (c) => parts.push(c));
  req.on('end', () => res(Buffer.concat(parts)));
  req.on('error', rej);
});

const sink = {
  name: 'lumiere-render-sink',
  configureServer(server) {
    server.middlewares.use(async (req, res, nextMw) => {
      if (!req.url?.startsWith('/__render/')) return nextMw();
      const url = new URL(req.url, 'http://x');
      try {
        switch (url.pathname) {
          case '/__render/audio':
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('Content-Length', statSync(audioPath).size);
            createReadStream(audioPath).pipe(res);
            return;
          case '/__render/log':
            console.log(`[page] ${(await body(req)).toString()}`);
            break;
          case '/__render/begin':
            info = JSON.parse((await body(req)).toString());
            console.log(`rendering ${info.frames} frames at ${info.width}x${info.height} ${info.fps} fps, ${opt.mbps} Mbps -> ${out}`);
            video = createWriteStream(videoPath);
            break;
          case '/__render/chunk': {
            const buf = await body(req);
            if (!video.write(buf)) await new Promise((r) => video.once('drain', r));
            break;
          }
          case '/__render/done':
            await new Promise((r) => video.end(r));
            console.log(`all frames encoded in ${((Date.now() - t0) / 1000).toFixed(0)} s; muxing audio`);
            mux(info).then(finish.res, finish.rej);
            break;
          case '/__render/fail':
            finish.rej(new Error(`page failed:\n${(await body(req)).toString()}`));
            break;
          default:
            res.statusCode = 404;
        }
        res.end();
      } catch (e) {
        res.statusCode = 500;
        res.end(String(e));
        finish.rej(e);
      }
    });
  },
};

// No file watching or hot reload: an edit to the source mid-render would reload the page and
// restart the render, so the render uses the code as it was when it started.
const server = await createServer({
  root, configFile: join(root, 'vite.config.ts'), plugins: [sink], logLevel: 'warn',
  server: { port: 5190, host: '127.0.0.1', hmr: false, watch: null },
});
await server.listen();
const { port } = server.httpServer.address();
const qs = new URLSearchParams({ w: String(W), h: String(H), fps: String(FPS), start: opt.start, mbps: opt.mbps });
if (opt.seconds) qs.set('seconds', opt.seconds);
const pageUrl = `http://127.0.0.1:${port}/render.html?${qs}`;

const profile = join(work, 'chrome');
const chrome = spawn(opt.chrome, [
  '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  // ANGLE backend for the real GPU: Metal on macOS, desktop OpenGL elsewhere (headless Linux has no display for Vulkan).
  `--use-angle=${process.platform === 'darwin' ? 'metal' : 'gl'}`, '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  `--window-size=${W},${H}`, pageUrl,
], { stdio: 'ignore' });
chrome.on('exit', (code) => { if (!info) finish.rej(new Error(`Chrome exited (${code}) before rendering began`)); });

let failed = false;
try {
  await finished;
  const secs = (Date.now() - t0) / 1000;
  console.log(`done in ${secs.toFixed(0)} s: ${out}`);
} catch (e) {
  failed = true;
  console.error(e instanceof Error ? e.message : e);
} finally {
  if (chrome.exitCode === null) {
    const gone = new Promise((r) => chrome.once('exit', r));
    chrome.kill();
    await gone;
  }
  await server.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
