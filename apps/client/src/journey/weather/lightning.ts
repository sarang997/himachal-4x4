import type { Weather } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cross, normalize, positionGeometry, uniform, uv, smoothstep, vec3 } from 'three/tsl';

/** Bends in one bolt, and side branches with fewer of them. */
const JOINTS = 26;
const BRANCHES = 4;
const TWIGS = 8;
const PIECES = JOINTS + BRANCHES * TWIGS;

/** Lightning that lights up the clouds, and now and then a bolt that comes down on a ridge. */
export class Lightning {
  readonly mesh: THREE.Mesh;
  /** Brightness of the whole sky at this moment. */
  flash = 0;
  /** Hears of every stroke: metres away, and the way it lies from the player. */
  onStroke: ((far: number, x: number, z: number) => void) | null = null;
  private readonly from = new THREE.InstancedBufferAttribute(new Float32Array(PIECES * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly to = new THREE.InstancedBufferAttribute(new Float32Array(PIECES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly glow = uniform(0);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private wait = 6;
  private age = 10;
  private strength = 0;
  private bolt = false;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setAttribute('uv', quad.getAttribute('uv'));
    this.geometry.setAttribute('tail', this.from);
    this.geometry.setAttribute('tip', this.to);
    this.geometry.instanceCount = PIECES;
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide });
    const [a, b] = [attribute<'vec3'>('tail', 'vec3'), attribute<'vec4'>('tip', 'vec4')];
    const along = b.xyz.sub(a);
    const at = a.add(along.mul(positionGeometry.y.add(0.5)));
    const gaze = at.sub(cameraPosition);
    const side = normalize(cross(normalize(along), normalize(gaze)));
    material.positionNode = at.add(side.mul(positionGeometry.x.mul(b.w).mul(gaze.length().mul(0.011))));
    const d = uv().x.sub(0.5).abs().mul(2);
    material.colorNode = vec3(0.72, 0.8, 1).mul(smoothstep(0.3, 0.05, d).mul(5).add(smoothstep(1, 0, d).pow(3).mul(0.8))).mul(this.glow);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  /** `height` finds the ground at a place in the scene. */
  update(weather: Weather, camera: THREE.Vector3, height: (x: number, z: number) => number, dt: number): void {
    this.age += dt;
    if (weather.thunder > 0.08) this.wait -= dt * (0.25 + weather.thunder);
    if (this.wait <= 0) {
      this.wait = 2.5 + Math.random() * 13;
      this.strike(weather, camera, height);
    }
    // It flickers: two or three strokes run down the same path.
    const t = this.age;
    const beat = t < 0.07 ? 1 - t * 4 : t < 0.12 ? 0.15 : t < 0.2 ? 0.8 - (t - 0.12) * 5 : t < 0.27 ? 0.1 : 0.55 * Math.exp(-(t - 0.27) * 7);
    this.flash = t < 1.2 ? Math.max(0, beat) * this.strength : 0;
    this.glow.value = this.bolt && t < 0.42 ? Math.max(0.05, beat) * 1.6 : 0;
    this.mesh.visible = this.glow.value > 0;
  }

  reveal(): void {
    this.mesh.visible = true;
  }

  private strike(weather: Weather, camera: THREE.Vector3, height: (x: number, z: number) => number): void {
    const far = 450 + Math.random() ** 1.4 * 3600;
    const angle = Math.random() * Math.PI * 2;
    const [x, z] = [camera.x + Math.sin(angle) * far, camera.z + Math.cos(angle) * far];
    this.age = 0;
    this.strength = Math.min(1, 700 / far + 0.25) * (0.6 + 0.4 * Math.random());
    this.bolt = Math.random() < 0.72 && weather.fog < 0.5;
    this.onStroke?.(far, x, z);
    if (!this.bolt) return;
    const ground = height(x, z);
    const top = Math.max(ground, camera.y) + 330 + Math.random() * 160;
    const p = new THREE.Vector3(x + (Math.random() - 0.5) * 220, top, z + (Math.random() - 0.5) * 220);
    const q = new THREE.Vector3();
    const joints: THREE.Vector3[] = [];
    let n = 0;
    const piece = (a: THREE.Vector3, b: THREE.Vector3, wide: number): void => {
      this.from.setXYZ(n, a.x, a.y, a.z);
      this.to.setXYZW(n++, b.x, b.y, b.z, wide);
    };
    for (let i = 1; i <= JOINTS; i++) {
      const f = 1 / (JOINTS + 1 - i);
      const loose = i === JOINTS ? 0 : 1;
      q.set(p.x + (x - p.x) * f + (Math.random() - 0.5) * 34 * loose, p.y + (ground - p.y) * f, p.z + (z - p.z) * f + (Math.random() - 0.5) * 34 * loose);
      piece(p, q, 1);
      joints.push(q.clone());
      p.copy(q);
    }
    for (let b = 0; b < BRANCHES; b++) {
      p.copy(joints[3 + Math.floor(Math.random() * (JOINTS - 12))]!);
      const [dx, dz] = [(Math.random() - 0.5) * 34, (Math.random() - 0.5) * 34];
      for (let i = 0; i < TWIGS; i++) {
        q.set(p.x + dx + (Math.random() - 0.5) * 20, p.y - 7 - Math.random() * 9, p.z + dz + (Math.random() - 0.5) * 20);
        piece(p, q, 0.5 * (1 - i / TWIGS) + 0.12);
        p.copy(q);
      }
    }
    this.from.needsUpdate = this.to.needsUpdate = true;
  }
}
