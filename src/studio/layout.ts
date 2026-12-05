// Operator layout preferences: column widths and panel heights, kept on this machine.
// Missing or invalid values fall back to the stylesheet's defaults.

const KEY = 'lumiere.layout.v1';

export interface Layout {
  /** Program (left) column width in px, or null for the default. */
  left: number | null;
  /** System (right) column width in px, or null for the default. */
  right: number | null;
  /** Panel heights in px by panel id; absent = natural height. */
  heights: Record<string, number>;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

export function readLayout(): Layout {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const heights: Record<string, number> = {};
    if (typeof v.heights === 'object' && v.heights !== null) {
      for (const [k, h] of Object.entries(v.heights)) if (num(h)) heights[k] = h as number;
    }
    return { left: num(v.left), right: num(v.right), heights };
  } catch {
    return { left: null, right: null, heights: {} };
  }
}

export function writeLayout(patch: Partial<Layout>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readLayout(), ...patch }));
  } catch {
    /* storage unavailable: the layout still applies for this session */
  }
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
