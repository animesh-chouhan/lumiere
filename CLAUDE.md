# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

LUMIERE is a real-time audiovisual projection-mapping engine (laser-style visuals driven by music) that runs entirely locally in the browser. The full product spec is [docs/SPEC.md](docs/SPEC.md); §0 has standing instructions for the implementing agent, and §13 has the acceptance gates behind the README's P0 checklist.

## Commands

Requires Node 20.19+.

```sh
npm run dev                              # studio at http://localhost:5173, output at /projector.html
npm test                                 # vitest run (all tests in tests/)
npx vitest run tests/choreo.test.ts      # one test file
npx vitest run -t "holds looks longer"   # tests whose name matches
npm run typecheck                        # tsc --noEmit (covers src, tests, vite.config.ts)
npm run build                            # typecheck + vite build into dist/
```

There is no linter. TypeScript runs in strict mode with `noUnusedLocals` and `noUnusedParameters`, so an unused import fails the build.

## Architecture

There are two pages in one Vite app (both are entries in `vite.config.ts`):

- **Studio** (`index.html` → `src/studio/`): the React operator console. It owns operator state and is the **source of truth**. It persists settings, layout and panels to `localStorage` (`lumiere.*.v1` keys).
- **Projector** (`projector.html` → `src/projector/main.ts`): the audience output. It has no React and no UI, and it **owns the GPU context and the audio**. It runs its own `requestAnimationFrame` loop outside any framework.

They talk only over a `BroadcastChannel` (`src/core/bus.ts`, `src/core/protocol.ts`):
- Studio → projector: `ControlMessage` (`state`, `blackout`, `mode`, `settings`, `pointer`, `transport`, `trackChanged`, `resetMapping`). A full `state` message re-syncs a reopened output window after it sends `hello`.
- Projector → studio: `status` every 250 ms (fps, beat count, on-air pattern/palette/motion, track position and so on).
- Every message is validated by `parseMessage`/`parseSettings`, and invalid ones are dropped. **Any new message type or `ShowSettings` field needs a matching change in the parser and in `tests/protocol.test.ts`.** New settings fields should fall back to a default when missing, so older saved settings still parse.
- The large music file is not sent over the channel. The studio saves it to IndexedDB (`src/core/trackStore.ts`) and sends `trackChanged`, and then the projector loads it from there.

### Projector frame pipeline

`AudioEngine.update()` produces an `AudioFrame` → `Photon.update()` → render into `Mapper.target` (an offscreen target at `renderScale`) → corner-pin homography warp to the screen. Blackout overrides every layer, including calibration. CALIBRATION mode renders the test grid at full resolution and turns on corner editing in the output window. A frame that throws renders black and the loop keeps going. Never let an exception stop the loop.

### Audio sources and clocks (`src/projector/audio.ts`)

`audioSource` is one of `synthetic | mic | track`, and all three produce the same `AudioFrame` shape:
- **synthetic**: a built-in beat on a fixed 16-bar form (8 bars build, 8 bars drop). When `beatSound` is on, `DrumMachine` (`drums.ts`) schedules synthesized drums on the AudioContext clock, and that clock then drives the visual beat.
- **mic**: auto-gain and onset detection (`core/beat.ts`). It falls back to synthetic until the mic is actually running.
- **track**: a music file analysed **once, offline** on load (`projector/track.ts` → `core/trackAnalysis.ts` → `core/structure.ts`). The analysis finds the beat grid, sections, drops, drum pattern, trance score and vocal presence. Playback then reads those precomputed arrays by position.

Browsers keep audio suspended until a click in the *output* window (`needsClick`/`needs-click`). The studio's `localAudio.ts` runs the same `AudioEngine` only while no output window is connected, so just one side is audible at a time.

### Determinism is a design rule

The choreography (`core/choreo.ts`: look changes, beam density, blink gating, accent flips), the motion (`core/motion.ts`: beat-locked oscillators, with speed changes only on 8-beat phrase boundaries, cross-faded) and the track structure are all **pure functions of beat position, section energy and the file**. As a result, a replayed track gives the identical show. `photon.reset()` runs whenever `track.epoch` changes. Keep new show logic pure and in `src/core/`, where it is unit-testable. `core/structure.ts` deliberately has no imports so it can run under plain Node.

### PHOTON scene (`src/projector/photon.ts`)

A single full-screen GLSL shader computes the beams analytically per pixel. Patterns (`PATTERNS`), palettes (`PALETTES`, `LASER_HUES`) and motions (`MOTIONS`) are index-based tables shared with the studio UI. A value of `-1` means "auto" for pattern, palette, motion and groove. **`laserHue` in `core/settings.ts` must stay identical to the shader's hue table and formula.** `studio/components/Preview.tsx` runs the same shader as a low-resolution approximation of the output, before mapping.

## Conventions from the spec and README

- **Offline only**: no network requests, telemetry, CDN assets or cloud models at runtime. All sound is synthesized, not sampled.
- **Photosensitivity**: keep blinking below `MAX_FLASH_HZ` (3 Hz, WCAG 2.3.1) and avoid full-screen flashes.
- **Keep frame-critical state outside React.** The studio animates beat lamps and the preview from `BeatClock` (`core/tempo.ts`), not from React state.
- **Honest status**: tick a README checklist item only after it has been shown working by actually running it, and say how it was verified (for example headless Chrome, a software GPU, or "not yet seen on a projector"). Record measurements separately from spec targets.
- Dependency versions are pinned exactly. WebGPU is deferred (spec §4).
- Large local reference media (`*.mp3`, `*.mp4` and so on in the repo root) are gitignored and are not part of the app.
