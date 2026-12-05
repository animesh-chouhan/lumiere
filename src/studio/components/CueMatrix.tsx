import { PALETTES, PATTERNS, paletteColor, type Palette } from '../../core/settings';

// Pattern x palette launch matrix. Cells set both; row heads set the pattern only,
// column heads set the palette only. The bottom row runs the auto pattern cycle with a
// fixed palette. "Selected" is what the operator asked for; "on air" is what the
// projector reports it is drawing (they differ while auto-cycling or mid-transition).

export const rgb = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(Math.min(1, v) * 255)).join(',')})`;

/** CSS background for a palette swatch: its two colours, or a rainbow for spectrum palettes. */
const swatch = (p: Palette, side: 0 | 1) =>
  p.spectrum > 0
    ? `linear-gradient(90deg, ${[0, 1, 2, 3].map((k) => rgb(paletteColor(p, (side + k / 3) / 2))).join(', ')})`
    : rgb(side ? p.b : p.a);

interface Seg { x1: number; y1: number; x2: number; y2: number; t: number }

/** Line segments approximating each pattern, in a 64x36 box. */
function glyph(pattern: number): Seg[] {
  const segs: Seg[] = [];
  const ray = (x: number, y: number, deg: number, len: number, t: number) => {
    const a = (deg * Math.PI) / 180;
    segs.push({ x1: x, y1: y, x2: x + Math.cos(a) * len, y2: y - Math.sin(a) * len, t });
  };
  if (pattern === 0) {
    for (let i = 0; i < 11; i++) ray(32, 35, 25 + (i / 10) * 130, 44, i / 10);
  } else if (pattern === 1) {
    for (let i = 0; i < 6; i++) ray(1, 35, 18 + i * 9, 70, 0);
    for (let i = 0; i < 6; i++) ray(63, 35, 162 - i * 9, 70, 1);
  } else if (pattern === 2) {
    for (let i = 0; i < 16; i++) ray(32, 18, i * 22.5 + 8, i % 2 ? 11 : 16, i % 2);
  } else if (pattern === 3) {
    // PRISM: diamond core with rays
    const d = [[24, 18], [32, 13], [40, 18], [32, 23]];
    for (let i = 0; i < 4; i++) segs.push({ x1: d[i][0], y1: d[i][1], x2: d[(i + 1) % 4][0], y2: d[(i + 1) % 4][1], t: 0 });
    for (let i = 0; i < 8; i++) ray(32, 18, i * 45 + 22.5, 22, 1);
  } else if (pattern === 4) {
    // TWIN: two emitters whose rays cross
    for (let i = 0; i < 8; i++) ray(22, 18, i * 45 + 10, 26, 0);
    for (let i = 0; i < 8; i++) ray(42, 18, i * 45 - 10, 26, 1);
  } else if (pattern === 6) {
    // BLADES: solid wedges (drawn as a few rays each), an X and a blade in from each side
    const wedge = (x: number, y: number, deg: number, half: number, len: number, t: number) => {
      for (let k = 0; k < 4; k++) ray(x, y, deg - half + (k / 3) * half * 2, len, t);
    };
    for (const [deg, y] of [[41, 16.5], [139, 16.5], [221, 19.5], [319, 19.5]]) wedge(32, y, deg, 10, 26, 0);
    wedge(21, 18, 180, 8, 21, 1);
    wedge(43, 18, 0, 8, 21, 1);
  } else {
    // CHEVRON: a row of V shapes
    for (const x of [12, 32, 52]) {
      ray(x, 22, 70, 22, 0);
      ray(x, 22, 110, 22, 0);
      ray(x, 22, x < 32 ? 220 : x > 32 ? 320 : 250, 14, 1);
      if (x === 32) ray(x, 22, 290, 14, 1);
    }
  }
  return segs;
}
const GLYPHS = PATTERNS.map((_, i) => glyph(i));

function Glyph({ pattern, palette }: { pattern: number; palette: number }) {
  const pal = PALETTES[palette];
  return (
    <svg className="glyph" viewBox="0 0 64 36" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {GLYPHS[pattern].map((s, i) => (
        <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={rgb(paletteColor(pal, s.t, i))} />
      ))}
    </svg>
  );
}

/** Auto-pattern cell: the palette's two colours and an AUTO label. */
function AutoGlyph({ palette }: { palette: number }) {
  const pal = PALETTES[palette];
  return (
    <div className="auto-glyph" aria-hidden="true">
      <span className="bar" style={{ background: swatch(pal, 0) }} />
      <span className="bar" style={{ background: swatch(pal, 1) }} />
      <span className="auto-text">AUTO</span>
    </div>
  );
}

interface CueMatrixProps {
  pattern: number;
  palette: number;
  /** What the projector is drawing, or null when not connected. */
  onAir: { pattern: number; palette: number } | null;
  onSelect: (patch: { pattern?: number; palette?: number }) => void;
}

export function CueMatrix({ pattern, palette, onAir, onSelect }: CueMatrixProps) {
  const rows = [...PATTERNS.map((_, i) => i), -1];
  const isOnAir = (r: number, c: number) => onAir !== null && onAir.pattern === r && onAir.palette === c;

  return (
    <div className="matrix" role="grid" aria-label="Cue matrix: pattern by palette">
      {rows.map((r) => (
        <div className="matrix-row" role="row" key={r}>
          {PALETTES.map((p, c) => {
            const selected = pattern === r && palette === c;
            const live = r >= 0 && isOnAir(r, c);
            const name = `${r >= 0 ? PATTERNS[r] : 'Auto pattern'} · ${p.name}`;
            return (
              <button
                key={c}
                role="gridcell"
                className={`cell ${selected ? 'selected' : ''} ${live ? 'live' : ''} ${r < 0 ? 'auto' : ''}`}
                aria-pressed={selected}
                aria-label={name + (live ? ', on air' : '')}
                title={name}
                onClick={() => onSelect({ pattern: r, palette: c })}
              >
                {r >= 0 ? <Glyph pattern={r} palette={c} /> : <AutoGlyph palette={c} />}
                {live && <span className="live-tag">LIVE</span>}
              </button>
            );
          })}
          <button
            className={`head row-head ${pattern === r ? 'active' : ''}`}
            aria-pressed={pattern === r}
            title={r >= 0 ? `${PATTERNS[r]} with any palette (key ${r + 1})` : 'Auto: looks change with the music, faster in drops (key A)'}
            onClick={() => onSelect({ pattern: r })}
          >
            <span className="head-name">{r >= 0 ? PATTERNS[r] : 'AUTO'}</span>
            <span className="head-key">{r >= 0 ? r + 1 : 'A'}</span>
            {onAir !== null && onAir.pattern === r && <span className="dot" />}
          </button>
        </div>
      ))}
      <div className="matrix-row heads" role="row">
        {PALETTES.map((p, c) => (
          <button
            key={c}
            className={`head col-head ${palette === c ? 'active' : ''}`}
            aria-pressed={palette === c}
            title={`${p.name} palette with any pattern`}
            onClick={() => onSelect({ palette: c })}
          >
            <span className="chip">
              <span style={{ background: swatch(p, 0) }} />
              <span style={{ background: swatch(p, 1) }} />
            </span>
            <span className="head-name">{p.name}</span>
          </button>
        ))}
        <button
          className={`head row-head ${palette === -1 ? 'active' : ''}`}
          aria-pressed={palette === -1}
          title="Auto-cycle palettes every 8 bars (key P steps through)"
          onClick={() => onSelect({ palette: -1 })}
        >
          <span className="head-name">AUTO PAL</span>
          <span className="head-key">P</span>
        </button>
      </div>
    </div>
  );
}
