/** Dirt tracks from the highways to real places worth driving to. Only the places are listed: the tracks find their own way. */
import { toGame } from './geo.ts';
import { resample, type Ground, type Line } from './ground.ts';
import { Built, CLASSES, type Join, type Road } from './network.ts';
import { CELL, type Obstacles } from './plan.ts';

export interface TrailSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: 'rough' | 'track';
  /** Real places in the order they are reached, as [name, latitude, longitude]. */
  readonly via: readonly (readonly [string, number, number])[];
}

export const TRAILS: readonly TrailSpec[] = [
  { id: 'chandratal', name: 'Chandratal Lake', kind: 'track', via: [['Chandratal', 32.4800, 77.6190]] },
  { id: 'prashar', name: 'Prashar Lake', kind: 'track', via: [['Prashar Lake', 31.7565, 77.1035]] },
  { id: 'bijli', name: 'Bijli Mahadev', kind: 'track', via: [['Bijli Mahadev', 31.9233, 77.1504]] },
  { id: 'beaskund', name: 'Beas Kund', kind: 'track', via: [['Beas Kund', 32.3660, 77.0880]] },
  { id: 'bhrigu', name: 'Bhrigu Lake', kind: 'track', via: [['Bhrigu Lake', 32.2925, 77.2400]] },
  { id: 'hampta', name: 'Sethan and Hampta', kind: 'track', via: [['Sethan', 32.2325, 77.2602]] },
  { id: 'triund', name: 'Triund', kind: 'track', via: [['Triund', 32.2702, 76.3529]] },
  { id: 'billing', name: 'Bir Billing', kind: 'rough', via: [['Bir', 32.0445, 76.7255], ['Billing', 32.0675, 76.7392]] },
  { id: 'barot', name: 'Barot', kind: 'rough', via: [['Barot', 32.0377, 76.8452]] },
  { id: 'shikari', name: 'Shikari Devi', kind: 'track', via: [['Shikari Devi', 31.4810, 77.1686]] },
  { id: 'serolsar', name: 'Serolsar Lake', kind: 'track', via: [['Serolsar Lake', 31.5385, 77.4150]] },
  { id: 'hatu', name: 'Hatu Peak', kind: 'track', via: [['Hatu Peak', 31.2456, 77.5004]] },
  { id: 'chail', name: 'Chail', kind: 'rough', via: [['Chail', 30.9736, 77.1991]] },
  { id: 'kasauli', name: 'Kasauli', kind: 'rough', via: [['Kasauli', 30.8999, 76.9620]] },
  { id: 'morni', name: 'Morni Hills', kind: 'track', via: [['Morni', 30.6870, 77.0883]] },
  { id: 'naina', name: 'Naina Devi', kind: 'rough', via: [['Naina Devi', 31.3082, 76.5362]] },
  { id: 'rewalsar', name: 'Rewalsar', kind: 'rough', via: [['Rewalsar', 31.6345, 76.8350]] },
  { id: 'malana', name: 'Malana', kind: 'track', via: [['Malana', 32.0618, 77.2600]] },
  { id: 'tosh', name: 'Tosh', kind: 'track', via: [['Tosh', 32.0144, 77.4519]] },
  { id: 'sarahan', name: 'Sarahan', kind: 'rough', via: [['Sarahan', 31.5093, 77.7930]] },
  { id: 'dhankar', name: 'Dhankar Lake', kind: 'track', via: [['Dhankar Lake', 32.0885, 78.2265]] },
  { id: 'langza', name: 'Hikkim, Komic and Langza', kind: 'track', via: [['Hikkim', 32.2472, 78.0999], ['Komic', 32.2353, 78.1109], ['Langza', 32.2756, 78.0858]] },
  { id: 'pin', name: 'Pin Valley', kind: 'rough', via: [['Mudh', 31.9674, 78.0330]] },
  { id: 'churdhar', name: 'Churdhar', kind: 'track', via: [['Churdhar', 30.8705, 77.4804]] },
];

/** Metres between points of the coarse search. */
const COARSE = 32;

interface Spread { back: Int32Array; source: Int32Array; at: (x: number, z: number) => number; width: number; x0: number; z0: number }

