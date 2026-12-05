import { useRef } from 'react';

interface SplitterProps {
  /** 'vertical' sits between columns and drags left/right; 'horizontal' sits under a panel and drags up/down. */
  orientation: 'vertical' | 'horizontal';
  label: string;
  /** Size of the thing being resized when a drag starts, in px. */
  measure: () => number;
  /** New size in px; the caller clamps and stores it. */
  onResize: (size: number) => void;
  /** Back to the default size. */
  onReset: () => void;
  /** Dragging right/down shrinks instead of grows (for something on the far side of the handle). */
  invert?: boolean;
  className?: string;
}

/** Drag handle for resizing. Arrow keys step 16 px (Shift: 64 px); double-click resets. */
export function Splitter({ orientation, label, measure, onResize, onReset, invert, className }: SplitterProps) {
  const drag = useRef<{ start: number; size: number } | null>(null);
  const vertical = orientation === 'vertical';
  const sign = invert ? -1 : 1;

  return (
    <div
      className={`splitter splitter-${orientation} ${className ?? ''}`}
      role="separator"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={label}
      title={`${label}. Drag to resize, double-click to reset.`}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: vertical ? e.clientX : e.clientY, size: measure() };
        document.body.classList.add(vertical ? 'resizing-x' : 'resizing-y');
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        onResize(d.size + sign * ((vertical ? e.clientX : e.clientY) - d.start));
      }}
      onPointerUp={() => {
        drag.current = null;
        document.body.classList.remove('resizing-x', 'resizing-y');
      }}
      onPointerCancel={() => {
        drag.current = null;
        document.body.classList.remove('resizing-x', 'resizing-y');
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        const keys: Record<string, number> = vertical ? { ArrowLeft: -step, ArrowRight: step } : { ArrowUp: -step, ArrowDown: step };
        if (e.key in keys) onResize(measure() + sign * keys[e.key]);
        else if (e.key === 'Home' || e.key === 'Enter') onReset();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}
