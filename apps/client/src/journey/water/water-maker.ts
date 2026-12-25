import { FAR, lineOf, RIVER_STEP, sampleOf, type Land, type Survey } from '@switchback/world';

/** The surface of rivers and lakes on one patch, from its corner. */
export interface WaterMesh {
  readonly position: Float32Array<ArrayBuffer>;
  /** Metres a second along x and z, metres of depth, and how white the water runs, from 0 to 1. */
  readonly flow: Float32Array<ArrayBuffer>;
  /** Metres left of the middle of the river and along it. Around a boulder also where it is in the broken water: across from -1 to 1, and down the stream from 0 to 1. */
  readonly run: Float32Array<ArrayBuffer>;
  readonly index: Uint32Array<ArrayBuffer>;
}

/** Metres outside the edge of the water that its surface carries on, under the stones of the bank. */
const UNDER = 2.6;
/** Cells along one side of a block that becomes a single face where a lake is open. */
const BLOCK = 4;
/** Samples of a river after which its metres start again. Every texture on the water repeats within that. */
const LAP = 1024 / RIVER_STEP;
/** Numbers for each boulder: x, y, z, height and half its width. */
export const STONE_STRIDE = 5;
/** How far down the broken water around a boulder its middle lies. */
export const STONE_AT = 0.22;

/** Covers whatever is under water in a survey that has one sample at each end. Water breaks around `stones`, with STONE_STRIDE numbers each. */
export function makeWater(land: Land, s: Survey, stones: readonly number[] = []): WaterMesh | null {
  const { side, step, water, height, shore } = s;
  const cells = side - 1;
  const wet = new Uint8Array(cells * cells);
  let any = false;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const k = j * side + i;
      let [near, full] = [false, 0];
      for (const c of [k, k + 1, k + side, k + side + 1]) {
        if (water[c]! < -1e6) continue;
        if (shore[c]! < UNDER || water[c]! > height[c]!) near = true;
        if (shore[c]! >= FAR && water[c]! > height[c]! + 0.4) full++;
      }
      if (near) {
        wet[j * cells + i] = full === 4 ? 2 : 1;
        any = true;
      }
    }
  }
  if (!any) return null;

  const position: number[] = [];
  const flow: number[] = [];
  const runs: number[] = [];
  const laps = new Map<number, number>();
  const index: number[] = [];
  const seen = new Map<number, number>();
  const corner = (i: number, j: number): number => {
    const k = j * side + i;
    const old = seen.get(k);
    if (old !== undefined) return old;
    let level = water[k]!;
    if (level < -1e6) {
      // Just outside the reach of the river: its neighbours know how high it stands.
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
        if (i + a < 0 || i + a >= side || j + b < 0 || j + b >= side) continue;
        level = Math.max(level, water[(j + b) * side + i + a]!);
      }
    }
    const [x, z] = [s.x0 + i * step, s.z0 + j * step];
    const n = position.length / 3;
    position.push(i * step, level, j * step);
    const run = shore[k]! < FAR ? current(land, x, z, laps) : null;
    const speed = run ? paceOf(run.fall) : 0;
    flow.push((run?.hx ?? 0) * speed, (run?.hz ?? 0) * speed, level - height[k]!, run ? whiteOf(run.fall) : 0);
    runs.push(run?.aside ?? 0, run ? run.along : 0, 9, 0);
    seen.set(k, n);
    return n;
  };
  const face = (i: number, j: number, n: number): void => {
    const [a, b, c, d] = [corner(i, j), corner(i + n, j), corner(i, j + n), corner(i + n, j + n)];
    index.push(a, c, b, b, c, d);
  };
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      if (!wet[j * cells + i]) continue;
      const [bi, bj] = [i - (i % BLOCK), j - (j % BLOCK)];
      let open = true;
      for (let q = 0; q < BLOCK * BLOCK && open; q++) open = wet[(bj + Math.floor(q / BLOCK)) * cells + bi + (q % BLOCK)] === 2;
      if (!open) face(i, j, 1);
      else if (i === bi && j === bj) face(i, j, BLOCK);
    }
  }
  // White water piles up in front of each boulder that stands in a current, and trails away behind it.
  for (let q = 0; q < stones.length; q += STONE_STRIDE) {
    const [x, y, z, high, half] = [stones[q]!, stones[q + 1]!, stones[q + 2]!, stones[q + 3]!, stones[q + 4]!];
    const k = Math.min(side - 1, Math.round((z - s.z0) / step)) * side + Math.min(side - 1, Math.round((x - s.x0) / step));
    const level = water[k]!;
    if (level < -1e6 || level - y < 0.12 || y + high < level - 0.25) continue;
    const run = current(land, x, z, laps);
    if (!run || run.fall < 0.0015) continue;
    const [long, wide] = [half * 6.4 + 1.6, half * 2 + 0.4];
    const [speed, white, n] = [paceOf(run.fall), whiteOf(run.fall), position.length / 3];
    for (const [u, v] of [[-1, 0], [1, 0], [-1, 1], [1, 1]] as const) {
      const [on, off] = [(v - STONE_AT) * long, u * wide];
      position.push(x - s.x0 + run.hx * on + run.hz * off, level - run.fall * on + 0.03, z - s.z0 + run.hz * on - run.hx * off);
      flow.push(run.hx * speed, run.hz * speed, Math.max(0.3, level - height[k]!), white);
      runs.push(run.aside + off, run.along + on, u, v);
    }
    index.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
  }
  return { position: Float32Array.from(position), flow: Float32Array.from(flow), run: Float32Array.from(runs), index: Uint32Array.from(index) };
}

