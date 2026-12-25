import { hash2 } from '../noise.ts';
import { smooth } from '../trail.ts';
import { drynessAt, driftBeside, REAL_HEIGHT } from './climate.ts';
import { Built, ROAD_STEP, RoadKind, type RoadData } from './pack.ts';

/** Cross-section of each kind of road, in metres from its middle. */
export interface RoadShape {
  readonly name: string;
  /** Half the strip between the two carriageways, or 0 where traffic is not divided. */
  readonly median: number;
  /** Edge of the tarmac, or of the beaten ground. */
  readonly paved: number;
  /** Where the level strip that carries the road ends. */
  readonly level: number;
  /** Middle of each lane on the left side, starting from the middle of the road. */
  readonly lanes: readonly number[];
  /** Usual speed of a car in metres a second. */
  readonly pace: number;
  readonly sealed: boolean;
}

export const ROAD_SHAPES: readonly RoadShape[] = [
  { name: 'expressway', median: 2.4, paved: 15.2, level: 18.4, lanes: [4.9, 8.4, 11.9], pace: 25, sealed: true },
  { name: 'four-lane', median: 1.2, paved: 9.9, level: 12.6, lanes: [3.3, 6.8], pace: 19.5, sealed: true },
  { name: 'highway', median: 0, paved: 3.9, level: 6.7, lanes: [1.85], pace: 14, sealed: true },
  { name: 'hill road', median: 0, paved: 3.05, level: 5.3, lanes: [1.5], pace: 10, sealed: true },
  { name: 'rough road', median: 0, paved: 2.6, level: 4.3, lanes: [1.25], pace: 6.5, sealed: false },
  { name: 'track', median: 0, paved: 1.75, level: 3.1, lanes: [0], pace: 5, sealed: false },
];

/** Metres each side of a road that its earthworks can reach, beyond the level strip. */
export const EARTHWORKS = 26;

/** A road as the game uses it: the stored line, with everything that follows from its shape. */
export interface RoadLine extends RoadData {
  readonly count: number;
  readonly median: Float32Array;
  readonly paved: Float32Array;
  readonly level: Float32Array;
  /** Unit direction of travel. */
  readonly hx: Float32Array;
  readonly hz: Float32Array;
  /** How fast it turns, in radians a metre. Positive turns left. */
  readonly bend: Float32Array;
  /** Rise per metre toward the left edge, so that bends lean inward. */
  readonly bank: Float32Array;
  /** 0 on level land, where earthworks are gentle, and 1 on hillsides, where they are walls. */
  readonly steep: Float32Array;
  /** Metres that the land lies below the road a little way out on its left and right. Negative where the hill rises. */
  readonly fallLeft: Float32Array;
  readonly fallRight: Float32Array;
  /** Extra metres of level ground at lay-bys: on the left where positive, and on the right where negative. */
  readonly lay: Float32Array;
  readonly lays: readonly LayBy[];
  /** Metres of ploughed snow standing on both sides. */
  readonly drift: Float32Array;
}

/** What people have made of a wide place beside the road. */
export type LayUse = 'dhaba' | 'stall' | 'shrine' | 'shelter' | 'view' | 'yard' | 'chorten';
export interface LayBy { readonly from: number; readonly mid: number; readonly to: number; readonly side: 1 | -1; readonly wide: number; readonly use: LayUse; readonly seed: number }

/** Samples in which there is at most one lay-by. */
const LAY_SLOT = 190;
const LAY_WIDTH: Readonly<Record<LayUse, number>> = { dhaba: 12, stall: 6, shrine: 9, shelter: 5, view: 5.5, yard: 7, chorten: 8 };
/** Which uses are common on the green side of the mountains, and which in the high deserts. */
const LAY_USES: readonly [green: readonly (readonly [LayUse, number])[], dry: readonly (readonly [LayUse, number])[]] = [
  [['stall', 0.3], ['view', 0.2], ['shelter', 0.12], ['shrine', 0.13], ['dhaba', 0.13], ['yard', 0.12]],
  [['chorten', 0.42], ['view', 0.32], ['stall', 0.16], ['yard', 0.1]],
];

