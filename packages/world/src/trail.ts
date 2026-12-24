/** A drivable line across the map, sampled at even spacing. */
export interface Trail {
  readonly name: string;
  readonly count: number;
  /** Metres between samples. */
  readonly step: number;
  readonly length: number;
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Road surface height. */
  readonly y: Float64Array;
  /** Half the width of the running surface. */
  readonly half: Float64Array;
}

/**
 * Only +, -, *, / and sqrt are used here and in the valley. Every JavaScript engine must round those
 * identically, unlike sine or pow, so every browser builds exactly the same ground as the server.
 */
export const distance = (ax: number, az: number, bx: number, bz: number): number => Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));

/** Resamples a centripetal Catmull-Rom curve, which cannot loop or overshoot between control points. */
export function layTrail(name: string, points: readonly (readonly [number, number])[], halfWidth: number, step = 1): Trail {
  const fineX: number[] = [];
  const fineZ: number[] = [];
  const at = (i: number): readonly [number, number] => {
    if (i < 0) return [2 * points[0]![0] - points[1]![0], 2 * points[0]![1] - points[1]![1]];
    const n = points.length;
    if (i >= n) return [2 * points[n - 1]![0] - points[n - 2]![0], 2 * points[n - 1]![1] - points[n - 2]![1]];
    return points[i]!;
  };
  const knot = (a: readonly [number, number], b: readonly [number, number]): number => Math.sqrt(distance(a[0], a[1], b[0], b[1]));
  for (let i = 0; i + 1 < points.length; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    for (let k = 0; k < 64; k++) {
      const t = t1 + ((t2 - t1) * k) / 64;
      const axis = (c: 0 | 1): number => {
        const a1 = (p0[c] * (t1 - t) + p1[c] * t) / t1;
        const a2 = (p1[c] * (t2 - t) + p2[c] * (t - t1)) / (t2 - t1);
        const a3 = (p2[c] * (t3 - t) + p3[c] * (t - t2)) / (t3 - t2);
        const b1 = (a1 * (t2 - t) + a2 * t) / t2;
        const b2 = (a2 * (t3 - t) + a3 * (t - t1)) / (t3 - t1);
        return (b1 * (t2 - t) + b2 * (t - t1)) / (t2 - t1);
      };
      fineX.push(axis(0));
      fineZ.push(axis(1));
    }
  }
  const last = points[points.length - 1]!;
  fineX.push(last[0]);
  fineZ.push(last[1]);

  const xs: number[] = [fineX[0]!];
  const zs: number[] = [fineZ[0]!];
  let carried = 0;
  for (let i = 1; i < fineX.length; i++) {
    const run = distance(fineX[i - 1]!, fineZ[i - 1]!, fineX[i]!, fineZ[i]!);
    let along = step - carried;
    while (along <= run) {
      xs.push(fineX[i - 1]! + ((fineX[i]! - fineX[i - 1]!) * along) / run);
      zs.push(fineZ[i - 1]! + ((fineZ[i]! - fineZ[i - 1]!) * along) / run);
      along += step;
    }
    carried = run - (along - step);
  }
  const count = xs.length;
  return {
    name, count, step, length: (count - 1) * step, x: Float64Array.from(xs), z: Float64Array.from(zs), y: new Float64Array(count), half: new Float64Array(count).fill(halfWidth),
  };
}

/** Moving average over `reach` samples either side, repeated for a bell-shaped window. */
export function smooth(values: Float64Array, reach: number, passes = 3): void {
  const n = values.length;
  const sums = new Float64Array(n + 1);
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < n; i++) sums[i + 1] = sums[i]! + values[i]!;
    for (let i = 0; i < n; i++) {
      const r = Math.min(reach, i, n - 1 - i);
      values[i] = (sums[i + r + 1]! - sums[i - r]!) / (2 * r + 1);
    }
  }
}

/** Holds the climb between neighbours to `rise` metres by cutting crests and filling dips equally. The ends keep their height. */
export function limitClimb(y: Float64Array, rise: (i: number) => number): void {
  const n = y.length;
  const low = Float64Array.from(y);
  const high = Float64Array.from(y);
  // Only heights that can still reach both ends are allowed.
  let [a, b] = [0, 0];
  const fromStart = new Float64Array(n);
  const fromEnd = new Float64Array(n);
  for (let i = 1; i < n; i++) fromStart[i] = a += rise(i);
  for (let i = n - 2; i >= 0; i--) fromEnd[i] = b += rise(i + 1);
  for (let i = 0; i < n; i++) {
    const floor = Math.max(y[0]! - fromStart[i]!, y[n - 1]! - fromEnd[i]!);
    const ceiling = Math.min(y[0]! + fromStart[i]!, y[n - 1]! + fromEnd[i]!);
    low[i] = high[i] = Math.min(Math.max(y[i]!, floor), ceiling);
  }
  for (let i = 1; i < n; i++) {
    low[i] = Math.min(low[i]!, low[i - 1]! + rise(i));
    high[i] = Math.max(high[i]!, high[i - 1]! - rise(i));
  }
  for (let i = n - 2; i >= 0; i--) {
    low[i] = Math.min(low[i]!, low[i + 1]! + rise(i + 1));
    high[i] = Math.max(high[i]!, high[i + 1]! - rise(i + 1));
  }
  for (let i = 0; i < n; i++) y[i] = (low[i]! + high[i]!) / 2;
}

/** Index of the sample closest to a point. */
export function nearestSample(trail: Trail, x: number, z: number): number {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < trail.count; i++) {
    const d = (trail.x[i]! - x) * (trail.x[i]! - x) + (trail.z[i]! - z) * (trail.z[i]! - z);
    if (d < least) {
      least = d;
      best = i;
    }
  }
  return best;
}

/** Unit direction of travel at a sample. */
export function headingAt(trail: Trail, i: number): { x: number; z: number } {
  const a = Math.max(0, i - 2);
  const b = Math.min(trail.count - 1, i + 2);
  const d = distance(trail.x[a]!, trail.z[a]!, trail.x[b]!, trail.z[b]!);
  return { x: (trail.x[b]! - trail.x[a]!) / d, z: (trail.z[b]! - trail.z[a]!) / d };
}
