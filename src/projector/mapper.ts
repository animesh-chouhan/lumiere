import * as THREE from 'three';
import { IDENTITY_QUAD, invert3, isConvex, parseQuad, squareToQuad, type Quad, type Vec2 } from '../core/homography';

// Corner-pin output mapping. The scene renders into an offscreen target; this pass warps it
// onto the operator's quad. Everything outside the quad is black. Editing happens directly
// on the output window in CALIBRATION mode: drag corners, or Tab + arrow keys to nudge.

const STORAGE_KEY = 'lumiere.mapping.v1';
const HANDLE_PX = 22;

const fragmentShader = /* glsl */ `
  precision highp float;
  uniform sampler2D tSrc;
  uniform mat3 uHinv;
  uniform vec2 uRes;
  uniform vec2 uCorners[4]; // pixels, origin top-left
  uniform int uSel;
  uniform float uHandles;
  varying vec2 vUv;

  void main() {
    vec2 q = vec2(vUv.x, 1.0 - vUv.y);
    vec3 h = uHinv * vec3(q, 1.0);
    vec2 s = h.xy / h.z;
    float edge = min(min(s.x, 1.0 - s.x), min(s.y, 1.0 - s.y));
    float aa = max(fwidth(edge), 1e-5);
    float inside = h.z > 0.0 ? smoothstep(0.0, aa, edge) : 0.0;
    vec3 c = texture2D(tSrc, vec2(s.x, 1.0 - s.y)).rgb * inside;

    if (uHandles > 0.5) {
      vec2 px = vec2(q.x, q.y) * uRes;
      for (int i = 0; i < 4; i++) {
        float d = length(px - uCorners[i]);
        float ring = smoothstep(2.5, 1.0, abs(d - ${HANDLE_PX.toFixed(1)}));
        float dot_ = smoothstep(4.0, 2.5, d);
        vec3 col = i == uSel ? vec3(1.0, 0.55, 0.15) : vec3(0.2, 0.85, 1.0);
        float fill = i == uSel ? smoothstep(${HANDLE_PX.toFixed(1)}, ${(HANDLE_PX - 2).toFixed(1)}, d) * 0.25 : 0.0;
        c = mix(c, col, clamp(ring + dot_ + fill, 0.0, 1.0));
      }
    }
    gl_FragColor = vec4(c, 1.0);
  }
`;

export class Mapper {
  readonly target: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private geometry = new THREE.PlaneGeometry(2, 2);
  private material: THREE.ShaderMaterial;
  private quad: Quad = load();
  private selected = 0;
  private dragging = false;
  private size = new THREE.Vector2(1, 1);
  editing = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tSrc: { value: this.target.texture },
        uHinv: { value: new THREE.Matrix3() },
        uRes: { value: this.size },
        uCorners: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) },
        uSel: { value: 0 },
        uHandles: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(this.geometry, this.material));
    this.applyQuad();
    this.bindInput();
  }

  get mapped(): boolean {
    return this.quad.some((p, i) => Math.abs(p[0] - IDENTITY_QUAD[i][0]) > 1e-4 || Math.abs(p[1] - IDENTITY_QUAD[i][1]) > 1e-4);
  }

  /** Output (screen) size in pixels. The source target is sized separately: see setSourceSize. */
  resize(width: number, height: number): void {
    this.size.set(width, height);
    this.applyQuad();
  }

  /** Size of the offscreen target the scene renders into; may be smaller than the output. */
  setSourceSize(width: number, height: number): void {
    this.target.setSize(width, height); // three.js skips reallocation when the size is unchanged
  }

  reset(): void {
    this.quad = IDENTITY_QUAD.map((p) => [...p] as Vec2) as Quad;
    this.applyQuad();
    save(this.quad);
  }

  /** Draws the target (already rendered by the caller) warped onto the screen. */
  render(renderer: THREE.WebGLRenderer): void {
    this.material.uniforms.uHandles.value = this.editing ? 1 : 0;
    this.material.uniforms.uSel.value = this.selected;
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }

  private applyQuad(): void {
    const inv = invert3(squareToQuad(this.quad));
    if (!inv) return;
    (this.material.uniforms.uHinv.value as THREE.Matrix3).set(...inv);
    const corners = this.material.uniforms.uCorners.value as THREE.Vector2[];
    this.quad.forEach((p, i) => corners[i].set(p[0] * this.size.x, p[1] * this.size.y));
  }

  /** Moves a corner if the result is still a valid convex quad. */
  private moveCorner(i: number, p: Vec2): void {
    const next = this.quad.map((c, j) => (j === i ? p : c)) as Quad;
    if (!isConvex(next)) return;
    this.quad = next;
    this.applyQuad();
  }

  private bindInput(): void {
    const toNorm = (e: PointerEvent): Vec2 => {
      const r = this.canvas.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.editing) return;
      const [x, y] = toNorm(e);
      const r = this.canvas.getBoundingClientRect();
      let best = -1, bestD = Infinity;
      this.quad.forEach((c, i) => {
        const d = Math.hypot((c[0] - x) * r.width, (c[1] - y) * r.height);
        if (d < bestD) [best, bestD] = [i, d];
      });
      if (bestD < HANDLE_PX * 3) {
        this.selected = best;
        this.dragging = true;
        this.canvas.setPointerCapture(e.pointerId);
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.editing && this.dragging) this.moveCorner(this.selected, toNorm(e));
    });
    const end = () => {
      if (this.dragging) save(this.quad);
      this.dragging = false;
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);

    window.addEventListener('keydown', (e) => {
      if (!this.editing) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        this.selected = (this.selected + (e.shiftKey ? 3 : 1)) % 4;
        return;
      }
      const step = (e.shiftKey ? 10 : 1);
      const d: Record<string, Vec2> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const v = d[e.key];
      if (!v) return;
      e.preventDefault();
      const c = this.quad[this.selected];
      this.moveCorner(this.selected, [c[0] + v[0] / this.size.x * devicePixelRatio, c[1] + v[1] / this.size.y * devicePixelRatio]);
      save(this.quad);
    });
  }

  dispose(): void {
    this.target.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}

function load(): Quad {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const q = raw ? parseQuad(JSON.parse(raw)) : null;
    if (q) return q;
  } catch {
    /* corrupt or unavailable storage: fall back to full frame */
  }
  return IDENTITY_QUAD.map((p) => [...p] as Vec2) as Quad;
}

function save(q: Quad): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(q));
  } catch {
    /* storage unavailable: mapping still works for this session */
  }
}
