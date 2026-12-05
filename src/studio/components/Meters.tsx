import { useEffect, useRef, useState } from 'react';
import type { BeatClock } from '../../core/tempo';

/** Four beat lamps and a BAR.BEAT readout, animated from the beat clock outside React. */
export function BeatLamps({ clock }: { clock: BeatClock }) {
  const lampsRef = useRef<HTMLDivElement>(null);
  const readoutRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let raf = 0;
    let shown = '';
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const beats = clock.position(performance.now() / 1000);
      const whole = Math.floor(beats);
      const inBar = ((whole % 4) + 4) % 4;
      const bar = Math.floor(whole / 4) + 1;
      const flash = beats - whole < 0.18;
      const key = `${inBar}:${flash}:${bar}`;
      if (key === shown) return;
      shown = key;
      lampsRef.current?.querySelectorAll('i').forEach((el, i) => {
        el.className = i === inBar ? (flash ? 'on hit' : 'on') : '';
      });
      if (readoutRef.current) readoutRef.current.textContent = `${String(bar).padStart(3, '0')}.${inBar + 1}`;
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [clock]);

  return (
    <div className="beat-lamps" aria-label="Beat position">
      <div className="lamps" ref={lampsRef} aria-hidden="true">
        <i /><i /><i /><i />
      </div>
      <span className="readout mono" ref={readoutRef}>001.1</span>
    </div>
  );
}

const ROWS = 10;
export const HISTORY_COLUMNS = 64;

/** Dot-matrix history of the projector's measured audio level, newest on the right. */
export function LevelHistory({ samples }: { samples: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(0);

  // Redraw when the canvas is resized, not only when a new sample arrives.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const cw = w / HISTORY_COLUMNS;
    const rh = h / ROWS;
    const r = Math.max(1, Math.min(cw, rh) * 0.32);
    const offset = HISTORY_COLUMNS - samples.length;
    for (let c = 0; c < HISTORY_COLUMNS; c++) {
      const v = c >= offset ? samples[c - offset] : 0;
      const lit = Math.round(v * ROWS);
      for (let row = 0; row < ROWS; row++) {
        const on = row < lit;
        g.fillStyle = !on ? '#1a1e27' : row >= ROWS - 2 ? '#ffffff' : '#7cc8ff';
        g.beginPath();
        g.arc(c * cw + cw / 2, h - (row * rh + rh / 2), r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }, [samples, size]);

  return <canvas className="level-history" ref={ref} aria-label="Audio level history" role="img" />;
}
