# LUMIERE
## Product and engineering specification for Claude Code

**Status:** Proposed implementation specification, not an implemented or benchmarked system  
**Target:** Christmas projection mapping showcase, followed by an extensible creative computing platform  
**Platform:** Local macOS laptop, browser-based renderer, external projector  
**Version:** 1.0

## 0. Instructions to the implementation agent

You are the principal graphics engineer, creative technologist and full-stack engineer responsible for implementing LUMIERE. Build a genuine real-time audiovisual instrument, not a landing page, mockup, slideshow or conventional audio visualizer. Work incrementally. Inspect the existing repository and available hardware before choosing dependencies. If the repository is empty, initialize the architecture below. Do not overwrite unrelated code. Establish a working vertical slice first, then add scenes and production features. Run builds, tests and browser smoke tests where available. Maintain a README, architecture notes, dependency/license inventory and implementation checklist. Report actual measurements separately from targets. Never claim a feature works merely because its UI exists. Keep the application runnable after every milestone. Prefer a stable, impressive demonstration to an incomplete collection of effects.

For the event build, prioritize PHOTON, TURBULENCE and CHAOS, a robust mapping editor, microphone input, hand tracking and a deterministic EDM show. Other scenes are extensions. No custom electronics, cloud inference, paid APIs or Internet connectivity should be required at the venue. Do not use AI-generated artwork, pre-rendered visual loops or stock fantasy backgrounds. Optional user-supplied music is permitted; visuals are generated live. Obtain appropriate rights for public music playback. All reference implementations below are candidates, not approved dependencies: inspect current licenses, APIs, compatibility and performance before reuse. Do not silently copy incompatible code.

## 1. Vision and experience

LUMIERE is an interactive, geometry-aware, physics-driven audiovisual projection engine. It turns physical surfaces into seemingly living architectural objects. Sound and human motion influence simulated fluids, particles, optical fields, geometric light structures and musical choreography. Artistic direction: professional minimal techno stage visuals, scientific visualization, cinematic optics, generative art and architectural illusion. The audience should question whether the physical structure itself is moving.

The hero experience is a 90-second real-time performance, with an autonomous ambient mode between performances and an interactive mode for visitors. A visitor approaching the installation causes an initially quiet field to awaken. An open hand creates a force source, a fist attracts matter, a pinch moves an object, two hands create a field between them, and a clap launches a bounded shockwave. A musical build-up grows geometric complexity; the drop reveals synchronized light architecture. The final sequence resolves into a restrained LUMIERE wordmark or locally supplied logo, then returns to dormancy.

Success is judged by physical coherence, clean projection alignment, precise beat timing, responsive interaction, artistic restraint and reliability. A million particles is not inherently better than a clean, deliberate beam.

## 2. Constraints and assumptions

- Existing laptop with microphone and camera; optional USB webcam, smartphone, speaker, MIDI controller or gamepad. No custom hardware fabrication.
- Projector availability, resolution, brightness, throw, connections, audience position and exact installation dimensions are not confirmed. Support a flat wall immediately and arbitrary manually calibrated surfaces. Do not assume access to real lasers, haze, depth cameras or multiple projectors.
- Reference photograph shows a tall shelving-like rectangular structure with alternating solid and recessed front compartments and a visible side. Treat this as illustrative, not metrically accurate. Open cubbies, their interior back walls and occluded surfaces are different mapping targets; never assume a dark opening can display projected content in empty air.
- Offline runtime after installation and local model download. No telemetry, camera recording, microphone recording or external model requests. Obtain camera/mic permission and display a clear audience notice. Use local processing and ephemeral buffers.
- Projected virtual beams are images on surfaces, not suspended real laser light. Anamorphic geometry is viewpoint-dependent; no promise of convincing illusion for every viewer.
- Avoid high-contrast rapid flashes, especially full-screen flashes; provide reduced-motion/reduced-flash mode and manual blackout. Limit audio output volume. Keep physical cables and walking paths safe.

## 3. Scope and priorities

