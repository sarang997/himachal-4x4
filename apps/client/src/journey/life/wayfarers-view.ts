import { smoothstep } from '@switchback/world';
import type { CreatureName, Walker, Wayfarers } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from '../../render/detailed-truck.ts';
import type { Surroundings } from '../flora/foliage.ts';
import { createCreatureMaterial, STRIDE, type CreatureAsset } from './creatures.ts';

/** Metres from the camera to where the simple models take over, where shadows end, and where nobody can be made out any more. */
const LOW_DETAIL = 24;
const SHADOWS = 48;
const SEEN = 330;
/** Further than this in one tick means that somebody was put there. */
const LEAP = 2.5;

/** Height of the hip, reach of a step as a slope, and walking speed: what decides how fast the legs go. */
const STEPS: Readonly<Record<CreatureName, { hip: number; swing: number; walk: number }>> = {
  sheep: { hip: 0.4, swing: 0.42, walk: 0.85 }, goat: { hip: 0.48, swing: 0.42, walk: 0.9 }, cow_walk: { hip: 0.84, swing: 0.36, walk: 0.8 }, yak: { hip: 0.72, swing: 0.36, walk: 0.75 },
  mule: { hip: 0.86, swing: 0.38, walk: 1.1 }, dog: { hip: 0.42, swing: 0.5, walk: 1.2 }, monkey: { hip: 0.38, swing: 0.55, walk: 1 }, monkey_sit: { hip: 0.38, swing: 0.55, walk: 1 },
  man: { hip: 0.86, swing: 0.46, walk: 1.3 }, woman: { hip: 0.8, swing: 0.46, walk: 1.15 }, woman_load: { hip: 0.8, swing: 0.46, walk: 0.95 }, shepherd: { hip: 0.84, swing: 0.46, walk: 1 }, child: { hip: 0.58, swing: 0.5, walk: 1.1 },
};

const colours = (...list: number[]): THREE.Color[] => list.map((c) => new THREE.Color(c));
/** Coats and clothes, the common ones more than once. */
const COATS: Readonly<Record<CreatureName, readonly THREE.Color[]>> = {
  sheep: colours(0xe4dac4, 0xdcd1b9, 0xe9e0cd, 0xd6cab0, 0xcfc2a6, 0x6d5139, 0x4b382a, 0xe0d5bf),
  goat: colours(0x241d19, 0x2e2520, 0x8a6240, 0xcdbfa6, 0x3a2f29, 0x6e4c33, 0xd8ccb6, 0x1f1a17),
  cow_walk: colours(0xdcd3c3, 0xcfc4b0, 0x8f5e3a, 0x6f452b, 0x2a211d, 0xb99b78, 0xe2dacb, 0x9b6a42),
  yak: colours(0x1d1714, 0x261c17, 0x15110f, 0x33241b, 0x1a1513), mule: colours(0x4a3527, 0x5c4330, 0x35281f, 0x7a6552, 0x2b221c),
  dog: colours(0xa9814f, 0x8d6a42, 0x2c241f, 0xb99a6c, 0x6e4f35, 0xcfc0a4), monkey: colours(0x9b8566, 0x8b775b, 0xa89474), monkey_sit: colours(0x9b8566, 0x8b775b, 0xa89474),
  man: colours(0x4e5a68, 0x6d5a45, 0x39463f, 0x8c8a80, 0x5e3b33, 0xb8b2a0), woman: colours(0x9c2f4e, 0x1f6d73, 0xb8662a, 0x5b3a78, 0x2f7a4c, 0xb03a2e), woman_load: colours(0x86314a, 0x2b6470, 0xa4602f, 0x4d6b38, 0x7b3f73),
  shepherd: colours(0xffffff), child: colours(0x9a2f2b, 0x27406e, 0x2e6b4f, 0x7a4a8c, 0xc06a28),
};

/** Everyone of one kind at one level of detail. */
class Crowd {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private count = 0;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, capacity: number, shadow: boolean) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, value] of Object.entries(shape.attributes)) geometry.setAttribute(name, value);
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    ['spot', 'beat', 'coat', 'form'].forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.receiveShadow = true;
    if (shadow) {
      this.mesh.castShadow = true;
      this.mesh.layers.set(SHADOW_LAYER);
    }
    this.show(0);
  }

  clear(): void {
    this.count = 0;
  }

  add(numbers: Float32Array): void {
    if ((this.count + 1) * STRIDE > this.data.length) return;
    this.data.set(numbers, this.count++ * STRIDE);
  }

  finish(): void {
    if (this.count > 0) this.buffer.needsUpdate = true;
    this.show(this.count);
  }

  show(count: number): void {
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
  }
}

/** What is remembered of each one between two frames. */
interface Gait { step: number; stride: number; hurry: number; jumps: number; yaw: number }

