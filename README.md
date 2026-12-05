# LUMIERE

A real-time, geometry-aware audiovisual projection performance. LUMIERE turns physical surfaces into
seemingly living architecture: sound and human motion drive simulated light, fluid and particles,
mapped onto real objects by a projector.

Runs entirely on a local laptop in the browser. No cloud services, telemetry or network access are needed at the venue.

The full product and engineering specification is in [docs/SPEC.md](docs/SPEC.md).

## Status

**Bootstrap only.** What exists today:

- Operator studio (`/`) and audience output (`/projector.html`) as two pages of one Vite app
- Studio ↔ output control over `BroadcastChannel`, with validated messages; the studio is the source of truth and re-syncs a reopened output window
- Blackout (studio button or `B`) that suppresses every output layer until released
- Calibration test grid (`C`), pixel-exact at the output's real framebuffer size
- Live output FPS, p95 frame time, framebuffer size and GPU context-loss state in the studio header
- Operator console: low-resolution program monitor (expandable), pattern × palette cue matrix with on-air indicator, rotary master controls, beat lamps, level history, steering pad
- Unit tests for the control protocol and frame statistics

No visual scenes are implemented yet. AMBIENT mode renders black.

## Run

Requires Node 20.19+.

```sh
npm install
npm run dev        # studio at http://localhost:5173, output at /projector.html
npm test           # unit tests
npm run build      # typecheck + production build into dist/
npm run preview    # serve the production build locally
```

Projector setup: set macOS to *extended* display. Click **Open output window** in the studio, drag
the window onto the projector, then double-click it or press `F` to go fullscreen. Browsers only
allow fullscreen after a click in that window.

Offline video of the show for a music file (needs Google Chrome and ffmpeg; nothing leaves the machine):

```sh
node scripts/render.mjs song.mp3                     # renders/song 1080p60.mp4
node scripts/render.mjs song.mp3 --start 60 --seconds 20 --w 960 --h 540 --fps 30
```

The show is stepped at exactly 1/fps, so the video matches a live replay frame for frame. On macOS it
renders on Metal with hardware H.264; on Linux it uses ANGLE on OpenGL and Chrome's software H.264
encoder. The log lists what the analysis found (tempo, sections, drops, vocal entries).

## Layout

```text
index.html               studio entry
projector.html           output entry (no UI, black background, hidden cursor)
src/core/                protocol, message bus, frame statistics
src/studio/              operator console (React)
src/projector/           renderer owner (Three.js, WebGL2)
tests/                   unit tests (Vitest)
docs/SPEC.md             specification
```

The spec's longer-term `packages/` and `scenes/` layout will be introduced as those subsystems land.

## Stack

TypeScript, Vite, React (operator UI only) and Three.js on WebGL2. Dependency versions are pinned in `package.json`
and locked in `package-lock.json`. WebGPU is deferred until benchmarked on the show laptop (spec §4).

## P0 checklist

Derived from the acceptance gates in spec §13. Tick an item only when it has been shown to work by actually running it.

**Milestone A: vertical slice**
- [x] App scaffold, studio and output routes
- [x] Clean output window, manual fullscreen
- [x] Manual blackout with priority over all layers
- [x] PHOTON scene (7 patterns, 10 palettes) with pointer input and built-in beat. Verified rendering in headless Chrome (software GPU); not yet seen on a projector
- [x] BLADES look (pattern 7): six solid light sheets with white-hot apexes, modelled on a filmed laser show (Vox Daemon, "ONE OR EIGHT / TOKYO DRIFT"). It arrives in beat-locked steps (lower pair, side pair on the half beat, upper pair on the next beat), folds flat before an auto look change or as tension builds, and alternates with a scan-line variation. In the break and groove pools. Verified in headless Chrome (SwiftShader) at 1080p against a frame of that video: same geometry; room glow within about 25/255 of the film. The film's cyan band near the apex is camera clipping and is not reproduced. Not yet seen on a projector
- [x] Browser smoke test: studio + output run with no console errors (headless Chrome). Offline start not yet tested
- [x] Beat-locked beam movement: PAN, SCAN, STEP, MIRROR and AUTO (picks per 8-beat phrase from section energy), with a size control. Speed is half time in breakdowns and double in drops, changed only on phrase boundaries and cross-faded so beams never jump. Verified rendering in headless Chrome on the M5 GPU; not yet seen on a projector

**Milestone B: live inputs and mapping**
- [x] Music-file playback: analysed once on load (beats, tempo, section energy), played and replayed in sync, stored in the browser so it survives reloads. Tested end to end with a generated 128 BPM WAV (detected 129)
- [x] Music structure analysis of a loaded file: beat grid fitted to the kicks (Victory Lap: 140.00 BPM; the old onset-spacing estimate said 150), numbered so the first drop opens a 32-beat phrase; drops; intro / build / drop / break / groove sections; kick-snare-hat pattern per 16th step; trance (bar-to-bar repetition); vocal presence and entries. Shown in the studio under Level as a track map, the current bar's drum pattern and live detectors. Drives the show: a scripted opening (one beam draws itself, splits into a fan that follows the vocal, closes again in the build), half a beat of black before every drop, and a burst with a shockwave on the drop's first beat. Drops are weighted by how much of the phrase before them was quieter: on Victory Lap the drops out of the intro (15.0 s), the vocal groove (97.3 s) and the last groove (152.2 s) hit at full strength, and the seven re-entries after one-bar beat cuts hit at about half (0.45-0.66). Bass stabs in breaks and grooves (13 in the 71-84 s rap passage) make the light punch on each stab over a base that rises with the vocal, instead of blinking on the grid; stabs are kept at least 1/3 s apart. Verified in headless Chrome on the Fred again.. track, including an offline render on Linux; not yet seen on a projector
- [~] Microphone input with auto-gain, onset detection and tempo estimate (tested with Chrome's fake mic only; real music untested)
- [x] Tap tempo (`T`) and tempo nudge for the built-in beat
- [~] Audible built-in beat: synthesized drums and bass in the output window, scheduled on the audio clock that also drives the visuals. Verified in headless Chrome that notes are scheduled; not yet listened to on real speakers
- [ ] MediaPipe two-hand tracking (local model) with pointer fallback
- [~] Single-quad corner-pin (drag + keyboard nudge, autosaved). Masks, multiple surfaces, import/export: not done
- [ ] Two calibrated quads plus an arbitrary mask
- [ ] Sensor denial or unplug never crashes or freezes output

**Milestone C: simulation scenes**
- [ ] TURBULENCE GPU fluid
- [ ] CHAOS GPU particles
- [ ] Shared force interface, palettes, adaptive quality, scene transitions

**Milestone D: event show**
- [ ] Authored 90-second timeline with seek/pause, run twice repeatably
- [ ] Flat-wall and multi-face presets
- [ ] Offline verification, 30-minute soak test with measured FPS report
- [ ] Rehearsal on the actual projector

## Measurements

None yet. Performance numbers will be recorded here from real runs on the target hardware, kept separate from the spec's targets.

## License

[MIT](LICENSE) © 2026 Animesh Singh Chouhan
