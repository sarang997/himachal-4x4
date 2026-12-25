import { MODELS, type ModelName } from '@switchback/world';
import { VEHICLES, type VehicleName } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { attribute, float, mix, mx_noise_float, positionGeometry, positionWorld, sin, smoothstep, step, texture, time, uv, vec3 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { PALETTE } from './palette.ts';

export type WheelName = 'wheel_heavy' | 'wheel_light' | 'wheel_bike';
export type ShapeName = VehicleName | WheelName | Exclude<ModelName, `parked_${string}`>;

/** What the third value of a vertex's finish means, times 50. */
const KIND = { Part: 0, Paint: 1, Lamp: 2, Glass: 3, Cloth: 4 } as const;

/** One model packed for drawing: 32 bytes a vertex. */
export interface Shape {
  readonly count: number;
  readonly position: Float32Array;
  readonly normal: Int16Array;
  readonly uv: Uint16Array;
  /** Square root of the linear colour, which spends the bits where the eye needs them. */
  readonly tone: Uint8Array;
  /** Roughness, metalness or lamp circuit times 64, kind times 50, and how freely cloth moves. */
  readonly finish: Uint8Array;
  readonly index: Uint32Array;
}
export interface Detail { readonly high: Shape; readonly low: Shape }

export interface PropAsset {
  readonly shapes: Readonly<Record<ShapeName, Detail>>;
  readonly atlas: THREE.Texture;
}

const WHEELS: readonly WheelName[] = ['wheel_heavy', 'wheel_light', 'wheel_bike'];
export const isParked = (name: string): name is `parked_${VehicleName}` => name.startsWith('parked_');
const SHAPES: readonly ShapeName[] = [
  ...(Object.keys(VEHICLES) as VehicleName[]), ...WHEELS, ...(Object.keys(MODELS) as ModelName[]).filter((name): name is Exclude<ModelName, `parked_${string}`> => !isParked(name)),
];

/** Loads the vehicles and everything that stands beside the road. */
export async function loadPropAsset(base = '/models/'): Promise<PropAsset> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [traffic, roadside, atlas] = await Promise.all([loader.loadAsync(`${base}traffic.glb`), loader.loadAsync(`${base}roadside.glb`), new THREE.TextureLoader().loadAsync(`${base}atlas.webp`)]);
  // glTF texture coordinates start at the top left.
  atlas.flipY = false;
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 8;
  const found = new Map<string, Shape>();
  for (const { scene } of [traffic, roadside]) {
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) found.set(o.name, pack(o.geometry as THREE.BufferGeometry, o.name.startsWith('flags')));
    });
  }
  const shapes = Object.fromEntries(SHAPES.map((name) => {
    const [high, low] = [found.get(name), found.get(`${name}_low`)];
    if (!high || !low) throw new Error(`There is no "${name}" model`);
    return [name, { high, low }];
  }));
  return { shapes: shapes as Record<ShapeName, Detail>, atlas };
}

const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

