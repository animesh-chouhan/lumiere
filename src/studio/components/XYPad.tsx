import { useState } from 'react';

interface XYPadProps {
  value: { x: number; y: number };
  onChange: (p: { x: number; y: number }) => void;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Two-axis steering pad, normalized 0..1 with the origin top-left. Arrow keys nudge; double-click centres. */
export function XYPad({ value, onChange }: XYPadProps) {
  const [dragging, setDragging] = useState(false);

  const fromEvent = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onChange({ x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const s = e.shiftKey ? 0.1 : 0.02;
    const d: Record<string, [number, number]> = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] };
    if (!(e.key in d)) return;
    e.preventDefault();
    e.stopPropagation();
    onChange({ x: clamp01(value.x + d[e.key][0]), y: clamp01(value.y + d[e.key][1]) });
  };

  return (
    <div className="xy">
      <div
        className={`xy-pad ${dragging ? 'dragging' : ''}`}
        role="application"
        aria-label="Beam steering pad. Arrow keys move, Shift for larger steps."
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          fromEvent(e);
        }}
        onPointerMove={(e) => dragging && fromEvent(e)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onDoubleClick={() => onChange({ x: 0.5, y: 0.5 })}
        onKeyDown={onKeyDown}
      >
        <span className="xy-h" style={{ top: `${value.y * 100}%` }} />
        <span className="xy-v" style={{ left: `${value.x * 100}%` }} />
        <span className="xy-dot" style={{ left: `${value.x * 100}%`, top: `${value.y * 100}%` }} />
      </div>
      <div className="xy-readout mono">
        <span>X {(value.x * 2 - 1).toFixed(2)}</span>
        <span>Y {(1 - value.y * 2).toFixed(2)}</span>
      </div>
    </div>
  );
}