| Priority | Deliverables |
|---|---|
| P0 | Local app, clean projector output, device selection, microphone analysis, manual/pointer input, two-hand tracking, PHOTON, TURBULENCE, CHAOS, timeline and beat grid, mapping editor, surface masks, saved calibration, operator console, offline assets, adaptive quality, blackout, fallback ambient scene, diagnostic tools |
| P1 | DISCHARGE, RESONANCE, GARGANTUA, impossible geometry, infinite-depth portals, procedural serpent finale, optional Christmas scene, phone IMU, silhouette tracking, multi-person interactions |
| P2 | MERCURY 3D liquid, INFINITY fractals, true multi-projector blending, advanced multi-person tracking, MIDI/OSC/DMX integrations, local speech commands, custom sensor hardware |

If time is constrained, finish a single excellent mapped PHOTON show with responsive hand interaction, then add fluid and particle scenes. Do not sacrifice mapping or reliability for speculative features.

## 4. Technical architecture

Recommended baseline: TypeScript, Vite, React for the operator UI only, Three.js with WebGL2 for the event-critical renderer and GLSL shaders. Evaluate WebGPU/TSL/WGSL as an optional backend behind a capability gate; do not build two complete rendering engines initially. Use WebGPU first only if a quick benchmark on the target machine proves the required scenes and output pipeline work reliably. Use GPU render targets/ping-pong textures for simulation. Keep frame-critical state outside React. MediaPipe Tasks Vision for hand landmarks, optional pose/segmentation. Web Audio API and AudioWorklet for audio capture/feature processing; use Essentia.js only after evaluating licensing and cost. Local Node server if needed for dual-window coordination or phone sensors; otherwise browser BroadcastChannel for same-origin control. Use a versioned JSON format for presets, shows and mapping. Pin verified dependency versions and lockfile.

```text
Microphone / local music file / phone / camera / keyboard
             | timestamped sensor adapters
             v
Audio features + vision landmarks + gesture state machines
             | normalized events and continuous signals
             v
Interaction bus ----> show director / beat clock / timeline
             |                  |
             v                  v
      simulation scheduler + scene manager
             |
 GPU physics / procedural geometry / optical rendering
             |
 linear HDR scene targets -> exposure / tone mapping / restrained bloom
             |
 surface mapping compositor -> masks / output transform / blackout
             |
 projector window (no UI)         operator window (controls and preview)
```

Use monotonic timestamps (`performance.now()` with a common origin where needed). Audio-driven playback uses AudioContext time as its master clock. A renderer owns the GPU context; do not duplicate expensive simulation in the control window. Send throttled metrics and state to the operator; optional low-resolution preview. Use fixed simulation timestep with a bounded substep count, interpolated rendering where useful, capped delta after tab suspension and seeded random number generation for reproducible scripted shows.

### Repository layout

```text
lumiere/
  apps/
    studio/              # operator UI and settings
    projector/           # audience output and rendering owner
    phone-controller/    # optional IMU page
  packages/
    core/                # clocks, types, event bus, config, diagnostics
    sensors/             # adapters and mock/replay inputs
    audio/               # capture, analysis, playback, beat grid
    vision/              # inference, smoothing, gestures, calibration
    interaction/         # field mapping and event routing
    renderer/            # backend, render targets, post-processing
    physics/             # fluid, particles, fields, numerical utilities
    mapping/             # surfaces, transforms, masks, compositor
    sequencer/           # timeline, cues, transitions, transport
    laser/               # virtual beam geometry and materials
    ui/                  # shared operator components
  scenes/
    photon/ turbulence/ chaos/ discharge/ resonance/
    gargantua/ mercury/ infinity/ architecture/ noel/
  shows/                 # versioned choreography JSON
  public/assets/         # local models, approved logo, procedural resources
  tests/                 # unit, integration, browser and performance tests
  docs/                  # architecture, mapping guide, event runbook, licenses
```

A single Vite application with two routes is acceptable for the first implementation. Avoid unnecessary monorepo tooling if it slows the vertical slice.

### Core interfaces (illustrative TypeScript)

