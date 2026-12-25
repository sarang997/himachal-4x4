import { FAR, ROAD_STEP, TILE, type Land } from '@switchback/world';
import { paint } from './painter.ts';

/** Cells along one side of every square that is drawn, whatever its size. */
export const SQUARE = 64;
/** Squares are made four at a time, because the four that share a coarser one always appear together. */
export const GRID = SQUARE * 2;
/** Texels along one side: two for each cell, with both edges included. */
export const TEXELS = GRID * 2 + 1;
/** Level 0 squares are 64 m wide, and each level after it is twice as wide. */
export const LEVELS = 8;
/** Levels that carry the lines and wear of roads. Further away a road is only a colour. */
export const ROAD_LEVELS = 3;
export const sizeOf = (level: number): number => TILE * 2 ** level;

/** Everything that the graphics card needs to draw four squares of land. */
export interface TileImage {
  /** Height at each corner of the grid, followed by the height that the next coarser tile has there. */
  readonly heights: Float32Array<ArrayBuffer>;
  /** Red, green, blue and snowiness. */
  readonly colour: Uint8Array<ArrayBuffer>;
  /** Shares of rock, stones, earth and needles, one texel for each corner of the grid. */
  readonly ground: Uint8Array<ArrayBuffer>;
  /** Slope toward +X and +Z, open sky and height of water above the ground. */
  readonly shape: Uint8Array<ArrayBuffer>;
  /** Metres left of the middle, along it and outside the edge of the road, and its kind, as half floats. */
  readonly road: Uint16Array<ArrayBuffer> | null;
  /** Lowest and highest point of each of the four squares, by row and then column. */
  readonly low: readonly number[];
  readonly high: readonly number[];
}

/** Finest detail that a level shows, in metres. Half a cell, because colours and slopes are finer than the grid. */
const grainOf = (level: number): number => Math.max(1, 2 ** level / 2);

/** Road distances are stored from a whole number of these, so that painted dashes carry on from tile to tile. */
const ALONG = 36;

const HALF = new Float32Array(1);
const BITS = new Uint32Array(HALF.buffer);
/** Packs a number into sixteen bits. */
export function toHalf(value: number): number {
  HALF[0] = value;
  const f = BITS[0]!;
  const sign = (f >>> 16) & 0x8000;
  const exponent = ((f >>> 23) & 0xff) - 112;
  if (exponent <= 0) return sign;
  if (exponent >= 31) return sign | 0x7bff;
  const packed = (exponent << 10) | ((f >>> 13) & 0x3ff);
  return sign | (packed + ((f >>> 12) & 1));
}

