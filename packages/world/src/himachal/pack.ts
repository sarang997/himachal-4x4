/**
 * The file that the Himachal world is rebuilt from: real heights and land cover on a coarse grid, finer ones near the
 * roads, and the lines of roads and rivers. `tools/himachal/bake.ts` writes it, and the game reads it.
 */

/** Metres between samples of the coarse grid, and of the fine blocks near roads. */
export const COARSE = 64;
export const FINE = 16;
/** Fine samples along one side of a block, which is 1,024 m. */
export const BLOCK = 64;
export const BLOCK_SIZE = BLOCK * FINE;
/** Metres per stored step of height. */
const COARSE_UNIT = 1 / 40;
const FINE_UNIT = 1 / 10;

export const FORMAT = 1;

/** Kinds of road, widest first. */
export const RoadKind = { Expressway: 0, FourLane: 1, Highway: 2, Hill: 3, Rough: 4, Track: 5 } as const;
export type RoadKindId = (typeof RoadKind)[keyof typeof RoadKind];
export const Built = { Open: 0, Bridge: 1, Tunnel: 2 } as const;
export type BuiltId = (typeof Built)[keyof typeof Built];

/** A road or trail, sampled at even spacing. */
export interface RoadData {
  readonly id: string;
  readonly name: string;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  readonly kind: Uint8Array;
  readonly built: Uint8Array;
  /** Real kilometres from the start of the road. */
  readonly km: Float32Array;
  /** Road and sample that each end joins, if any. */
  readonly start: readonly [number, number] | null;
  readonly end: readonly [number, number] | null;
}

export interface RiverData {
  readonly name: string;
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Height of the water. */
  readonly level: Float64Array;
  /** Half the width of the water, and of the stony bed around it. */
  readonly half: Float32Array;
  readonly bed: Float32Array;
}

export interface LakeData {
  readonly level: number;
  /** Runs of coarse rows as [z, from x, to x], on the fine grid. */
  readonly rows: Int32Array;
}

export interface PlaceData {
  readonly name: string;
  readonly kind: 'city' | 'town' | 'village' | 'sight' | 'pass';
  readonly x: number;
  readonly z: number;
  /** Where the road passes closest, as road and sample. */
  readonly road: number;
  readonly sample: number;
}

export interface WorldData {
  readonly version: number;
  readonly x0: number;
  readonly z0: number;
  /** Samples of the coarse grid. */
  readonly width: number;
  readonly height: number;
  readonly heights: Float32Array;
  readonly land: Uint8Array;
  /** Blocks of the fine grid by number, as block row times blocks across plus block column. */
  readonly blocks: ReadonlyMap<number, { readonly heights: Float32Array; readonly land: Uint8Array }>;
  readonly blocksAcross: number;
  readonly roads: readonly RoadData[];
  readonly rivers: readonly RiverData[];
  readonly lakes: readonly LakeData[];
  readonly places: readonly PlaceData[];
}

/** Metres between the samples of a road, and of a river. */
export const ROAD_STEP = 4;
export const RIVER_STEP = 16;

/** Grows as numbers are written. All of them are whole, and most are small. */
class Writer {
  private bytes = new Uint8Array(1 << 20);
  private at = 0;

  byte(v: number): void {
    if (this.at === this.bytes.length) {
      const next = new Uint8Array(this.at * 2);
      next.set(this.bytes);
      this.bytes = next;
    }
    this.bytes[this.at++] = v;
  }

  /** Small numbers of either sign take one byte. */
  whole(v: number): void {
    let u = v < 0 ? -v * 2 - 1 : v * 2;
    while (u >= 128) {
      this.byte((u % 128) + 128);
      u = Math.floor(u / 128);
    }
    this.byte(u);
  }

  /** Two streams of bytes for each list, because the high halves are nearly all alike. */
  planes(values: ArrayLike<number>): void {
    const n = values.length;
    for (let i = 0; i < n; i++) this.byte(zig(values[i]!) & 255);
    for (let i = 0; i < n; i++) this.byte(zig(values[i]!) >> 8);
  }

