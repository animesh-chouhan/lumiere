import { useEffect, useRef } from 'react';
import { musicAt, type SectionKind } from '../../core/structure';
import { ANALYSIS_FPS, type TrackAnalysis } from '../../core/trackAnalysis';

// What the analysis hears in the music file, shown the way the show uses it:
//  - a map of the whole track: sections, energy, vocal lane, drops (sized by weight), stabs, playhead;
//  - the drum pattern of the current bar (kick, snare, hats on 16 steps);
//  - live detectors: energy, vocal, trance, build-up with a countdown to the drop.
// Drawn from its own animation loop, so it never re-renders React.

export const SECTION_COLORS: Record<SectionKind, string> = {
  intro: '#4a5a80',
  build: '#f5b94a',
  drop: '#7cc8ff',
  break: '#2b3140',
  groove: '#3ddc97',
  outro: '#4a5a80',
};

const LABELS: Record<SectionKind, string> = {
  intro: 'Intro', build: 'Build', drop: 'Drop', break: 'Break', groove: 'Groove', outro: 'Outro',
};

interface Props {
  /** The analysed music file, or null while none is loaded. */
  getAnalysis: () => TrackAnalysis | null;
  /** Playback position in seconds, as heard. */
  getPosition: () => number;
}

function fitCanvas(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const g = c.getContext('2d');
  g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return g;
}

const MAP_H = 60;
const BAND = 13; // section band height
const VOCAL = 6; // vocal lane height

/** Draws the static part of the map (everything but the playhead). */
function drawMap(g: CanvasRenderingContext2D, w: number, a: TrackAnalysis): void {
  const s = a.structure;
  const dur = Math.max(1e-6, a.duration);
  const x = (t: number) => (t / dur) * w;
  g.clearRect(0, 0, w, MAP_H);
  g.fillStyle = '#06070a';
  g.fillRect(0, 0, w, MAP_H);

  // Sections, labelled where there is room.
  g.font = '600 8px ui-monospace, Menlo, monospace';
  g.textBaseline = 'middle';
  for (const sec of s.sections) {
    const x0 = x(sec.start), x1 = x(sec.end);
    g.fillStyle = SECTION_COLORS[sec.kind];
    g.globalAlpha = sec.kind === 'drop' ? 0.75 : 0.55;
    g.fillRect(x0, 0, Math.max(1, x1 - x0 - 1), BAND);
    g.globalAlpha = 1;
    const label = LABELS[sec.kind].toUpperCase();
    if (x1 - x0 > g.measureText(label).width + 6) {
      g.fillStyle = sec.kind === 'break' ? '#a4acbb' : '#06070a';
      g.fillText(label, x0 + 3, BAND / 2 + 0.5);
    }
  }

  // Energy as a filled curve, one column per pixel.
  const top = BAND + 3, bottom = MAP_H - VOCAL - 3, hgt = bottom - top;
  g.beginPath();
  g.moveTo(0, bottom);
  for (let px = 0; px <= w; px++) {
    const i = Math.min(a.energy.length - 1, Math.floor(((px / w) * dur) * ANALYSIS_FPS));
    g.lineTo(px, bottom - a.energy[i] * hgt);
  }
  g.lineTo(w, bottom);
  g.closePath();
  g.fillStyle = 'rgba(255,255,255,0.10)';
  g.fill();
  g.beginPath();
  for (let px = 0; px <= w; px++) {
    const i = Math.min(a.energy.length - 1, Math.floor(((px / w) * dur) * ANALYSIS_FPS));
    const y = bottom - a.energy[i] * hgt;
    if (px === 0) g.moveTo(px, y);
    else g.lineTo(px, y);
  }
  g.strokeStyle = 'rgba(255,255,255,0.45)';
  g.lineWidth = 1;
  g.stroke();

  // Vocal lane.
  const vy = MAP_H - VOCAL;
  for (let px = 0; px < w; px++) {
    const i = Math.min(s.vocal.length - 1, Math.floor(((px / w) * dur) * ANALYSIS_FPS));
    const v = s.vocal[i] ?? 0;
    if (v < 0.05) continue;
    g.fillStyle = `rgba(245,185,74,${(v * 0.9).toFixed(3)})`;
    g.fillRect(px, vy, 1, VOCAL);
  }
  for (const t of s.vocalIn) {
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(x(t), vy + VOCAL / 2, 2, 0, Math.PI * 2);
    g.fill();
  }

  // Stabs: short ticks along the bottom of the energy area, where the light punches on them.
  g.fillStyle = 'rgba(255,120,80,0.85)';
  for (const t of s.stabs) g.fillRect(x(t) - 0.5, bottom - 5, 1, 5);

  // Drops: a white marker at the top of the energy area, sized and lit by how hard the drop hits.
  g.fillStyle = '#ffffff';
  s.drops.forEach((t, k) => {
    const dx = x(t);
    const wgt = s.dropWeight[k] ?? 1;
    const r = 1.5 + 2 * wgt;
    g.globalAlpha = 0.4 + 0.6 * wgt;
    g.beginPath();
    g.moveTo(dx - r, top - 1);
    g.lineTo(dx + r, top - 1);
    g.lineTo(dx, top - 1 + 1.5 * r);
    g.closePath();
    g.fill();
    g.fillRect(dx - 0.5, top, 1, hgt);
  });
  g.globalAlpha = 1;
}