```ts
export interface AudioFeatures {
  timestampMs: number;
  rms: number; peak: number; bass: number; mid: number; treble: number;
  bands: Float32Array; spectralFlux: number;
  onset: boolean; beat: boolean; bpm: number | null;
  beatPhase: number; confidence: number;
}
export interface HandState {
  id: string; timestampMs: number; confidence: number;
  position: [number, number]; velocity: [number, number];
  openness: number; pinch: number; gesture: string;
}
export interface ForceSource {
  id: string; position: [number, number, number];
  radius: number; strength: number;
  kind: 'attract' | 'repel' | 'vortex' | 'impulse';
}
export interface FrameContext {
  time: number; dt: number; audio: AudioFeatures;
  hands: readonly HandState[]; forces: readonly ForceSource[];
  quality: number; energy: number; beatPhase: number;
}
export interface Scene {
  id: string;
  init(ctx: RenderContext): Promise<void>;
  resize(width: number, height: number): void;
  update(frame: FrameContext): void;
  render(target: RenderTarget): void;
  reset(seed: number): void;
  dispose(): void;
}
```

Adapt types to chosen Three.js version. Define RenderContext and RenderTarget concretely rather than leaving unresolved pseudocode in implementation. Continuous signals should not produce repeated edge-triggered events. Keep IDs stable, clamp inputs, validate JSON and handle unavailable sensors explicitly. Scene resources must be disposed on unload; prewarm next scene before transitions. Crossfade render targets only when GPU budget permits; otherwise use a short fade-to-black transition.

## 5. Audio subsystem

Support microphone, local audio file and optional externally routed audio input. Do not assume macOS system-audio capture is available without explicit permission or a loopback device. Local-file playback is the preferred source for the choreographed show. Allow user to select devices, test levels and adjust gain. No microphone monitoring through speakers by default (feedback risk).

Capture via getUserMedia, request raw audio constraints where supported, and use AudioWorklet or AnalyserNode as appropriate. Start with 2048 or 4096 FFT samples, Hann window if doing custom FFT, and tune hop size for latency. Compute RMS, peak, spectral bands, spectral flux, onset strength and rolling noise floor. Example bands: sub 20–60 Hz, bass 60–150, low-mid 150–400, mid 400–2000, high-mid 2–6 kHz, high 6–16 kHz, bounded by actual Nyquist frequency. Smooth with independent attack/release envelopes, normalize robustly against recent quantiles or adaptive noise floor, apply hysteresis and cooldowns to onsets. Handle clipping and silence; avoid auto gain amplifying room noise indefinitely.

For live music, estimate tempo and phase from onset history with confidence, allow tap tempo and manual BPM lock. Do not label spectral transients as reliable isolated kick/snare/clap recognition without validation. A clap-like transient may trigger a shockwave, with cooldown and operator disable switch. For local tracks, support an editable pre-analyzed beat grid and explicitly authored section/drop markers. Anchor all cues to audio playback clock; handle seek, pause, resume and loop without accumulating drift. Use a latency compensation control for output devices. Audio and gesture mappings are configurable per scene.

| Feature | Mapping |
|---|---|
| Sub-bass | Slow structural pressure / displacement |
| Bass onset | Bounded radial wave or beam impulse |
| Midrange | Fluid velocity and swirl |
| High frequencies | Fine geometric detail, sparks |
| Beat phase | Continuous rotation, translation, choreography |
| Build/drop cue | Authored state transition, never random scene roulette |
| Silence | Gradual decay toward idle |

Optional synthesis uses locally generated oscillators/noise or Tone.js, with compressor/limiter and volume control. Keep soundtrack and microphone inputs logically separate. Never force playback on startup.

## 6. Vision, motion and gesture subsystem

Use locally bundled MediaPipe hand landmark model and WASM assets. Request a selected camera at sensible resolution (start 640x480 or 720p), process frames at 15–30 Hz independent of render rate, only one inference in flight, drop stale frames. Use worker execution if supported by the selected library/browser; benchmark rather than assuming it works. Camera must face participants, not necessarily the projector. Allow mirror, rotation, region-of-interest and manual four-point calibration between camera interaction area and scene coordinates. Do not equate monocular image coordinates with metric 3D position.