  /** Slowly changing numbers, stored as how much their change changes. */
  smooth(values: ArrayLike<number>, unit: number): void {
    let [a, b] = [0, 0];
    this.whole(values.length);
    for (let i = 0; i < values.length; i++) {
      const v = Math.round(values[i]! / unit);
      this.whole(v - 2 * a + b);
      b = a;
      a = v;
    }
  }

  /** Long stretches of the same value. */
  runs(values: ArrayLike<number>): void {
    this.whole(values.length);
    for (let i = 0; i < values.length;) {
      let j = i;
      while (j < values.length && values[j] === values[i]) j++;
      this.whole(values[i]!);
      this.whole(j - i);
      i = j;
    }
  }

  raw(values: Uint8Array): void {
    for (const v of values) this.byte(v);
  }

  text(value: string): void {
    const bytes = new TextEncoder().encode(value);
    this.whole(bytes.length);
    this.raw(bytes);
  }

  done(): Uint8Array {
    return this.bytes.slice(0, this.at);
  }
}

class Reader {
  private readonly bytes: Uint8Array;
  private at = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  byte(): number {
    return this.bytes[this.at++]!;
  }

  whole(): number {
    let [u, scale] = [0, 1];
    for (;;) {
      const b = this.byte();
      u += (b & 127) * scale;
      if (b < 128) break;
      scale *= 128;
    }
    return u % 2 ? -(u + 1) / 2 : u / 2;
  }

  planes(n: number): Int32Array {
    const out = new Int32Array(n);
    for (let i = 0; i < n; i++) out[i] = this.bytes[this.at + i]! | (this.bytes[this.at + n + i]! << 8);
    this.at += n * 2;
    for (let i = 0; i < n; i++) out[i] = out[i]! & 1 ? -((out[i]! + 1) >> 1) : out[i]! >> 1;
    return out;
  }

  smooth(unit: number): Float64Array {
    const n = this.whole();
    const out = new Float64Array(n);
    let [a, b] = [0, 0];
    for (let i = 0; i < n; i++) {
      const v = this.whole() + 2 * a - b;
      out[i] = v * unit;
      b = a;
      a = v;
    }
    return out;
  }

  runs(): Uint8Array {
    const out = new Uint8Array(this.whole());
    for (let i = 0; i < out.length;) {
      const v = this.whole();
      const n = this.whole();
      out.fill(v, i, i + n);
      i += n;
    }
    return out;
  }

  raw(n: number): Uint8Array {
    const out = this.bytes.slice(this.at, this.at + n);
    this.at += n;
    return out;
  }

  text(): string {
    return new TextDecoder().decode(this.raw(this.whole()));
  }
}

const zig = (v: number): number => (v < 0 ? -v * 2 - 1 : v * 2);

/** Guesses each sample from the ones before it, so that only surprises are stored. */
function surprises(values: Int32Array, width: number): Int32Array {
  const out = new Int32Array(values.length);
  for (let k = 0; k < values.length; k++) {
    const i = k % width;
    const left = i > 0 ? values[k - 1]! : 0;
    const up = k >= width ? values[k - width]! : 0;
    const corner = i > 0 && k >= width ? values[k - width - 1]! : 0;
    out[k] = values[k]! - (i === 0 ? up : k < width ? left : left + up - corner);
  }
  return out;
}

function undo(values: Int32Array, width: number): Int32Array {
  for (let k = 0; k < values.length; k++) {
    const i = k % width;
    const left = i > 0 ? values[k - 1]! : 0;
    const up = k >= width ? values[k - width]! : 0;
    const corner = i > 0 && k >= width ? values[k - width - 1]! : 0;
    values[k] = values[k]! + (i === 0 ? up : k < width ? left : left + up - corner);
  }
  return values;
}

const quantised = (values: Float32Array, unit: number): Int32Array => Int32Array.from(values, (v) => Math.round(v / unit));

