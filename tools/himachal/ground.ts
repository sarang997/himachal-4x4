/** The game's height grid, with the lookups that rivers and roads need while they are being laid. */
import { GRID, type Grid } from './raster.ts';

export class Ground {
  readonly grid: Grid;
  readonly heights: Float32Array;

  constructor(grid: Grid, heights: Float32Array) {
    this.grid = grid;
    this.heights = heights;
  }

  index(x: number, z: number): number {
    const i = Math.min(this.grid.width - 1, Math.max(0, Math.round((x - this.grid.x0) / GRID)));
    const j = Math.min(this.grid.height - 1, Math.max(0, Math.round((z - this.grid.z0) / GRID)));
    return j * this.grid.width + i;
  }

  /** Height between samples, blended in straight lines. */
  at(x: number, z: number): number {
    const { width, height, x0, z0 } = this.grid;
    const u = Math.min(width - 1.001, Math.max(0, (x - x0) / GRID));
    const v = Math.min(height - 1.001, Math.max(0, (z - z0) / GRID));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [fx, fz] = [u - i, v - j];
    const k = j * width + i;
    const h = this.heights;
    return (h[k]! * (1 - fx) + h[k + 1]! * fx) * (1 - fz) + (h[k + width]! * (1 - fx) + h[k + width + 1]! * fx) * fz;
  }

  /** A copy with small bumps rubbed out, as far as earth movers would. */
  smoothed(passes: number): Ground {
    const { width, height } = this.grid;
    let from = Float32Array.from(this.heights);
    let to = new Float32Array(from.length);
    for (let p = 0; p < passes; p++) {
      for (let j = 0; j < height; j++) {
        const [a, b] = [Math.max(0, j - 1) * width, Math.min(height - 1, j + 1) * width];
        for (let i = 0; i < width; i++) {
          const [l, r] = [Math.max(0, i - 1), Math.min(width - 1, i + 1)];
          const row = j * width;
          to[row + i] = (from[a + l]! + 2 * from[a + i]! + from[a + r]! + 2 * from[row + l]! + 4 * from[row + i]! + 2 * from[row + r]! + from[b + l]! + 2 * from[b + i]! + from[b + r]!) / 16;
        }
      }
      [from, to] = [to, from];
    }
    return new Ground(this.grid, from);
  }
}

export interface Line { x: Float64Array; z: Float64Array }

/** Evenly spaced points along a chain of points. */
export function resample(points: readonly { x: number; z: number }[], step: number): Line {
  const xs = [points[0]!.x];
  const zs = [points[0]!.z];
  let carried = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const run = Math.hypot(b.x - a.x, b.z - a.z);
    let along = step - carried;
    for (; along <= run; along += step) {
      xs.push(a.x + ((b.x - a.x) * along) / run);
      zs.push(a.z + ((b.z - a.z) * along) / run);
    }
    carried = run - (along - step);
  }
  return { x: Float64Array.from(xs), z: Float64Array.from(zs) };
}

/** Bell-shaped blur along a chain of numbers. The ends stay where they are. */
export function blur(values: Float64Array, reach: number, passes = 3): Float64Array {
  const n = values.length;
  let out = Float64Array.from(values);
  const sums = new Float64Array(n + 1);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) sums[i + 1] = sums[i]! + out[i]!;
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = Math.min(reach, i, n - 1 - i);
      next[i] = (sums[i + r + 1]! - sums[i - r]!) / (2 * r + 1);
    }
    out = next;
  }
  return out;
}

/** Directions square to a line, pointing left of travel as the game counts it. */
export function sideways({ x, z }: Line): Line {
  const n = x.length;
  const out = { x: new Float64Array(n), z: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
    const [dx, dz] = [x[b]! - x[a]!, z[b]! - z[a]!];
    const l = Math.hypot(dx, dz) || 1;
    out.x[i] = dz / l;
    out.z[i] = -dx / l;
  }
  return out;
}
