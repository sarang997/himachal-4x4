import { heightAt, Surface, type GameMap, type SurfaceId } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { abs, attribute, float, fract, instanceIndex, mix, positionGeometry, positionWorld, smoothstep, step, uniform, varying, vec3 } from 'three/tsl';
import { eye } from '../valley/scatter.ts';

const CAPACITY = 4096;
/** Seconds until a print has faded away. */
const LIFE = 75;
const STRIDE = 12;
const HALF_WIDTH = 0.13;

/** How dark a print is on each surface. Hard ground takes none. */
const DEPTH: Partial<Record<SurfaceId, number>> = { [Surface.Gravel]: 0.3, [Surface.Grass]: 0.26, [Surface.Mud]: 0.62, [Surface.Bog]: 0.7 };

/** Tyre prints on soft ground. One fixed pool is reused in order, so the oldest prints make way for new ones. */
export class Tracks {
  readonly mesh: THREE.Mesh;
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(CAPACITY * STRIDE), STRIDE);
  private readonly time = uniform(0);
  private readonly head = uniform(0);
  private readonly map: GameMap;
  private next = 0;
  private firstDirty = -1;

  constructor(map: GameMap) {
    this.map = map;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1], 3));
    geometry.setIndex([0, 2, 1, 1, 2, 3]);
    for (const [name, offset] of [['middle', 0], ['along', 4], ['across', 8]] as const) geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, 4, offset));
    geometry.instanceCount = CAPACITY;
    this.data.setUsage(THREE.DynamicDrawUsage);
    this.data.array.fill(-1e6);

    const middle = attribute<'vec4'>('middle', 'vec4');
    const along = attribute<'vec4'>('along', 'vec4');
    const across = attribute<'vec4'>('across', 'vec4');
    const age = this.time.sub(middle.w);
    const behind = this.head.sub(float(instanceIndex)).div(CAPACITY).fract();
    const strength = varying(along.w.mul(smoothstep(LIFE, LIFE * 0.35, age)).mul(smoothstep(1, 0.85, behind)).mul(step(age, float(LIFE))));
    const p = positionGeometry;
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    material.positionNode = middle.xyz.add(along.xyz.mul(p.z)).add(across.xyz.mul(p.x)).add(vec3(0, 0.012, 0)).mul(step(age, float(LIFE)));
    const side = varying(p.x);
    // Chevrons repeat along the distance rolled, so that neighbouring prints line up.
    const rolled = varying(across.w.add(along.xyz.length().mul(p.z)));
    const lug = smoothstep(0.12, 0.3, abs(fract(rolled.mul(6.5).add(abs(side).mul(0.7))).sub(0.5)));
    const near = smoothstep(26, 9, positionWorld.sub(eye).length());
    const edge = smoothstep(1, 0.72, abs(side));
    material.colorNode = vec3(0.052, 0.038, 0.026);
    material.opacityNode = strength.mul(edge).mul(mix(float(0.72), lug.mul(0.75).add(0.32), near)).mul(smoothstep(85, 55, positionWorld.sub(eye).length()));
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Presses one print between two contact points. `rolled` is the distance at its middle. */
  press(x0: number, z0: number, x1: number, z1: number, surface: SurfaceId, slide: number, rolled: number, now: number): void {
    const depth = DEPTH[surface];
    if (depth === undefined) return;
    const [dx, dz] = [(x1 - x0) / 2, (z1 - z0) / 2];
    const length = Math.hypot(dx, dz);
    const [cx, cz] = [x0 + dx, z0 + dz];
    const [ax, az] = [(-dz / length) * HALF_WIDTH, (dx / length) * HALF_WIDTH];
    const h = (x: number, z: number): number => heightAt(this.map, x, z);
    const y = (h(x0, z0) + h(x1, z1)) / 2;
    const i = this.next++ % CAPACITY;
    if (this.firstDirty < 0) this.firstDirty = i;
    this.data.array.set([
      cx, y, cz, now, dx, (h(x1, z1) - h(x0, z0)) / 2, dz, depth * Math.min(1.35, 0.8 + slide * 0.12), ax, (h(cx + ax, cz + az) - h(cx - ax, cz - az)) / 2, az, rolled,
    ], i * STRIDE);
  }

  update(now: number): void {
    this.time.value = now;
    if (this.firstDirty < 0) return;
    const end = (this.next - 1) % CAPACITY;
    this.head.value = end + 0.5;
    // Only the new prints are sent, unless they wrap around the end of the pool.
    if (end >= this.firstDirty) this.data.addUpdateRange(this.firstDirty * STRIDE, (end - this.firstDirty + 1) * STRIDE);
    this.data.needsUpdate = true;
    this.firstDirty = -1;
  }
}
