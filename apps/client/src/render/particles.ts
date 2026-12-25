import { valueNoise } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cameraWorldMatrix, exp, float, mix, positionGeometry, rotateUV, smoothstep, step, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';

const CAPACITY = 448;

export interface Puff {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** Seconds. */
  life: number;
  /** Final radius in metres. */
  size: number;
  /** Downward pull in m/s². Dust floats and spray falls. */
  gravity: number;
  opacity: number;
}

/**
 * Dust, mud and spray. Puffs are written once into a ring buffer when they appear and then
 * animated entirely on the GPU, so a cloud costs the main thread nothing as it hangs in the air.
 */
export class Particles {
  readonly mesh: THREE.Mesh;
  private readonly start = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
  private readonly motion = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
  private readonly extra = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
  private readonly time = uniform(0);
  private next = 0;
  private dirty = false;

  constructor() {
    const quad = new THREE.PlaneGeometry(2, 2);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    geometry.instanceCount = CAPACITY;
    const all = { start: this.start, motion: this.motion, look: this.look, extra: this.extra };
    for (const [name, value] of Object.entries(all)) geometry.setAttribute(name, value.setUsage(THREE.DynamicDrawUsage));

    const start = attribute<'vec4'>('start', 'vec4');
    const motion = attribute<'vec4'>('motion', 'vec4');
    const look = attribute<'vec4'>('look', 'vec4');
    const extra = attribute<'vec3'>('extra', 'vec3');
    const floats = smoothstep(0, 4, extra.x).oneMinus();
    const age = this.time.sub(start.w).max(0);
    const t = age.div(motion.w.max(0.001)).min(1);
    const drag = float(2.4);
    const travelled = exp(age.mul(drag).negate()).oneMinus().div(drag);
    const centre = start.xyz.add(motion.xyz.mul(travelled))
      .add(vec3(0.35, 0.1, -0.2).mul(age).mul(floats))
      .sub(vec3(0, 1, 0).mul(extra.x.mul(0.5)).mul(age).mul(age));
    const size = look.w.mul(mix(0.3, 1, t.sqrt())).mul(step(t, float(0.9999)));
    const corner = cameraWorldMatrix.mul(vec4(positionGeometry.xy.mul(size), 0, 0)).xyz;

    // Floating puffs rise as they grow and fade out near the ground, instead of being sliced by it.
    const place = centre.add(vec3(0, 1, 0).mul(size.mul(0.45)).mul(floats)).add(corner);
    const above = varying(mix(float(1), smoothstep(0, 1, place.y.sub(start.y).add(0.04).div(size.mul(0.8).max(0.05))), floats));

    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.positionNode = place;
    material.colorNode = look.xyz;
    const puff = texture(createPuffTexture(), rotateUV(uv(), extra.z.mul(6.283), vec2(0.5, 0.5))).r;
    material.opacityNode = puff.mul(extra.y).mul(above).mul(smoothstep(0, 0.06, t)).mul(t.oneMinus().pow(1.4));
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  emit(p: Puff, colour: THREE.Color, now: number): void {
    const i = this.next++ % CAPACITY;
    this.start.setXYZW(i, p.x, p.y, p.z, now);
    this.motion.setXYZW(i, p.vx, p.vy, p.vz, p.life);
    this.look.setXYZW(i, colour.r, colour.g, colour.b, p.size);
    this.extra.setXYZ(i, p.gravity, p.opacity, Math.random());
    this.dirty = true;
  }

  /** Moves every puff along with a world that has been given a new middle. */
  shift(dx: number, dz: number): void {
    for (let i = 0; i < CAPACITY; i++) this.start.setXYZ(i, this.start.getX(i) + dx, this.start.getY(i), this.start.getZ(i) + dz);
    this.dirty = true;
  }

  update(now: number): void {
    this.time.value = now;
    if (!this.dirty) return;
    this.dirty = false;
    for (const a of [this.start, this.motion, this.look, this.extra]) a.needsUpdate = true;
  }
}

/** Soft, slightly lumpy disc. */
function createPuffTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2);
      const lumps = valueNoise(x / 9, y / 9, 5) * 0.6 + valueNoise(x / 4, y / 4, 6) * 0.4;
      const v = Math.max(0, 1 - r * r) ** 1.5 * (0.45 + lumps * 0.75);
      data.fill(Math.round(Math.min(1, v) * 255), (y * n + x) * 4, (y * n + x) * 4 + 4);
    }
  }
  const map = new THREE.DataTexture(data, n, n);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
