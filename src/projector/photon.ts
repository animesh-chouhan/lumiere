import * as THREE from 'three';
import type { AudioFrame } from './audio';
import { MAX_BEAMS, MOTIONS, MotionEngine, type MotionLayout } from '../core/motion';
import { DEFAULT_SETTINGS, EFFECTS, PALETTES, autoPalette, type Effect, type Effects } from '../core/settings';
import {
  accentFlip, buildSpread, cueBeats, density, dropGap, gate, impactLook, introLook, layerFor, lookExit, pickPattern, stabGate,
  variantFor,
} from '../core/choreo';

// PHOTON: virtual laser architecture. Beams are computed analytically per pixel
// (perpendicular distance to each ray) with a hot core, a tight halo and drifting haze,
// then tone-mapped so overlaps bloom instead of clipping. Black stays black.
// Movement (pan, scan, step, mirror) comes from MotionEngine as per-beam offsets locked to the beat.

/** Beam arrangement of each pattern, as the shader indexes uOff. */
const LAYOUTS: MotionLayout[] = [
  { groups: 1, perGroup: 16 }, // FAN
  { groups: 2, perGroup: 9 }, // CROSSFIRE: left fixture, then the right (its mirror image)
  { groups: 1, perGroup: 24 }, // STAR
  { groups: 1, perGroup: 12 }, // PRISM rays
  { groups: 2, perGroup: 12 }, // TWIN: left emitter, then the right
  { groups: 5, perGroup: 4 }, // CHEVRON: five emitters, each a V up and a splay down
  { groups: 2, perGroup: 3 }, // BLADES: left upper, side and lower blade, then the right (its mirror image)
];

/** Shader uniform behind each operator effect toggle (see EFFECTS in core/settings.ts). */
const EFFECT_UNIFORMS: Record<Effect, string> = {
  glow: 'uGlow', haze: 'uHaze', smoke: 'uSmoke', pulse: 'uPulse', shockwave: 'uShock',
};

