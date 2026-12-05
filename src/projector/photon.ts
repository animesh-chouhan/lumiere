import * as THREE from 'three';
import type { AudioFrame } from './audio';
import { PALETTES, PATTERNS } from '../core/settings';

// PHOTON: virtual laser architecture. Beams are computed analytically per pixel
// (perpendicular distance to each ray) with a hot core, soft glow and drifting haze,
// then tone-mapped so overlaps bloom instead of clipping. Black stays black.

const fragmentShader = /* glsl */ `
  precision highp float;
  uniform vec2 uRes;
  uniform float uTime;
  uniform float uBeat;
  uniform float uBass;
  uniform float uHigh;
  uniform float uLevel;
  uniform float uEnergy;
  uniform float uBeatCount;
  uniform vec2 uPointer;   // -aspect..aspect, -1..1
  uniform int uPattern;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform float uBright;   // operator intensity * transition fade
  varying vec2 vUv;

  const float PI = 3.14159265;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }

  // Light from one ray starting at o heading along unit dir.
  vec3 beam(vec2 p, vec2 o, vec2 dir, float width, vec3 col, float gain) {
    vec2 d = p - o;
    float t = dot(d, dir);
    float fwd = smoothstep(-0.02, 0.05, t);
    float dist = abs(d.x * dir.y - d.y * dir.x);
    float w = width * (1.0 + t * 0.35);           // slight divergence
    float core = exp(-(dist * dist) / (w * w));
    float glow = exp(-dist / (w * 9.0)) * 0.22;
    float atten = exp(-t * 0.18);
    vec3 c = col * (core + glow) + vec3(1.0) * core * 0.55; // white-hot core
    return c * fwd * atten * gain;
  }

  vec3 source(vec2 p, vec2 o, vec3 col, float gain) {
    float r = length(p - o);
    return (col * 0.012 / (r + 0.01) + vec3(1.0) * exp(-r * 90.0)) * gain;
  }

  // Chase: alternate beams switch off on alternate beats when energy is high.
  float chase(float i) {
    float on = mod(i + uBeatCount, 2.0);
    float amount = smoothstep(0.7, 1.0, uEnergy) * step(0.5, mod(floor(uBeatCount / 8.0), 2.0));
    return mix(1.0, on, amount);
  }

  void main() {
    float aspect = uRes.x / uRes.y;
    vec2 p = (vUv - 0.5) * vec2(2.0 * aspect, 2.0);
    float w = 0.0035 * (1.0 + uBeat * 0.8);
    vec3 acc = vec3(0.0);

    if (uPattern == 0) {
      // FAN: one source low-centre, beams fan out and sweep; spread opens with energy.
      vec2 o = vec2(uPointer.x * 0.6, -1.08);
      float spread = mix(0.35, 1.9, clamp(uEnergy * 0.8 + uBeat * 0.25, 0.0, 1.0));
      float sweep = sin(uTime * 0.45) * 0.35 + uPointer.x * 0.25;
      const float N = 16.0;
      for (int k = 0; k < 16; k++) {
        float i = float(k);
        float f = i / (N - 1.0);
        float a = PI * 0.5 + sweep + (f - 0.5) * spread + sin(uTime * 1.3 + i) * 0.015;
        vec3 col = mix(uColA, uColB, f);
        acc += beam(p, o, vec2(cos(a), sin(a)), w, col, chase(i));
      }
      acc += source(p, o, uColA, 1.0 + uBeat);
    } else if (uPattern == 1) {
      // CROSSFIRE: two corner sources sweeping in opposite phase, forming a lattice.
      for (int s = 0; s < 2; s++) {
        float side = s == 0 ? -1.0 : 1.0;
        vec2 o = vec2(side * (aspect + 0.04), -1.04);
        float base = side < 0.0 ? PI * 0.25 : PI * 0.75;
        float sw = sin(uTime * 0.5 + float(s) * PI) * 0.3 + uPointer.y * 0.2 * side;
        for (int k = 0; k < 9; k++) {
          float i = float(k);
          float a = base + sw + (i / 8.0 - 0.5) * mix(0.5, 1.1, uEnergy);
          vec3 col = s == 0 ? uColA : uColB;
          acc += beam(p, o, vec2(cos(a), sin(a)), w, col, chase(i + float(s)));
        }
        acc += source(p, o, s == 0 ? uColA : uColB, 1.0 + uBeat);
      }
    } else if (uPattern == 2) {
      // STAR: radial burst from the pointer, rotating; beats kick the rotation.
      vec2 o = uPointer * 0.85;
      float rot = uTime * 0.12 + uBeatCount * 0.08;
      const float N = 24.0;
      for (int k = 0; k < 24; k++) {
        float i = float(k);
        float a = rot + i / N * 2.0 * PI;
        float len = mix(0.6, 1.0, hash(vec2(i, floor(uBeatCount))));
        vec3 col = mix(uColA, uColB, mod(i, 2.0));
        acc += beam(p, o, vec2(cos(a), sin(a)), w * 0.8, col, chase(i) * len);
      }
      acc += source(p, o, uColB, 1.5 + uBeat * 2.0);
    } else {
      // SCANNER: parallel light sheets that travel and tilt; a sweep fires on each beat.
      float tilt = uPointer.y * 0.25 + sin(uTime * 0.2) * 0.1;
      vec2 dir = normalize(vec2(1.0, tilt));
      for (int k = 0; k < 10; k++) {
        float i = float(k);
        float y = fract(i / 10.0 + uTime * 0.05 * (1.0 + uEnergy)) * 2.4 - 1.2;
        vec3 col = mix(uColA, uColB, i / 9.0);
        acc += beam(p, vec2(-aspect - 0.1, y), dir, w, col, chase(i) * 0.8);
      }
      float phase = fract(uTime * 0.15);
      float x = mix(-aspect - 0.2, aspect + 0.2, phase);
      acc += beam(p, vec2(x, -1.2), vec2(0.0, 1.0), w * 1.6, uColB, 0.6 + uBeat);
    }

    // Haze: beams only show where there is "smoke"; drifting noise gives volume.
    float haze = 0.55 + 0.45 * noise(p * 2.2 + vec2(uTime * 0.07, -uTime * 0.05));
    haze *= 0.85 + 0.15 * noise(p * 7.0 - uTime * 0.2);
    vec3 c = acc * haze * (0.55 + 0.6 * uLevel + 0.35 * uBeat) * uBright;

    c = vec3(1.0) - exp(-c * 1.4);                  // filmic-ish tone map, no clipping
    c += (hash(gl_FragCoord.xy + uTime) - 0.5) / 255.0; // dither against banding
    gl_FragColor = vec4(max(c, 0.0), 1.0);
  }
`;

