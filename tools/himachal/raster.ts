/** Real heights and land cover, resampled onto the game's square grid. */
import { readFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { CACHE, LAND_PER_DEGREE, REGION } from './fetch.ts';
import { HEIGHT_SCALE, toReal } from './geo.ts';

/** Metres between samples of the stored height grid. */
export const GRID = 16;

export interface Grid {
  /** Position of the first sample. */
  readonly x0: number;
  readonly z0: number;
  readonly width: number;
  readonly height: number;
}

const [WEST, SOUTH, EAST, NORTH] = REGION;
const DEM = 1200;

function floats(url: URL): Float32Array {
  const raw = readFileSync(url);
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}

/** Copernicus heights in real metres at any real place. */
export class RealHeights {
  private readonly tiles: Float32Array[] = [];

  constructor() {
    for (let lat = SOUTH; lat < NORTH; lat++) for (let lon = WEST; lon < EAST; lon++) this.tiles.push(floats(new URL(`heights/N${lat}E${lon}.f32`, CACHE)));
  }

  private cell(row: number, column: number): number {
    // Rows run south from the northern edge of the region.
    const r = Math.min((NORTH - SOUTH) * DEM - 1, Math.max(0, row));
    const c = Math.min((EAST - WEST) * DEM - 1, Math.max(0, column));
    const tile = (NORTH - SOUTH - 1 - Math.floor(r / DEM)) * (EAST - WEST) + Math.floor(c / DEM);
    return this.tiles[tile]![(r % DEM) * DEM + (c % DEM)]!;
  }

  at(lat: number, lon: number): number {
    const r = (NORTH - lat) * DEM - 0.5;
    const c = (lon - WEST) * DEM;
    const [r0, c0] = [Math.floor(r), Math.floor(c)];
    const [fr, fc] = [r - r0, c - c0];
    return (this.cell(r0, c0) * (1 - fc) + this.cell(r0, c0 + 1) * fc) * (1 - fr) + (this.cell(r0 + 1, c0) * (1 - fc) + this.cell(r0 + 1, c0 + 1) * fc) * fr;
  }
}

/** ESA WorldCover class at any real place. */
export class RealLand {
  private readonly tiles = new Map<string, Uint8Array>();

  constructor() {
    for (let lat = Math.floor(SOUTH / 3) * 3; lat < NORTH; lat += 3) {
      for (let lon = Math.floor(WEST / 3) * 3; lon < EAST; lon += 3) this.tiles.set(`${lat},${lon}`, readFileSync(new URL(`land/N${lat}E${lon}.u8`, CACHE)));
    }
  }

  at(lat: number, lon: number): number {
    const [a, o] = [Math.floor(lat / 3) * 3, Math.floor(lon / 3) * 3];
    const n = LAND_PER_DEGREE * 3;
    const row = Math.min(n - 1, Math.floor((a + 3 - lat) * LAND_PER_DEGREE));
    return this.tiles.get(`${a},${o}`)?.[row * n + Math.min(n - 1, Math.floor((lon - o) * LAND_PER_DEGREE))] ?? 0;
  }
}

/** Heights in game metres. Each sample averages the real ground that it stands for. */
export function gameHeights(real: RealHeights, grid: Grid): Float32Array {
  const out = new Float32Array(grid.width * grid.height);
  const parts = 3;
  for (let j = 0; j < grid.height; j++) {
    const lats = Array.from({ length: parts }, (_, k) => toReal(0, grid.z0 + (j + (k + 0.5) / parts - 0.5) * GRID).lat);
    for (let i = 0; i < grid.width; i++) {
      let sum = 0;
      for (let k = 0; k < parts; k++) {
        const { lon } = toReal(grid.x0 + (i + (k + 0.5) / parts - 0.5) * GRID, 0);
        for (const lat of lats) sum += real.at(lat, lon);
      }
      out[j * grid.width + i] = sum / (parts * parts * HEIGHT_SCALE);
    }
  }
  return out;
}

export function gameLand(real: RealLand, grid: Grid): Uint8Array {
  const out = new Uint8Array(grid.width * grid.height);
  for (let j = 0; j < grid.height; j++) {
    const { lat } = toReal(0, grid.z0 + j * GRID);
    for (let i = 0; i < grid.width; i++) out[j * grid.width + i] = real.at(lat, toReal(grid.x0 + i * GRID, 0).lon);
  }
  return out;
}

/** Writes an RGB picture, for looking at the result. */
export function png(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  const chunk = (type: string, body: Buffer): Buffer => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