/** Finds places wide enough to stop at along the roads through the hills. */
function layBys(data: RoadData, number: number, bend: Float32Array, fallLeft: Float32Array, fallRight: Float32Array): LayBy[] {
  const out: LayBy[] = [];
  const n = data.x.length;
  for (let slot = 0; slot * LAY_SLOT < n; slot++) {
    const seed = number * 4096 + slot;
    if (hash2(seed, 0, 801) > 0.86) continue;
    let best: LayBy | null = null;
    let least = 6.5;
    // The straightest and most level of a few places.
    for (let k = 0; k < 9; k++) {
      const mid = slot * LAY_SLOT + 24 + Math.floor(hash2(seed, k, 802) * (LAY_SLOT - 48));
      if (mid < 45 || mid > n - 46) continue;
      const kind = data.kind[mid]!;
      if (kind < RoadKind.Highway || kind > RoadKind.Rough) continue;
      const dry = drynessAt(data.x[mid]!, data.z[mid]!) > 0.35 ? 1 : 0;
      let use: LayUse = 'view';
      let r = hash2(seed, 1, 803);
      for (const [name, share] of LAY_USES[dry]) {
        use = name;
        if ((r -= share) < 0) break;
      }
      if (use === 'dhaba' && data.y[mid]! * REAL_HEIGHT > 3000) use = 'stall';
      for (const side of [1, -1] as const) {
        const falls = side === 1 ? fallLeft : fallRight;
        const half = use === 'dhaba' ? 9 : 7;
        let cost = 0;
        for (let i = mid - half - 4; i <= mid + half + 4; i++) {
          if (data.built[i] !== Built.Open || data.kind[i] !== kind) cost = 99;
          cost = Math.max(cost, falls[i]! > 0 ? falls[i]! * 1.5 : -falls[i]!, Math.abs(bend[i]!) * 260);
        }
        // Big ones need the most level ground.
        const wanted = use === 'dhaba' || use === 'shrine' ? cost * 1.5 : cost;
        if (wanted < least) {
          least = wanted;
          best = { from: mid - half, mid, to: mid + half, side, wide: LAY_WIDTH[use], use, seed };
        }
      }
    }
    if (best) out.push(best);
  }
  return out;
}

