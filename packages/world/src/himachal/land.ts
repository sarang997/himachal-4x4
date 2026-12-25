import { hash2, smoothstep, valueNoise } from '../noise.ts';
import { cubic } from './cubic.ts';
import { BLOCK, Built, COARSE, FINE, ROAD_STEP, RoadKind, type RiverData, type WorldData } from './pack.ts';
import { EARTHWORKS, LineIndex, lineOf, readyRoad, sampleOf, type RoadLine } from './roads.ts';

/** Kinds of land cover, as the European Space Agency's WorldCover map numbers them. Orchards count as trees there. */
export const Cover = { None: 0, Trees: 10, Shrub: 20, Grass: 30, Crops: 40, Orchard: 45, Built: 50, Bare: 60, Snow: 70, Water: 80, Wetland: 90, Moss: 100 } as const;

/** Stands for "nowhere near one". */
export const FAR = 1000;
/** Metres beyond the end of a bridge that are laid as road where neighbouring pieces leave a wedge. */
const WEDGE = 1.6;
/** Metres from the edge of the tarmac within which meeting roads share their height. */
const BLEND = 1.5;
/** Metres beyond a river's bed that its banks are shaped. */
const BANKS = 26;

/** Everything about a square of ground, on an even grid. Row-major by z then x. */
export interface Survey {
  readonly x0: number;
  readonly z0: number;
  readonly step: number;
  /** Samples a side. */
  readonly side: number;
  readonly height: Float32Array;
  /** Steepness of the natural ground, as rise over run. */
  readonly slope: Float32Array;
  /** Metres outside the edge of the nearest road's tarmac. Negative on it, and FAR where there is none. */
  readonly gap: Float32Array;
  /** Metres left of the middle of that road, and metres along it. */
  readonly aside: Float32Array;
  readonly along: Float32Array;
  readonly road: Int16Array;
  /** Metres outside the edge of the nearest river's water, and outside its stony bed. */
  readonly shore: Float32Array;
  readonly bank: Float32Array;
  /** Share of terraced fields. */
  readonly terraced: Float32Array;
  /** Height of the water at or beside this sample, or -Infinity where there is none. */
  readonly water: Float32Array;
}

/** Tunnels whose inside is open instead of the hill above it, as pairs of road and sample. */
export type OpenTunnels = readonly { readonly road: number; readonly from: number; readonly to: number }[];

/** Metres from its middle that each kind of place is built up. Cities on the plains are on the satellite map already. */
const TOWN_REACH = { city: 560, town: 300, village: 125, sight: 0, pass: 0 } as const;
/** Farmland reaches this many times as far as the houses. */
const FARMS = 3.1;
const NEIGHBOURHOOD = 512;

/** The Himachal world: real heights and land cover, with roads and rivers cut into them. */
export class Land {
  readonly data: WorldData;
  readonly roads: readonly RoadLine[];
  readonly rivers: readonly RiverData[];
  readonly roadIndex: LineIndex;
  readonly riverIndex: LineIndex;
  readonly bounds: { readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number };
  /** Lake number and water height at each fine cell that has one. */
  private readonly lakes = new Map<number, Float32Array>();
  /** Places whose houses or farms may reach into each square of the map. */
  private readonly towns = new Map<number, { x: number; z: number; reach: number }[]>();
  private readonly pieces: number[] = [];

  constructor(data: WorldData) {
    this.data = data;
    this.bounds = { x0: data.x0, z0: data.z0, x1: data.x0 + (data.width - 1) * COARSE, z1: data.z0 + (data.height - 1) * COARSE };
    this.roads = data.roads.map((r, number) => readyRoad(r, number, (x, z) => this.smoothAt(x, z)));
    this.rivers = data.rivers;
    this.roadIndex = new LineIndex(this.roads, 64);
    this.riverIndex = new LineIndex(this.rivers, 128);
    for (const { x, z, kind } of data.places) {
      const reach = TOWN_REACH[kind];
      const most = reach * FARMS * 1.3;
      if (reach === 0) continue;
      for (let j = Math.floor((z - most) / NEIGHBOURHOOD); j <= Math.floor((z + most) / NEIGHBOURHOOD); j++) {
        for (let i = Math.floor((x - most) / NEIGHBOURHOOD); i <= Math.floor((x + most) / NEIGHBOURHOOD); i++) {
          const key = (j + 512) * 1024 + i + 512;
          const list = this.towns.get(key);
          if (list) list.push({ x, z, reach });
          else this.towns.set(key, [{ x, z, reach }]);
        }
      }
    }
    const across = data.blocksAcross;
    for (const lake of data.lakes) {
      for (let k = 0; k + 2 < lake.rows.length; k += 3) {
        const [j, from, to] = [lake.rows[k]!, lake.rows[k + 1]!, lake.rows[k + 2]!];
        for (let i = from; i <= to; i++) {
          const block = Math.floor(j / BLOCK) * across + Math.floor(i / BLOCK);
          let cells = this.lakes.get(block);
          if (!cells) this.lakes.set(block, cells = new Float32Array(BLOCK * BLOCK).fill(-Infinity));
          cells[(j % BLOCK) * BLOCK + (i % BLOCK)] = lake.level;
        }
      }
    }
  }