function pack(g: THREE.BufferGeometry, hangs: boolean): Shape {
  const [p, n, t, c, s] = ['position', 'normal', 'uv', 'color', '_surface'].map((name) => g.getAttribute(name)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  const count = p.count;
  const shape = {
    count, position: new Float32Array(count * 3), normal: new Int16Array(count * 4), uv: new Uint16Array(count * 2), tone: new Uint8Array(count * 4), finish: new Uint8Array(count * 4),
    index: Uint32Array.from(g.index!.array),
  };
  for (let i = 0; i < count; i++) {
    const [x, y] = [p.getX(i), p.getY(i)];
    shape.position.set([x, y, p.getZ(i)], i * 3);
    shape.normal.set([n.getX(i) * 32767, n.getY(i) * 32767, n.getZ(i) * 32767, 0], i * 4);
    shape.uv.set([t.getX(i) * 65535, t.getY(i) * 65535], i * 2);
    shape.tone.set([byte(Math.sqrt(c.getX(i)) * 255), byte(Math.sqrt(c.getY(i)) * 255), byte(Math.sqrt(c.getZ(i)) * 255), 255], i * 4);
    const kind = Math.round(s.getZ(i));
    // Flags hang from a cord that sags 0.55 m over 6 m, and move more toward their lower edge.
    const loose = hangs && kind === KIND.Cloth ? (-0.55 * (1 - (x / 3) ** 2) - y) / 0.4 : 0;
    shape.finish.set([byte(s.getX(i) * 255), byte(s.getY(i) * 64), kind * 50, byte(loose * 255)], i * 4);
  }
  return shape;
}

/** Gathers many models into one mesh. */
export class Batch {
  private readonly items: { shape: Shape; m: THREE.Matrix4; tint: THREE.Color }[] = [];
  private count = 0;
  private indices = 0;

  get empty(): boolean {
    return this.items.length === 0;
  }

  /** `tint` colours painted parts for good. */
  add(shape: Shape, m: THREE.Matrix4, tint: THREE.Color = WHITE): void {
    this.items.push({ shape, m: m.clone(), tint });
    this.count += shape.count;
    this.indices += shape.index.length;
  }

  build(): THREE.BufferGeometry {
    const position = new Float32Array(this.count * 3);
    const normal = new Int16Array(this.count * 4);
    const uvs = new Uint16Array(this.count * 2);
    const tone = new Uint8Array(this.count * 4);
    const finish = new Uint8Array(this.count * 4);
    const index = this.count > 65535 ? new Uint32Array(this.indices) : new Uint16Array(this.indices);
    let [first, next] = [0, 0];
    for (const { shape, m, tint } of this.items) {
      const e = m.elements;
      const scale = Math.hypot(e[0]!, e[1]!, e[2]!);
      const paint = [Math.sqrt(tint.r), Math.sqrt(tint.g), Math.sqrt(tint.b)];
      for (let i = 0; i < shape.count; i++) {
        const [x, y, z] = [shape.position[i * 3]!, shape.position[i * 3 + 1]!, shape.position[i * 3 + 2]!];
        const [nx, ny, nz] = [shape.normal[i * 4]! / scale, shape.normal[i * 4 + 1]! / scale, shape.normal[i * 4 + 2]! / scale];
        const k = first + i;
        for (let a = 0; a < 3; a++) {
          position[k * 3 + a] = e[a]! * x + e[a + 4]! * y + e[a + 8]! * z + e[a + 12]!;
          normal[k * 4 + a] = e[a]! * nx + e[a + 4]! * ny + e[a + 8]! * nz;
        }
      }
      uvs.set(shape.uv, first * 2);
      tone.set(shape.tone, first * 4);
      finish.set(shape.finish, first * 4);
      for (let i = 0; i < shape.count; i++) {
        if (shape.finish[i * 4 + 2] !== KIND.Paint * 50) continue;
        for (let a = 0; a < 3; a++) tone[(first + i) * 4 + a] = byte(shape.tone[i * 4 + a]! * paint[a]!);
      }
      for (let i = 0; i < shape.index.length; i++) index[next + i] = shape.index[i]! + first;
      first += shape.count;
      next += shape.index.length;
    }
    return geometryOf({ count: this.count, position, normal, uv: uvs, tone, finish, index });
  }
}

const WHITE = new THREE.Color(1, 1, 1);

export function geometryOf(shape: Omit<Shape, 'index'> & { index: Uint32Array | Uint16Array }): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const index = shape.index instanceof Uint32Array && shape.count <= 65535 ? Uint16Array.from(shape.index) : shape.index;
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.setAttribute('position', new THREE.BufferAttribute(shape.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(shape.normal, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(shape.uv, 2, true));
  g.setAttribute('tone', new THREE.BufferAttribute(shape.tone, 4, true));
  g.setAttribute('finish', new THREE.BufferAttribute(shape.finish, 4, true));
  g.computeBoundingSphere();
  return g;
}

/**
 * One material for every prop. Moving vehicles bring their paint and lamps as instance attributes: `paint` is the colour
 * and how dusty it is, and `lamps` the brightness of the head, stop, reverse and amber circuits.
 */
export function createPropMaterial(atlas: THREE.Texture, reflections: THREE.Texture, moving: boolean): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ envMap: reflections, envMapIntensity: 0.7 });
  const finish = attribute<'vec4'>('finish', 'vec4');
  const tone = attribute<'vec4'>('tone', 'vec4').xyz;
  const kind = finish.z.mul(5.1);
  const is = (k: number) => step(k - 0.5, kind).mul(step(kind, float(k + 0.5)));
  const lamp = is(KIND.Lamp);
  const glass = is(KIND.Glass);
  const metal = finish.y.mul(255 / 64);
  const base = tone.mul(tone).mul(texture(atlas, uv()).rgb);
  let colour: THREE.Node<'vec3'> = base as unknown as THREE.Node<'vec3'>;
  let roughness: THREE.Node<'float'> = finish.x as unknown as THREE.Node<'float'>;
  let sheen: THREE.Node<'float'> = metal.mul(lamp.oneMinus()) as unknown as THREE.Node<'float'>;
  if (moving) {
    const paint = attribute<'vec4'>('paint', 'vec4');
    const lamps = attribute<'vec4'>('lamps', 'vec4');
    const dust = new THREE.Color(PALETTE.gravel).multiplyScalar(0.7);
    const low = smoothstep(1.5, 0.1, positionGeometry.y);
    const film = low.mul(0.62).add(0.1).mul(mx_noise_float(positionGeometry.mul(2.6)).mul(0.45).add(0.7)).mul(paint.w).mul(lamp.oneMinus()).clamp(0, 0.85);
    colour = mix(base.mul(mix(vec3(1, 1, 1), paint.xyz, is(KIND.Paint))), vec3(dust.r, dust.g, dust.b), film) as unknown as THREE.Node<'vec3'>;
    roughness = mix(finish.x, float(0.95), film) as unknown as THREE.Node<'float'>;
    sheen = sheen.mul(film.oneMinus()) as unknown as THREE.Node<'float'>;
    const level = mix(mix(mix(lamps.x, lamps.y, step(0.5, metal)), lamps.z, step(1.5, metal)), lamps.w, step(2.5, metal));
    material.emissiveNode = base.mul(lamp).mul(level);
  } else {
    material.emissiveNode = base.mul(lamp).mul(1.6);
    const wind = sin(time.mul(5.3).add(positionWorld.x.mul(1.9)).add(positionWorld.z.mul(2.3))).mul(0.6).add(sin(time.mul(8.9).add(positionWorld.z.mul(5.1)).add(positionWorld.x.mul(4.3))).mul(0.4)).add(sin(time.mul(0.7)).mul(0.5));
    material.positionNode = positionGeometry.add(vec3(0.13, 0.05, 0.1).mul(wind).mul(finish.w));
  }
  material.colorNode = colour;
  material.roughnessNode = mix(roughness, float(0.07), glass);
  material.metalnessNode = sheen;
  return material;
}