Track up to two hands initially, match IDs over time by position/handedness and confidence. Normalize gesture distances by palm size; use One Euro or adaptive exponential smoothing, velocity estimation, hysteresis, dwell time and event cooldown. Fade forces smoothly when a hand is lost; expire stale tracking. Debug overlay only in studio. Use pointer/touch/keyboard as equally functional fallback. Support optional camera-free mode and low-light warning.

| Gesture | Interaction | Suggested behavior |
|---|---|---|
| Open palm | Repel or emit | Stable continuous source after dwell |
| Fist | Attractor | Smooth gain ramp |
| Thumb-index pinch | Grab | Enter/exit thresholds and hold state |
| Swipe | Wave impulse | Velocity threshold and cooldown |
| Two open hands | Beam bridge | Field between tracked positions |
| Hands spreading | Expand structure | Distance normalized by calibration |
| Hands approaching | Fusion | Dwell, then bounded cinematic event |
| Presence | Wake/sleep | Debounced detection and idle timeout |

Two hands do not imply two people. Multi-person identity and pose are P1 and must be separately tested. For phone IMU, serve a permission-aware HTTPS/local secure-context page as required by browser, transmit timestamped orientation over local WebSocket, support recentering and disconnect. Phone connectivity is optional; do not block core startup on LAN certificates or discovery.

## 7. Simulation and rendering library

### 7.1 PHOTON: virtual laser architecture (P0)

A procedural stage-light renderer with crisp, thin beam cores, subtle additive halos and spatial perspective. Generate fans, cones, sheets, tunnels, ring arrays, rotating polygon cages, diffraction grids, Lissajous figures and edge-tracing beams. Use instanced quads or shader-based distance-to-segment rendering instead of platform-dependent thick GL lines. Simulate volumetric appearance with depth-dependent attenuation, soft scattering and low-density procedural haze inside the virtual scene. Keep black background and controlled exposure. Beam geometry follows beat phase, hand positions and configured physical surface edges. Use a predictable choreography rather than excessive random motion. Preserve apparent continuity at mapped edges. No real laser hardware is required or controlled.

### 7.2 TURBULENCE: fluid dynamics (P0)

Implement or adapt a 2D incompressible fluid solver on GPU: semi-Lagrangian advection, velocity splats, divergence, iterative pressure solve (Jacobi initially), gradient subtraction, dye advection, optional vorticity confinement. Use separate resolution for velocity/pressure and dye. Start with 128–256 simulation grid and 512–1024 dye resolution, adjustable by quality tier. Boundary conditions should be explicit. Add divergence diagnostic, fixed-step limits, damping and finite-value safeguards. Hands inject momentum proportional to smoothed velocity; bass increases bounded vorticity/pressure-like visual impulses. Render ink in water or smoke-inspired patterns with density-derived shading, fine gradients and optional normals from scalar fields. Avoid flat rainbow dye and cartoon glow. The solver is a visual approximation, not validated engineering CFD. Cross-surface continuity uses shared field coordinates or explicit edge coupling, not physically exact fluid transfer unless implemented and verified.

### 7.3 CHAOS: GPU particle fields (P0)

Use ping-pong floating/half-float render targets with capability checks, or WebGPU storage buffers where benchmarked. Store position, velocity and age/seed. Integrate bounded attractors, repellers, curl-noise flow, damping, vortices, Lorenz-inspired dynamics, and optional target-shape morphs. Start at 16K–65K particles; scale to 262K or more only when measured. Use point sprites or instanced billboards, motion trails and carefully controlled additive blending. Handle NaNs, boundary escape, zero-distance singularities, timestep spikes and resource disposal. Seed initial state for repeatable shows. Gesture sources must influence flow immediately and visibly.

### 7.4 DISCHARGE (P1)

Procedural branching electrical arcs between attractors and mapped surfaces. Use seeded midpoint displacement or noise-guided branching with hierarchy, thin bright core, subtle glow and temporal coherence. Audio alters branch density and intensity. This is an artistic electrical-discharge approximation, not a validated plasma model.