  /** Real ground without detail, roads or rivers. */
  smoothAt(x: number, z: number): number {
    const { x0, z0, width, height, heights } = this.data;
    return cubic(heights, width, height, (x - x0) / COARSE, (z - z0) / COARSE) + this.residual(x, z);
  }

  /** What the fine grid adds to the coarse one, smoothly between its samples. */
  private residual(x: number, z: number): number {
    const u = (x - this.data.x0) / FINE;
    const v = (z - this.data.z0) / FINE;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (!this.data.blocks.has(Math.floor(j / BLOCK) * this.data.blocksAcross + Math.floor(i / BLOCK))) return 0;
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) PATCH[b * 4 + a] = this.fine(i + a - 1, j + b - 1);
    return cubic(PATCH, 4, 4, u - i + 1, v - j + 1);
  }

  private fine(i: number, j: number): number {
    if (i < 0 || j < 0) return 0;
    const block = this.data.blocks.get(Math.floor(j / BLOCK) * this.data.blocksAcross + Math.floor(i / BLOCK));
    return block ? block.heights[(j % BLOCK) * BLOCK + (i % BLOCK)]! : 0;
  }

  /** How much of the fine grid is present at one of its samples. It fades out beside blocks that were not kept, as the baker did. */
  private known(i: number, j: number): number {
    const { blocks, blocksAcross } = this.data;
    const [a, b] = [Math.floor(i / BLOCK), Math.floor(j / BLOCK)];
    const has = (p: number, q: number): boolean => blocks.has(q * blocksAcross + p);
    if (i < 0 || j < 0 || !has(a, b)) return 0;
    const [l, t] = [i - a * BLOCK, j - b * BLOCK];
    const [r, d] = [BLOCK - l, BLOCK - t];
    let gap = 14;
    if (l < gap && !has(a - 1, b)) gap = l;
    if (r < gap && !has(a + 1, b)) gap = r;
    if (t < gap && !has(a, b - 1)) gap = t;
    if (d < gap && !has(a, b + 1)) gap = d;
    return gap / 14;
  }

  /** Land cover at one place, without blending. */
  coverAt(x: number, z: number): number {
    const { x0, z0, width, height, blocks, blocksAcross, land } = this.data;
    const mirror = (v: number, most: number): number => (v < 0 ? -v : v > most ? 2 * most - v : v);
    const [i, j] = [mirror(Math.round((x - x0) / FINE), (width - 1) * 4), mirror(Math.round((z - z0) / FINE), (height - 1) * 4)];
    if (i < 0 || j < 0) return Cover.Grass;
    const block = blocks.get(Math.floor(j / BLOCK) * blocksAcross + Math.floor(i / BLOCK));
    if (block) return block.land[(j % BLOCK) * BLOCK + (i % BLOCK)]!;
    const [a, b] = [Math.min(width - 1, Math.round(i / 4)), Math.min(height - 1, Math.round(j / 4))];
    return land[b * width + a]!;
  }

  /** 1 in the middle of a town or village, 0 at the edge of its houses, and below that out to the edge of its farms at -1. */
  settled(x: number, z: number): number {
    const list = this.towns.get((Math.floor(z / NEIGHBOURHOOD) + 512) * 1024 + Math.floor(x / NEIGHBOURHOOD) + 512);
    if (!list) return -2;
    // Lanes run out from the middle, and gullies cut in between them.
    const ragged = 0.72 + valueNoise(x * 0.011, z * 0.011, 341) * 0.62;
    let most = -2;
    for (const t of list) {
      const [dx, dz] = [x - t.x, z - t.z];
      const d = Math.sqrt(dx * dx + dz * dz) / (t.reach * ragged);
      most = Math.max(most, d < 1 ? 1 - d : (1 - d) / (FARMS - 1));
    }
    return most;
  }

  /** What the land is used for: its cover, with the towns, fields and orchards that a satellite takes for woods and grass. */
  useAt(x: number, z: number, y: number, slope: number): number {
    const cover = this.raggedCover(x, z);
    const town = this.settled(x, z);
    if (town <= -1 || cover === Cover.Water || cover === Cover.Built) return cover;
    if (town > 0 && slope < 0.85) return Cover.Built;
    const real = y * 5;
    if (real > 1150 && real < 2750 && slope < 0.62 && z < 3000 && (cover === Cover.Trees || cover === Cover.Grass) && valueNoise(x * 0.0085, z * 0.0085, 342) > 0.42) return Cover.Orchard;
    return this.farmed(x, z, cover, town) ? Cover.Crops : cover;
  }

  /** Grass near a village is mostly terraced fields. */
  private farmed(x: number, z: number, cover: number, town: number): boolean {
    return town > -1 && town <= 0 && (cover === Cover.Grass || cover === Cover.Shrub) && valueNoise(x * 0.0072, z * 0.0072, 343) > 0.4;
  }

  /** Land cover with ragged borders in place of the squares that it is stored in. */
  raggedCover(x: number, z: number): number {
    const a = valueNoise(x * 0.083, z * 0.083, 331) - 0.5 + (valueNoise(x * 0.31, z * 0.31, 332) - 0.5) * 0.45;
    const b = valueNoise(x * 0.083, z * 0.083, 333) - 0.5 + (valueNoise(x * 0.31, z * 0.31, 334) - 0.5) * 0.45;
    const { x0, z0, blocks, blocksAcross } = this.data;
    const near = blocks.has(Math.floor((z - z0) / 1024) * blocksAcross + Math.floor((x - x0) / 1024));
    const wide = near ? FINE * 1.15 : COARSE * 1.15;
    return this.coverAt(x + a * wide, z + b * wide);
  }

  /** Metres from a place to the level strip of the nearest road, or `reach` if none is that close. Bridges and tunnels count too. */
  roadGap(x: number, z: number, reach: number): number {
    let least = reach;
    const most = reach + 20;
    for (const piece of this.roadIndex.within(x - most, z - most, x + most, z + most, this.pieces)) {
      const r = this.roads[lineOf(piece)]!;
      const i = sampleOf(piece);
      const [dx, dz] = [r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
      const t = Math.min(1, Math.max(0, ((x - r.x[i]!) * dx + (z - r.z[i]!) * dz) / (dx * dx + dz * dz || 1)));
      const [ex, ez] = [x - r.x[i]! - dx * t, z - r.z[i]! - dz * t];
      const lay = r.lay[i]! * Math.sign(ex * dz - ez * dx);
      least = Math.min(least, Math.sqrt(ex * ex + ez * ez) - r.level[i]! - Math.max(0, lay));
    }
    return least;
  }

  /** Metres from a place to the stony bed of the nearest river, or `reach` if none is that close. */
  riverGap(x: number, z: number, reach: number): number {
    let least = reach;
    const most = reach + 60;
    for (const piece of this.riverIndex.within(x - most, z - most, x + most, z + most, this.pieces)) {
      const r = this.rivers[lineOf(piece)]!;
      const i = sampleOf(piece);
      const [dx, dz] = [r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
      const t = Math.min(1, Math.max(0, ((x - r.x[i]!) * dx + (z - r.z[i]!) * dz) / (dx * dx + dz * dz || 1)));
      const [ex, ez] = [x - r.x[i]! - dx * t, z - r.z[i]! - dz * t];
      least = Math.min(least, Math.sqrt(ex * ex + ez * ez) - Math.max(r.bed[i]!, r.bed[i + 1]!));
    }
    return least;
  }

  /** Height of still water at a place, or -Infinity. */
  lakeAt(x: number, z: number): number {
    const [i, j] = [Math.round((x - this.data.x0) / FINE), Math.round((z - this.data.z0) / FINE)];
    if (i < 0 || j < 0) return -Infinity;
    const cells = this.lakes.get(Math.floor(j / BLOCK) * this.data.blocksAcross + Math.floor(i / BLOCK));
    return cells ? cells[(j % BLOCK) * BLOCK + (i % BLOCK)]! : -Infinity;
  }

  /**
   * Measures a square of ground. `grain` is the spacing of the mesh that will show it: anything finer is left out, and
   * the same place always gets the same height for the same grain. Tunnels are left closed unless they are named in `open`.
   */
  survey(x0: number, z0: number, step: number, side: number, grain: number, open: OpenTunnels = []): Survey {
    const n = side * side;
    const s: Survey = {
      x0, z0, step, side, height: new Float32Array(n), slope: new Float32Array(n), gap: new Float32Array(n).fill(FAR), aside: new Float32Array(n), along: new Float32Array(n), road: new Int16Array(n).fill(-1),
      shore: new Float32Array(n).fill(FAR), bank: new Float32Array(n).fill(FAR), terraced: new Float32Array(n), water: new Float32Array(n).fill(-Infinity),
    };
    this.layBase(s, grain);
    this.addDetail(s, grain);
    if (grain <= 32) this.carveRivers(s);
    this.cutRoads(s, grain, open);
    if (grain <= 16) {
      for (let k = 0; k < n; k++) {
        const lake = this.lakeAt(x0 + (k % side) * step, z0 + Math.floor(k / side) * step);
        if (lake > s.water[k]!) s.water[k] = lake;
      }
    }
    return s;
  }

  /** Height of the drivable ground at one place, exactly as a one-metre survey would have it. */
  heightAt(x: number, z: number, open: OpenTunnels = []): number {
    return this.survey(x, z, 1, 1, 1, open).height[0]!;
  }

  /** Real heights, blended smoothly. Weights are shared along rows and columns, which makes this quick. */
  private layBase(s: Survey, grain: number): void {
    const { side, step, height, slope } = s;
    const { data } = this;
    const spread = (values: Float32Array, columns: number, rows: number, u0: number, v0: number, du: number): void => {
      const ws = new Float64Array(side * 4);
      const wd = new Float64Array(side * 4);
      const at = new Int32Array(side);
      const weigh = (from: number, count: number): void => {
        for (let k = 0; k < side; k++) {
          // Past its edges the world carries on as its own mirror image.
          let p = from + k * du;
          let way = 1;
          if (p < 0) [p, way] = [-p, -1];
          if (p > count - 1) [p, way] = [2 * (count - 1) - p, -way];
          p = Math.min(count - 1.000001, Math.max(0, p));
          const i = Math.floor(p);
          const f = p - i;
          const [f2, f3] = [f * f, f * f * f];
          at[k] = i;
          ws[k * 4] = -0.5 * f + f2 - 0.5 * f3;
          ws[k * 4 + 1] = 1 - 2.5 * f2 + 1.5 * f3;
          ws[k * 4 + 2] = 0.5 * f + 2 * f2 - 1.5 * f3;
          ws[k * 4 + 3] = -0.5 * f2 + 0.5 * f3;
          wd[k * 4] = (-0.5 + 2 * f - 1.5 * f2) * way;
          wd[k * 4 + 1] = (-5 * f + 4.5 * f2) * way;
          wd[k * 4 + 2] = (0.5 + 4 * f - 4.5 * f2) * way;
          wd[k * 4 + 3] = (-f + 1.5 * f2) * way;
        }
      };
      weigh(u0, columns);
      const [xs, xd, xi] = [Float64Array.from(ws), Float64Array.from(wd), Int32Array.from(at)];
      weigh(v0, rows);
      const scale = du / step;
      for (let j = 0; j < side; j++) {
        const row = at[j]!;
        const r0 = Math.max(0, row - 1) * columns;
        const r1 = row * columns;
        const r2 = Math.min(rows - 1, row + 1) * columns;
        const r3 = Math.min(rows - 1, row + 2) * columns;
        const [w0, w1, w2, w3] = [ws[j * 4]!, ws[j * 4 + 1]!, ws[j * 4 + 2]!, ws[j * 4 + 3]!];
        const [d0, d1, d2, d3] = [wd[j * 4]!, wd[j * 4 + 1]!, wd[j * 4 + 2]!, wd[j * 4 + 3]!];
        for (let i = 0; i < side; i++) {
          const c = xi[i]!;
          let [h, gx, gz] = [0, 0, 0];
          for (let q = 0; q < 4; q++) {
            const o = Math.min(columns - 1, Math.max(0, c + q - 1));
            const [a, b, e, f] = [values[r0 + o]!, values[r1 + o]!, values[r2 + o]!, values[r3 + o]!];
            const line = a * w0 + b * w1 + e * w2 + f * w3;
            h += line * xs[i * 4 + q]!;
            gx += line * xd[i * 4 + q]!;
            gz += (a * d0 + b * d1 + e * d2 + f * d3) * xs[i * 4 + q]!;
          }
          const k = j * side + i;
          height[k] = height[k]! + h;
          GX[k] = GX[k]! + gx * scale;
          GZ[k] = GZ[k]! + gz * scale;
        }
      }
    };
    if (GX.length < side * side) {
      GX = new Float32Array(side * side);
      GZ = new Float32Array(side * side);
    }
    GX.fill(0);
    GZ.fill(0);
    spread(data.heights, data.width, data.height, (s.x0 - data.x0) / COARSE, (s.z0 - data.z0) / COARSE, step / COARSE);
    if (grain <= 16) {
      // Copy the fine samples around the square into one grid. Most of the world has none.
      const i0 = Math.floor((s.x0 - data.x0) / FINE) - 1;
      const j0 = Math.floor((s.z0 - data.z0) / FINE) - 1;
      const count = Math.ceil(((side - 1) * step) / FINE) + 5;
      const around = new Float32Array(count * count);
      let any = false;
      for (let j = 0; j < count; j++) {
        for (let i = 0; i < count; i++) {
          const v = this.fine(i0 + i, j0 + j);
          around[j * count + i] = v;
          if (v !== 0) any = true;
        }
      }
      if (any) spread(around, count, count, (s.x0 - data.x0) / FINE - i0, (s.z0 - data.z0) / FINE - j0, step / FINE);
    }
    for (let k = 0; k < side * side; k++) slope[k] = Math.sqrt(GX[k]! * GX[k]! + GZ[k]! * GZ[k]!);
  }

  /** Bumps, ribs of rock and terraced fields that are too small for the map data. */
  private addDetail(s: Survey, grain: number): void {
    const { side, step, height, slope, terraced } = s;
    const [i0, j0] = [Math.floor((s.x0 - this.data.x0) / FINE), Math.floor((s.z0 - this.data.z0) / FINE)];
    const count = Math.ceil(((side - 1) * step) / FINE) + 2;
    // Shares of cropland and of water at each fine sample, blended in between.
    const crops = new Float32Array(count * count);
    const wet = new Float32Array(count * count);
    const fine = new Float32Array(count * count);
    const small = step <= 16;
    if (small) {
      for (let j = 0; j < count; j++) {
        for (let i = 0; i < count; i++) {
          const [x, z] = [this.data.x0 + (i0 + i) * FINE, this.data.z0 + (j0 + j) * FINE];
          const c = this.coverAt(x, z);
          const town = this.settled(x, z);
          crops[j * count + i] = c === Cover.Crops || this.farmed(x, z, c, town) ? 1 : c === Cover.Built || town > 0 ? 0.35 : 0;
          wet[j * count + i] = c === Cover.Water || this.lakeAt(x, z) > -1e6 ? 1 : 0;
          fine[j * count + i] = this.known(i0 + i, j0 + j);
        }
      }
    }
    const blend = (values: Float32Array, u: number, v: number): number => {
      const [i, j] = [Math.min(count - 2, Math.floor(u)), Math.min(count - 2, Math.floor(v))];
      const [f, g] = [u - i, v - j];
      const k = j * count + i;
      return (values[k]! * (1 - f) + values[k + 1]! * f) * (1 - g) + (values[k + count]! * (1 - f) + values[k + count + 1]! * f) * g;
    };
    for (let j = 0; j < side; j++) {
      const z = s.z0 + j * step;
      for (let i = 0; i < side; i++) {
        const x = s.x0 + i * step;
        const k = j * side + i;
        const steep = slope[k]!;
        const u = (x - this.data.x0) / FINE - i0;
        const v = (z - this.data.z0) / FINE - j0;
        const crop = small ? blend(crops, u, v) : 0;
        const water = small ? blend(wet, u, v) : 0;
        const rough = Math.min(1, Math.max(0, (steep - 0.1) / 0.55)) * (1 - water) * (1 - crop * 0.8);
        let h = 0;
        if (grain <= 32 && rough > 0.01) {
          // Water cuts gullies straight down every slope, and smaller ones into the sides of those.
          let [gx, gz] = [GX[k]!, GZ[k]!];
          const cut = (scale: number, seed: number, deep: number): void => {
            gully(x * scale, z * scale, gx, gz, seed);
            const tall = (deep * rough) / scale;
            h += G.h * tall;
            gx += G.x * tall * scale;
            gz += G.z * tall * scale;
          };
          const known = small ? blend(fine, u, v) : 0;
          if (known < 0.99) cut(0.0098, 300, 0.055 * (1 - known));
          if (grain <= 16) cut(0.0213, 301, 0.05);
          if (grain <= 8) cut(0.047, 302, 0.042);
          if (grain <= 4) cut(0.107, 303, 0.032);
          // Bare rock breaks along its layers.
          const cliff = Math.min(1, Math.max(0, (steep - 0.8) / 0.4)) * (grain <= 4 ? smoothstep(0.5, 0.78, valueNoise(x * 0.0083, z * 0.0083, 309) * 0.7 + valueNoise(x * 0.029, z * 0.029, 310) * 0.45) : 0);
          if (cliff > 0) {
            const even = (height[k]! + h) * 0.21 + (x * 0.6 - z * 0.8) * 0.034 + (valueNoise(x * 0.017, z * 0.017, 308) - 0.5) * 3.4;
            // No two layers are equally thick.
            const at = even + valueNoise(even * 0.61, 7.3, 317) * 1.9;
            const part = at - Math.floor(at);
            const step3 = part < 0.6 ? part * 0.45 : 0.27 + (part - 0.6) * 1.825;
            h += (step3 - part) * 4.76 * cliff * 0.7;
          }
        }
        const land = 1 - water;
        if (grain <= 4) h += (valueNoise(x * 0.131, z * 0.131, 304) - 0.5) * (0.08 + 0.95 * rough) * land;
        if (grain <= 2) h += (valueNoise(x * 0.31, z * 0.31, 305) - 0.5) * (0.05 + 0.42 * rough) * land;
        if (grain <= 1) h += (valueNoise(x * 0.71, z * 0.71, 306) - 0.5) * (0.03 + 0.14 * rough) * land;
        h += height[k]!;
        // Farmers cut steps into every slope that they plough.
        if (crop > 0.02 && grain <= 2) {
          const share = smoothstep(0.35, 0.7, crop) * smoothstep(0.06, 0.13, steep) * (1 - smoothstep(0.55, 0.8, steep));
          if (share > 0) {
            const rise = 1.5;
            const at = h / rise + (valueNoise(x * 0.012, z * 0.012, 307) - 0.5) * 1.4;
            const whole = Math.floor(at);
            const part = at - whole;
            const stepped = part < 0.74 ? part * 0.13 : 0.0962 + ((part - 0.74) / 0.26) * 0.9038;
            h += (stepped - part) * rise * share;
            terraced[k] = share;
          }
        }
        height[k] = h;
      }
    }
  }

  /** Sinks a bed for each river and slopes the land down to it. */
  private carveRivers(s: Survey): void {
    const { side, step, height, shore, bank } = s;
    const extent = (side - 1) * step;
    const most = 60 + BANKS;
    const pieces = this.riverIndex.within(s.x0 - most, s.z0 - most, s.x0 + extent + most, s.z0 + extent + most, this.pieces);
    for (const piece of pieces) {
      const r = this.rivers[lineOf(piece)]!;
      const a = sampleOf(piece);
      const [ax, az, bx, bz] = [r.x[a]!, r.z[a]!, r.x[a + 1]!, r.z[a + 1]!];
      const reach = Math.max(r.bed[a]!, r.bed[a + 1]!) + BANKS;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - s.x0) / step));
      const i1 = Math.min(side - 1, Math.floor((Math.max(ax, bx) + reach - s.x0) / step));
      const j0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach - s.z0) / step));
      const j1 = Math.min(side - 1, Math.floor((Math.max(az, bz) + reach - s.z0) / step));
      const [dx, dz] = [bx - ax, bz - az];
      const length2 = dx * dx + dz * dz || 1;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const [px, pz] = [s.x0 + i * step - ax, s.z0 + j * step - az];
          const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / length2));
          const [ex, ez] = [px - dx * t, pz - dz * t];
          const d2 = ex * ex + ez * ez;
          if (d2 > reach * reach) continue;
          const d = Math.sqrt(d2);
          const half = r.half[a]! + (r.half[a + 1]! - r.half[a]!) * t;
          const k = j * side + i;
          const gap = d - half;
          if (gap >= shore[k]!) continue;
          const bed = r.bed[a]! + (r.bed[a + 1]! - r.bed[a]!) * t;
          const level = r.level[a]! + (r.level[a + 1]! - r.level[a]!) * t;
          shore[k] = gap;
          bank[k] = d - bed;
          LEVEL[k] = level;
          HALF[k] = half;
          BED[k] = bed;
        }
      }
    }
    for (let k = 0; k < side * side; k++) {
      if (shore[k]! >= FAR) continue;
      const [level, half, bed] = [LEVEL[k]!, HALF[k]!, BED[k]!];
      if (step <= 8) {
        // Shores wander, and the water squeezes past bars of stones.
        const [x, z] = [s.x0 + (k % side) * step, s.z0 + Math.floor(k / side) * step];
        const wander = (valueNoise(x * 0.021, z * 0.021, 312) - 0.5) * 0.9 + (valueNoise(x * 0.067, z * 0.067, 313) - 0.5) * 0.35;
        shore[k] = shore[k]! + wander * half * 0.9;
        bank[k] = bank[k]! + wander * bed * 0.35;
        if (bank[k]! > shore[k]! - 0.4) bank[k] = shore[k]! - 0.4;
      }
      const [gap, out] = [shore[k]!, bank[k]!];
      if (gap < 6) s.water[k] = level;
      let h = height[k]!;
      if (gap < 0) {
        // Deepest in the middle, by about a tenth of the width.
        const f = 1 + gap / half;
        h = level - (0.35 + half * 0.11) * (1 - f * f) - 0.06;
      } else if (out < 0) {
        const f = gap / Math.max(0.5, bed - half);
        const [x, z] = [s.x0 + (k % side) * step, s.z0 + Math.floor(k / side) * step];
        h = level - 0.06 + f * 0.75 + (step <= 4 ? (valueNoise(x * 0.09, z * 0.09, 311) - 0.42) * 0.55 * Math.min(1, gap * 0.4) : 0);
      } else {
        const fade = Math.min(1, out / 3);
        h = Math.min(h, level + 0.7 + out * 1.7 + out * out * 0.06);
        h = Math.max(h, level + 0.7 - out * 0.05 * fade);
      }
      height[k] = h;
    }
  }

  /** Lays roads over the ground: level where they run, cut into the hill on one side and built up on the other. */
  private cutRoads(s: Survey, grain: number, open: OpenTunnels): void {
    const { side, step, height, gap, aside, along, road } = s;
    const extent = (side - 1) * step;
    const most = 19 + EARTHWORKS + ROAD_STEP;
    const pieces = this.roadIndex.within(s.x0 - most, s.z0 - most, s.x0 + extent + most, s.z0 + extent + most, this.pieces);
    if (pieces.length === 0) return;
    if (LOW.length < side * side) {
      LOW = new Float32Array(side * side);
      HIGH = new Float32Array(side * side);
      NEAR_LOW = new Float32Array(side * side);
      NEAR_HIGH = new Float32Array(side * side);
    }
    LOW.fill(-1e9);
    HIGH.fill(1e9);
    // Pieces come road by road, so each road can add its share to places where several meet.
    const several = lineOf(pieces[0]!) !== lineOf(pieces[pieces.length - 1]!);
    if (several) {
      if (EDGE.length < side * side) {
        const more = (): Float32Array<ArrayBuffer> => new Float32Array(side * side);
        [EDGE, TOP, SHARE, MEAN, LEAST, UTMOST] = [more(), more(), more(), more(), more(), more()];
      }
      EDGE.fill(FAR);
      SHARE.fill(0);
      MEAN.fill(0);
      LEAST.fill(1e9);
      UTMOST.fill(-1e9);
    }
    const share = (): void => {
      for (let k = 0; k < side * side; k++) {
        if (EDGE[k]! >= BLEND) continue;
        const w = (BLEND - EDGE[k]!) ** 2;
        SHARE[k] = SHARE[k]! + w;
        MEAN[k] = MEAN[k]! + w * TOP[k]!;
        LEAST[k] = Math.min(LEAST[k]!, TOP[k]!);
        UTMOST[k] = Math.max(UTMOST[k]!, TOP[k]!);
        EDGE[k] = FAR;
      }
    };
    let laying = lineOf(pieces[0]!);
    for (const piece of pieces) {
      const l = lineOf(piece);
      if (several && l !== laying) {
        share();
        laying = l;
      }
      const r = this.roads[l]!;
      const a = sampleOf(piece);
      const b = a + 1;
      const [ax, az, bx, bz] = [r.x[a]!, r.z[a]!, r.x[b]!, r.z[b]!];
      const inside = r.built[a] === Built.Tunnel || r.built[b] === Built.Tunnel;
      const bridge = r.built[a] === Built.Bridge && r.built[b] === Built.Bridge;
      const carved = inside && open.some((o) => o.road === l && a >= o.from - 1 && b <= o.to + 1);
      const reach = Math.max(r.level[a]!, r.level[b]!) + Math.max(Math.abs(r.lay[a]!), Math.abs(r.lay[b]!)) + (inside ? 1.5 : EARTHWORKS);
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - s.x0) / step));
      const i1 = Math.min(side - 1, Math.floor((Math.max(ax, bx) + reach - s.x0) / step));
      const j0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach - s.z0) / step));
      const j1 = Math.min(side - 1, Math.floor((Math.max(az, bz) + reach - s.z0) / step));
      const [dx, dz] = [bx - ax, bz - az];
      const length = Math.sqrt(dx * dx + dz * dz) || 1;
      const [hx, hz] = [dx / length, dz / length];
      const bulge = (r.bend[a]! + r.bend[b]!) * 0.25 * length * length;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const [px, pz] = [s.x0 + i * step - ax, s.z0 + j * step - az];
          const raw = px * hx + pz * hz;
          const t = Math.min(1, Math.max(0, raw / length));
          // Banks slope down below the ends of a bridge, and the space cleared for its deck stops there.
          const beyond = raw < 0 ? -raw : raw > length ? raw - length : 0;
          let spill = false;
          if (beyond > 0) {
            const past = raw < 0 ? a - 1 : b + 1;
            if (bridge) {
              if (past < 0 || past >= r.count || r.built[past] !== Built.Bridge) continue;
            } else spill = r.built[raw < 0 ? a : b] === Built.Bridge;
          }
          // Where the road bends at the end of a bridge, a wedge belongs to neither piece. It is laid as road, just under the deck.
          const wedge = spill && beyond < WEDGE ? ((r.y[b]! - r.y[a]!) / length) * (raw < 0 ? raw : raw - length) - 0.03 : 0;
          if (wedge !== 0) spill = false;
          const [ex, ez] = [px - dx * t, pz - dz * t];
          const d2 = ex * ex + ez * ez;
          if (d2 > (reach + 1) * (reach + 1)) continue;
          // The true road bows a little away from the straight line between samples.
          const left = px * hz - pz * hx;
          const bowed = left + bulge * t * (1 - t);
          const d = Math.sqrt(d2) + (left > 0 ? bowed - left : left - bowed);
          const k = j * side + i;
          const paved = r.paved[a]! + (r.paved[b]! - r.paved[a]!) * t;
          const edge = d - paved;
          const lay = (r.lay[a]! + (r.lay[b]! - r.lay[a]!) * t) * (left > 0 ? 1 : -1);
          const level = r.level[a]! + (r.level[b]! - r.level[a]!) * t + Math.max(0, lay);
          const out = Math.max(0, d - level);
          const lateral = left > 0 ? d : -d;
          let y = r.y[a]! + (r.y[b]! - r.y[a]!) * t + wedge;
          const steep = r.steep[a]! + (r.steep[b]! - r.steep[a]!) * t;
          let [low, high] = [-1e9, 1e9];
          if (spill) {
            const aways = Math.max(0, Math.abs(left) - level);
            const o = Math.sqrt(aways * aways + beyond * beyond);
            low = y - 1.3 - o * (0.7 + steep * 1.1) - o * o * 0.05;
            if (low > LOW[k]!) LOW[k] = low;
            continue;
          }
          // The hill above a tunnel is left alone.
          if (inside && !carved) continue;
          if (bridge) {
            // Another road that meets this one here on the same level keeps its own ground.
            if (gap[k]! < 0 && road[k] !== l && NEAR_LOW[k]! > -1e8 && Math.abs(NEAR_LOW[k]! - y) < 2.5) continue;
            // Keep the land clear of the deck.
            high = y - 1.3 + out * 1.2 + out * out * 0.12;
          } else {
            const lean = Math.min(level, Math.max(-level, lateral)) * (r.bank[a]! + (r.bank[b]! - r.bank[a]!) * t);
            y += lean;
            // Kerbs hold a raised bed between the carriageways.
            const median = r.median[a]!;
            if (median > 0.9 && d < median - 0.25) y += 0.24;
            // Rounded where the level ground ends, because a sharp fold would show the grid as teeth.
            const bent = (out * out) / (out + 0.9);
            low = y - bent * (0.45 + steep * 1.75) - out * out * 0.1;
            high = y + bent * (0.55 + steep * 1.95) + out * out * 0.1;
            // Ploughs leave walls of snow, which fall away again on the valley side.
            const drift = r.drift[a]! + (r.drift[b]! - r.drift[a]!) * t;
            if (drift > 0.05 && out > 0) {
              const face = Math.min(1, out / 1.3);
              const wall = y + drift * face * face * (3 - 2 * face) - Math.max(0, out - 2.6) * 0.85;
              low = Math.max(low, wall);
              high = Math.max(high, wall);
            }
          }
          if (low > LOW[k]!) LOW[k] = low;
          if (high < HIGH[k]!) HIGH[k] = high;
          if (several && !bridge && edge < BLEND && edge < EDGE[k]!) {
            EDGE[k] = edge;
            TOP[k] = y;
          }
          if (edge < gap[k]!) {
            gap[k] = edge;
            aside[k] = lateral;
            along[k] = (a + t) * ROAD_STEP;
            road[k] = l;
            NEAR_LOW[k] = low;
            NEAR_HIGH[k] = high;
          }
        }
      }
    }
    if (several) share();
    if (grain > 16) return;
    for (let k = 0; k < side * side; k++) {
      if (LOW[k]! < -1e8 && HIGH[k]! > 1e8) continue;
      const [low, high] = [LOW[k]!, HIGH[k]!];
      let h = height[k]!;
      const l = road[k]!;
      if (low <= high) h = Math.min(high, Math.max(low, h));
      else h = (low + high) / 2;
      // The nearest road always gets its own level ground.
      if (l >= 0) h = Math.min(NEAR_HIGH[k]!, Math.max(NEAR_LOW[k]!, h));
      // Roads that meet run into each other without a step.
      if (several && SHARE[k]! > 0 && UTMOST[k]! > LEAST[k]! && UTMOST[k]! - LEAST[k]! < 1.2 && NEAR_LOW[k]! > -1e8) h = MEAN[k]! / SHARE[k]!;
      if (l >= 0 && grain <= 1 && gap[k]! < 2.5) {
        const r = this.roads[l]!;
        const a = Math.min(r.count - 1, Math.round(along[k]! / ROAD_STEP));
        const kind = r.kind[a]!;
        const [x, z] = [s.x0 + (k % side) * step, s.z0 + Math.floor(k / side) * step];
        if (r.built[a] === Built.Open) h += wear(kind, x, z, gap[k]!, Math.abs(aside[k]!));
      }
      height[k] = h;
    }
  }
}

