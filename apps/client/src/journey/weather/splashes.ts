import * as THREE from 'three/webgpu';
import { attribute, cameraWorldMatrix, float, positionGeometry, smoothstep, step, uniform, uv, varying, vec3, vec4 } from 'three/tsl';
import type { Sky } from '../sky.ts';

const COUNT = 520;
/** Seconds that one lasts, and metres around the camera within which they can be seen. */
const LIFE = 0.15;
const REACH = 17;

/** Little crowns of water where raindrops hit the ground. */
export class Splashes {
  readonly mesh: THREE.Mesh;
  private readonly spots = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly clock = uniform(0);
  private next = 0;
  private owed = 0;

  constructor(sky: Sky) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    geometry.setAttribute('spot', this.spots);
    geometry.instanceCount = COUNT;
    (this.spots.array as Float32Array).fill(-1e4);
    const spot = attribute<'vec4'>('spot', 'vec4');
    const age = this.clock.sub(spot.w).div(LIFE);
    const alive = step(age, float(1)).mul(step(0, age));
    const size = age.mul(0.085).add(0.028).mul(alive);
    const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    material.positionNode = spot.xyz.add(right.mul(positionGeometry.x.mul(size))).add(vec3(0, 1, 0).mul(positionGeometry.y.add(0.42).mul(size.mul(0.75))));
    // Drops fly up along a widening cone.
    const [x, y] = [uv().x.sub(0.5).mul(2), uv().y];
    const wall = smoothstep(0.3, 0.05, x.abs().sub(y.mul(0.55).add(0.35)).abs()).mul(smoothstep(1, 0.25, y));
    const middle = smoothstep(0.16, 0, x.abs()).mul(smoothstep(0.75, 0, y));
    material.colorNode = varying(sky.glimmer(vec3(0.9, 0.95, 1) as unknown as THREE.Node<'vec3'>, spot.xyz as unknown as THREE.Node<'vec3'>));
    material.opacityNode = wall.add(middle).min(1).mul(varying(age.oneMinus().clamp(0, 1))).mul(0.62);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  /** `height` finds the ground at a place in the scene. */
  update(rain: number, camera: THREE.Vector3, ahead: THREE.Vector3, height: (x: number, z: number) => number, now: number, dt: number): void {
    this.mesh.visible = rain > 0.02;
    this.clock.value = now;
    if (!this.mesh.visible) return;
    this.owed = Math.min(COUNT / 3, this.owed + dt * rain * (COUNT / LIFE) * 0.95);
    let first = this.next;
    let count = 0;
    for (; this.owed >= 1; this.owed--) {
      // Mostly in front of the camera, where they are seen, and closer together near by.
      const far = 1.5 + REACH * Math.random() ** 0.8;
      const angle = (Math.random() - 0.5) * 2.2;
      const [s, c] = [Math.sin(angle), Math.cos(angle)];
      const flat = Math.hypot(ahead.x, ahead.z) || 1;
      const [fx, fz] = [ahead.x / flat, ahead.z / flat];
      const [x, z] = [camera.x + (fx * c + fz * s) * far, camera.z + (fz * c - fx * s) * far];
      this.spots.setXYZW(this.next, x, height(x, z) + 0.01, z, now - Math.random() * dt);
      this.next = (this.next + 1) % COUNT;
      count++;
    }
    if (count === 0) return;
    this.spots.clearUpdateRanges();
    if (first + count > COUNT) [first, count] = [0, COUNT];
    this.spots.addUpdateRange(first * 4, count * 4);
    this.spots.needsUpdate = true;
  }
}