export function MusicMap({ getAnalysis, getPosition }: Props) {
  const mapRef = useRef<HTMLCanvasElement>(null);
  const drumRef = useRef<HTMLCanvasElement>(null);
  const sectionRef = useRef<HTMLSpanElement>(null);
  const bars = useRef<Record<string, HTMLDivElement | null>>({});
  const values = useRef<Record<string, HTMLSpanElement | null>>({});
  const emptyRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const getters = useRef({ getAnalysis, getPosition });
  getters.current = { getAnalysis, getPosition };

  useEffect(() => {
    let raf = 0;
    let shownFor: TrackAnalysis | null = null;
    let shownWidth = 0;
    const cache = document.createElement('canvas');

    const setBar = (key: string, v: number, text: string) => {
      const b = bars.current[key];
      if (b) b.style.transform = `scaleX(${Math.min(1, Math.max(0, v)).toFixed(3)})`;
      const t = values.current[key];
      if (t && t.textContent !== text) t.textContent = text;
    };

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const a = getters.current.getAnalysis();
      const has = !!a && a.structure.sections.length > 0;
      if (emptyRef.current) emptyRef.current.hidden = has;
      if (bodyRef.current) bodyRef.current.hidden = !has;
      const map = mapRef.current, drum = drumRef.current;
      if (!a || !has || !map || !drum) return;

      // Static map: redrawn only for a new file or a new width.
      const w = map.clientWidth;
      if (a !== shownFor || w !== shownWidth) {
        const dpr = window.devicePixelRatio || 1;
        cache.width = Math.max(1, Math.round(w * dpr));
        cache.height = Math.round(MAP_H * dpr);
        const cg = cache.getContext('2d');
        if (cg) {
          cg.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawMap(cg, w, a);
        }
        shownFor = a;
        shownWidth = w;
      }
      const g = fitCanvas(map);
      if (!g) return;
      const t = Math.min(Math.max(0, getters.current.getPosition()), a.duration);
      g.clearRect(0, 0, w, MAP_H);
      g.drawImage(cache, 0, 0, w, MAP_H);
      const px = (t / Math.max(1e-6, a.duration)) * w;
      g.fillStyle = 'rgba(6,7,10,0.45)'; // what has played is dimmed
      g.fillRect(0, BAND, px, MAP_H - BAND);
      g.fillStyle = '#ffffff';
      g.fillRect(Math.round(px) - 1, 0, 2, MAP_H);

      const m = musicAt(a.structure, t, ANALYSIS_FPS);
      const s = a.structure;

      // Drum pattern of the current bar.
      const dg = fitCanvas(drum);
      if (dg) {
        const dw = drum.clientWidth, dh = drum.clientHeight;
        dg.clearRect(0, 0, dw, dh);
        const rows: [string, Float32Array, number][] = [['K', s.kick, m.kick], ['S', s.snare, m.snare], ['H', s.hat, m.hat]];
        const labelW = 14, gap = 2;
        const cw = (dw - labelW) / 16, rh = (dh - gap * 2) / 3;
        const barStart = Math.floor(m.beatPos / 4) * 16;
        dg.font = '600 9px ui-monospace, Menlo, monospace';
        dg.textBaseline = 'middle';
        rows.forEach(([name, arr, env], r) => {
          const y = r * (rh + gap);
          dg.fillStyle = env > 0.2 ? '#ffffff' : '#687182';
          dg.fillText(name, 2, y + rh / 2 + 0.5);
          for (let j = 0; j < 16; j++) {
            const v = arr[barStart + j] ?? 0;
            const x = labelW + j * cw;
            dg.fillStyle = j % 4 === 0 ? '#141822' : '#0d1017';
            dg.fillRect(x + 1, y, cw - 2, rh);
            if (v >= 0.3) {
              dg.fillStyle = r === 0 ? '#7cc8ff' : r === 1 ? '#3ddc97' : '#f5b94a';
              dg.globalAlpha = 0.35 + 0.65 * Math.min(1, v);
              dg.fillRect(x + 1, y, cw - 2, rh);
              dg.globalAlpha = 1;
            }
            if (j === m.step) {
              dg.strokeStyle = '#ffffff';
              dg.lineWidth = 1;
              dg.strokeRect(x + 1.5, y + 0.5, cw - 3, rh - 1);
            }
          }
        });
      }

      // Detectors.
      const fi = Math.min(a.energy.length - 1, Math.max(0, Math.floor(t * ANALYSIS_FPS)));
      const vocalIn = s.vocalIn.some((v) => t >= v && t - v < 2.5);
      setBar('energy', a.energy[fi], `${Math.round(a.energy[fi] * 100)}`);
      setBar('vocal', m.vocal, vocalIn ? 'IN' : m.vocal > 0.5 ? 'ON' : '–');
      setBar('trance', m.trance, `${Math.round(m.trance * 100)}`);
      const countdown = Number.isFinite(m.toDrop) && m.kind !== 'drop' && m.toDrop <= 16 ? `DROP IN ${Math.ceil(m.toDrop)}` : m.impact > 0.25 ? 'DROP!' : '–';
      setBar('build', m.impact > 0.25 ? m.impact : m.build, countdown);

      const bar = Math.floor(m.beatPos / 4) + 1, beat = (Math.floor(m.beatPos) % 4) + 1;
      const dropNo = m.kind === 'drop' && m.dropCount > 0 ? ` ${m.dropCount}` : '';
      const label = `${LABELS[m.kind]}${dropNo} · ${String(bar).padStart(3, '0')}.${beat} · ${Math.round(s.grid.bpm * 10) / 10} BPM`;
      const el = sectionRef.current;
      if (el && el.textContent !== label) {
        el.textContent = label;
        el.style.color = SECTION_COLORS[m.kind];
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const meter = (key: string, label: string, title: string) => (
    <div className="detector" title={title}>
      <span className="detector-label">{label}</span>
      <div className="detector-track"><div className={`detector-fill ${key}`} ref={(el) => { bars.current[key] = el; }} /></div>
      <span className="detector-value mono" ref={(el) => { values.current[key] = el; }}>–</span>
    </div>
  );

  return (
    <div className="music">
      <div className="history-head">
        <span>Music</span>
        <span className="mono music-section" ref={sectionRef} />
      </div>
      <div className="music-empty" ref={emptyRef}>Load a music file to map its sections, drops, beats and vocals.</div>
      <div className="music-body" ref={bodyRef} hidden>
        <canvas className="music-map" ref={mapRef} role="img" aria-label="Track structure: sections, energy, vocals and drops" />
        <div className="music-legend" aria-hidden="true">
          {(['intro', 'build', 'drop', 'break', 'groove'] as const).map((k) => (
            <span key={k}><i style={{ background: SECTION_COLORS[k] }} />{LABELS[k]}</span>
          ))}
          <span><i className="vocal" />Vocal</span>
          <span><i className="drop-mark" />Drop</span>
        </div>
        <div className="music-live">
          <canvas className="drum-grid" ref={drumRef} role="img" aria-label="Drum pattern of the current bar: kick, snare, hats" />
          <div className="detectors">
            {meter('energy', 'Energy', 'Section energy: drives how many beams are lit and how fast looks change')}
            {meter('vocal', 'Vocal', 'Estimated vocal presence (harmonic energy in the voice band). IN = lyrics just came in')}
            {meter('trance', 'Trance', 'How exactly the groove repeats bar to bar. Locked loops roll the beams instead of snapping them')}
            {meter('build', 'Build', 'Tension before a drop: the fan closes, smoke thickens, half a beat of black, then the drop')}
          </div>
        </div>
      </div>
    </div>
  );
}