### 7.5 RESONANCE (P1)

Chladni-inspired standing-wave modes, interference patterns, nodal lines and particle accumulation. Use analytic modes or a stable finite-difference wave solver. Map detected pitch or chosen frequency bands to modal transitions, with smoothing. Render monochrome sand-like particles or fine etched lines; don't claim microphone pitch alone reproduces the resonance of a real plate.

### 7.6 GARGANTUA (P1)

Ray-marched or analytic black-hole-inspired optical scene with procedural accretion disk, lensing approximation, Doppler-inspired asymmetry and star field. Clearly label approximations unless relativistic ray tracing is actually implemented. Limit ray steps and use lower internal resolution. Hand position changes the attractor, while music changes disk density and illumination. Avoid using generated space textures.

### 7.7 MERCURY (P2)

Reflective liquid-metal scene based on SPH or MLS-MPM if hardware supports it. Use particle-to-surface reconstruction or screen-space depth/thickness rendering, smoothing, Fresnel and procedural environment reflections. Implement as a separate benchmarked module. Fallback to a heightfield or fluid-density-derived reflective surface, labeled accordingly. Do not make 3D liquid a blocker for the event.

### 7.8 INFINITY (P2)

Ray-marched signed-distance fractal geometry (Mandelbulb or folding structures), ambient occlusion approximation, controlled camera motion and stable shadows. Use conservative ray limits, distance-based quality and optional reduced-motion mode.

### 7.9 ARCHITECTURE and NOEL (P1)

ARCHITECTURE: perspective-correct virtual extrusions, mechanical separation, rotating blocks, infinite tunnels in recesses and edge-following light. Use calibrated 3D proxies and fixed audience viewpoint. Avoid fake movement on surfaces that cannot receive projected light. NOEL: procedural crystalline snowflakes, elegant snowfall and a geometric tree constructed from light, using restrained winter palette. Optional serpent: procedural spline with a tapered particle or mesh body, stable frames, head tracking and bounded curvature; finale dissolves into approved logo geometry. Avoid a generic fantasy dragon aesthetic.

## 8. Projection mapping: event-critical

Support flat fullscreen output and manually calibrated arbitrary planar surfaces. A surface has a unique ID, label, four projector-space corners (normalized coordinates), UV corners, polygon mask, opacity, z-order and optional logical geometry, source region and adjacency. Store physical dimensions and camera pose only if measured. For nonplanar objects, subdivide into planar faces or a calibrated mesh. Use projective homography, not simple affine stretch. Implement a normalized DLT or equivalent robust four-point solver; reject degenerate/self-intersecting quads and extreme transforms. Warp texture using projective sampling or perspective-correct mesh. Clip each surface with mask; allow holes, editable vertices and overlap ordering. Blackout the remainder of the projector frame. Account for actual framebuffer size and aspect ratio. Preserve mapping on window resize or warn when output geometry changes.

Example schema:

```json
{
  "version": 1,
  "output": {"width": 1920, "height": 1080},
  "surfaces": [
    {"id": "front-1", "label": "Front panel", "enabled": true,
     "corners": [[0.1,0.1],[0.3,0.1],[0.3,0.4],[0.1,0.4]],
     "uv": [[0,0],[1,0],[1,1],[0,1]], "mask": [], "opacity": 1,
     "zIndex": 0, "source": "global", "adjacent": []}
  ]
}
```

Define and validate corner order TL/TR/BR/BL, coordinate origin and mask coordinate space. Mapping editor: add/duplicate/delete/rename/select surface; draggable corners and polygon vertices, keyboard nudging, zoom, undo/redo, test grid, numbered faces, edge outline, solo mode, export/import calibration JSON, autosave locally and restore last valid calibration. Support source modes global canvas, independent scene region, edge-only and virtual-depth scene. Adjacency edges include orientation and normalized edge parameter so an effect crossing from one face can emerge at the corresponding position on another. For the reference structure, build a sample preset with four rows of alternating front targets and optional visible side targets; actual projector corners must be calibrated on site. Recess interiors need separate polygons if illuminated; mask apertures otherwise.