export class Photon {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private material: THREE.ShaderMaterial;
  private geometry = new THREE.PlaneGeometry(2, 2);
  private u: Record<string, THREE.IUniform>;

  /** Currently displayed pattern and palette (after auto-cycling). */
  pattern = 0;
  palette = 0;
  private pendingPattern = 0;
  private fade = 1;
  private fading = false;
  // Raw shader RGB (no colour management: the output pass writes these values as-is).
  private colA: [number, number, number] = [1, 1, 1];
  private colB: [number, number, number] = [1, 1, 1];
  private lastSwitchBeat = 0;
  private lastSwitchTime = 0;
  private time = 0;

  constructor() {
    this.u = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uBeat: { value: 0 },
      uBass: { value: 0 },
      uHigh: { value: 0 },
      uLevel: { value: 0 },
      uEnergy: { value: 0 },
      uBeatCount: { value: 0 },
      uPointer: { value: new THREE.Vector2(0, 0) },
      uPattern: { value: 0 },
      uColA: { value: new THREE.Vector3() },
      uColB: { value: new THREE.Vector3() },
      uBright: { value: 1 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(this.geometry, this.material));
    this.colA = [...PALETTES[0].a];
    this.colB = [...PALETTES[0].b];
  }

  /** Back to the first pattern and time zero, so a replayed track gets the same show. */
  reset(): void {
    this.time = 0;
    this.pattern = 0;
    this.pendingPattern = 0;
    this.fading = false;
    this.fade = 0;
    this.lastSwitchBeat = 0;
    this.lastSwitchTime = 0;
  }

  resize(width: number, height: number): void {
    (this.u.uRes.value as THREE.Vector2).set(width, height);
  }

  /**
   * @param pointer normalized 0..1, origin top-left
   * @param patternSetting fixed index or -1 for auto-cycle
   * @param paletteSetting fixed index or -1 for auto-cycle
   */
  update(dt: number, a: AudioFrame, pointer: { x: number; y: number }, patternSetting: number, paletteSetting: number, intensity: number): void {
    this.time += dt;
    const aspect = (this.u.uRes.value as THREE.Vector2).x / Math.max(1, (this.u.uRes.value as THREE.Vector2).y);

    // Pattern: auto-cycle every 8 bars (or 40 s with no beats), switching through a short fade to black.
    let want = patternSetting;
    if (want < 0) {
      want = this.pendingPattern;
      if (a.beatCount < this.lastSwitchBeat) this.lastSwitchBeat = a.beatCount; // beat counter restarted
      const byBeats = a.beatCount - this.lastSwitchBeat >= 32;
      const byTime = this.time - this.lastSwitchTime > 40;
      if ((byBeats || byTime) && !this.fading) {
        want = (this.pattern + 1) % PATTERNS.length;
        this.lastSwitchBeat = a.beatCount;
        this.lastSwitchTime = this.time;
      }
    }
    if (want !== this.pattern) {
      this.pendingPattern = want;
      this.fading = true;
    } else if (this.fading) {
      this.pendingPattern = this.pattern; // operator changed their mind mid-fade
    }
    if (this.fading) {
      this.fade = Math.max(0, this.fade - dt * 4);
      if (this.fade === 0) {
        this.pattern = this.pendingPattern;
        this.fading = false;
      }
    } else {
      this.fade = Math.min(1, this.fade + dt * 4);
    }

    // Palette: auto-cycle every 16 bars, crossfading colours smoothly.
    this.palette = paletteSetting >= 0 ? paletteSetting : Math.floor(a.beatCount / 64) % PALETTES.length;
    const pal = PALETTES[this.palette];
    const k = 1 - Math.exp(-dt * 2);
    for (let i = 0; i < 3; i++) {
      this.colA[i] += (pal.a[i] - this.colA[i]) * k;
      this.colB[i] += (pal.b[i] - this.colB[i]) * k;
    }

    const u = this.u;
    u.uTime.value = this.time;
    u.uBeat.value = a.beat;
    u.uBass.value = a.bass;
    u.uHigh.value = a.high;
    u.uLevel.value = a.level;
    u.uEnergy.value = a.energy;
    u.uBeatCount.value = a.beatCount;
    (u.uPointer.value as THREE.Vector2).set((pointer.x * 2 - 1) * aspect, 1 - pointer.y * 2);
    u.uPattern.value = this.pattern;
    (u.uColA.value as THREE.Vector3).fromArray(this.colA);
    (u.uColB.value as THREE.Vector3).fromArray(this.colB);
    u.uBright.value = intensity * this.fade;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
