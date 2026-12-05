import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Mode } from '../../core/protocol';
import type { Effects } from '../../core/settings';
import type { BeatClock } from '../../core/tempo';
import { NO_STRUCTURE, type AudioFrame } from '../../projector/audio';
import { CalibrationGrid } from '../../projector/calibrationGrid';
import { Photon } from '../../projector/photon';

// Program monitor. Runs the same PHOTON shader as the output, fed by the
// studio's beat clock and the projector's reported level, pattern and palette. It is an
// approximation of the output before corner-pin mapping, not a capture of it.

export interface PreviewState {
  blackout: boolean;
  mode: Mode;
  /** Pattern/palette to draw: the projector's on-air values when connected, else the operator's settings (-1 = auto). */
  pattern: number;
  palette: number;
  /** Beam movement: the projector's on-air choice when connected, else the operator's setting (-1 = auto). */
  motion: number;
  motionAmount: number;
  intensity: number;
  /** Atmosphere layers switched on (operator setting, same as the output). */
  effects: Effects;
  level: number;
  /** Live audio features to draw from (console audio), or null to follow the output's beat clock and level. */
  frame: AudioFrame | null;
  pointer: { x: number; y: number };
}

// Device pixels. The preview renders at the screen's pixel density (sharp on Retina), capped
// at this width so an expanded monitor on a large display does not double the GPU load.
const MAX_WIDTH = 2560;

interface PreviewProps {
  stateRef: React.RefObject<PreviewState>;
  clock: BeatClock;
  aspect: number;
  /** Overlay labels drawn above the picture. */
  children?: React.ReactNode;
}

export function Preview({ stateRef, clock, aspect, children }: PreviewProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const failedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = boxRef.current!;
    // A fresh canvas per mount: a canvas whose context was released cannot be reused.
    const canvas = document.createElement('canvas');
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'low-power' });
      box.prepend(canvas);
    } catch {
      failedRef.current?.removeAttribute('hidden');
      return;
    }
    renderer.setClearColor(0x000000, 1);
    renderer.setPixelRatio(1);
    const photon = new Photon();
    const grid = new CalibrationGrid();

    const resize = () => {
      const cssW = Math.max(1, box.clientWidth);
      const cssH = Math.max(1, box.clientHeight);
      const scale = Math.min(window.devicePixelRatio || 1, MAX_WIDTH / cssW);
      const w = Math.max(1, Math.round(cssW * scale));
      const h = Math.max(1, Math.round(cssH * scale));
      renderer.setSize(w, h, false);
      photon.resize(w, h);
      grid.resize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    resize();

    // Musical-structure fields stay neutral: the monitor follows the output's beat, not its arrangement.
    const frame: AudioFrame = {
      level: 0, bass: 0, mid: 0.5, high: 0.5, beat: 0, beatCount: 0, beatPos: 0, bpm: 120, energy: 0.5,
      ...NO_STRUCTURE,
    };
    let last = performance.now();
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const s = stateRef.current;
      if (!s) return;
      if (!s.frame) {
        const beats = clock.position(now / 1000);
        const phase = beats - Math.floor(beats);
        frame.beat = Math.exp(-phase * 6);
        frame.bass = frame.beat;
        frame.beatCount = Math.floor(beats);
        frame.beatPos = beats;
        frame.bpm = clock.tempo;
        frame.level = s.level;
        frame.energy = Math.min(1, frame.level * 1.25);
      }
      try {
        photon.setEffects(s.effects);
        photon.update(dt, s.frame ?? frame, s.pointer, s.pattern, s.palette, s.intensity, s.motion, s.motionAmount);
        if (s.blackout) renderer.clear();
        else if (s.mode === 'CALIBRATION') renderer.render(grid.scene, grid.camera);
        else renderer.render(photon.scene, photon.camera);
      } catch {
        /* preview is best-effort; the output window is unaffected */
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      photon.dispose();
      grid.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [stateRef, clock]);

  return (
    <div className="preview" ref={boxRef} style={{ aspectRatio: String(aspect), ['--aspect' as string]: String(aspect) }}>
      <div className="preview-failed" ref={failedRef} hidden>
        Preview unavailable: WebGL could not start in this window. The output window is not affected.
      </div>
      {children}
    </div>
  );
}