/** Makes the four squares of a level that lie inside square (tx, tz) of the level above it. */
export function makeTile(land: Land, level: number, tx: number, tz: number): TileImage {
  const size = sizeOf(level + 1);
  const step = size / (TEXELS - 1);
  const side = TEXELS + 2;
  const s = land.survey(tx * size - step, tz * size - step, step, side, grainOf(level));
  const { height } = s;
  const { colour, ground: fine } = paint(land, s, Math.min(1, Math.max(0, level - 2)), level < ROAD_LEVELS);
  const ground = halved(fine);

  const shape = new Uint8Array(TEXELS * TEXELS * 4);
  for (let j = 0; j < TEXELS; j++) {
    for (let i = 0; i < TEXELS; i++) {
      const k = (j + 1) * side + i + 1;
      const o = (j * TEXELS + i) * 4;
      const [l, r, u, d] = [height[k - 1]!, height[k + 1]!, height[k - side]!, height[k + side]!];
      const nx = (l - r) / (2 * step);
      const nz = (u - d) / (2 * step);
      const n = Math.sqrt(1 + nx * nx + nz * nz);
      shape[o] = (nx / n) * 127 + 128;
      shape[o + 1] = (nz / n) * 127 + 128;
      // Ground that curves upward around a place hides part of the sky.
      const h = height[k]!;
      const curve = (l + r + u + d - 4 * h) / step;
      shape[o + 2] = Math.min(255, 158 + 77 / (1 + Math.max(0, curve) * 1.6) - Math.min(0, curve) * 60);
      shape[o + 3] = Math.min(255, Math.max(0, (s.water[k]! - h) * 80 + 100));
    }
  }

  const n = GRID + 1;
  const heights = new Float32Array(n * n * 2);
  const low = [Infinity, Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity, -Infinity];
  const cell = size / GRID;
  const half = GRID / 2 + 1;
  const coarse = land.survey(tx * size, tz * size, cell * 2, half, grainOf(level + 1)).height;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const h = height[(j * 2 + 1) * side + i * 2 + 1]!;
      const [a, b] = [i >> 1, j >> 1];
      const k = b * half + a;
      // Corners in the middle of a coarser edge or diagonal lie on its line.
      const above = i & 1 ? (j & 1 ? (coarse[k + 1]! + coarse[k + half]!) / 2 : (coarse[k]! + coarse[k + 1]!) / 2) : j & 1 ? (coarse[k]! + coarse[k + half]!) / 2 : coarse[k]!;
      const o = (j * n + i) * 2;
      heights[o] = h;
      heights[o + 1] = above;
      // Corners on the seams belong to more than one square.
      for (let q = 0; q < 4; q++) {
        if ((q & 1 ? i < SQUARE : i > SQUARE) || (q >> 1 ? j < SQUARE : j > SQUARE)) continue;
        low[q] = Math.min(low[q]!, h, above);
        high[q] = Math.max(high[q]!, h, above);
      }
    }
  }

  let road: Uint16Array<ArrayBuffer> | null = null;
  if (level < ROAD_LEVELS) {
    const from = new Map<number, number>();
    for (let k = 0; k < side * side; k++) {
      if (s.gap[k]! >= FAR) continue;
      const l = s.road[k]!;
      from.set(l, Math.min(from.get(l) ?? Infinity, s.along[k]!));
    }
    if (from.size > 0) {
      road = new Uint16Array(TEXELS * TEXELS * 4);
      for (let j = 0; j < TEXELS; j++) {
        for (let i = 0; i < TEXELS; i++) {
          const k = (j + 1) * side + i + 1;
          const o = (j * TEXELS + i) * 4;
          const gap = s.gap[k]!;
          if (gap >= FAR) {
            road[o + 2] = NOWHERE;
            continue;
          }
          const l = s.road[k]!;
          const line = land.roads[l]!;
          const a = Math.min(line.count - 1, Math.round(s.along[k]! / ROAD_STEP));
          road[o] = toHalf(s.aside[k]!);
          road[o + 1] = toHalf(s.along[k]! - Math.floor(from.get(l)! / ALONG) * ALONG);
          road[o + 2] = toHalf(gap);
          const [first, last] = unpainted(land, l);
          road[o + 3] = toHalf(line.kind[a]! + (a < first || a >= line.count - last ? NO_LINES : 0));
        }
      }
    }
  }
  return { heights, colour: colour as Uint8Array<ArrayBuffer>, ground, shape, road, low, high };
}

const NOWHERE = toHalf(80);
/** Added to the kind of a road where nothing is painted on it. */
const NO_LINES = 0.25;

const mouths = new WeakMap<Land, Map<number, readonly [number, number]>>();
/** How many samples at the start and at the end of a road lie on the road that it joins. Only the larger road has lines there. */
function unpainted(land: Land, l: number): readonly [number, number] {
  let known = mouths.get(land);
  if (!known) mouths.set(land, known = new Map());
  const old = known.get(l);
  if (old) return old;
  const line = land.roads[l]!;
  const { start, end } = land.data.roads[l]!;
  const reach = (join: readonly [number, number] | null, from: number, way: 1 | -1): number => {
    const other = join && join[0] !== l ? land.roads[join[0]] : undefined;
    // Where one road simply carries on as another, the lines carry on too.
    if (!join || !other || join[1] < 12 || join[1] > other.count - 13) return 0;
    let n = 0;
    for (; n < 60 && n < line.count; n++) {
      const i = from + n * way;
      let least = Infinity;
      for (let k = Math.max(0, join[1] - 90); k < Math.min(other.count, join[1] + 90); k++) least = Math.min(least, Math.hypot(other.x[k]! - line.x[i]!, other.z[k]! - line.z[i]!) - other.paved[k]!);
      if (least > line.paved[i]! * 0.5 + 0.8) break;
    }
    return n;
  };
  const made = [reach(start, 0, 1), reach(end, line.count - 1, -1)] as const;
  known.set(l, made);
  return made;
}

/** Averages shares of ground down to one texel for each corner of the grid. */
function halved(fine: Uint8Array): Uint8Array<ArrayBuffer> {
  const n = GRID + 1;
  const out = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const [l, r, u, d] = [Math.max(0, i * 2 - 1), Math.min(TEXELS - 1, i * 2 + 1), Math.max(0, j * 2 - 1), Math.min(TEXELS - 1, j * 2 + 1)];
      for (let c = 0; c < 4; c++) {
        const at = (x: number, y: number): number => fine[(y * TEXELS + x) * 4 + c]!;
        out[(j * n + i) * 4 + c] = (at(i * 2, j * 2) * 2 + at(l, j * 2) + at(r, j * 2) + at(i * 2, u) + at(i * 2, d)) / 6;
      }
    }
  }
  return out;
}