For 3D anamorphic effects, first establish projector intrinsics/extrinsics or a manually aligned proxy mesh, then render virtual geometry from a designated observer camera and reproject onto visible physical faces. A simple per-face portal is a valid first release; full 3D projector calibration is P1. Explain that black pixels cannot remove physical ambient light or cast real shadows. Avoid projection spill and keep audience interaction zone out of the direct projector beam where practical.

## 9. Show director and performance choreography

Modes: AMBIENT (automatic idle), INTERACTIVE (sensor-driven), SHOW (deterministic timeline with bounded audience influence), CALIBRATION (test patterns only), BLACKOUT (highest priority, immediate). Manual override must take precedence over automated cues. On device loss continue ambient or show with synthetic neutral inputs. Implement a transport with start, stop, pause, seek, restart, loop and cue jump. Show JSON includes schema version, optional local audio asset, BPM/beat grid, time/beat-indexed cues, scene ID, transition duration, parameter curves, palette and gesture gain. Use seeded procedural sequences. Recompute active cues correctly after seek; avoid replaying all past impulse events.

### ARCHITECTURAL MALFUNCTION: 90-second illustrative show

| Time | Scene | Choreography |
|---|---|---|
| 0–15 s | PHOTON | Near-black; fine white edge tracing reveals actual architecture; sparse low-frequency pulse |
| 15–30 s | CHAOS | Solid faces become coherent particle fields; bass drives subtle displacement; gestures disturb the fields |
| 30–45 s | ARCHITECTURE or PHOTON | Apparent depth tunnels and rotating wireframe cages inside mapped regions |
| 45–60 s | TURBULENCE | Fluid flows across mapped edges; geometric compression during musical build; brief low-energy suspense |
| 60–75 s | PHOTON | Authored drop: synchronized expanding rings, laser fans and scanning planes, controlled contrast and no rapid full-screen strobe |
| 75–90 s | CHAOS/TURBULENCE | Copper-colored matter reconstructs the object; optional serpent silhouette and logo reveal; fade back to ambient |

Exact times are placeholders until an actual track is chosen; quantize transitions to musical phrases and align to authored drop markers. Never assume a specific BPM. For live input, switch scene intensity using onset confidence rather than unreliable automatic drop guesses. A flat-wall preset must provide a similarly polished performance if the object is unavailable.

## 10. Visual quality specification

Art direction: black negative space, precise fine geometry, material coherence, controlled highlights, cinematic movement, intentional pacing. Use physically motivated procedural effects instead of AI-generated images. Reference professional laser installations and scientific simulations rather than generic space art. Colors: COPPER (black, amber, warm white), CRYOGENIC (black, desaturated blue, silver-white), ACID (black, restrained green and white), INDUSTRIAL (black, restrained red and neutral white). Never use every palette at once. Keep UI and debug labels out of projector output.

Use linear-light compositing where possible, exposure and tone mapping, anti-aliasing, small bloom radius and threshold, optional motion trails and dithering. Test projector color/contrast in venue; cheap projectors lift blacks, clip highlights and wash out subtle dark details. Provide per-output brightness and gamma controls, but no assumption that display calibration is colorimetric. Prefer scene transitions with composition and rhythm, not constant random motion. For reduced-flash mode, disable strobe-like effects and cap abrupt luminance changes; do not advertise medical safety guarantees. Capture preview screenshots for review and assess at actual projection distance, not only laptop size.

## 11. Operator console

Build a professional dark, compact, functional control UI. Separate output route/window with fullscreen button and black background; browser fullscreen requires user action. Provide explicit instructions for extended display, window placement and fullscreen; do not rely on unsupported screen-placement API.