/** Metres a second that water runs where it falls so many metres for each metre, and how white it is. */
const paceOf = (fall: number): number => Math.min(4.2, 0.35 + Math.sqrt(Math.max(0, fall)) * 13);
const whiteOf = (fall: number): number => Math.min(1, Math.max(0, (fall - 0.0016) / 0.021));

interface Current { hx: number; hz: number; fall: number; aside: number; along: number }

/** Which way the nearest river runs, and how steeply it falls. `laps` holds the sample that each river's metres are counted from on this patch. */
function current(land: Land, x: number, z: number, laps: Map<number, number>): Current | null {
  let best: Current | null = null;
  let least = 70 * 70;
  // Rivers that meet share their pace and their direction, so that one water becomes the other gradually.
  let [all, sx, sz, falls] = [0, 0, 0, 0];
  for (const piece of land.riverIndex.within(x - 70, z - 70, x + 70, z + 70, PIECES)) {
    const r = land.rivers[lineOf(piece)]!;
    const i = sampleOf(piece);
    const [dx, dz] = [r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - r.x[i]!) * dx + (z - r.z[i]!) * dz) / l2));
    const [ex, ez] = [x - r.x[i]! - dx * t, z - r.z[i]! - dz * t];
    const d = ex * ex + ez * ez;
    if (d >= 70 * 70) continue;
    const l = Math.sqrt(l2);
    // Falls are averaged over a few samples, because water gathers pace and loses it slowly.
    const [a, b] = [Math.max(0, i - 2), Math.min(r.level.length - 1, i + 3)];
    const fall = (r.level[a]! - r.level[b]!) / ((b - a) * RIVER_STEP);
    const weight = 1 / (d + 90) ** 2;
    all += weight;
    sx += (dx / l) * weight;
    sz += (dz / l) * weight;
    falls += fall * weight;
    if (d >= least) continue;
    least = d;
    const line = lineOf(piece);
    const lap = laps.get(line) ?? Math.floor(i / LAP) * LAP;
    laps.set(line, lap);
    best = { hx: dx / l, hz: dz / l, fall, aside: ((x - r.x[i]!) * dz - (z - r.z[i]!) * dx) / l, along: (i - lap + t) * RIVER_STEP };
  }
  if (best && all > 0) {
    const l = Math.hypot(sx, sz) || 1;
    best = { ...best, hx: sx / l, hz: sz / l, fall: falls / all };
  }
  return best;
}

const PIECES: number[] = [];
