import * as THREE from 'three/webgpu';
import { float, Fn, int, max, mix, positionWorld, smoothstep } from 'three/tsl';
import { SHADE_SIDE, SHADE_STEP } from './hill-shade.ts';
import { sunAt } from './daylight.ts';
import type { TileSource } from './tile-source.ts';
import { texture, uniform } from '../render/shared.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;

/** Metres that the player may move from the middle of each map before it is made anew. */
const SLACK = [900, 6000] as const;
const SPAN = [SHADE_SIDE * SHADE_STEP[0], SHADE_SIDE * SHADE_STEP[1]] as const;

/** Sunlight and open sky across the mountains, for everything that the live shadow map cannot reach. */
export class ShadeMap {
  /** Focus of the live shadow map, in scene coordinates. */
  readonly focus = uniform(new THREE.Vector2());
  /** 1 while the player is deep inside a tunnel, for whatever moves along with them. */
  readonly dark = uniform(0);
  private readonly source: TileSource;
  private readonly map: THREE.DataArrayTexture;
  /** Scene coordinates of the middle of each layer. */
  private readonly middle = [uniform(new THREE.Vector2()), uniform(new THREE.Vector2())] as const;
  /** 0 when the first channel is right and 1 when the second one is. */
  private readonly phase = uniform(0);
  private readonly centres = [{ x: NaN, z: NaN }, { x: NaN, z: NaN }];
  private readonly origin = { x: 0, z: 0 };
  /** Hours that the two channels were made for. */
  private from = 0;
  private to = 0;
  private busy = false;
  private readonly every: number;

  /** `every` is how many hours pass between one set of shadows and the next. */
  constructor(source: TileSource, every = 0.12) {
    this.source = source;
    this.every = every;
    this.map = new THREE.DataArrayTexture(new Uint8Array(SHADE_SIDE * SHADE_SIDE * 4 * 2).fill(255), SHADE_SIDE, SHADE_SIDE, 2);
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.needsUpdate = true;
  }

  /** Makes both maps for a place and an hour, and waits for them. */
  async prepare(x: number, z: number, hour: number): Promise<void> {
    while (this.busy) await new Promise((done) => setTimeout(done, 5));
    await this.make(x, z, hour, hour + this.every, true);
  }

  update(x: number, z: number, hour: number, origin: { readonly x: number; readonly z: number }): void {
    Object.assign(this.origin, origin);
    this.place();
    // Clocks may be set back, or forward by hours.
    const into = (hour - this.from) / (this.to - this.from);
    this.phase.value = Math.min(1, Math.max(0, into));
    if (this.busy) return;
    const moved = this.centres.some((c, i) => Math.hypot(c.x - x, c.z - z) > SLACK[i]!);
    if (into < 0 || into > 1.6) void this.make(x, z, hour, hour + this.every, moved);
    else if (into >= 1) void this.make(x, z, this.to, this.to + this.every, moved);
    else if (moved) void this.make(x, z, this.from, this.to, true);
  }

  /** How much sun (x) and sky (y) reaches a place. */
  at(xz: Vec2 = positionWorld.xz): { sun: Float; sky: Float } {
    const layer = (i: 0 | 1) => texture(this.map, xz.sub(this.middle[i]).div(SPAN[i]).add(0.5 + 0.5 / SHADE_SIDE)).depth(int(i));
    const away = xz.sub(this.middle[0]).abs();
    const near = smoothstep(SPAN[0] * 0.49, SPAN[0] * 0.44, max(away.x, away.y));
    const all = mix(layer(1), layer(0), near);
    return { sun: mix(all.x, all.y, this.phase) as Float, sky: all.z as Float };
  }

  /** Lets a material receive hill shadows. Call it once the material's other nodes are set. `moving` is for things that go through tunnels, and `leaves` is the share of sunlight that comes through the trees above. */
  shade(material: THREE.NodeMaterial, moving = false, leaves?: Float): void {
    const place = this.at();
    const sun = moving ? (place.sun.mul(this.dark.oneMinus()) as Float) : place.sun;
    const sky = moving ? (place.sky.mul(this.dark.mul(-0.84).add(1)) as Float) : place.sky;
    if (material instanceof THREE.MeshStandardNodeMaterial || material instanceof THREE.MeshLambertNodeMaterial) material.aoNode = material.aoNode ? (material.aoNode as Float).mul(sky) : sky;
    material.receivedShadowNode = Fn(([shadow]: [Float]) => shadow.mul(leaves ? sun.mul(leaves) : sun)) as unknown as typeof material.receivedShadowNode;
  }

  /** 0 beside the truck, where shadows are live, and 1 where they are not. */
  get distant(): Float {
    return smoothstep(float(24), float(33), positionWorld.xz.sub(this.focus).length()) as Float;
  }

  /** The same on the main thread, for the eye to get used to. Coordinates are in the scene. */
  glance(x: number, z: number): { sun: number; sky: number } {
    const m = this.middle[0].value;
    const [i, j] = [(x - m.x) / SPAN[0] + 0.5, (z - m.y) / SPAN[0] + 0.5].map((v) => Math.min(SHADE_SIDE - 1, Math.max(0, Math.round(v * SHADE_SIDE)))) as [number, number];
    const data = this.map.image.data as Uint8Array;
    const k = (j * SHADE_SIDE + i) * 4;
    const f = this.phase.value;
    return { sun: (data[k]! * (1 - f) + data[k + 1]! * f) / 255, sky: data[k + 2]! / 255 };
  }

  dispose(): void {
    this.map.dispose();
  }

  private place(): void {
    this.centres.forEach((c, i) => { if (!Number.isNaN(c.x)) this.middle[i]!.value.set(c.x - this.origin.x, c.z - this.origin.z); });
  }

  private async make(x: number, z: number, from: number, to: number, move: boolean): Promise<void> {
    this.busy = true;
    const [now, next] = [toward(from), toward(to)];
    const centres = ([0, 1] as const).map((layer) => {
      const c = this.centres[layer]!;
      const stale = Number.isNaN(c.x) || (move && Math.hypot(c.x - x, c.z - z) > SLACK[layer] * 0.4);
      const snap = SHADE_STEP[layer] * 16;
      return stale ? { x: Math.round(x / snap) * snap, z: Math.round(z / snap) * snap } : { ...c };
    });
    const maps = await Promise.all(([0, 1] as const).map((layer) => this.source.shade({ layer, ...centres[layer]!, now, next })));
    maps.forEach((data, layer) => {
      (this.map.image.data as Uint8Array).set(data, data.length * layer);
      Object.assign(this.centres[layer]!, centres[layer]);
    });
    this.map.needsUpdate = true;
    [this.from, this.to] = [from, to];
    this.phase.value = 0;
    this.place();
    this.busy = false;
  }
}

function toward(hour: number): [number, number, number] {
  const s = sunAt(hour);
  // Through the night the moon lights everything from high up, so nothing is shaded.
  return s.y < 0.004 ? [0.35, 0.78, 0.52] : [s.x, s.y, s.z];
}