const fragmentShader = /* glsl */ `
  precision highp float;
  uniform vec2 uRes;       // scene render size in pixels
  uniform float uOutH;     // output height in pixels (differs from uRes.y when render scale < 1)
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
  uniform float uOff[${MAX_BEAMS}]; // per-beam movement offset (screen space, about -1..1)
  uniform float uPan;      // fixture-level movement, -1..1
  uniform float uSpectrum; // 0 = palette colours, 1 = laser-hue gradient across the beams
  uniform float uScramble; // 0..1 (Rave): the look snaps to a contrasting hue pair on the beat
  uniform float uSplit;    // 0..1 (Neon): beams take one palette colour or the other, never a blend
  uniform float uHue;     // rainbow rotation, in turns
  uniform float uDensity;  // 0.2..1: fraction of beams lit (sparse in breakdowns, full in drops)
  uniform int uLayer;      // second look drawn on top (-1 = none)
  uniform float uLayerGain;
  uniform float uVariant;  // bundles in the look on air: 0 = parallel lines, 1 = fanned from one point
  // Musical structure (core/structure.ts), so the show can see drops coming:
  uniform float uReach;    // how far beams reach from their emitters (the opening draws them out)
  uniform float uSpread;   // multiplier on beam spread: closes to a single line as tension builds
  uniform float uBuild;    // 0..1 tension before a drop: thicker haze, shivering beams
  uniform float uImpact;   // 1 on a drop's first beat, fading: shockwave and bloom
  uniform float uImpactGain; // how hard this drop hits, 0.45..1 (a re-entry after a one-bar cut is light)
  uniform float uSpin;     // extra rotation for radial looks, wound up during builds
  // Operator effect toggles (core/settings.ts EFFECTS), 0..1 as they cross-fade:
  uniform float uGlow;     // scatter halo hugging each beam
  uniform float uHaze;     // light filling the room: wash, light sheets, emitter clouds
  uniform float uSmoke;    // billowing smoke (beams flare and fade through it) and grain
  uniform float uPulse;    // beams thicken on the kick and at drops
  uniform float uShock;    // drop shockwave ring and room flash
  uniform float uVocal;    // 0..1 vocal presence: lifts the light in quieter passages
  uniform float uLookBeat; // beats since the look on air began (BLADES arrives in steps)
  uniform float uExit;     // 0..1 over the beat before an auto look change (BLADES folds flat)
  float gFan;              // variant of the look being drawn now (the layer gets the other one)
  varying vec2 vUv;

  const float PI = 3.14159265;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }

  // Smoke density 0..~1.3 at p: billowing fbm, domain-warped so it forms rolling clouds and
  // streaks rather than blobs. Beams are only visible through smoke, so where it thins they
  // fall into shadow and where it gathers they flare.
  float gHaze;
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int k = 0; k < 4; k++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
  }
  float smoke(vec2 p, float t) {
    vec2 q = vec2(fbm(p * 1.1 + vec2(t * 0.05, 0.0)), fbm(p * 1.1 + vec2(5.2, 1.3) - vec2(0.0, t * 0.04)));
    float d = fbm(p * 1.6 + q * 1.4 + vec2(-t * 0.06, t * 0.03));
    return smoothstep(0.22, 0.78, d) * 1.15 + 0.12;
  }

  // The hues RGB laser projectors make well, in colour-wheel order. Mirrors LASER_HUES in
  // core/settings.ts. In-between hues are blended, never the muddy midpoints of a plain rainbow.
  vec3 laserHueAt(float k) {
    if (k < 0.5) return vec3(1.0, 0.02, 0.03);   // red
    if (k < 1.5) return vec3(1.0, 0.42, 0.0);    // amber
    if (k < 2.5) return vec3(0.05, 1.0, 0.15);   // green
    if (k < 3.5) return vec3(0.0, 0.85, 1.0);    // cyan
    if (k < 4.5) return vec3(0.08, 0.2, 1.0);    // blue
    if (k < 5.5) return vec3(0.55, 0.08, 1.0);   // violet
    return vec3(1.0, 0.04, 0.7);                 // magenta
  }
  vec3 laserHue(float h) {
    float x = fract(h) * 7.0;
    float k = floor(x);
    return mix(laserHueAt(k), laserHueAt(mod(k + 1.0, 7.0)), smoothstep(0.0, 1.0, x - k));
  }
  // Lift the hues the eye sees as dim (red, blue, violet) so every colour reads equally bright.
  vec3 laserBalance(vec3 c) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return c * mix(1.0, 0.5 / max(l, 0.1), 0.45);
  }

  // Colour of beam i at position f (0..1) across its fixture.
  //  Spectrum: a gradient over neighbouring laser hues that rotates with the music.
  //  Rave: the whole look snaps to a contrasting pair (three hues apart on the wheel) and the
  //        beams alternate between them; a new pair every bar, every beat in drops.
  //  Split (a contrasting pair such as pink and cyan): the blend's midpoint would be grey, so a
  //        beam the look blends takes one colour or the other, alternating beam by beam
  //        (mirrors paletteColor() in core/settings.ts). Beams in a pure colour keep it.
  vec3 beamCol(vec3 pal, float f, float i) {
    vec3 ab = uColB - uColA;
    float t = dot(pal - uColA, ab) / max(dot(ab, ab), 1e-4);
    vec3 pick = t > 0.02 && t < 0.98 ? (mod(i, 2.0) < 0.5 ? uColA : uColB) : pal;
    pal = mix(pal, pick, uSplit);
    vec3 spec = laserHue(uHue + f * 0.3);
    float n = uEnergy > 0.8 ? uBeatCount : floor(uBeatCount / 4.0);
    float k = mod(n * 3.0 + floor(hash(vec2(n, 3.1)) * 2.0), 7.0); // moves 3 or 4 places: always a new pair
    vec3 rave = laserHue((k + mod(i, 2.0) * 3.0) / 7.0);
    return mix(pal, laserBalance(mix(spec, rave, uScramble)), uSpectrum);
  }

  // Light from one ray starting at o heading along unit dir.
  float gRestW;            // at-rest core half-width (no kick or drop swell): sizes the halo
  vec3 beam(vec2 p, vec2 o, vec2 dir, float width, vec3 col, float gain) {
    vec2 d = p - o;
    float t = dot(d, dir);
    float fwd = smoothstep(-0.02, 0.05, t);
    float dist = abs(d.x * dir.y - d.y * dir.x);
    float w = width * (1.0 + t * 0.12);           // slight divergence
    // Thick core: flat-topped with a defined edge, white-hot in the middle.
    float x = dist / w;
    float core = exp(-x * x * x * x);
    float hot = exp(-x * x * 4.0);
    // Then scattering through haze, falling off from the core's edge outward: a tight scatter
    // right around it, a wide soft scatter and a faint wash that tints the room. All are
    // strongest near the emitter (forward scatter) and follow the smoke, so the glow billows
    // and shadows along the beam. The tight halo is sized from the at-rest width: a thicker
    // core on the kick does not also spread a wider halo, which made kicks read as blur.
    float edge = max(dist - w, 0.0);
    float near = exp(-t * 0.7);
    float tight = exp(-edge / (gRestW * 1.6 * (1.0 + t * 0.12))) * 0.25;
    float wide = exp(-edge / 0.035) * (0.03 + 0.05 * near);
    float wash = exp(-dist / 0.3) * 0.006 * (0.5 + near);
    float atten = exp(-t * 0.18);
    float visible = mix(0.5, 1.0, gHaze);          // the core itself is seen through the smoke too
    // A thin hot line in the middle of the core, mostly the beam's own colour: a white centre
    // this wide washed every beam out to pastel.
    vec3 c = col * (core * 1.6 * visible + ((tight + wide) * uGlow + wash * uHaze) * gHaze)
           + mix(col, vec3(1.0), 0.3) * hot * visible * (0.25 - 0.15 * uSpectrum);
    // While a beam draws itself out (the opening), it ends at uReach with a hot spark at its head.
    float reachFade = 1.0 - smoothstep(uReach - 0.3, uReach, t);
    vec3 tip = (col + vec3(0.8)) * exp(-pow((t - uReach) / 0.05, 2.0)) * exp(-dist * dist / (w * w * 9.0)) * step(uReach, 3.9) * 2.5;
    return (c * reachFade + tip) * fwd * atten * gain;
  }

  // A bundle of three lines, and a fourth that fades in as the energy rises, the way
  // multi-diode projectors throw them. Two variations (gFan):
  //   parallel: the lines run side by side with clear gaps (~16 px at 1080p, any resolution);
  //   fanned:   the lines leave one point and spread a few degrees apart.
  vec3 bundleLine(vec2 p, vec2 o, vec2 dir, float j, float width, vec3 col, float gain) {
    vec2 n = vec2(-dir.y, dir.x);
    float a = j * 0.045 * gFan;                      // angle between fanned lines
    vec2 d = vec2(dir.x * cos(a) - dir.y * sin(a), dir.x * sin(a) + dir.y * cos(a));
    return beam(p, o + n * j * 0.03 * (1.0 - gFan), d, width, col, gain);
  }
  vec3 bundle(vec2 p, vec2 o, vec2 dir, float width, vec3 col, float gain) {
    float fourth = smoothstep(0.6, 0.9, uEnergy);
    float c = -0.5 * fourth;                         // keep the bundle centred as it widens
    vec3 acc = bundleLine(p, o, dir, c - 1.0, width, col, gain) + bundleLine(p, o, dir, c, width, col, gain)
             + bundleLine(p, o, dir, c + 1.0, width, col, gain);
    if (fourth > 0.0) acc += bundleLine(p, o, dir, c + 2.0, width, col, gain * fourth);
    return acc * 0.75;
  }

  // A wide, soft beam: a light sheet seen through haze rather than a pencil line.
  vec3 sheet(vec2 p, vec2 o, vec2 dir, float width, vec3 col, float gain) {
    vec2 d = p - o;
    float t = dot(d, dir);
    float dist = abs(d.x * dir.y - d.y * dir.x);
    float w = width * (0.15 + t * 0.6);           // opens up as it travels
    return col * exp(-(dist * dist) / (w * w)) * smoothstep(0.0, 0.25, t) * exp(-t * 0.5) * gain * 0.5 * uHaze;
  }

  // Glowing line segment a..b (used for the prism outline).
  vec3 segment(vec2 p, vec2 a, vec2 b, float width, vec3 col) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    float d = length(pa - ba * h);
    return (col + vec3(0.5)) * exp(-(d * d) / (width * width)) + col * exp(-d / (width * 3.0)) * 0.08 * uGlow;
  }

  // Beam i of n is lit at the current density. Beams light from the centre outward (same
  // parity as n, so the lit set stays symmetric). Mirrors beamLit() in core/choreo.ts.
  float lit(float i, float n) {
    float count = clamp(floor(uDensity * n + 0.5), 1.0, n);
    if (mod(n - count, 2.0) > 0.5) count += 1.0;
    count = min(n, count);
    return step(abs(i - (n - 1.0) * 0.5), (count - 1.0) * 0.5 + 0.001);
  }

  // For radial looks: keep every k-th beam so the gaps stay even all the way round.
  float litRadial(float i) {
    float k = uDensity > 0.75 ? 1.0 : uDensity > 0.45 ? 2.0 : uDensity > 0.3 ? 3.0 : 4.0;
    return step(mod(i, k), 0.5);
  }

  vec3 source(vec2 p, vec2 o, vec3 col, float gain) {
    float r = length(p - o);
    // Aperture sparkle, plus a cloud of lit smoke around the emitter.
    vec3 fog = col * (0.003 / (r + 0.01) * exp(-r * 4.0) + 0.03 * exp(-r * 3.0) * gHaze) * uHaze;
    return (fog + vec3(1.0) * exp(-r * 90.0)) * gain;
  }

  // One blade: a beam scanned fast across a narrow angle, seen through haze as a solid wedge of
  // light from apex o along dir, half-angle h. The light is densest where the sheet is narrow,
  // so the apex burns white and the far end settles to the pure colour; the scan slows to turn
  // at each side, so both edges are brighter lines (edgeCol). lines (0..1) shows the sheet as
  // its separate passes, the way a slower scan reads.
  vec3 blade(vec2 p, vec2 o, vec2 dir, float h, float w, vec3 fillCol, vec3 edgeCol, float lines, float gain) {
    vec2 d = p - o;
    float r = length(d);
    float phi = atan(d.x * dir.y - d.y * dir.x, dot(d, dir)); // angle off the blade's axis
    float m = r * sin(clamp(h - abs(phi), -1.5, 1.5));        // distance inside the nearer edge, < 0 outside
    float ew = w * (1.0 + r * 0.3);                           // edge line half-width, diverging a little
    float inside = smoothstep(-ew * 0.5, ew * 0.5, m);
    float vis = mix(0.55, 1.1, gHaze);                        // seen through the smoke
    // Light gathered toward the apex, fitted to a filmed sheet: white to r ~0.15, cyan by 0.25,
    // the pure colour from ~0.5, half that level at the far edge (1/r spreading plus forward scatter).
    float ra = r + 0.01;
    float conc = 0.5 / ra + 0.3 / (ra * ra);
    // White-hot toward the apex: the colour itself goes white there (an added white would be
    // outweighed by the colour's own peak in the hue-keeping tone map).
    float hot = smoothstep(0.3, 0.05, r) * (0.95 - 0.45 * uSpectrum);
    // Separate passes: seven thin lines at even angles across the wedge (they merge near the apex).
    float gapA = h / 3.0;
    float ld = abs(fract((phi + h) / gapA + 0.5) - 0.5) * gapA * r;
    float body = mix(1.0, exp(-ld * ld / (w * w * 1.5)) * 1.5 + 0.1, lines);
    float edgeLine = exp(-pow((m - ew) / ew, 2.0));
    vec3 c = (mix(fillCol, vec3(1.0), hot) * body * inside + mix(edgeCol, vec3(1.0), hot) * edgeLine * 1.3) * conc * vis;
    // Scatter: a halo hugging the sheet (brightest by the apex), and a wide wash that lights the
    // room in its colour. A sheet carries far more light than a single beam, so its wash is
    // stronger than beam()'s.
    float outside = max(-m, 0.0);
    c += fillCol * exp(-outside / (0.02 + 0.04 * r)) * 0.25 * min(conc, 4.0) * (1.0 - inside) * uGlow * gHaze;
    c += fillCol * exp(-outside / 0.8) * 0.24 * uHaze * (0.35 + 0.5 * gHaze); // even room light, a little billow
    return c * gain; // no forward cut: the wash fades smoothly behind the apex, a cut would show as a seam
  }

  // Chase: alternate beams switch off on alternate beats when energy is high.
  float chase(float i) {
    float on = mod(i + uBeatCount, 2.0);
    float amount = smoothstep(0.7, 1.0, uEnergy) * step(0.5, mod(floor(uBeatCount / 8.0), 2.0));
    return mix(1.0, on, amount);
  }

  // One look (pattern) drawn with colours cA/cB. main() draws the look on air and, in drops,
  // a second look on top with the colours swapped: two fixtures running different effects.
  vec3 look(int pat, vec2 p, float aspect, float w, vec3 cA, vec3 cB) {
    vec3 acc = vec3(0.0);

    if (pat == 0) {
      // FAN: one source low-centre, beams fan out and sweep; spread opens with energy.
      vec2 o = vec2(uPointer.x * 0.6, -1.08);
      float spread = mix(0.35, 1.9, clamp(uEnergy * 0.8 + uBeat * 0.25, 0.0, 1.0)) * uSpread;
      float sweep = uPointer.x * 0.25;
      const float N = 16.0;
      for (int k = 0; k < 16; k++) {
        float i = float(k);
        float f = i / (N - 1.0);
        float a = PI * 0.5 + sweep + uOff[k] * 0.5 + (f - 0.5) * spread + sin(uTime * (1.3 + 9.0 * uBuild) + i) * (0.015 + 0.03 * uBuild);
        vec3 col = beamCol(mix(cA, cB, f), f, i);
        acc += beam(p, o, vec2(cos(a), sin(a)), w, col, chase(i) * lit(i, N));
      }
      acc += source(p, o, beamCol(cA, 0.5, 0.0), 1.0 + uBeat);
    } else if (pat == 1) {
      // CROSSFIRE: two corner sources whose sweeps cross into a lattice.
      for (int s = 0; s < 2; s++) {
        float side = s == 0 ? -1.0 : 1.0;
        vec2 o = vec2(side * (aspect + 0.04), -1.04);
        float base = side < 0.0 ? PI * 0.25 : PI * 0.75;
        float sw = uPointer.y * 0.2 * side;
        for (int k = 0; k < 9; k++) {
          float i = float(k);
          float a = base + sw + uOff[s * 9 + k] * 0.38 + (i / 8.0 - 0.5) * mix(0.5, 1.1, uEnergy) * uSpread;
          vec3 col = beamCol(s == 0 ? cA : cB, (i / 8.0 + float(s)) * 0.5, i + float(s) * 9.0);
          acc += beam(p, o, vec2(cos(a), sin(a)), w, col, chase(i + float(s)) * lit(i, 9.0));
        }
        acc += source(p, o, beamCol(s == 0 ? cA : cB, float(s) * 0.5 + 0.25, float(s)), 1.0 + uBeat);
      }
    } else if (pat == 2) {
      // STAR: radial burst from the pointer, rotating; beats kick the rotation.
      vec2 o = uPointer * 0.85;
      float rot = uTime * 0.12 + uBeatCount * 0.08 + uSpin;
      const float N = 24.0;
      for (int k = 0; k < 24; k++) {
        float i = float(k);
        float a = rot + i / N * 2.0 * PI + uOff[k] * 0.6;
        float len = mix(0.6, 1.0, hash(vec2(i, floor(uBeatCount))));
        vec3 col = beamCol(mix(cA, cB, mod(i, 2.0)), i / N, i);
        acc += beam(p, o, vec2(cos(a), sin(a)), w * 0.8, col, chase(i) * len * litRadial(i));
      }
      acc += source(p, o, beamCol(cB, 0.0, 0.0), 1.5 + uBeat * 2.0);
    } else if (pat == 3) {
      // PRISM: a glowing diamond at the centre throwing bundled rays, with soft light
      // sheets between them. The diamond breathes with the kick; the rays turn slowly.
      vec2 o = vec2(uPointer.x * 0.3, 0.05 + uPointer.y * 0.2);
      float rx = 0.13 * (1.0 + uBeat * 0.25), ry = 0.09 * (1.0 + uBeat * 0.25);
      vec2 L = o - vec2(rx, 0.0), R = o + vec2(rx, 0.0), T = o + vec2(0.0, ry), B = o - vec2(0.0, ry);
      vec3 edge = beamCol(cA, 0.5, 40.0);
      float ew = 0.006;
      acc += (segment(p, L, T, ew, edge) + segment(p, T, R, ew, edge) + segment(p, R, B, ew, edge) + segment(p, B, L, ew, edge)) * 0.9;
      acc += (segment(p, L, R, ew * 0.7, edge) + segment(p, T, B, ew * 0.7, edge)) * 0.35; // inner facets
      float rot = uTime * 0.05 + uPan * 0.25 + uSpin;
      const float N = 12.0;
      for (int k = 0; k < 12; k++) {
        float i = float(k);
        float a = rot + (i + 0.5) / N * 2.0 * PI + uOff[k] * 0.35;
        vec2 dir = vec2(cos(a), sin(a));
        vec3 col = beamCol(mix(cA, cB, mod(i, 2.0) * 0.4), i / N, i);
        acc += bundle(p, o + dir * vec2(rx, ry) * 0.9, dir, w, col, chase(i) * litRadial(i));
        // A sheet between each pair of rays, brightest on the kick.
        float sa = a + PI / N;
        acc += sheet(p, o, vec2(cos(sa), sin(sa)), 0.5, beamCol(cB, i / N, i + 50.0), (0.04 + 0.14 * uBass) * litRadial(i));
      }
      acc += source(p, o, edge, 2.0 + uBeat * 2.0);
    } else if (pat == 4) {
      // TWIN: two emitters either side of centre, each throwing a full circle of rays. Their
      // rays cross into a lattice; the two rotate in opposite directions, and on heavy bass
      // each also throws a wide sheet.
      float spacing = 0.32 + uPointer.x * 0.1;
      for (int s = 0; s < 2; s++) {
        float side = s == 0 ? -1.0 : 1.0;
        vec2 o = vec2(side * spacing, uPointer.y * 0.25);
        vec3 base = s == 0 ? cA : cB;
        float rot = side * (uTime * 0.06 + uBeatCount * 0.04 + uSpin);
        for (int k = 0; k < 12; k++) {
          float i = float(k);
          float a = rot + i / 12.0 * 2.0 * PI + uOff[s * 12 + k] * 0.3 * side;
          vec3 col = beamCol(base, (i / 12.0 + float(s)) * 0.5, i + float(s) * 12.0);
          vec2 dir = vec2(cos(a), sin(a));
          vec2 n = vec2(-dir.y, dir.x) * w * 3.5;   // pairs of lines
          float g = chase(i + float(s)) * litRadial(i) * 0.8;
          acc += beam(p, o - n, dir, w * 0.8, col, g) + beam(p, o + n, dir, w * 0.8, col, g);
        }
        float sa = PI * 0.5 + side * (0.6 + uPan * 0.3);
        acc += sheet(p, o, vec2(cos(sa), sin(sa)), 0.35, beamCol(base, 0.5, 60.0 + float(s)), smoothstep(0.45, 0.9, uBass) * 0.35);
        acc += source(p, o, beamCol(base, float(s) * 0.5, float(s)), 1.2 + uBeat);
      }
    } else if (pat == 6) {
      // BLADES: six solid sheets of light with white-hot apexes near the centre: an X from two
      // points just above and below it, and a blade pointing in from each side. A new look
      // arrives in steps (mirrors bladeEntry() in core/choreo.ts: the lower pair on the beat,
      // the side pair on the half beat, the upper pair on the next beat) and the X folds flat
      // as the look ends (uExit) or as tension builds (uSpread). The other variation shows the
      // sheets as their separate scan lines.
      vec2 c = vec2(uPointer.x * 0.3, uPointer.y * 0.2);
      float sideX = 0.35 * min(aspect, 1.78) / 1.78;
      float fold = mix(0.05, 1.0, uSpread) * (1.0 - 0.95 * uExit);
      float elev = 0.72 * fold;                                // the diagonals' angle above horizontal
      float open = mix(0.6, 1.0, smoothstep(0.2, 0.8, uEnergy)) * mix(0.3, 1.0, fold) * (1.0 + 0.12 * uBeat * uPulse);
      for (int s = 0; s < 2; s++) {
        float sd = s == 0 ? -1.0 : 1.0;
        for (int k = 0; k < 3; k++) {
          float i = float(k);
          // Left fixture: upper, side, lower blade in angle order; the right one is its mirror.
          float tier = s == 0 ? 1.0 - i : i - 1.0;            // 1 upper, 0 side, -1 lower
          float g = lit(i, 3.0) * chase(i) * step((tier + 1.0) * 0.5, uLookBeat);
          if (g < 0.001) continue;
          vec2 o = c + (tier == 0.0 ? vec2(sd * sideX, 0.0) : vec2(0.0, tier * 0.045));
          float a = (s == 0 ? PI - tier * elev : tier * elev) + uOff[s * 3 + k] * 0.3
                  + sin(uTime * (1.3 + 9.0 * uBuild) + i + float(s) * 3.0) * 0.03 * uBuild;
          float h = (tier == 0.0 ? 0.15 : 0.18) * open;
          float f = (float(s) * 3.0 + i) / 5.0;
          vec3 col = beamCol(tier == 0.0 ? mix(cA, cB, 0.35) : cA, f, i + float(s) * 3.0); // side blades lean to the accent
          acc += blade(p, o, vec2(cos(a), sin(a)), h, w, col, beamCol(cB, f, i + float(s) * 3.0 + 30.0), gFan, g);
          acc += source(p, o, col, 0.4 * g);
        }
      }
    } else {
      // CHEVRON: emitters in a row below centre. Each throws a V upward and splays two beams
      // down and outward. Breakdowns light only the middle emitter; builds add the others.
      for (int g = 0; g < 5; g++) {
        float gi = float(g);
        float on = lit(gi, 5.0);
        if (on < 0.5) continue;
        float side = gi < 2.0 ? -1.0 : gi > 2.0 ? 1.0 : 0.0;
        vec2 o = vec2((gi - 2.0) * 0.42 * min(aspect, 1.8) / 1.78 + uPointer.x * 0.2, -0.15 + uPointer.y * 0.2);
        vec3 col = beamCol(mix(cA, cB, abs(gi - 2.0) * 0.5), gi / 4.0, gi);
        float open = (mix(0.18, 0.45, uEnergy) + uOff[g * 4] * 0.25) * mix(0.25, 1.0, uSpread);
        // V upward, centred on vertical, leaning outward with the emitter's side.
        float up = PI * 0.5 - side * 0.12;
        acc += bundle(p, o, vec2(cos(up - open), sin(up - open)), w, col, chase(gi * 2.0));
        acc += bundle(p, o, vec2(cos(up + open), sin(up + open)), w, col, chase(gi * 2.0 + 1.0));
        // Splay down and out, mirrored on each side (the centre emitter splays both ways).
        for (int k = 0; k < 2; k++) {
          float dirSide = side != 0.0 ? side : (k == 0 ? -1.0 : 1.0);
          float a = -PI * 0.5 + dirSide * (0.75 + float(k) * 0.22 * abs(side) + uOff[g * 4 + 2 + k] * 0.2);
          acc += bundle(p, o, vec2(cos(a), sin(a)), w, beamCol(cB, gi / 4.0, gi + 20.0 + float(k)), 0.8);
        }
        acc += source(p, o, col, 1.0 + uBeat);
      }
    }
    return acc;
  }

  void main() {
    float aspect = uRes.x / uRes.y;
    vec2 p = (vUv - 0.5) * vec2(2.0 * aspect, 2.0);
    // Core half-width in output pixels (2.5, wider on the kick and at a drop when Pulse is on), so
    // beams look the same at any resolution and render scale; the scattering in beam() falls off
    // from the core's edge.
    gRestW = 2.0 / uOutH * 2.5;
    float w = gRestW * (1.0 + uBeat * 0.4 * uPulse) * (1.0 + 0.4 * uImpact * uImpactGain * uPulse);
    // Smoke off: even air at about the smoke's average density (and no fbm cost).
    float sm = uSmoke > 0.001 ? mix(0.65, smoke(p, uTime), uSmoke) : 0.65;
    gHaze = sm * (1.0 + 0.6 * uBuild);             // the room fills with smoke before a drop
    gFan = uVariant;
    vec3 acc = look(uPattern, p, aspect, w, uColA, uColB);
    if (uLayer >= 0 && uLayerGain > 0.001) {
      gFan = 1.0 - uVariant;                         // the layer uses the other variation, for contrast
      acc += look(uLayer, p, aspect, w, uColB, uColA) * uLayerGain;
    }

    // Drop impact: a shockwave ring racing out from the centre through the smoke, and one
    // soft bloom of the whole room. One flash per drop, well under the 3 Hz safety limit.
    if (uImpact * uShock > 0.001) {
      float r = length(p - vec2(0.0, -0.1));
      float R = (1.0 - uImpact) * 2.8 + 0.05;
      float ring = exp(-pow((r - R) / (0.02 + 0.07 * (1.0 - uImpact)), 2.0));
      acc += (mix(uColA, vec3(1.0), 0.5) * ring * (0.5 + gHaze) * 1.6 + vec3(1.0) * gHaze * 0.35 * uImpact * uImpact) * uImpact * uImpactGain * uShock;
    }

    // Haze is applied per beam (gHaze in beam()); fine grain adds texture to the smoke.
    float grain = 1.0 - uSmoke * (0.1 - 0.1 * noise(p * 9.0 - uTime * 0.25));
    vec3 c = acc * grain * (0.55 + 0.6 * uLevel + 0.35 * uBeat + 0.35 * uVocal * (1.0 - uEnergy)) * uBright;

    // Filmic-ish tone map, no clipping. Mapping each channel on its own squeezes the strongest
    // channel hardest and drifts bright colours toward white, so map the brightest channel and
    // scale the others with it (hue and saturation kept). A little of the per-channel curve
    // stays so that only where light piles up (overlaps, the apex) does it burn toward white.
    float peak = max(max(c.r, c.g), c.b);
    vec3 keepHue = c * ((1.0 - exp(-peak * 1.4)) / max(peak, 1e-4));
    c = mix(keepHue, vec3(1.0) - exp(-c * 1.4), 0.08);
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
  private spectrum = 0;
  private scramble = 0;
  private split = 0;
  private hue = 0;
  private lastBeatCount = 0;
  private lastSwitchTime = 0;
  private time = 0;
  // Auto choreography (core/choreo.ts): look changes land on the beat after a short dark gap.
  private cue = 0;
  private nextChange = NaN;
  private energy = 0.5;
  private gateLevel = 1;
  private lastBeatTime = -Infinity;
  /** Second look layered on top in drops (-1 = none), and its fade level. */
  layer = -1;
  private layerGain = 0;
  private motionEngine = new MotionEngine();
  // Musical structure: drops seen (-1 = not yet known), current section, build wind-up.
  private dropsSeen = -1;
  private sectionSeen = NaN;
  private stage: 'intro' | 'build' | 'show' = 'show';
  private spin = 0;
  /** The look on air (pattern and cue number) and the beat it began on. */
  private lookPattern = 0;
  private lookCue = 0;
  private lookStart = 0;
  /** Operator effect toggles, and their on-screen levels cross-fading toward them. */
  private effects: Effects = { ...DEFAULT_SETTINGS.effects };
  private effectLevel: Record<Effect, number> = { glow: 1, haze: 1, smoke: 1, pulse: 1, shockwave: 1 };

  constructor() {
    this.u = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uOutH: { value: 1 },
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
      uOff: { value: this.motionEngine.offsets },
      uPan: { value: 0 },
      uSpectrum: { value: 0 },
      uScramble: { value: 0 },
      uSplit: { value: 0 },
      uHue: { value: 0 },
      uDensity: { value: 1 },
      uLayer: { value: -1 },
      uLayerGain: { value: 0 },
      uVariant: { value: 0 },
      uReach: { value: 99 },
      uSpread: { value: 1 },
      uBuild: { value: 0 },
      uImpact: { value: 0 },
      uImpactGain: { value: 1 },
      uSpin: { value: 0 },
      uVocal: { value: 0 },
      uLookBeat: { value: 99 },
      uExit: { value: 0 },
      uGlow: { value: 1 },
      uHaze: { value: 1 },
      uSmoke: { value: 1 },
      uPulse: { value: 1 },
      uShock: { value: 1 },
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

  /** Which atmosphere layers to draw (operator setting). Each fades in or out over about 150 ms. */
  setEffects(e: Effects): void {
    this.effects = { ...e };
  }

  /** Back to the first pattern and time zero, so a replayed track gets the same show. */
  reset(): void {
    for (const k of EFFECTS) this.effectLevel[k] = this.effects[k] ? 1 : 0;
    this.time = 0;
    this.pattern = 0;
    this.pendingPattern = 0;
    this.fading = false;
    this.fade = 0;
    this.lastSwitchTime = 0;
    this.hue = 0;
    this.lastBeatCount = 0;
    this.cue = 0;
    this.nextChange = NaN;
    this.gateLevel = 1;
    this.lastBeatTime = -Infinity;
    this.layer = -1;
    this.layerGain = 0;
    this.dropsSeen = -1;
    this.sectionSeen = NaN;
    this.stage = 'show';
    this.spin = 0;
    this.lookPattern = 0;
    this.lookCue = 0;
    this.lookStart = 0;
    this.motionEngine.reset();
  }

  /** Beam movement on air (index into MOTIONS). */
  get motion(): number {
    return this.motionEngine.motion;
  }

  /** Render size of the scene, and the output height it is scaled up to (for beam width). */
  resize(width: number, height: number, outHeight = height): void {
    (this.u.uRes.value as THREE.Vector2).set(width, height);
    this.u.uOutH.value = outHeight;
  }

  /**
   * @param pointer normalized 0..1, origin top-left
   * @param patternSetting fixed index or -1 for auto-cycle
   * @param paletteSetting fixed index or -1 for auto-cycle
   * @param motionSetting index into MOTIONS, or -1 for AUTO
   * @param motionAmount movement size, 0 = still
   */
  update(
    dt: number, a: AudioFrame, pointer: { x: number; y: number },
    patternSetting: number, paletteSetting: number, intensity: number,
    motionSetting = -1, motionAmount = 1,
  ): void {
    this.time += dt;
    const aspect = (this.u.uRes.value as THREE.Vector2).x / Math.max(1, (this.u.uRes.value as THREE.Vector2).y);

    // Section energy, smoothed so looks and density do not flap on a single loud bar, but
    // snapped when a new section starts, so a drop is at full strength on its first beat.
    const e = Number.isFinite(a.energy) ? a.energy : 0.5;
    if (a.section !== this.sectionSeen) {
      this.sectionSeen = a.section;
      this.energy = e;
    } else {
      this.energy += (e - this.energy) * (1 - Math.exp(-dt * 1.5));
    }
    // A drop has just landed (one more than last frame; a jump means a seek or source change).
    const dropped = this.dropsSeen >= 0 && a.drops === this.dropsSeen + 1;
    this.dropsSeen = a.drops;
    const intro = a.intro < 1;
    const building = a.build > 0 && Number.isFinite(a.toDrop);
    if (a.beatCount !== this.lastBeatCount) this.lastBeatTime = this.time;
    // Blinks and gaps follow the beat; with no beats coming in (silence, a stalled mic) they stop.
    const beatsLive = this.time - this.lastBeatTime < 2;
    const b = a.beatPos;
    const auto = patternSetting < 0;

    if (auto && dropped) {
      // The drop lands on a burst look, already layered, straight out of the dark gap.
      this.cue++;
      this.pattern = this.pendingPattern = impactLook(a.drops);
      this.nextChange = (Math.floor(b / 4) + 1) * 4;
      this.layer = layerFor(this.pattern, 1);
      this.layerGain = this.layer >= 0 ? 1 : 0;
      this.lastSwitchTime = this.time;
      this.fading = false;
      this.fade = 1;
    } else if (auto && (intro || building)) {
      // Before a drop one fan tells the story (introLook, buildSpread in core/choreo.ts), and
      // the next look change is the drop itself.
      if (this.pattern !== 0) {
        this.cue++;
        this.pattern = this.pendingPattern = 0;
        this.lastSwitchTime = this.time;
      }
      this.fading = false;
      if (Number.isFinite(a.toDrop)) this.nextChange = b + a.toDrop;
      this.fade = Math.min(1, this.fade + dt * 8);
    } else if (auto) {
      // Looks hold 16 beats in breakdowns, 8 in builds and 4 in drops, and change on a
      // multiple of that length so they line up with the phrase. With no beats, every 40 s.
      const len = cueBeats(this.energy);
      if (!Number.isFinite(this.nextChange) || b < this.nextChange - 64) {
        this.nextChange = (Math.floor(b / len) + 1) * len; // first frame, replay or restarted counter
      }
      const byTime = !beatsLive && this.time - this.lastSwitchTime > 40;
      if (b >= this.nextChange || byTime) {
        this.cue++;
        // Cut straight to the next look: the choreography gap has already taken the light down.
        this.pattern = this.pendingPattern = pickPattern(this.cue, this.energy, this.pattern);
        this.fading = false;
        this.nextChange = (Math.floor(b / len) + 1) * len;
        this.lastSwitchTime = this.time;
      }
      this.fade = Math.min(1, this.fade + dt * 8);
    } else {
      // Operator choice: a short fade through black.
      this.nextChange = NaN;
      if (patternSetting !== this.pattern) {
        this.pendingPattern = patternSetting;
        this.fading = true;
      } else if (this.fading) {
        this.pendingPattern = this.pattern; // operator changed their mind mid-fade
      }
      if (this.fading) {
        this.fade = Math.max(0, this.fade - dt * 6);
        if (this.fade === 0) {
          this.pattern = this.pendingPattern;
          this.fading = false;
        }
      } else {
        this.fade = Math.min(1, this.fade + dt * 6);
      }
    }
    // A new look on air: note the beat it began on (looks change on the beat, so the whole
    // beat), which steps like BLADES' entry count from. Pure in beat position, so replays match.
    if (this.pattern !== this.lookPattern || this.cue !== this.lookCue) {
      this.lookPattern = this.pattern;
      this.lookCue = this.cue;
      this.lookStart = Math.floor(b);
    }
    // Over bass stabs the light punches on each stab; elsewhere it blinks on the grid (gate()).
    const change = auto ? this.nextChange : Infinity;
    let g = !beatsLive ? 1 : a.stabPassage > 0 ? stabGate(b, change, a.stab, a.vocal) : gate(b, this.energy, a.bpm, change);
    if (dropGap(a.toDrop)) g = 0; // every drop lands out of half a beat of black, whatever the look
    this.gateLevel += (g - this.gateLevel) * (1 - Math.exp(-dt * 60)); // ~1 frame soften, no flicker

    // Palette: auto-cycle every 8 bars (autoPalette), crossfading colours smoothly.
    this.palette = paletteSetting >= 0 ? paletteSetting : autoPalette(a.beatCount);
    const pal = PALETTES[this.palette];
    const k = 1 - Math.exp(-dt * 2);
    for (let i = 0; i < 3; i++) {
      this.colA[i] += (pal.a[i] - this.colA[i]) * k;
      this.colB[i] += (pal.b[i] - this.colB[i]) * k;
    }
    this.spectrum += (pal.spectrum - this.spectrum) * k;
    this.scramble += (pal.scramble - this.scramble) * k;
    this.split += (pal.split - this.split) * k;
    // Rainbow rotation: drifts faster with energy; in Rave it also jumps on every beat.
    this.hue += dt * 0.04 * (1 + a.energy * 2);
    if (a.beatCount !== this.lastBeatCount) {
      if (a.beatCount > this.lastBeatCount) this.hue += 0.13 * this.scramble;
      this.lastBeatCount = a.beatCount;
    }
    this.hue %= 1;

    // Movement: a slow wave through the opening's splitting beams; in a build the closing fan
    // sweeps side to side every two beats, like a searchlight. Otherwise the AUTO choice,
    // which rolls instead of snapping when the groove is a locked loop (trance).
    const stage = auto && intro && !building ? 'intro' : building ? 'build' : 'show';
    let mSetting = motionSetting, mEnergy = a.energy;
    if (motionSetting < 0 && stage !== 'show') {
      mSetting = MOTIONS.indexOf(stage === 'build' ? 'PAN' : 'SCAN');
      mEnergy = stage === 'build' ? 0.9 : 0.5;
    }
    if (stage !== this.stage) {
      this.stage = stage;
      this.motionEngine.snapEnergy(mEnergy);
    }
    this.motionEngine.update(dt, a.beatPos, a.bpm, mEnergy, mSetting, motionAmount, LAYOUTS[this.pattern] ?? LAYOUTS[0], a.trance);
    // Radial looks wind up faster and faster as a drop approaches.
    this.spin = (this.spin + dt * 4 * a.build * a.build) % (Math.PI * 2);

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
    // In drops the base and accent colours trade places every beat.
    const flip = accentFlip(a.beatCount, this.energy) === 1;
    (u.uColA.value as THREE.Vector3).fromArray(flip ? this.colB : this.colA);
    (u.uColB.value as THREE.Vector3).fromArray(flip ? this.colA : this.colB);
    // Tension lifts the light into a drop; in the opening the beam sings with the vocal.
    let lift = 1 + 0.4 * a.build;
    if (auto && intro) lift *= 0.7 + 0.6 * a.vocal;
    u.uBright.value = intensity * this.fade * this.gateLevel * lift;
    u.uDensity.value = density(this.energy);
    u.uReach.value = 99;
    u.uSpread.value = buildSpread(a.build);
    const opening = auto && intro ? introLook(a.intro, a.build) : null;
    if (opening) {
      u.uReach.value = opening.reach;
      u.uSpread.value = opening.spread;
      u.uDensity.value = opening.density;
    }
    u.uBuild.value = a.build;
    u.uImpact.value = a.impact;
    u.uImpactGain.value = a.dropWeight;
    u.uSpin.value = this.spin;
    u.uVocal.value = a.vocal;
    // With no beats coming in, a look shows whole and holds still.
    u.uLookBeat.value = beatsLive ? b - this.lookStart : 99;
    u.uExit.value = auto && beatsLive ? lookExit(this.nextChange - b) : 0;

    // Superposition: in drops a second look runs on top of the first. It swaps in only while
    // faded out, so a layer never jumps from one look to another on screen. In the opening,
    // faint corner fixtures (CROSSFIRE) join the fan and drop out again in the build.
    const wantLayer = layerFor(this.pattern, this.energy);
    if (opening) {
      this.layer = opening.layerGain > 0 ? 1 : -1;
      this.layerGain = opening.layerGain / 0.7;
    } else if (wantLayer !== this.layer) {
      this.layerGain = Math.max(0, this.layerGain - dt * 4);
      if (this.layerGain === 0) this.layer = wantLayer;
    } else if (this.layer >= 0) {
      this.layerGain = Math.min(1, this.layerGain + dt * 2);
    }
    u.uLayer.value = this.layer;
    // Parallel or fanned bundles: alternates with each new look in auto, every 16 beats otherwise.
    u.uVariant.value = variantFor(patternSetting < 0 ? this.cue : Math.floor(Math.max(0, a.beatPos) / 16));
    u.uLayerGain.value = this.layerGain * 0.7;
    u.uPan.value = this.motionEngine.pan;
    u.uSpectrum.value = this.spectrum;
    u.uScramble.value = this.scramble;
    u.uSplit.value = this.split;
    u.uHue.value = this.hue;

    const fk = 1 - Math.exp(-dt * 20);
    for (const k of EFFECTS) {
      const target = this.effects[k] ? 1 : 0;
      const v = this.effectLevel[k] + (target - this.effectLevel[k]) * fk;
      this.effectLevel[k] = Math.abs(target - v) < 0.002 ? target : v; // land exactly, so "off" is fully off
      u[EFFECT_UNIFORMS[k]].value = this.effectLevel[k];
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