- Header: renderer backend, FPS/frame time, current mode, active scene, audio/camera state, connection status, blackout button.
- Live preview: optional throttled thumbnail; mapping editor and calibration output toggles.
- Audio: source/device, gain, RMS, spectrum, beat confidence, BPM/tap tempo, latency offset, file transport.
- Vision: camera choice, mirrored preview, landmarks/confidence, gesture events, calibration, sensitivity and smoothing.
- Scene rack: actual working scene presets, palette, energy, force strength, simulation quality, exposure, trails and bloom. Parameters are validated and saved.
- Timeline: cues, beat grid, playback position, trigger/restart/show mode, manual override.
- Mapping: surfaces, masks, test grid, saved presets, import/export.
- Diagnostics: frame time graph, dropped frames, simulation resolution/particle count, inference latency, memory/resource estimates, errors and recovery controls.
- Safety: always-visible blackout, reduced-flash mode, audio mute, safe default intensity.

Keyboard shortcuts (when not editing a field): B blackout toggle, Space play/pause in show mode, 1/2/3 select core scenes, C calibration, R reset current scene, T tap tempo, Esc return from fullscreen where browser permits. Make shortcuts configurable or documented; do not capture browser/system reserved shortcuts. Blackout must immediately suppress all render layers including calibration overlays, and remain until explicit release.

## 12. Performance and resilience

Targets, not measured results: 1080p output at 60 FPS on target laptop, p95 frame time near 16.7 ms where feasible, motion-to-visible response ideally below 100 ms, authored beat synchronization ideally within 50 ms after offset calibration, three-hour continuous operation. If unavailable, prioritize stable 30 FPS and responsive low-complexity visuals. Start with conservative GPU settings. Adaptive quality uses rolling frame time and hysteresis; reduce internal render resolution, pressure iterations, particle count and post-processing in that order as appropriate per scene. Avoid frequent reallocations. Benchmark projector-connected mode, not just a small browser preview. Inference must not block the main renderer excessively.

Check WebGL2 and required renderable texture extensions, texture limits and WebGPU availability. On GPU context loss show black or a lightweight fallback, then reinitialize resources safely. Handle permission denial, missing models, unplugged camera/mic, audio suspension, local server disconnect, invalid mapping file, closed projector window and display resize. On renderer failure keep control UI usable and provide restart instructions. Limit event queues, buffers and logs. Throttle diagnostics. Run without network after assets are downloaded. No hidden remote services, CDN dependencies or external fonts in event mode. Provide manual input and a synthetic audio demo mode with clearly marked simulated data.

## 13. Testing and acceptance criteria

Unit: homography corner mapping and inverse, mask validation, adjacency orientation, beat clock pause/seek, gesture hysteresis/cooldown, feature normalization, deterministic random seeds, show schema validation, quality controller hysteresis. Integration: mock audio and landmarks, sensor loss, file playback, scene switching, mapping import/export, two-window synchronization, blackout priority, context-loss recovery if testable. Browser smoke: app starts offline, clean projector route, no console errors, working controls, permission-denial fallbacks. Test actual camera/mic separately; mock tests are not proof of real sensor support.

Acceptance gates:
1. Run a single documented local command to start the studio and output after dependencies/models are installed.
2. PHOTON visibly responds to a local soundtrack, hand input or pointer fallback; beat grid and authored cues operate correctly.
3. TURBULENCE and CHAOS run live, not as pre-rendered videos; inputs visibly and coherently affect their simulation.
4. Map at least two independent quads and an arbitrary mask with correct corner alignment; save, reload and export/import the calibration; no intentional image outside enabled regions.
5. Run the complete 90-second show twice with repeatable cue timing, correct pause/seek and no crash. Verify fallback version on flat wall.
6. Denying camera/mic or unplugging a sensor does not crash or freeze output. Blackout works immediately in every mode.
7. Perform at least a 30-minute soak test before event and longer if available; report real FPS distribution, device/browser, settings, memory trend and issues. Treat three hours as target until tested.
8. Disconnect Internet and verify all core assets and functionality remain available. Verify no camera/audio recordings or unauthorized external requests.
9. Visual review on actual projector: crisp edges, legible fine detail, believable surface transitions, restrained highlights, no debug overlays, acceptable contrast and no objectionable flashing.

## 14. Implementation sequence and delivery

**Milestone A (vertical slice):** scaffold app, operator and output routes, local assets, PHOTON with pointer and synthetic audio, clean fullscreen, manual blackout. Build and smoke test.

