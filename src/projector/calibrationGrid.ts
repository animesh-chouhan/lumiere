import * as THREE from 'three';

// Full-frame test pattern for projector alignment: pixel-exact grid, frame border,
// centre cross and corner markers. Rendered only in CALIBRATION mode.
const fragmentShader = /* glsl */ `
  precision highp float;
  uniform vec2 uResolution;
  varying vec2 vUv;

  float line(float coord, float spacing, float width) {
    float d = mod(coord, spacing);
    return step(d, width) + step(spacing - width, d);
  }

  void main() {
    vec2 px = vUv * uResolution;
    float spacing = floor(min(uResolution.x, uResolution.y) / 8.0);
    float minor = max(line(px.x, spacing * 0.5, 0.5), line(px.y, spacing * 0.5, 0.5)) * 0.18;
    float major = max(line(px.x, spacing, 1.0), line(px.y, spacing, 1.0)) * 0.55;
    vec2 c = abs(px - uResolution * 0.5);
    float cross = (step(c.x, 1.5) * step(c.y, spacing)) + (step(c.y, 1.5) * step(c.x, spacing));
    vec2 e = min(px, uResolution - px);
    float border = step(min(e.x, e.y), 3.0);
    float corner = step(max(e.x, e.y), spacing * 0.5) * step(min(e.x, e.y), 8.0);
    float v = clamp(max(max(minor, major), max(cross, max(border, corner))), 0.0, 1.0);
    gl_FragColor = vec4(vec3(v), 1.0);
  }
`;

export class CalibrationGrid {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private material: THREE.ShaderMaterial;
  private geometry = new THREE.PlaneGeometry(2, 2);

  constructor() {
    this.material = new THREE.ShaderMaterial({
      uniforms: { uResolution: { value: new THREE.Vector2(1, 1) } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(this.geometry, this.material));
  }

  resize(width: number, height: number): void {
    (this.material.uniforms.uResolution.value as THREE.Vector2).set(width, height);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
