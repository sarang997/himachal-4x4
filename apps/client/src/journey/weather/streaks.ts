import * as THREE from 'three/webgpu';
import { attribute, cross, float, int, mix, normalize, positionGeometry, positionWorld, smoothstep, uv, varying, vec3 } from 'three/tsl';
import type { Shining } from '../../render/beams.ts';
import { DETAIL } from '../../valley/detail.ts';
import type { Lamplight, Lantern } from '../lamplight.ts';
import { texture, uniform } from '../../render/shared.ts';

type Vec3 = THREE.Node<'vec3'>;

const COUNT = 128;
/** Metres up to which a lamp is mirrored. */
const REACH = 125;

/** Lamps mirrored by a wet road, drawn out toward whoever is looking. */
export class Streaks {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly tail = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly tip = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly hue = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly wet = uniform(0);
  private readonly offset;
  private count = 0;
  private readonly eye = { x: 0, up: 1, z: 0 };
  private floor: (x: number, z: number) => number = () => 0;
  private sealed: (x: number, z: number) => boolean = () => true;

  constructor(detail: THREE.DataArrayTexture, offset: THREE.UniformNode<'vec2', THREE.Vector2>) {
    this.offset = offset;
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setAttribute('uv', quad.getAttribute('uv'));
    this.geometry.setAttribute('tail', this.tail);
    this.geometry.setAttribute('tip', this.tip);
    this.geometry.setAttribute('hue', this.hue);
    const [a, b] = [attribute<'vec4'>('tail', 'vec4'), attribute<'vec4'>('tip', 'vec4')];
    const along = b.xyz.sub(a.xyz);
    const side = normalize(cross(vec3(0, 1, 0), normalize(along))) as unknown as Vec3;
    const v = positionGeometry.y.add(0.5);
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide });
    material.polygonOffset = true;
    material.polygonOffsetFactor = -3;
    material.polygonOffsetUnits = -12;
    material.positionNode = a.xyz.add(along.mul(v)).add(side.mul(positionGeometry.x.mul(a.w).mul(v.mul(0.5).add(0.75))));
    const across = uv().x.sub(0.5).abs().mul(2);
    const long = smoothstep(0, 0.4, uv().y).mul(smoothstep(1, 0.4, uv().y));
    // Puddles mirror a lamp sharply, and the damp road between them only glistens.
    const at = positionWorld.xz.add(this.offset);
    const hollow = texture(detail, at.div(16)).depth(int(DETAIL.Mud)).w;
    const grain = texture(detail, at.div(2.4)).depth(int(DETAIL.Tarmac)).w;
    const still = smoothstep(0.62, 0.4, hollow.add(grain.mul(0.16)).sub(this.wet.mul(0.16)));
    const shape = smoothstep(1, 0, across).pow(1.6).mul(long);
    material.colorNode = varying(attribute<'vec3'>('hue', 'vec3')).mul(shape).mul(mix(grain.mul(0.5).add(0.12), float(1), still)).mul(varying(b.w)).mul(this.wet);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  /** `floor` finds the ground at a place in the scene, and `sealed` whether that is a paved road. */
  update(camera: THREE.Vector3, wet: number, dark: number, shining: Shining | null, lamps: Lamplight, origin: { readonly x: number; readonly z: number }, floor: (x: number, z: number) => number, sealed: (x: number, z: number) => boolean): void {
    const shown = wet * Math.max(dark, 0.25);
    this.mesh.visible = shown > 0.05;
    if (!this.mesh.visible) return;
    this.wet.value = wet;
    this.floor = floor;
    this.sealed = sealed;
    this.count = 0;
    this.eye.x = camera.x;
    this.eye.z = camera.z;
    this.eye.up = Math.max(0.6, camera.y - floor(camera.x, camera.z));
    if (shining) {
      const { places, tones, lamps: n } = shining;
      for (let k = 0; k < n; k++) this.add(places[k * 4]!, places[k * 4 + 1]!, places[k * 4 + 2]!, tones[k * 4]!, tones[k * 4 + 1]!, tones[k * 4 + 2]!, tones[k * 4 + 3]! * 0.5, 0.34);
    }
    if (dark > 0.05) {
      this.dark = dark;
      lamps.lanterns(camera, origin, this.hang);
    }
    this.geometry.instanceCount = this.count;
    for (const a of [this.tail, this.tip, this.hue]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  reveal(): void {
    this.geometry.instanceCount = 1;
    this.mesh.visible = true;
  }

  private dark = 0;
  private readonly hang = (lamp: Lantern): void => this.add(lamp.x, lamp.head, lamp.z, 1, 0.74, 0.42, this.dark * lamp.strength * 0.42, lamp.head - lamp.foot < 3 ? 1.6 : 0.5);

  private add(x: number, y: number, z: number, r: number, g: number, b: number, bright: number, wide: number): void {
    if (this.count === COUNT || bright < 0.02) return;
    const { eye } = this;
    const [dx, dz] = [eye.x - x, eye.z - z];
    const far = Math.hypot(dx, dz);
    if (far > REACH || far < 1.5) return;
    const up = y - this.floor(x, z);
    if (up < 0.15) return;
    // Share of the way to the eye at which a mirror would show the lamp. A rough road spreads that out.
    const middle = up / (up + eye.up);
    const [from, to] = [middle * 0.45, middle + (1 - middle) * 0.45];
    if (!this.sealed(x + dx * middle, z + dz * middle)) return;
    const [ax, az, bx, bz] = [x + dx * from, z + dz * from, x + dx * to, z + dz * to];
    const n = this.count++;
    this.tail.setXYZW(n, ax, this.floor(ax, az) + 0.04, az, wide + far * 0.006);
    this.tip.setXYZW(n, bx, this.floor(bx, bz) + 0.04, bz, bright * Math.min(1, 0.35 + far / 60) * Math.min(1, (REACH - far) / 30));
    this.hue.setXYZ(n, r, g, b);
  }
}