**Milestone B (live inputs and mapping):** microphone/file audio, beat clock, MediaPipe two hands with pointer fallback, homography/mask compositor and save/load. Calibrate two test surfaces; implement device loss handling.

**Milestone C (simulation scenes):** TURBULENCE and CHAOS, shared force interface, palette and quality controls, GPU resource management, scene transitions. Benchmark and choose stable default.

**Milestone D (event show):** authored timeline, flat and multi-face presets, local soundtrack loading, optional architecture/serpent finale, operator controls, offline verification, rehearsal and soak test. Stop adding features once event stability is at risk.

**Milestone E (extensions):** additional scenes, phone, true 3D calibration, multi-person, hardware integration. Only after P0 acceptance.

Deliver source, lockfile, local asset preparation script, README with setup/run/test commands, architecture and shader notes, sample mapping/show JSON, event runbook, known limitations, dependency/license inventory, screenshots where available and measured performance report. No claim of completed features without execution evidence. Use placeholders only for optional user-supplied logo/music; include a functional synthetic demo and generic text branding so app runs without them.

## 15. Research and implementation references

These links were discussed as research leads; their current availability, licenses and exact capabilities have not been independently re-audited for this specification. Review each before relying on it. Study techniques rather than copying the artistic work or assuming permission to redistribute assets.

| Reference | Purpose |
|---|---|
| https://github.com/PavelDoGreat/WebGL-Fluid-Simulation | GPU fluid solver and splats |
| https://paveldogreat.github.io/WebGL-Fluid-Simulation/ | Live fluid reference |
| https://threejs.org/examples/ | Three.js rendering and GPU compute examples |
| https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker/web_js | Local browser hand tracking |
| https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API | Audio analysis and playback |
| https://essentia.upf.edu/demos.html | Music feature analysis research |
| https://ccab.mkirsanov.com/webgpu/ | GPU simulation collection |
| https://github.com/chetan-parthiban/WebGPUMPM | MPM research candidate |
| https://github.com/APS4087/spill | Three.js/TSL liquid simulation candidate |
| https://github.com/nikolai3d/waterfall | 3D fluid candidate |
| https://github.com/kniessner/openvj | Browser VJ and mapping candidate |
| https://github.com/algometrix/blackhole-sim | Black-hole visual research candidate |
| https://beamtracer.com/docs/viz/laser-show | Virtual laser rendering research |
| https://danni-zheng.com/portfolio/lattice-3d-av-show/ | Professional audiovisual geometry inspiration |
| https://furtherinterfaces.com/work/flux-emanation/ | Fluid/laser choreography inspiration |
| https://epok.tech/locus/ | Interactive physical simulation inspiration |
| https://www.notch.one/madewithnotch/potential-energy/ | Real-time audiovisual instrument inspiration |

## 16. Venue checklist

Confirm permission to use projector and camera, available connection/cables, external display mode, safe mounting and walking paths, projection surface access, speakers and audio rights. Bring power adapter and HDMI/USB-C adapter, optionally external webcam and long USB cable. Load all assets locally, disable sleep/notifications, keep laptop on power, set display output resolution, select audio input, verify lighting and hand tracking, place projector and camera, calibrate numbered surfaces, save backup preset, set black levels and brightness, rehearse exact show, test blackout and fallback, then leave control console accessible. If venue is too bright or surface geometry unavailable, switch to high-contrast flat-wall PHOTON. If camera fails, use pointer/keyboard or audio-only show. Do not use actual lasers or haze without venue-approved equipment and qualified operation.

## 17. Start implementation now

Inspect the repository and hardware assumptions; state the chosen backend and why. Create a concise implementation checklist derived from the P0 gates. Implement milestone A first, then B/C/D in order, running tests and recording limitations. Make reasonable documented decisions instead of asking for nonessential clarifications. Do not fabricate benchmark results, external research, screenshots or functionality. If a dependency is incompatible, implement a smaller equivalent or use a documented fallback. Preserve the central product objective: a real-time, professional, geometry-aware audiovisual performance that is visually compelling even before any audience interaction.
