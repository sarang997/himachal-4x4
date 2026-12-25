import type { VehicleName } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { abs, attribute, cameraViewMatrix, float, max, mix, normalize, positionGeometry, positionWorld, sin, smoothstep, step, time, uv, varying, vec3, vec4 } from 'three/tsl';
import { VEHICLE_WHEELS } from '../../render/fleet.ts';
import { geometryOf, isParked, type PropAsset, type ShapeName } from '../../render/props.ts';
import { eye } from '../../valley/scatter.ts';
import type { Surroundings } from '../flora/foliage.ts';
import { PATCH, PROP_NAMES, PROP_STRIDE, type Stand } from '../stand-maker.ts';
import { texture } from '../../render/shared.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

/** Metres at which small and large models are gone. */
const LAST = { near: 150, far: 620 } as const;
/** Metres at which a model a metre across turns simple. Larger ones keep their detail for longer. */
const FINE = 11;
const ROOM = 160;
/** Metres within which models are kept when out of view, because of their shadows. */
const SHADOWS = 34;

/** Instances of one model at one level of detail. */
class Bunch {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly spot: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  count = 0;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, casts: boolean) {
    this.geometry.index = shape.index;
    for (const name of Object.keys(shape.attributes)) this.geometry.setAttribute(name, shape.getAttribute(name));
    this.spot = new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('spot', this.spot);
    this.geometry.setAttribute('look', this.look);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = casts;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  /** `turn` is the angle of its front from +Z. */
  add(x: number, y: number, z: number, turn: number, r: number, g: number, b: number, scale: number): void {
    if (this.count === ROOM) return;
    const o = this.count++ * 4;
    const [p, q] = [this.spot.array, this.look.array];
    p[o] = x;
    p[o + 1] = y;
    p[o + 2] = z;
    p[o + 3] = turn;
    q[o] = r;
    q[o + 1] = g;
    q[o + 2] = b;
    q[o + 3] = scale;
  }

  finish(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count > 0) {
      for (const a of [this.spot, this.look]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.count * 4);
        a.needsUpdate = true;
      }
    }
    this.count = 0;
  }
}

interface Kind { readonly high: Bunch; readonly low: Bunch; readonly radius: number; readonly wheels: { readonly bunch: Kind; readonly places: readonly (readonly [number, number])[]; readonly radius: number; readonly scale: number } | null }

/** Stalls, shrines, cattle, people and parked vehicles beside the road, with the wires overhead. */
export class PropsView {
  readonly group = new THREE.Group();
  private readonly kinds: readonly Kind[];
  private readonly bunches: Bunch[] = [];
  private readonly stands = new Set<Stand>();
  private readonly strung = new Map<Stand, THREE.Object3D[]>();
  private readonly wire: THREE.LineBasicNodeMaterial;
  private readonly sphere = new THREE.Sphere();
  private readonly paint = new THREE.Color();
  private moves = NaN;

  constructor(asset: PropAsset, around: Surroundings) {
    const material = placedMaterial(asset.atlas, around);
    const made = new Map<ShapeName, Kind>();
    const kindOf = (name: ShapeName): Kind => {
      let kind = made.get(name);
      if (kind) return kind;
      const { high, low } = asset.shapes[name];
      const [fine, simple] = [geometryOf(high), geometryOf(low)];
      kind = { high: new Bunch(fine, material, true), low: new Bunch(simple, material, true), radius: fine.boundingSphere!.radius + fine.boundingSphere!.center.length(), wheels: null };
      this.bunches.push(kind.high, kind.low);
      made.set(name, kind);
      return kind;
    };
    this.kinds = PROP_NAMES.map((name) => {
      if (!isParked(name)) return kindOf(name);
      const vehicle = name.slice(7) as VehicleName;
      const { model, places, radius, scale } = VEHICLE_WHEELS[vehicle];
      return { ...kindOf(vehicle), wheels: { bunch: kindOf(model), places, radius, scale } };
    });
    for (const b of this.bunches) this.group.add(b.mesh);

    const away = positionWorld.sub(eye).length();
    this.wire = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false });
    this.wire.colorNode = vec3(0.03, 0.032, 0.036);
    this.wire.opacityNode = smoothstep(135, 70, away).mul(0.62);
  }

  add(stand: Stand): void {
    this.remove(stand);
    if (stand.props.length > 0) this.stands.add(stand);
    if (stand.wires.length === 0) return;
    const { size } = PATCH[stand.reach];
    const parts: THREE.Object3D[] = [];
    const middle = new THREE.Sphere(new THREE.Vector3(size / 2, (stand.low + stand.high) / 2, size / 2), Math.hypot(size, stand.high - stand.low + 30) * 0.75);
    if (stand.wires.length > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(stand.wires, 3));
      g.boundingSphere = middle;
      parts.push(new THREE.LineSegments(g, this.wire));
    }
    for (const part of parts) {
      part.matrixAutoUpdate = false;
      this.group.add(part);
    }
    this.strung.set(stand, parts);
    this.moves = NaN;
  }

  remove(stand: Stand): void {
    this.stands.delete(stand);
    for (const part of this.strung.get(stand) ?? []) {
      this.group.remove(part);
      (part as THREE.Mesh).geometry.dispose();
    }
    this.strung.delete(stand);
  }

  update(camera: THREE.Vector3, frustum: THREE.Frustum, origin: { readonly x: number; readonly z: number }, moves: number): void {
    if (moves !== this.moves) {
      for (const [stand, parts] of this.strung) {
        const { size } = PATCH[stand.reach];
        for (const part of parts) {
          part.position.set(stand.px * size - origin.x, 0, stand.pz * size - origin.z);
          part.updateMatrix();
          part.updateMatrixWorld(true);
        }
      }
      this.moves = moves;
    }
    for (const stand of this.stands) {
      const { size } = PATCH[stand.reach];
      const last = LAST[stand.reach];
      const [ox, oz] = [stand.px * size - origin.x, stand.pz * size - origin.z];
      if (Math.max(ox - camera.x, camera.x - ox - size) > last || Math.max(oz - camera.z, camera.z - oz - size) > last) continue;
      const list = stand.props;
      for (let k = 0; k < list.length; k += PROP_STRIDE) {
        const [x, z, y] = [ox + list[k]!, oz + list[k + 1]!, list[k + 2]!];
        const away = Math.hypot(x - camera.x, y - camera.y, z - camera.z);
        if (away > last) continue;
        const kind = this.kinds[list[k + 5]!]!;
        const { radius, wheels } = kind;
        if (away > SHADOWS) {
          this.sphere.center.set(x, y, z);
          this.sphere.radius = radius;
          if (!frustum.intersectsSphere(this.sphere)) continue;
        }
        const [fx, fz] = [list[k + 3]!, list[k + 4]!];
        const turn = Math.atan2(fx, fz);
        const { r, g, b } = this.paint.setHex(list[k + 6]!);
        const close = away < FINE * Math.max(0.8, radius);
        (close ? kind.high : kind.low).add(x, y, z, turn, r, g, b, 1);
        if (!wheels || away > 260) continue;
        const bunch = close ? wheels.bunch.high : wheels.bunch.low;
        for (const [u, v] of wheels.places) bunch.add(x + fz * u + fx * v, y + wheels.radius, z - fx * u + fz * v, u < 0 ? turn + Math.PI : turn, 1, 1, 1, wheels.scale);
      }
    }
    for (const bunch of this.bunches) bunch.finish();
  }
}

