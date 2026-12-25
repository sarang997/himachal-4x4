import type { Roaming } from '@switchback/sim';
import { hash2, TILE, type GroundTile, type Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, clamp, float, floor, fract, int, ivec2, mix, normalize, positionGeometry, sin, smoothstep, step, texture, textureLoad, time, uniform, uniformArray, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { CUT_OUT } from '../../render/cut-out.ts';
import { DETAIL } from '../../valley/detail.ts';
import type { LookedAt, TileSource } from '../tile-source.ts';
import type { Surroundings } from './foliage.ts';
import { CELLS, SHEET_SIDE, type CellName } from './sheet.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec4 = THREE.Node<'vec4'>;
const point = () => uniform(new THREE.Vector2());
/** A field that travels: its middle in the scene, and where the scene starts, within one width of the field. */
interface Travel { readonly middle: ReturnType<typeof point>; readonly offset: ReturnType<typeof point>; readonly across: number }

/** Metres across each field that travels with the camera, and plants along its side. */
const CLOSE = { across: 60, side: 150 } as const;
const WIDE = { across: 176, side: 136 } as const;

/** By kind of growth: half the width and the height of a clump, and the share of places that hold one in the close field and in the wide one. */
const SIZES: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0, 0], [0.4, 0.27, 1, 0.7], [0.42, 0.55, 0.6, 0.45], [0.62, 0.76, 0.85, 1], [0.7, 1.1, 0.6, 1], [0.95, 2.7, 0.35, 1], [0.62, 0.82, 0.85, 1], [0.46, 0.4, 0.7, 0.5],
];
/** How much of its own colour a plant keeps, by kind. The rest comes from the ground, so that fields keep their colour with distance. */
const OWN: readonly (readonly [number, number, number])[] = [[0, 0, 0], [0.22, 0, 0], [0.5, 0, 0], [0.45, 0, 0], [0.7, 0, 0], [0.6, 0, 0], [0.5, 0, 0], [0.45, 0, 0]];
const LOOKS: readonly CellName[] = ['grass', 'grass', 'weeds', 'wheat', 'mustard', 'cane', 'wheat', 'weeds'];
/** Brightens or yellows the painted plants, by kind. */
const TINTS: readonly (readonly [number, number, number])[] = [[1, 1, 1], [1.02, 1, 0.8], [0.95, 0.95, 0.85], [1, 1.02, 0.82], [1.05, 1.02, 0.9], [1.05, 1.08, 0.85], [2.3, 1.55, 0.72], [0.72, 0.88, 0.7]];

/**
 * Grass, weeds and crops around the camera. Both fields wrap as the camera moves, and the graphics card looks up the
 * ground under each plant, so nothing has to be placed while driving.
 */
export class Meadow {
  readonly group = new THREE.Group();
  private readonly side: number;
  private readonly heights: THREE.DataTexture;
  /** Colour of the ground, and what grows there. */
  private readonly cover: THREE.DataTexture;
  private readonly middles: readonly Travel[];
  /** Where the truck flattens whatever it stands on. */
  private readonly truck = point();
  private readonly known = new Map<string, LookedAt>();
  /** Tiles that came without colours, which are being painted. */
  private readonly bare = new Map<string, GroundTile>();
  private readonly roaming: Roaming;
  private readonly source: TileSource;
  private stale = true;
  private moves = -1;
  private readonly ahead = new THREE.Vector3();

  constructor(roaming: Roaming, source: TileSource, sheet: THREE.Texture, detail: THREE.DataArrayTexture, around: Surroundings) {
    this.roaming = roaming;
    this.source = source;
    this.side = roaming.map.cells;
    const n = this.side + 1;
    this.heights = new THREE.DataTexture(roaming.map.heights as Float32Array<ArrayBuffer>, n, n, THREE.RedFormat, THREE.FloatType);
    this.cover = new THREE.DataTexture(new Uint8Array(this.side * this.side * 4), this.side, this.side);
    this.heights.needsUpdate = this.cover.needsUpdate = true;
    this.middles = [CLOSE, WIDE].map(({ across }) => ({ middle: point(), offset: point(), across }));
    this.group.add(this.field(0, CLOSE, sheet, detail, around), this.field(1, WIDE, sheet, detail, around));
    roaming.onPlaced = (tile, here) => this.placed(tile, here);
    for (const tile of roaming.tiles) this.placed(tile, true);
  }

  update(camera: THREE.Camera, focus: Vec3): void {
    if (this.stale || this.moves !== this.roaming.moves) this.gather();
    camera.getWorldDirection(this.ahead);
    const l = Math.hypot(this.ahead.x, this.ahead.z) || 1;
    const { origin } = this.roaming;
    for (const { middle, offset, across } of this.middles) {
      middle.value.set(camera.position.x + (this.ahead.x / l) * across * 0.4, camera.position.z + (this.ahead.z / l) * across * 0.4);
      offset.value.set(((origin.x % across) + across) % across, ((origin.z % across) + across) % across);
    }
    this.truck.value.set(focus.x, focus.z);
  }

