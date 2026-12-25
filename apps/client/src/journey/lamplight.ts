import * as THREE from 'three/webgpu';
import { float, max, positionWorld, smoothstep, vec3 } from 'three/tsl';
import type { Shining } from '../render/beams.ts';
import { LIGHT_STRIDE, PATCH, type Stand } from './stand-maker.ts';
import { texture, uniform } from '../render/shared.ts';

type Float = THREE.Node<'float'>;
type Color = THREE.Node<'vec3'>;

/** Texels along each side of the map, and metres that one covers. */
const SIDE = 256;
const STEP = 1.25;
const SPAN = SIDE * STEP;
/** The map follows the player in steps of whole texels. */
const SNAP = 40;
/** Metres of height that the map can tell apart. */
const TALL = 128;
/** Metres up to which lamps are mirrored by a wet road. */
const MIRRORED = 95;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** A lamp that stays where it is, for whoever draws its reflection: where its foot and its head are. */
export interface Lantern { x: number; foot: number; head: number; z: number; strength: number }

/**
 * Light that street lamps, shops and headlamps throw on whatever is around them. It is painted into a map as seen from
 * above, so that any number of lamps costs the graphics card one look at a small texture.
 */
export class Lamplight {
  /** How bright a place is, and the height of the ground below the lamp that lights it. */
  private readonly data = new Uint8Array(SIDE * SIDE * 2);
  private readonly still = new Uint8Array(SIDE * SIDE * 2);
  private readonly map: THREE.DataTexture;
  private readonly stands = new Set<Stand>();
  /** The corner of the map and its lowest height, in the scene. */
  private readonly corner = uniform(new THREE.Vector3());
  private readonly power = uniform(0);
  private readonly at = { x: NaN, y: 0, z: NaN };
  private stale = true;
  private moving = false;
  private readonly lantern: Lantern = { x: 0, foot: 0, head: 0, z: 0, strength: 0 };

  constructor() {
    this.map = new THREE.DataTexture(this.data, SIDE, SIDE, THREE.RGFormat);
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.needsUpdate = true;
  }

  add(stand: Stand): void {
    if (stand.lights.length === 0) return;
    this.stands.add(stand);
    this.stale = true;
  }

  remove(stand: Stand): void {
    if (this.stands.delete(stand)) this.stale = true;
  }

  /** `dark` is how much of it can be seen, from 0 to 1. `shining` are the lamps of vehicles. */
  update(focus: { readonly x: number; readonly y: number; readonly z: number }, origin: { readonly x: number; readonly z: number }, dark: number, shining: Shining | null): void {
    this.power.value = dark * 1.7;
    if (dark < 0.01) return;
    const { at } = this;
    const [x, y, z] = [Math.round((focus.x + origin.x) / SNAP) * SNAP, Math.round(focus.y / 16) * 16, Math.round((focus.z + origin.z) / SNAP) * SNAP];
    if (x !== at.x || y !== at.y || z !== at.z || this.stale) {
      Object.assign(at, { x, y, z });
      this.paint();
      this.stale = false;
      this.moving = true;
    }
    this.corner.value.set(x - SPAN / 2 - origin.x, y - TALL / 2, z - SPAN / 2 - origin.z);
    const beams = shining?.beams ?? 0;
    if (beams === 0 && !this.moving) return;
    this.data.set(this.still);
    for (let k = 0; k < beams; k++) this.throw(shining!.thrown, k * 8);
    this.moving = beams > 0;
    this.map.needsUpdate = true;
  }

  /** Light that falls on a white surface. */
  on(normal: Color, at: Color = positionWorld as unknown as Color): Color {
    const spot = texture(this.map, at.xz.sub(this.corner.xz).div(SPAN));
    const rise = at.y.sub(this.corner.y).sub(spot.y.mul(TALL));
    const reach = smoothstep(7.5, 3.5, rise).mul(smoothstep(-5, -1.2, rise));
    return vec3(1, 0.72, 0.4).mul(spot.x.mul(reach).mul(max(normal.y, float(0)).mul(0.7).add(0.3)).mul(this.power) as unknown as Float) as unknown as Color;
  }