export function encodeWorld(world: WorldData): Uint8Array {
  const w = new Writer();
  for (const v of [FORMAT, world.version, world.x0, world.z0, world.width, world.height, world.blocksAcross]) w.whole(v);
  w.planes(surprises(quantised(world.heights, COARSE_UNIT), world.width));
  w.raw(world.land);
  w.whole(world.blocks.size);
  let before = 0;
  for (const [number] of world.blocks) {
    w.whole(number - before);
    before = number;
  }
  for (const { heights } of world.blocks.values()) w.planes(quantised(heights, FINE_UNIT));
  for (const { land } of world.blocks.values()) w.raw(land);
  w.whole(world.roads.length);
  for (const r of world.roads) {
    w.text(r.id);
    w.text(r.name);
    for (const end of [r.start, r.end]) {
      w.whole(end ? end[0] : -1);
      w.whole(end ? end[1] : -1);
    }
    w.smooth(r.x, 1 / 64);
    w.smooth(r.z, 1 / 64);
    w.smooth(r.y, 1 / 64);
    w.smooth(r.km, 1 / 32);
    w.runs(r.kind);
    w.runs(r.built);
  }
  w.whole(world.rivers.length);
  for (const r of world.rivers) {
    w.text(r.name);
    w.smooth(r.x, 1 / 16);
    w.smooth(r.z, 1 / 16);
    w.smooth(r.level, 1 / 32);
    w.smooth(r.half, 1 / 16);
    w.smooth(r.bed, 1 / 16);
  }
  w.whole(world.lakes.length);
  for (const l of world.lakes) {
    w.whole(Math.round(l.level * 32));
    w.smooth(l.rows, 1);
  }
  w.whole(world.places.length);
  for (const p of world.places) {
    w.text(p.name);
    w.text(p.kind);
    for (const v of [p.x, p.z, p.road, p.sample]) w.whole(Math.round(v));
  }
  return w.done();
}

export function decodeWorld(bytes: Uint8Array): WorldData {
  const r = new Reader(bytes);
  const [format, version, x0, z0, width, height, blocksAcross] = Array.from({ length: 7 }, () => r.whole()) as [number, number, number, number, number, number, number];
  if (format !== FORMAT) throw new Error(`The world file has format ${format}, not ${FORMAT}`);
  const heights = Float32Array.from(undo(r.planes(width * height), width), (v) => v * COARSE_UNIT);
  const land = r.raw(width * height);
  const count = r.whole();
  const numbers: number[] = [];
  for (let i = 0, at = 0; i < count; i++) numbers.push(at += r.whole());
  const cells = BLOCK * BLOCK;
  const fine = numbers.map(() => Float32Array.from(r.planes(cells), (v) => v * FINE_UNIT));
  const covers = numbers.map(() => r.raw(cells));
  const join = (): [number, number] | null => {
    const [road, sample] = [r.whole(), r.whole()];
    return road < 0 ? null : [road, sample];
  };
  const roads = Array.from({ length: r.whole() }, (): RoadData => ({
    id: r.text(), name: r.text(), start: join(), end: join(), x: r.smooth(1 / 64), z: r.smooth(1 / 64), y: r.smooth(1 / 64), km: Float32Array.from(r.smooth(1 / 32)), kind: r.runs(), built: r.runs(),
  }));
  const rivers = Array.from({ length: r.whole() }, (): RiverData => ({
    name: r.text(), x: r.smooth(1 / 16), z: r.smooth(1 / 16), level: r.smooth(1 / 32), half: Float32Array.from(r.smooth(1 / 16)), bed: Float32Array.from(r.smooth(1 / 16)),
  }));
  const lakes = Array.from({ length: r.whole() }, (): LakeData => ({ level: r.whole() / 32, rows: Int32Array.from(r.smooth(1)) }));
  const places = Array.from({ length: r.whole() }, (): PlaceData => ({ name: r.text(), kind: r.text() as PlaceData['kind'], x: r.whole(), z: r.whole(), road: r.whole(), sample: r.whole() }));
  return { version, x0, z0, width, height, heights, land, blocks: new Map(numbers.map((n, i) => [n, { heights: fine[i]!, land: covers[i]! }])), blocksAcross, roads, rivers, lakes, places };
}
