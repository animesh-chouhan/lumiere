import { useEffect, useRef } from 'react';

interface KnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  disabled?: boolean;
  title?: string;
}

const SWEEP = 270; // degrees of travel, gap at the bottom
const START = 135; // degrees, clockwise from 3 o'clock
const R = 19;

function polar(deg: number, r = R): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [24 + r * Math.cos(a), 24 + r * Math.sin(a)];
}

function arc(from: number, to: number): string {
  const [x0, y0] = polar(from);
  const [x1, y1] = polar(to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1}`;
}

/**
 * Rotary control. Drag vertically (Shift for fine), scroll, or use arrow keys;
 * double-click returns to the default. Exposed to assistive tech as a slider.
 */
export function Knob({ label, value, min, max, step, defaultValue, format, onChange, disabled, title }: KnobProps) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const span = max - min;
  const t = Math.min(1, Math.max(0, (value - min) / span));
  const angle = START + t * SWEEP;

  const commit = (v: number) => {
    const snapped = Math.round((Math.min(max, Math.max(min, v)) - min) / step) * step + min;
    const clean = Number(snapped.toFixed(6));
    if (clean !== value) onChange(clean);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = { y: e.clientY, v: value };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const px = e.shiftKey ? 600 : 150; // pixels for full travel
    commit(drag.current.v + ((drag.current.y - e.clientY) / px) * span);
  };
  const endDrag = () => {
    drag.current = null;
  };
  // Native non-passive listener so scrolling over a knob turns it instead of scrolling the page.
  const dialRef = useRef<HTMLDivElement>(null);
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  const wheelAcc = useRef(0);
  wheelRef.current = (e: WheelEvent) => {
    if (disabled || e.deltaY === 0) return;
    e.preventDefault();
    // Accumulate so a trackpad's many small deltas move one step per "notch", like a mouse wheel.
    wheelAcc.current += e.deltaMode === 0 ? e.deltaY : e.deltaY * 40;
    const notches = Math.trunc(wheelAcc.current / 40);
    if (notches === 0) return;
    wheelAcc.current -= notches * 40;
    commit(value - notches * step * (e.shiftKey ? 1 : Math.max(1, Math.round(span / step / 50))));
  };
  useEffect(() => {
    const el = dialRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const big = Math.max(step, Math.round(span / 10 / step) * step);
    const d: Record<string, number> = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big };
    if (e.key in d) commit(value + d[e.key]);
    else if (e.key === 'Home') commit(min);
    else if (e.key === 'End') commit(max);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const [px, py] = polar(angle, R - 7);
  const [qx, qy] = polar(angle, R + 1);

  return (
    <div className={`knob ${disabled ? 'disabled' : ''}`} title={title}>
      <div
        ref={dialRef}
        className="knob-dial"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        aria-disabled={disabled}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onDoubleClick={() => !disabled && commit(defaultValue)}
      >
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path className="knob-track" d={arc(START, START + SWEEP)} />
          {t > 0.001 && <path className="knob-value" d={arc(START, angle)} />}
          <circle className="knob-cap" cx="24" cy="24" r={R - 5} />
          <line className="knob-pointer" x1={px} y1={py} x2={qx} y2={qy} />
        </svg>
      </div>
      <div className="knob-readout">{format(value)}</div>
      <div className="knob-label">{label}</div>
    </div>
  );
}