  private placed(tile: GroundTile, here: boolean): void {
    const key = `${tile.tx},${tile.tz}`;
    // Tiles come one by one before the window reaches them, and nothing grows out there yet.
    const inside = (): boolean => {
      const { origin } = this.roaming;
      const half = this.side / 2;
      return Math.abs((tile.tx + 0.5) * TILE - origin.x) < half && Math.abs((tile.tz + 0.5) * TILE - origin.z) < half;
    };
    if (here && inside()) this.stale = true;
    if (!here) {
      this.known.delete(key);
      return void this.bare.delete(key);
    }
    if ('look' in tile) return void this.known.set(key, tile as LookedAt);
    // Tiles that physics could not wait for come without colours. They may be replaced before the colours arrive.
    this.bare.set(key, tile);
    void this.source.solid(tile.tx, tile.tz, this.roaming.opened).then((made) => {
      if (this.bare.get(key) !== tile) return;
      this.bare.delete(key);
      this.known.set(key, made);
      if (inside()) this.stale = true;
    });
  }

  /** Lays the colours of the tiles out as the heights already are. */
  private gather(): void {
    this.stale = false;
    this.moves = this.roaming.moves;
    const { origin } = this.roaming;
    const { side } = this;
    const data = this.cover.image.data as Uint8Array;
    const across = side / TILE;
    const [ox, oz] = [origin.x / TILE - across / 2, origin.z / TILE - across / 2];
    for (let b = 0; b < across; b++) {
      for (let a = 0; a < across; a++) {
        const tile = this.known.get(`${ox + a},${oz + b}`);
        // Whole rows at a time: the window moves while somebody drives, and this has to be over at once.
        for (let j = 0; j < TILE; j++) {
          const o = ((b * TILE + j) * side + a * TILE) * 4;
          if (tile) data.set(tile.look.subarray(j * TILE * 4, (j + 1) * TILE * 4), o);
          else data.fill(0, o, o + TILE * 4);
        }
      }
    }
    this.cover.needsUpdate = this.heights.needsUpdate = true;
  }