/** Unevenness that weather and lorries leave in a road. */
function wear(kind: number, x: number, z: number, gap: number, across: number): number {
  if (kind <= RoadKind.FourLane) return 0;
  const inside = smoothstep(0.4, -0.3, gap);
  if (kind === RoadKind.Highway || kind === RoadKind.Hill) {
    // Potholes come in bad stretches.
    const bad = smoothstep(0.62, 0.78, valueNoise(x * 0.011, z * 0.011, 321)) * (kind === RoadKind.Hill ? 1 : 0.5);
    const hole = smoothstep(0.7, 0.85, valueNoise(x * 0.42, z * 0.42, 322));
    return (-0.09 * hole * bad + (valueNoise(x * 0.21, z * 0.21, 323) - 0.5) * 0.045 * (kind === RoadKind.Hill ? 1 : 0.6)) * inside;
  }
  const bumps = (valueNoise(x * 0.33, z * 0.33, 324) - 0.5) * 0.16 + (valueNoise(x * 0.77, z * 0.77, 325) - 0.5) * 0.09;
  // Wheels wear two lines into soft ground.
  const rut = kind === RoadKind.Track ? smoothstep(0.42, 0.1, Math.abs(across - 0.82)) * -0.09 : 0;
  return (bumps * (kind === RoadKind.Track ? 1.15 : 1) + rut) * smoothstep(1.2, 0, gap);
}