/** Spreads outward from many places at once and remembers the easiest way back to one of them. */
function spread(ground: Ground, obstacles: Obstacles, sources: readonly { x: number; z: number; tag: number }[], until: { x: number; z: number }): Spread {
  const reach = 9000;
  const [x0, z0] = [Math.floor((until.x - reach) / COARSE) * COARSE, Math.floor((until.z - reach) / COARSE) * COARSE];
  const width = Math.ceil((2 * reach) / COARSE);
  const at = (x: number, z: number): number => {
    const [i, j] = [Math.floor((x - x0) / COARSE), Math.floor((z - z0) / COARSE)];
    return i < 0 || j < 0 || i >= width || j >= width ? -1 : j * width + i;
  };
  const n = width * width;
  const heights = new Float32Array(n);
  const rough = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const [x, z] = [x0 + ((k % width) + 0.5) * COARSE, z0 + (Math.floor(k / width) + 0.5) * COARSE];
    heights[k] = ground.at(x, z);
    const water = obstacles.water[obstacles.cell(x, z)]!;
    rough[k] = water === 3 ? 30 : water === 1 ? 6 : 1;
  }
  const cost = new Float32Array(n).fill(Infinity);
  const back = new Int32Array(n).fill(-1);
  const source = new Int32Array(n).fill(-1);
  // Costs are sorted into buckets, which is plenty for a rough guide.
  const buckets: number[][] = [];
  const push = (k: number): void => { (buckets[Math.floor(cost[k]! / 24)] ??= []).push(k); };
  for (const s of sources) {
    const k = at(s.x, s.z);
    if (k < 0 || cost[k] === 0) continue;
    cost[k] = 0;
    source[k] = s.tag;
    push(k);
  }
  const goal = at(until.x, until.z);
  for (let b = 0; b < buckets.length; b++) {
    const list = buckets[b];
    if (!list) continue;
    for (let q = 0; q < list.length; q++) {
      const k = list[q]!;
      if (Math.floor(cost[k]! / 24) !== b) continue;
      if (k === goal) return { back, source, at, width, x0, z0 };
      const [i, j] = [k % width, Math.floor(k / width)];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [-1, 2], [1, -2], [-1, -2]] as const) {
        if (i + di < 0 || j + dj < 0 || i + di >= width || j + dj >= width) continue;
        const next = k + dj * width + di;
        const run = Math.hypot(di, dj) * COARSE;
        const slope = Math.abs(heights[next]! - heights[k]!) / run;
        const c = cost[k]! + run * rough[next]! * (1 + (slope / 0.15) ** 2);
        if (c >= cost[next]!) continue;
        cost[next] = c;
        back[next] = k;
        source[next] = source[k]!;
        push(next);
      }
    }
  }
  throw new Error('Nothing leads there');
}

export interface TrailGuide { line: Line; join: Join; stops: { name: string; x: number; z: number }[] }

/** The easiest way from any road to a trail's places, as a rough line for the road planner to follow. */
export function guideTrail(spec: TrailSpec, ground: Ground, obstacles: Obstacles, roads: readonly Road[]): TrailGuide {
  const stops = spec.via.map(([name, lat, lon]) => ({ name, ...toGame(lat, lon) }));
  const sources: { x: number; z: number; tag: number }[] = [];
  const joins: Join[] = [];
  roads.forEach((road, r) => {
    for (let s = 12; s < road.x.length - 12; s += 6) {
      if (CLASSES[road.kind[s]!] === 'expressway') continue;
      let clear = true;
      for (let d = -8; d <= 8; d++) if (road.built[s + d] !== Built.Open) clear = false;
      if (!clear) continue;
      sources.push({ x: road.x[s]!, z: road.z[s]!, tag: joins.length });
      joins.push({ road: r, sample: s });
    }
  });
  const points: { x: number; z: number }[] = [];
  let join: Join | null = null;
  for (const [k, stop] of stops.entries()) {
    const from = k === 0 ? sources : [{ x: stops[k - 1]!.x, z: stops[k - 1]!.z, tag: 0 }];
    const s = spread(ground, obstacles, from, stop);
    const part: { x: number; z: number }[] = [];
    let c = s.at(stop.x, stop.z);
    if (k === 0) join = joins[s.source[c]!]!;
    for (; c >= 0; c = s.back[c]!) part.push({ x: s.x0 + ((c % s.width) + 0.5) * COARSE, z: s.z0 + (Math.floor(c / s.width) + 0.5) * COARSE });
    part.reverse();
    part[part.length - 1] = { x: stop.x, z: stop.z };
    if (k === 0) part[0] = { x: roads[join!.road]!.x[join!.sample]!, z: roads[join!.road]!.z[join!.sample]! };
    points.push(...(k === 0 ? part : part.slice(1)));
  }
  return { line: resample(points, CELL), join: join!, stops };
}