  private field(which: 0 | 1, { across, side }: { across: number; side: number }, sheet: THREE.Texture, detail: THREE.DataArrayTexture, around: Surroundings): THREE.Mesh {
    const count = side * side;
    const seat = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const [gx, gz] = [i % side, Math.floor(i / side)];
      seat.set([((gx + hash2(gx, gz, 1 + which * 9)) / side) * across, ((gz + hash2(gx, gz, 2 + which * 9)) / side) * across, hash2(gx, gz, 3) * 6.283, hash2(gx, gz, 4)], i * 4);
    }
    const shape = which === 0 ? fan() : cross();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const name of Object.keys(shape.attributes)) geometry.setAttribute(name, shape.getAttribute(name));
    geometry.setAttribute('seat', new THREE.InstancedBufferAttribute(seat, 4));
    geometry.instanceCount = count;

    const { middle, offset } = this.middles[which]!;
    const half = across / 2;
    const s = attribute<'vec4'>('seat', 'vec4');
    const xz = s.xy.sub(middle).sub(offset).div(across).fract().mul(across).add(middle).sub(half) as unknown as Vec2;
    // Same triangles as the ground, so that nothing floats.
    const grid = clamp(xz.add(this.side / 2), float(0), float(this.side - 1.001));
    const cell = floor(grid);
    const f = fract(grid);
    const load = (dx: number, dz: number) => textureLoad(this.heights, ivec2(cell.add(vec2(dx, dz)))).x;
    const [h00, h10, h01, h11] = [load(0, 0), load(1, 0), load(0, 1), load(1, 1)];
    const lower = h00.add(h10.sub(h00).mul(f.x)).add(h01.sub(h00).mul(f.y));
    const upper = h11.add(h01.sub(h11).mul(f.x.oneMinus())).add(h10.sub(h11).mul(f.y.oneMinus()));
    const ground = mix(upper, lower, step(f.x.add(f.y), float(1)));
    const slope = vec2(h00.sub(h10).add(h01.sub(h11)).mul(0.5), h00.sub(h01).add(h10.sub(h11)).mul(0.5));

    const here = textureLoad(this.cover, ivec2(floor(grid.add(0.5)))) as unknown as Vec4;
    const code = floor(here.w.mul(255).add(0.5));
    const kind = floor(code.div(32));
    const dense = code.sub(kind.mul(32)).div(31);
    const pick = <T extends 'vec4'>(list: readonly (readonly number[])[], type: T) => uniformArray(list.map((v) => new THREE.Vector4(v[0], v[1], v[2], v[3] ?? 0)), type).element(int(kind)) as unknown as Vec4;
    const size = pick(SIZES, 'vec4');
    const edge = xz.sub(middle).length().div(half);
    const luck = fract(s.w.mul(7.31).add(s.z));
    // Little holds on to faces that are close to upright.
    const holds = smoothstep(1.9, 1.05, slope.length());
    const present = step(s.w, dense.mul(which === 0 ? size.z : size.w)).mul(step(0.5, kind)).mul(smoothstep(1, 0.8, edge)).mul(holds);

    const { state } = around;
    const away = xz.sub(this.truck).length();
    const pressed = smoothstep(0.9, 2.1, away).mul(0.8).add(0.2);
    // Gusts cross the fields as waves that can be seen coming.
    const gust = texture(detail, xz.add(offset).add(vec2(time.mul(5.2), time.mul(2.1))).div(46)).depth(int(DETAIL.Mud)).w;
    const p = positionGeometry;
    const [sn, cs] = [sin(s.z), sin(s.z.add(1.5708))];
    const turned = vec3(p.x.mul(cs).add(p.z.mul(sn)), p.y, p.z.mul(cs).sub(p.x.mul(sn)));
    const high = size.y.mul(luck.mul(0.5).add(0.72)).mul(present).mul(pressed) as Float;
    const wide = size.x.mul(present).mul(luck.mul(0.3).add(0.85)) as Float;
    const bend = p.y.mul(p.y).mul(high).mul(gust.sub(0.25).mul(state.wind.mul(1.5).add(0.12)).add(sin(time.mul(4.1).add(s.z)).mul(0.035)).add(pressed.oneMinus().mul(0.8)));
    const [ax, az] = [turned.x.mul(wide), turned.z.mul(wide)];
    // The foot of a clump follows the slope. A level one would stand out from a steep bank like a shelf.
    const at = vec3(ax.add(bend), turned.y.mul(high).sub(ax.mul(slope.x)).sub(az.mul(slope.y)), az.add(bend.mul(0.45)));

    const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.4, ...CUT_OUT });
    material.positionNode = vec3(xz.x, ground.sub(0.04), xz.y).add(at);
    const normal = varying(normalize(vec3(slope.x, 1, slope.y))) as unknown as THREE.Node<'vec3'>;
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
    const soil = varying(here.xyz.pow(vec3(2.2))) as unknown as THREE.Node<'vec3'>;
    const tint = pick(TINTS, 'vec4').xyz;
    const tip = varying(p.y) as unknown as Float;
    const looks = pick(LOOKS.map((name) => { const c = CELLS[name]; return [(c.x + 3) / SHEET_SIDE, (c.y + 3) / SHEET_SIDE, (c.w - 6) / SHEET_SIDE, (c.h - 5) / SHEET_SIDE]; }), 'vec4');
    const texel = texture(sheet, varying(looks.xy.add(uv().mul(looks.zw))) as unknown as Vec2);
    // Light and dark come from the picture, measured against the average of its cell.
    const mean = pick(LOOKS.map((name) => averageOf(sheet, name)), 'vec4').xyz;
    const own = varying(pick(OWN, 'vec4').x);
    const toned = texel.xyz.dot(vec3(0.3, 0.55, 0.15)).div(varying(mean.dot(vec3(0.3, 0.55, 0.15)))).mul(0.75).add(0.25);
    const drawn = mix(soil.mul(toned), texel.xyz.mul(varying(tint)), own).mul(varying(luck).mul(0.3).add(0.88)).mul(tip.mul(0.5).add(0.72));
    const colour = mix(drawn.mul(state.wet.mul(-0.22).add(1)), vec3(0.8, 0.85, 0.92), state.lying.mul(tip).mul(0.8));
    material.colorNode = vec4(colour, texel.w);
    material.emissiveNode = colour.mul(around.sky.through.mul(around.shade.at().sun).mul(0.6).add(around.sky.beam(normal))) as unknown as THREE.Node<'vec3'>;
    around.shade.shade(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** Two upright cards that cross. */
function cross(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0, 0, 0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0], 2));
  g.setIndex([0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6]);
  return g;
}

/** Three cards around a clump that lean outward, so that it has no hollow middle when seen from above. */
function fan(): THREE.BufferGeometry {
  const [positions, uvs, index]: [number[], number[], number[]] = [[], [], []];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    const [s, c] = [Math.sin(a), Math.cos(a)];
    const first = positions.length / 3;
    for (const [x, y, z, u] of [[-1, 0, 0.12, 0], [1, 0, 0.12, 1], [-0.92, 0.94, 0.62, 0], [0.92, 0.94, 0.62, 1]] as const) {
      positions.push(x * c + z * s, y, z * c - x * s);
      uvs.push(k === 1 ? 1 - u : u, y > 0 ? 0 : 1);
    }
    index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

/** Average colour of the drawn parts of a cell, as the shader sees it. */
function averageOf(sheet: THREE.Texture, name: CellName): [number, number, number] {
  const { data } = (sheet as THREE.DataTexture).image as { data: Uint8Array | Uint8ClampedArray };
  const c = CELLS[name];
  const sum = [0, 0, 0];
  let n = 1e-6;
  for (let y = c.y; y < c.y + c.h; y += 3) {
    for (let x = c.x; x < c.x + c.w; x += 3) {
      const o = (y * SHEET_SIDE + x) * 4;
      if (data[o + 3]! < 110) continue;
      n++;
      for (let k = 0; k < 3; k++) sum[k]! += (data[o + k]! / 255) ** 2.2;
    }
  }
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}