export function readyRoad(data: RoadData, number: number, heightAt: (x: number, z: number) => number): RoadLine {
  const n = data.x.length;
  const hx = new Float32Array(n);
  const hz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
    const [dx, dz] = [data.x[b]! - data.x[a]!, data.z[b]! - data.z[a]!];
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    hx[i] = dx / l;
    hz[i] = dz / l;
  }
  const turn = new Float64Array(n);
  for (let i = 1; i + 1 < n; i++) {
    const [ax, az] = [data.x[i]! - data.x[i - 1]!, data.z[i]! - data.z[i - 1]!];
    const [bx, bz] = [data.x[i + 1]! - data.x[i]!, data.z[i + 1]! - data.z[i]!];
    // Close to the angle for the small turns between samples.
    turn[i] = (az * bx - ax * bz) / (ROAD_STEP * ROAD_STEP * ROAD_STEP);
  }
  const wide = (key: 'median' | 'paved' | 'level'): Float32Array => {
    // Long vehicles need more room in hairpins, so hill roads are built wider there.
    const out = Float64Array.from(data.kind, (k, i) => ROAD_SHAPES[k]![key] + (key === 'median' || k < RoadKind.Highway ? 0 : Math.min(1.5, Math.max(0, Math.abs(turn[i]!) - 0.018) * 27)));
    // Widths change over about 60 m where one kind of road becomes another.
    smooth(out, 7, 2);
    return Float32Array.from(out);
  };
  const bend = Float32Array.from(turn);
  const [median, paved, level] = [wide('median'), wide('paved'), wide('level')];
  smooth(turn, 3, 2);
  const bank = new Float32Array(n);
  const steep = new Float64Array(n);
  const fallLeft = new Float32Array(n);
  const fallRight = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const most = data.kind[i]! >= RoadKind.Rough ? 0.03 : data.kind[i] === RoadKind.Expressway ? 0.035 : 0.07;
    // A left bend sinks on its left.
    bank[i] = data.built[i] === Built.Open ? -Math.min(most, Math.max(-most, turn[i]! * 1.6)) : 0;
    const out = level[i]! + 7;
    const [left, right] = [heightAt(data.x[i]! + hz[i]! * out, data.z[i]! - hx[i]! * out), heightAt(data.x[i]! - hz[i]! * out, data.z[i]! + hx[i]! * out)];
    fallLeft[i] = data.y[i]! - left;
    fallRight[i] = data.y[i]! - right;
    steep[i] = Math.min(1, Math.max(0, (Math.abs(left - right) / (2 * out) - 0.05) / 0.2));
  }
  // Decks and tunnels are level, so the lean fades out before them.
  const lean = Float64Array.from(bank);
  smooth(lean, 2, 2);
  smooth(steep, 5, 2);
  for (let i = 0; i < n; i++) bank[i] = data.built[i] === Built.Open ? lean[i]! : 0;
  const lays = layBys(data, number, bend, fallLeft, fallRight);
  const lay = new Float32Array(n);
  for (const { from, to, side, wide } of lays) {
    for (let i = from - 4; i <= to + 4; i++) {
      const t = Math.min(1, Math.min(i - from + 5, to + 5 - i) / 5);
      lay[i] = side * wide * t * t * (3 - 2 * t);
    }
  }
  const drift = new Float32Array(n);
  for (let i = 0; i < n; i++) if (data.built[i] === Built.Open) drift[i] = driftBeside(data.x[i]!, data.z[i]!, data.y[i]!, i * ROAD_STEP);
  return { ...data, count: n, median, paved, level, hx, hz, bend, bank, steep: Float32Array.from(steep), fallLeft, fallRight, lay, lays, drift };
}

/** Finds the pieces of many lines that are near a place. */
export class LineIndex {
  private readonly cells = new Map<number, number[]>();
  private readonly cell: number;

  /** `lines` are numbered in order. Each piece runs from one sample to the next. */
  constructor(lines: readonly { readonly x: ArrayLike<number>; readonly z: ArrayLike<number> }[], cell: number) {
    this.cell = cell;
    lines.forEach((line, l) => {
      for (let i = 0; i + 1 < line.x.length; i++) {
        const key = this.key(Math.floor((line.x[i]! + line.x[i + 1]!) / 2 / cell), Math.floor((line.z[i]! + line.z[i + 1]!) / 2 / cell));
        const list = this.cells.get(key);
        // 20 bits are plenty for the samples of one line.
        if (list) list.push(l * 1048576 + i);
        else this.cells.set(key, [l * 1048576 + i]);
      }
    });
  }

  private key(i: number, j: number): number {
    return (j + 4096) * 8192 + i + 4096;
  }

  /** Every piece whose middle lies inside a rectangle, or close by, in order. */
  within(x0: number, z0: number, x1: number, z1: number, out: number[]): number[] {
    out.length = 0;
    for (let j = Math.floor(z0 / this.cell); j <= Math.floor(z1 / this.cell); j++) {
      for (let i = Math.floor(x0 / this.cell); i <= Math.floor(x1 / this.cell); i++) {
        const list = this.cells.get(this.key(i, j));
        if (list) for (const v of list) out.push(v);
      }
    }
    return out.sort((a, b) => a - b);
  }
}

export const lineOf = (piece: number): number => Math.floor(piece / 1048576);
export const sampleOf = (piece: number): number => piece % 1048576;
