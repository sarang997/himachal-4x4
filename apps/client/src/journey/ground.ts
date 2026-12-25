import type { Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { GRID, LEVELS, ROAD_LEVELS, sizeOf, SQUARE, TEXELS, type TileImage } from './tile-maker.ts';
import type { TileSource } from './tile-source.ts';

/** A square is split into four when the eye is closer than this many times its width. Below 1.42 neighbours could differ by two levels. */
const SPLIT = 1.45;
/** Metres at which the land ends, far into the haze. */
const VIEW = 24_000;
/** Sheets whose roads can be drawn line by line at the same time. */
const ROAD_LAYERS = 40;
const PREFETCH_SECONDS = 3;
/** Frames after which a sheet that never came is forgotten. */
const FORGET = 600;
/** Most squares on screen at once. */
const SQUARES = 512;

/** Four squares of land that are loaded together and share one layer of every texture. */
interface Sheet {
  readonly key: number;
  readonly level: number;
  /** The square of the level above that they fill. */
  readonly tx: number;
  readonly tz: number;
  /** Place in the pool, or -1 while it is being made. */
  layer: number;
  road: number;
  low: readonly number[];
  high: readonly number[];
  /** Frame in which it was last needed. */
  used: number;
  asked: boolean;
}

interface Square { sheet: Sheet; quarter: number; tx: number; tz: number; away: number }

export interface GroundReport {
  readonly drawn: number;
  readonly loaded: number;
  readonly pending: number;
  /** Finest level under the player's wheels. */
  readonly underfoot: number;
}

const keyOf = (level: number, tx: number, tz: number): number => (level * 4096 + tz + 2048) * 4096 + tx + 2048;

/** Array textures with one layer for every loaded sheet. */
export interface TilePool {
  readonly layers: number;
  readonly heights: THREE.DataArrayTexture;
  readonly colour: THREE.DataArrayTexture;
  readonly ground: THREE.DataArrayTexture;
  readonly shape: THREE.DataArrayTexture;
  readonly road: THREE.DataArrayTexture;
}

export function createTilePool(layers: number): TilePool {
  const bytes = (side: number, srgb: boolean): THREE.DataArrayTexture => {
    const map = new THREE.DataArrayTexture(new Uint8Array(side * side * 4 * layers), side, side, layers);
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    if (srgb) map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    return map;
  };
  const n = GRID + 1;
  const heights = new THREE.DataArrayTexture(new Float32Array(n * n * 2 * layers), n, n, layers);
  heights.format = THREE.RGFormat;
  heights.type = THREE.FloatType;
  heights.needsUpdate = true;
  const road = new THREE.DataArrayTexture(new Uint16Array(TEXELS * TEXELS * 4 * ROAD_LAYERS), TEXELS, TEXELS, ROAD_LAYERS);
  road.type = THREE.HalfFloatType;
  road.minFilter = road.magFilter = THREE.LinearFilter;
  road.needsUpdate = true;
  return { layers, heights, colour: bytes(TEXELS, true), ground: bytes(GRID + 1, false), shape: bytes(TEXELS, false), road };
}

/**
 * Draws the land from the wheels to the horizon. Squares of ground halve in size toward the eye, and all of them share one
 * grid that the graphics card bends into shape. Collision never depends on what is drawn here.
 */
export class Ground {
  readonly mesh: THREE.Mesh;
  readonly pool: TilePool;
  private readonly source: TileSource;
  private readonly sheets = new Map<number, Sheet>();
  private readonly free: number[] = [];
  private readonly freeRoads: number[] = [];
  private readonly wanted: { sheet: Sheet; urgency: number }[] = [];
  private readonly arrived: { sheet: Sheet; image: TileImage }[] = [];
  private readonly tile = new THREE.InstancedBufferAttribute(new Float32Array(SQUARES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly more = new THREE.InstancedBufferAttribute(new Float32Array(SQUARES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly frustum = new THREE.Frustum();
  private readonly shown: Square[] = [];
  private frame = 1;
  private pending = 0;
  private underfoot = LEVELS - 1;

  constructor(source: TileSource, pool: TilePool, material: THREE.Material) {
    this.source = source;
    this.pool = pool;
    for (let i = pool.layers - 1; i >= 0; i--) this.free.push(i);
    for (let i = ROAD_LAYERS - 1; i >= 0; i--) this.freeRoads.push(i);
    this.geometry = createGrid();
    this.geometry.setAttribute('tile', this.tile);
    this.geometry.setAttribute('more', this.more);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  /** Loads everything that can be seen from a place, given in world coordinates. */
  async prepare(x: number, z: number): Promise<void> {
    for (let round = 0; round < LEVELS + 2; round++) {
      this.plan(x, z);
      const wanted = [...this.wanted];
      if (wanted.length === 0) break;
      await Promise.all(wanted.map(async ({ sheet }) => {
        sheet.asked = true;
        this.add(sheet, await this.source.image(sheet.level, sheet.tx, sheet.tz));
      }));
    }
  }

  /** `origin` is where the coordinates of the scene start in the world. */
  update(camera: THREE.PerspectiveCamera, origin: { readonly x: number; readonly z: number }, velocity: Vec3): void {
    const [x, z] = [camera.position.x + origin.x, camera.position.z + origin.z];
    this.plan(x, z, x + velocity.x * PREFETCH_SECONDS, z + velocity.z * PREFETCH_SECONDS);
    this.request();
    const next = this.arrived.shift();
    if (next) this.add(next.sheet, next.image);

    this.frustum.setFromProjectionMatrix(MATRIX.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    this.shown.sort((a, b) => a.away - b.away);
    let n = 0;
    for (const { sheet, quarter, tx, tz } of this.shown) {
      const size = sizeOf(sheet.level);
      const [cx, cz] = [tx * size - origin.x, tz * size - origin.z];
      BOX.min.set(cx, sheet.low[quarter]! - 2, cz);
      BOX.max.set(cx + size, sheet.high[quarter]! + 2, cz + size);
      if (n === SQUARES || !this.frustum.intersectsBox(BOX)) continue;
      // Shapes ease into the next coarser ones just before the change, so that nothing pops.
      const end = size * 2 * SPLIT;
      this.tile.setXYZW(n, cx, cz, size, sheet.layer);
      this.more.setXYZW(n, end * 0.72, end * 0.985, sheet.road, quarter);
      n++;
    }
    this.geometry.instanceCount = n;
    this.tile.needsUpdate = true;
    this.more.needsUpdate = true;
    this.frame++;
    if (this.frame % FORGET === 0) this.forget();
  }

  report(): GroundReport {
    return { drawn: this.geometry.instanceCount, loaded: this.pool.layers - this.free.length, pending: this.pending + this.arrived.length, underfoot: this.underfoot };
  }

  dispose(): void {
    this.geometry.dispose();
    for (const map of [this.pool.heights, this.pool.colour, this.pool.ground, this.pool.shape, this.pool.road]) map.dispose();
  }

  /** Chooses what to draw from (x, z), and what to load for there and for a place further along. */
  private plan(x: number, z: number, aheadX = x, aheadZ = z): void {
    this.shown.length = 0;
    this.wanted.length = 0;
    const top = LEVELS - 1;
    const size = sizeOf(top);
    this.underfoot = top;
    for (let tz = Math.floor((z - VIEW) / size); tz <= Math.floor((z + VIEW) / size); tz++) {
      for (let tx = Math.floor((x - VIEW) / size); tx <= Math.floor((x + VIEW) / size); tx++) {
        const away = distance(size, tx, tz, x, z);
        if (away < VIEW) this.visit(this.need(top, tx >> 1, tz >> 1, away), tx, tz, x, z, aheadX, aheadZ);
      }
    }
  }

  /** Draws one square, or the four finer ones inside it where the eye is close and they have been loaded. */
  private visit(sheet: Sheet, tx: number, tz: number, x: number, z: number, ax: number, az: number): void {
    const { level } = sheet;
    const size = sizeOf(level);
    const away = distance(size, tx, tz, x, z);
    const reach = size * SPLIT;
    if (level > 0 && (away < reach || distance(size, tx, tz, ax, az) < reach)) {
      const finer = this.need(level - 1, tx, tz, away);
      if (finer.layer >= 0 && away < reach) {
        for (let k = 0; k < 4; k++) this.visit(finer, tx * 2 + (k & 1), tz * 2 + (k >> 1), x, z, ax, az);
        return;
      }
    }
    if (sheet.layer < 0) return;
    this.shown.push({ sheet, quarter: (tz & 1) * 2 + (tx & 1), tx, tz, away });
    if (away === 0) this.underfoot = level;
  }

  private need(level: number, tx: number, tz: number, away: number): Sheet {
    const key = keyOf(level, tx, tz);
    let sheet = this.sheets.get(key);
    if (!sheet) this.sheets.set(key, sheet = { key, level, tx, tz, layer: -1, road: -1, low: NONE, high: NONE, used: 0, asked: false });
    // Coarse sheets come first, because finer ones can only be shown once those are there.
    if (sheet.layer < 0 && !sheet.asked && sheet.used !== this.frame) this.wanted.push({ sheet, urgency: away - level * 3000 });
    sheet.used = this.frame;
    return sheet;
  }

  private request(): void {
    const room = this.source.size + 1 - this.pending;
    if (room <= 0 || this.wanted.length === 0) return;
    this.wanted.sort((a, b) => a.urgency - b.urgency);
    for (const { sheet } of this.wanted.slice(0, room)) {
      sheet.asked = true;
      this.pending++;
      void this.source.image(sheet.level, sheet.tx, sheet.tz).then((image) => {
        this.pending--;
        this.arrived.push({ sheet, image });
      });
    }
  }

  private add(sheet: Sheet, image: TileImage): void {
    sheet.asked = false;
    if (sheet.layer >= 0) return;
    // It may have been left behind while it was being made.
    if (this.free.length === 0 && sheet.used < this.frame - 240) return void this.sheets.delete(sheet.key);
    if (this.free.length === 0) this.evict((s) => s.layer >= 0);
    if (this.free.length === 0) return;
    sheet.layer = this.free.pop()!;
    [sheet.low, sheet.high] = [image.low, image.high];
    const { pool } = this;
    put(pool.heights, sheet.layer, image.heights);
    put(pool.colour, sheet.layer, image.colour);
    put(pool.ground, sheet.layer, image.ground);
    put(pool.shape, sheet.layer, image.shape);
    if (!image.road || sheet.level >= ROAD_LEVELS) return;
    if (this.freeRoads.length === 0) this.evict((s) => s.road >= 0);
    if (this.freeRoads.length === 0) return;
    sheet.road = this.freeRoads.pop()!;
    put(pool.road, sheet.road, image.road);
  }

  /** Drops the notes about sheets that were passed by before anyone had time to make them. */
  private forget(): void {
    for (const [key, sheet] of this.sheets) if (sheet.layer < 0 && !sheet.asked && sheet.used < this.frame - FORGET) this.sheets.delete(key);
  }

  /** Drops the sheet that has gone unused for longest. */
  private evict(has: (sheet: Sheet) => boolean): void {
    let oldest: Sheet | null = null;
    for (const sheet of this.sheets.values()) if (has(sheet) && sheet.used < this.frame - 2 && (!oldest || sheet.used < oldest.used)) oldest = sheet;
    if (!oldest) return;
    this.free.push(oldest.layer);
    if (oldest.road >= 0) this.freeRoads.push(oldest.road);
    this.sheets.delete(oldest.key);
  }
}

const NONE: readonly number[] = [0, 0, 0, 0];
const MATRIX = new THREE.Matrix4();
const BOX = new THREE.Box3();

function put(map: THREE.DataArrayTexture, layer: number, data: ArrayLike<number>): void {
  (map.image.data as Uint8Array).set(data, data.length * layer);
  map.addLayerUpdate(layer);
  map.needsUpdate = true;
}

/** Metres along the ground from a point to the nearest part of a square. */
function distance(size: number, tx: number, tz: number, x: number, z: number): number {
  const dx = Math.max(0, tx * size - x, x - (tx + 1) * size);
  const dz = Math.max(0, tz * size - z, z - (tz + 1) * size);
  return Math.sqrt(dx * dx + dz * dz);
}

/** One flat grid with a skirt that hangs from its edges. Y is 1 on the hem of the skirt. */
function createGrid(): THREE.InstancedBufferGeometry {
  const n = SQUARE + 1;
  const positions: number[] = [];
  const index: number[] = [];
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) positions.push(x, 0, z);
  for (let z = 0; z < SQUARE; z++) {
    for (let x = 0; x < SQUARE; x++) {
      // Cells are split along the same diagonal as the collision mesh.
      const a = z * n + x;
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const hem = (from: (i: number) => [number, number], flip: boolean): void => {
    const first = positions.length / 3;
    for (let i = 0; i < n; i++) {
      const [x, z] = from(i);
      positions.push(x, 1, z);
      if (i === SQUARE) continue;
      const [x2, z2] = from(i + 1);
      const [a, b, c, d] = [z * n + x, z2 * n + x2, first + i, first + i + 1];
      index.push(...(flip ? [a, c, b, b, c, d] : [a, b, c, b, d, c]));
    }
  };
  hem((i) => [i, 0], false);
  hem((i) => [i, SQUARE], true);
  hem((i) => [0, i], true);
  hem((i) => [SQUARE, i], false);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.instanceCount = 0;
  return geometry;
}