  /** Calls `each` for every standing lamp close enough to be mirrored by a wet road. */
  lanterns(eye: { readonly x: number; readonly z: number }, origin: { readonly x: number; readonly z: number }, each: (lamp: Lantern) => void): void {
    const { size } = PATCH.near;
    const { lantern } = this;
    for (const { px, pz, lights } of this.stands) {
      const [ox, oz] = [px * size - origin.x, pz * size - origin.z];
      if (Math.max(ox - eye.x, eye.x - ox - size, oz - eye.z, eye.z - oz - size) > MIRRORED) continue;
      for (let k = 0; k < lights.length; k += LIGHT_STRIDE) {
        const [x, z] = [ox + lights[k]!, oz + lights[k + 2]!];
        if (Math.hypot(x - eye.x, z - eye.z) > MIRRORED) continue;
        lantern.x = x;
        lantern.foot = lights[k + 1]!;
        lantern.head = lights[k + 1]! + lights[k + 5]!;
        lantern.z = z;
        lantern.strength = lights[k + 4]!;
        each(lantern);
      }
    }
  }

  dispose(): void {
    this.map.dispose();
  }

  /** Paints every lamp that stands still. */
  private paint(): void {
    const { still, at } = this;
    still.fill(0);
    const { size } = PATCH.near;
    const [cx, cz] = [at.x - SPAN / 2, at.z - SPAN / 2];
    for (const { px, pz, lights } of this.stands) {
      for (let k = 0; k < lights.length; k += LIGHT_STRIDE) {
        const [u, v] = [(px * size + lights[k]! - cx) / STEP - 0.5, (pz * size + lights[k + 2]! - cz) / STEP - 0.5];
        const r = lights[k + 3]! / STEP;
        const height = this.level(lights[k + 1]!);
        for (let j = Math.max(1, Math.ceil(v - r - 2)); j <= Math.min(SIDE - 2, v + r + 2); j++) {
          for (let i = Math.max(1, Math.ceil(u - r - 2)); i <= Math.min(SIDE - 2, u + r + 2); i++) {
            const near = Math.max(0, 1 - ((i - u) ** 2 + (j - v) ** 2) / (r * r));
            blend(still, (j * SIDE + i) * 2, near * near * lights[k + 4]!, height);
          }
        }
      }
    }
  }

  /** Paints what one pair of headlamps lights up: narrow at the bumper, and wider as it fades. */
  private throw(from: Float32Array, k: number): void {
    const c = this.corner.value;
    const [x, y, z, fx, fz, climb, reach, strength] = from.subarray(k, k + 8) as unknown as [number, number, number, number, number, number, number, number];
    const widest = 1.1 + reach * 0.2;
    const [ex, ez] = [x + fx * reach, z + fz * reach];
    const cell = (metres: number): number => metres / STEP - 0.5;
    const [i0, i1] = [Math.max(1, Math.floor(cell(Math.min(x, ex) - widest - c.x))), Math.min(SIDE - 2, Math.ceil(cell(Math.max(x, ex) + widest - c.x)))];
    const [j0, j1] = [Math.max(1, Math.floor(cell(Math.min(z, ez) - widest - c.z))), Math.min(SIDE - 2, Math.ceil(cell(Math.max(z, ez) + widest - c.z)))];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const [dx, dz] = [c.x + (i + 0.5) * STEP - x, c.z + (j + 0.5) * STEP - z];
        const ahead = dx * fx + dz * fz;
        if (ahead < -STEP * 2 || ahead > reach + STEP) continue;
        const across = (dx * fz - dz * fx) / (1.1 + Math.max(0, ahead) * 0.2);
        const bright = clamp01(1 - across * across) ** 1.5 * clamp01(ahead / 2.4 + 0.15) * clamp01(1 - ahead / reach) ** 1.4;
        blend(this.data, (j * SIDE + i) * 2, bright * strength, this.level(y + ahead * climb));
      }
    }
  }

  private readonly level = (y: number): number => Math.round(clamp01((y - this.at.y + TALL / 2) / TALL) * 255);
}

/** Adds light to a texel. The stronger of two lamps decides on the height. */
function blend(data: Uint8Array, k: number, bright: number, height: number): void {
  const [had, more] = [data[k]!, bright * 255];
  if (more >= had) data[k + 1] = height;
  data[k] = Math.min(255, had + more);
}