/** Paint, metal, glass, lamps and cloth, by what each part of a model is made of. */
function placedMaterial(atlas: THREE.Texture, around: Surroundings): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial();
  const { sky, shade, state } = around;
  const spot = attribute<'vec4'>('spot', 'vec4');
  const look = attribute<'vec4'>('look', 'vec4');
  const finish = attribute<'vec4'>('finish', 'vec4');
  const tone = attribute<'vec4'>('tone', 'vec4').xyz;
  const kind = varying(finish.z.mul(5.1)) as unknown as Float;
  const is = (k: number): Float => step(abs(kind.sub(k)), float(0.5)) as Float;
  const [lamp, glass] = [is(2), is(3)];
  const [sn, cs] = [sin(spot.w), sin(spot.w.add(Math.PI / 2))];
  const about = (v: Vec3): Vec3 => vec3(v.x.mul(cs).add(v.z.mul(sn)), v.y, v.z.mul(cs).sub(v.x.mul(sn))) as unknown as Vec3;
  const wind = sin(time.mul(5.3).add(spot.x.add(positionGeometry.x).mul(1.9)).add(spot.z.mul(2.3))).mul(0.6).add(sin(time.mul(8.9).add(spot.z.mul(5.1)).add(positionGeometry.x.mul(4.3))).mul(0.4)).add(sin(time.mul(0.7)).mul(0.5));
  material.positionNode = about(positionGeometry.mul(look.w).add(vec3(0.13, 0.05, 0.1).mul(wind).mul(finish.w)) as unknown as Vec3).add(spot.xyz);
  const normal = varying(about(attribute<'vec4'>('normal', 'vec4').xyz as unknown as Vec3)) as unknown as Vec3;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
  const painted = step(abs(finish.z.mul(5.1).sub(1)), float(0.5));
  const base = varying(tone.mul(tone).mul(mix(vec3(1), look.xyz, painted))).mul(texture(atlas, uv()).rgb);
  const wet = state.wet as unknown as Float;
  const snow = state.lying.mul(smoothstep(0.5, 0.85, normal.y));
  const colour = mix(base.mul(wet.mul(-0.2).add(1)), vec3(0.86, 0.9, 0.95), snow) as unknown as Vec3;
  material.colorNode = colour;
  material.roughnessNode = mix(varying(finish.x), float(0.07), glass).mul(wet.mul(-0.35).add(1));
  material.metalnessNode = varying(finish.y.mul(255 / 64)).mul(lamp.oneMinus()).mul(0.6);
  const toEye = normalize(eye.sub(positionWorld)) as unknown as Vec3;
  const { sun, sky: open } = shade.at();
  const fresnel = max(normal.dot(toEye), float(0)).oneMinus().pow(4).mul(0.7).add(0.07);
  const shine = sky.mirror(toEye, normal, sun).mul(open).mul(glass.add(varying(painted).mul(varying(finish.x).lessThan(0.55).select(float(0.35), float(0))))).mul(fresnel);
  material.emissiveNode = base.mul(lamp).mul(smoothstep(0.35, 0.8, sky.night).mul(1.6).add(0.12)).add(shine).add(colour.mul(sky.beam(normal))) as unknown as Vec3;
  shade.shade(material);
  return material;
}
