import type { Land } from '@switchback/world';

/** Samples along one side of a shade map. */
export const SHADE_SIDE = 512;
/** Metres between samples of the near and the far map. */
export const SHADE_STEP = [12, 64] as const;

export interface ShadeJob {
  readonly layer: 0 | 1;
  /** World position of the middle. */
  readonly x: number;
  readonly z: number;
  /** Directions toward the sun now and a little later. Below the horizon there is no sunlight. */
  readonly now: readonly [number, number, number];
  readonly next: readonly [number, number, number];
}

interface Relief { x: number; z: number; heights: Float32Array; sky: Uint8Array }

/** Works out which land lies in the shadow of mountains as the sun moves, and how much sky each valley sees. */
export class HillShade {
  private readonly land: Land;
  private readonly relief: (Relief | null)[] = [null, null];

  constructor(land: Land) {
    this.land = land;
  }

  /** Sunlight now, sunlight later and open sky, one byte each. */
  cast({ layer, x, z, now, next }: ShadeJob): Uint8Array<ArrayBuffer> {
    let relief = this.relief[layer]!;
    if (!relief || relief.x !== x || relief.z !== z) this.relief[layer] = relief = this.measure(layer, x, z);
    const out = new Uint8Array(SHADE_SIDE * SHADE_SIDE * 4);
    this.sweep(relief.heights, SHADE_STEP[layer], now, out, 0);
    this.sweep(relief.heights, SHADE_STEP[layer], next, out, 1);
    for (let k = 0; k < relief.sky.length; k++) {
      out[k * 4 + 2] = relief.sky[k]!;
      out[k * 4 + 3] = 255;
    }
    return out;
  }

  private measure(layer: 0 | 1, x: number, z: number): Relief {
    const n = SHADE_SIDE;
    const step = SHADE_STEP[layer];
    const heights = new Float32Array(n * n);
    const [x0, z0] = [x - (n / 2) * step, z - (n / 2) * step];
    const part = 128;
    for (let b = 0; b < n; b += part) {
      for (let a = 0; a < n; a += part) {
        const { height } = this.land.survey(x0 + a * step, z0 + b * step, step, part, layer === 0 ? 16 : 64);
        for (let j = 0; j < part; j++) heights.set(height.subarray(j * part, (j + 1) * part), (b + j) * n + a);
      }
    }
    // Places below the average of their surroundings see less sky.
    const sky = new Uint8Array(n * n);
    const [close, wide] = [blurred(heights, 3), blurred(heights, 11)];
    for (let k = 0; k < sky.length; k++) {
      const hidden = Math.max(0, close[k]! - heights[k]!) / (step * 3) + Math.max(0, wide[k]! - heights[k]!) / (step * 7);
      // Light thrown back by the opposite slope makes up for part of it.
      sky[k] = 255 * Math.max(0.54, 1 - hidden * 0.54);
    }
    return { x, z, heights, sky };
  }

  /** Carries the edge of every shadow across the land, one row at a time away from the sun. */
  private sweep(heights: Float32Array, step: number, sun: readonly [number, number, number], out: Uint8Array, channel: number): void {
    const n = SHADE_SIDE;
    const [sx, sy, sz] = sun;
    const flat = Math.sqrt(sx * sx + sz * sz);
    if (sy <= 0.004) {
      for (let k = 0; k < n * n; k++) out[k * 4 + channel] = 0;
      return;
    }
    // Rows run across the axis that the sun mostly shines along.
    const alongX = Math.abs(sx) >= Math.abs(sz);
    const main = alongX ? sx : sz;
    const drift = (alongX ? sz : sx) / Math.abs(main);
    const drop = ((step * flat) / Math.abs(main)) * (sy / flat);
    const [stride, across] = alongX ? [1, n] : [n, 1];
    let before = new Float32Array(n).fill(-1e9);
    let here = new Float32Array(n);
    const soft = Math.max(drop * 1.4, step * 0.09);
    // A sun that is only just up lights the land weakly.
    const strength = 255 * Math.min(1, sy / 0.05);
    for (let row = 0; row < n; row++) {
      const r = main > 0 ? n - 1 - row : row;
      for (let c = 0; c < n; c++) {
        const from = Math.min(n - 1.001, Math.max(0, c + drift));
        const i = Math.floor(from);
        const f = from - i;
        const edge = before[i]! + (before[i + 1]! - before[i]!) * f - drop;
        const k = r * stride + c * across;
        const h = heights[k]!;
        const lit = Math.min(1, Math.max(0, (h - edge) / soft + 0.5));
        out[k * 4 + channel] = strength * lit * lit * (3 - 2 * lit);
        here[c] = Math.max(h, edge);
      }
      [before, here] = [here, before];
    }
  }
}

function blurred(values: Float32Array, reach: number): Float32Array {
  const n = SHADE_SIDE;
  const width = reach * 2 + 1;
  const once = (from: Float32Array, stride: number, across: number): Float32Array => {
    const out = new Float32Array(n * n);
    for (let r = 0; r < n; r++) {
      const at = (c: number): number => from[r * across + Math.min(n - 1, Math.max(0, c)) * stride]!;
      let sum = 0;
      for (let c = -reach; c <= reach; c++) sum += at(c);
      for (let c = 0; c < n; c++) {
        out[r * across + c * stride] = sum / width;
        sum += at(c + reach + 1) - at(c - reach);
      }
    }
    return out;
  };
  return once(once(values, 1, n), n, 1);
}