/** Draws animals and people on foot. */
export class WayfarersView {
  readonly group = new THREE.Group();
  private readonly crowds = new Map<CreatureName, readonly [Crowd, Crowd, Crowd]>();
  private readonly gaits: Gait[] = [];
  private readonly numbers = new Float32Array(STRIDE);
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 1.6);

  constructor(asset: CreatureAsset, around: Surroundings) {
    const material = createCreatureMaterial(around);
    for (const [name, { high, low }] of Object.entries(asset) as [CreatureName, CreatureAsset[CreatureName]][]) {
      const many = name === 'sheep' || name === 'goat' ? 48 : 20;
      const crowds = [new Crowd(high, material, many, false), new Crowd(low, material, many, false), new Crowd(low, material, many, true)] as const;
      this.crowds.set(name, crowds);
      this.group.add(...crowds.map((c) => c.mesh));
    }
  }

  /** `alpha` is how far the picture is between the last two ticks. */
  update(wayfarers: Wayfarers, camera: THREE.Vector3, frustum: THREE.Frustum, alpha: number, dt: number): void {
    for (const crowds of this.crowds.values()) for (const c of crowds) c.clear();
    wayfarers.walkers.forEach((w, i) => {
      if (w.here) this.draw(w, (this.gaits[i] ??= { step: 0, stride: 0, hurry: 0, jumps: -1, yaw: 0 }), camera, frustum, alpha, dt);
    });
    for (const crowds of this.crowds.values()) for (const c of crowds) c.finish();
  }

  /** Shows one of each, so that all of it is compiled before the drive starts. */
  reveal(): void {
    for (const crowds of this.crowds.values()) for (const c of crowds) c.show(1);
  }

  private draw(w: Walker, g: Gait, camera: THREE.Vector3, frustum: THREE.Frustum, alpha: number, dt: number): void {
    const far = Math.abs(w.at.x - w.was.x) + Math.abs(w.at.z - w.was.z) > LEAP;
    const mix = (a: number, b: number): number => (far ? b : a + (b - a) * alpha);
    const [x, y, z] = [mix(w.was.x, w.at.x), mix(w.was.y, w.at.y), mix(w.was.z, w.at.z)];
    const kind: CreatureName = w.kind === 'monkey_sit' && w.pace > 0.25 ? 'monkey' : w.kind;
    const { hip, swing, walk } = STEPS[kind];
    if (g.jumps !== w.jumps) Object.assign(g, { step: w.look * 40, stride: 0, hurry: 0, jumps: w.jumps, yaw: w.yaw });
    // The feet stay where they were put down: a full step carries it four times the reach of a leg.
    const moving = w.pace > 0.06 ? Math.min(1, 0.4 + (0.6 * w.pace) / walk) : 0;
    g.stride += (moving - g.stride) * (1 - Math.exp(-7 * dt));
    g.hurry += (smoothstep(walk * 1.5, walk * 3, w.pace) - g.hurry) * (1 - Math.exp(-6 * dt));
    const reach = g.stride * (1 + g.hurry * 0.55);
    if (reach > 0.05) g.step = (g.step + (Math.min(w.pace, 7) * dt * Math.PI * 2) / Math.max(0.12, 4 * hip * w.size * swing * reach)) % (Math.PI * 2);
    g.yaw += Math.atan2(Math.sin(w.yaw - g.yaw), Math.cos(w.yaw - g.yaw)) * (1 - Math.exp(-14 * dt));
    const distance = Math.hypot(x - camera.x, y - camera.y, z - camera.z);
    if (distance > SEEN) return;
    this.sphere.center.set(x, y + 0.8, z);
    const n = this.numbers;
    n[0] = x;
    n[1] = y;
    n[2] = z;
    n[3] = g.yaw;
    n[4] = g.step;
    n[5] = reach;
    n[6] = w.graze * w.graze * (3 - 2 * w.graze);
    n[7] = g.hurry;
    const list = COATS[w.kind];
    const nth = Math.floor(w.look * 997) % list.length;
    const c = list[nth]!;
    n[8] = c.r;
    n[9] = c.g;
    n[10] = c.b;
    n[11] = 1;
    n[12] = w.size;
    n[13] = w.slope;
    n[14] = w.look;
    // Half of the darker goats and cows have white patches.
    n[15] = (w.kind === 'goat' || w.kind === 'cow_walk' || w.kind === 'dog') && c.r < 0.4 && (w.look * 61) % 1 < 0.5 ? 1 : 0;
    const [high, low, shadow] = this.crowds.get(kind)!;
    if (frustum.intersectsSphere(this.sphere)) (distance < LOW_DETAIL * (w.size > 0.8 ? 1 : 0.8) ? high : low).add(n);
    if (distance < SHADOWS) shadow.add(n);
  }
}