/** Result of the last call to `gully`: height from about -1 to 1, and its steepness per cell. */
const G = { h: 0, x: 0, z: 0 };

/**
 * Furrows that run along a slope, one or so to a cell. Each cell draws stripes across the slope from a point of its own,
 * and overlapping cells blend, so that furrows start, join and end as they do on real hillsides.
 */
function gully(u: number, v: number, gx: number, gz: number, seed: number): void {
  const l = Math.sqrt(gx * gx + gz * gz) + 1e-6;
  const [sx, sz] = [-gz / l, gx / l];
  const [iu, iv] = [Math.floor(u), Math.floor(v)];
  let [sum, weights, along] = [0, 0, 0];
  for (let b = iv - 1; b <= iv + 1; b++) {
    for (let a = iu - 1; a <= iu + 1; a++) {
      const px = u - a - 0.2 - hash2(a, b, seed) * 0.6;
      const pz = v - b - 0.2 - hash2(a, b, seed + 40) * 0.6;
      const near = 1 - (px * px + pz * pz) / 1.44;
      if (near <= 0) continue;
      const w = near * near;
      const phase = (px * sx + pz * sz) * 1.15 + hash2(a, b, seed + 80);
      const t = phase - Math.floor(phase);
      const q = t * (1 - t);
      // Close to a cosine, but made only of products.
      sum += w * (1 - 32 * q * q);
      along += w * -64 * q * (1 - 2 * t);
      weights += w;
    }
  }
  G.h = sum / weights;
  G.x = (along / weights) * 1.15 * sx;
  G.z = (along / weights) * 1.15 * sz;
}

const PATCH = new Float32Array(16);
const MOST = 264 * 264;
const LEVEL = new Float32Array(MOST);
const HALF = new Float32Array(MOST);
const BED = new Float32Array(MOST);
let GX = new Float32Array(MOST);
let GZ = new Float32Array(MOST);
let LOW = new Float32Array(MOST);
let HIGH = new Float32Array(MOST);
let NEAR_LOW = new Float32Array(MOST);
let NEAR_HIGH = new Float32Array(MOST);
let EDGE = new Float32Array(MOST);
let TOP = new Float32Array(MOST);
let SHARE = new Float32Array(MOST);
let MEAN = new Float32Array(MOST);
let LEAST = new Float32Array(MOST);
let UTMOST = new Float32Array(MOST);
