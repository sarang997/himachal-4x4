/** Rivers from the map, pulled onto the valley floors of the game's ground and made to run downhill. */
import { blur, resample, sideways, type Ground } from './ground.ts';
import { toGame } from './geo.ts';
import { load, nameOf, type LatLon, type Way } from './osm.ts';

export const RIVER_STEP = 16;

export interface River {
  readonly name: string;
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Height of the water. */
  readonly level: Float64Array;
  /** Half the width of the water. */
  readonly half: Float64Array;
  /** Half the width of the stony bed around it. */
  readonly bed: Float64Array;
}

/** Widest stretch of each river in game metres, and how many times wider its stony bed is. */
const KNOWN: Record<string, readonly [number, number]> = {
  Sutlej: [26, 1.7], Beas: [20, 2.1], Chandra: [16, 3.4], Bhaga: [13, 2.8], Chandrabhaga: [22, 2.2], Spiti: [19, 4.2], Pin: [14, 3.6], Parvati: [13, 1.9], Baspa: [12, 2.4], Yamuna: [46, 2], Tons: [15, 2], Giri: [13, 2.6], Ravi: [18, 2],
  Ghaggar: [15, 2.6], Ghagar: [15, 2.6], Uhl: [9, 1.8], Tirthan: [9, 1.8], Sainj: [9, 1.8], Pabbar: [12, 2], Gambhar: [8, 2], Lingti: [8, 3.5], Tangri: [10, 2.6], Markanda: [10, 2.6], Kaushalya: [9, 2.6], Neugal: [9, 3], Soan: [12, 3], Swan: [12, 3],
};

function widthOf(name: string, metres: number): readonly [number, number] {
  const known = Object.entries(KNOWN).find(([key]) => name.startsWith(key));
  // Every river starts as a stream and has its full width after about 60 km.
  const grown = Math.min(1, 0.34 + metres / 90_000);
  if (known) return [known[1][0] * grown, known[1][1]];
  if (/canal|nahar|sirhind/i.test(name)) return [12, 1.05];
  return [Math.min(8, 3.6 + metres / 6000), 1.9];
}

/** Joins ways that share a name and meet end to end. The map draws rivers in the direction they flow. */
function chains(): { name: string; points: LatLon[] }[] {
  const key = (p: LatLon): string => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  const english: Record<string, string> = { 'रावी नदी': 'Ravi' };
  const ways = [...load<Way>('rivers'), ...load<Way>('rivers-plains')];
  const byId = new Map(ways.map((w) => [w.id, w]));
  const pieces = [...byId.values()].filter((w) => w.geometry.length > 1 && w.tags.tunnel === undefined && w.tags.layer === undefined && !/drain/i.test(nameOf(w.tags)))
    .map((w) => ({ name: english[nameOf(w.tags)] ?? nameOf(w.tags), points: [...w.geometry] }));
  const starts = new Map<string, typeof pieces>();
  for (const p of pieces) {
    const k = key(p.points[0]!);
    starts.set(k, [...(starts.get(k) ?? []), p]);
  }
  const used = new Set<(typeof pieces)[number]>();
  const isStart = (p: (typeof pieces)[number]): boolean => !pieces.some((q) => q !== p && q.name === p.name && key(q.points[q.points.length - 1]!) === key(p.points[0]!));
  const out: typeof pieces = [];
  for (const first of [...pieces.filter(isStart), ...pieces]) {
    if (used.has(first)) continue;
    const joined = { name: first.name, points: [...first.points] };
    used.add(first);
    for (;;) {
      const next = (starts.get(key(joined.points[joined.points.length - 1]!)) ?? []).find((p) => !used.has(p) && p.name === joined.name);
      if (!next) break;
      used.add(next);
      joined.points.push(...next.points.slice(1));
    }
    out.push(joined);
  }
  return out;
}

/** Finds the lowest smooth line near a river as drawn, by comparing offsets to either side of it. */
function settle(ground: Ground, line: { x: Float64Array; z: Float64Array }): { x: Float64Array; z: Float64Array } {
  const n = line.x.length;
  const side = sideways(line);
  const reach = 9;
  const width = reach * 2 + 1;
  const gap = 7;
  const cost = new Float64Array(n * width);
  const from = new Int8Array(n * width);
  for (let i = 0; i < n; i++) {
    let floor = Infinity;
    const here = new Float64Array(width);
    for (let o = 0; o < width; o++) {
      here[o] = ground.at(line.x[i]! + side.x[i]! * (o - reach) * gap, line.z[i]! + side.z[i]! * (o - reach) * gap);
      floor = Math.min(floor, here[o]!);
    }
    for (let o = 0; o < width; o++) {
      const own = (here[o]! - floor) + Math.abs(o - reach) * 0.05;
      let best = Infinity;
      let origin = 0;
      if (i === 0) best = 0;
      else for (let d = -2; d <= 2; d++) {
        const p = o + d;
        if (p < 0 || p >= width) continue;
        const c = cost[(i - 1) * width + p]! + d * d * 0.55;
        if (c < best) { best = c; origin = d; }
      }
      cost[i * width + o] = best + own;
      from[i * width + o] = origin;
    }
  }
  let o = 0;
  for (let k = 1; k < width; k++) if (cost[(n - 1) * width + k]! < cost[(n - 1) * width + o]!) o = k;
  const [x, z] = [new Float64Array(n), new Float64Array(n)];
  for (let i = n - 1; i >= 0; i--) {
    x[i] = line.x[i]! + side.x[i]! * (o - reach) * gap;
    z[i] = line.z[i]! + side.z[i]! * (o - reach) * gap;
    o += from[i * width + o]!;
  }
  return { x: blur(x, 1, 2), z: blur(z, 1, 2) };
}

export function layRivers(ground: Ground): River[] {
  const { grid } = ground;
  const [x1, z1] = [grid.x0 + (grid.width - 1) * 16, grid.z0 + (grid.height - 1) * 16];
  const out: River[] = [];
  for (const { name, points } of chains()) {
    const game = points.map((p) => toGame(p.lat, p.lon)).filter((p) => p.x > grid.x0 + 100 && p.z > grid.z0 + 100 && p.x < x1 - 100 && p.z < z1 - 100);
    if (game.length < 2) continue;
    const rough = resample(game, RIVER_STEP);
    const n = rough.x.length;
    if (n < 24) continue;
    // Bends tighter than the water is wide cannot be drawn.
    const eased = { x: blur(rough.x, 2, 2), z: blur(rough.z, 2, 2) };
    const line = settle(ground, eased);
    const level = new Float64Array(n);
    for (let i = 0; i < n; i++) level[i] = ground.at(line.x[i]!, line.z[i]!);
    // Water never climbs. Bars across the valley are cut through and hollows behind them filled, about equally.
    const low = Float64Array.from(level);
    const high = Float64Array.from(level);
    for (let i = 1; i < n; i++) low[i] = Math.min(low[i]!, low[i - 1]!);
    for (let i = n - 2; i >= 0; i--) high[i] = Math.max(high[i]!, high[i + 1]!);
    for (let i = 0; i < n; i++) level[i] = low[i]! * 0.75 + high[i]! * 0.25;
    const half = new Float64Array(n);
    const bed = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const [w, b] = widthOf(name, i * RIVER_STEP * 6);
      half[i] = w / 2;
      bed[i] = (w / 2) * b;
    }
    out.push({ name, x: line.x, z: line.z, level: blur(level, 4, 2), half, bed });
  }
  for (const river of out) meet(river, out);
  return out;
}

/** Leads the end of a stream into the river it feeds, and lets every source start as a trickle. */
function meet(river: River, all: readonly River[]): void {
  const { x, z, level, half, bed } = river;
  const n = x.length;
  const thin = (i: number, k: number): void => {
    const f = 0.12 + 0.88 * Math.min(1, k / 22);
    half[i] = half[i]! * f;
    bed[i] = Math.max(half[i]! + 0.6, bed[i]! * f);
  };
  const joins = (i: number): { x: number; z: number; level: number } | null => {
    let best: { x: number; z: number; level: number } | null = null;
    let least = 130;
    for (const other of all) {
      if (other === river || other.half[other.half.length >> 1]! < half[n >> 1]! * 0.8) continue;
      for (let k = 0; k < other.x.length; k++) {
        const d = Math.hypot(other.x[k]! - x[i]!, other.z[k]! - z[i]!);
        if (d < least) {
          least = d;
          best = { x: other.x[k]!, z: other.z[k]!, level: other.level[k]! };
        }
      }
    }
    return best;
  };
  const to = joins(n - 1);
  if (to) {
    const [dx, dz] = [to.x - x[n - 1]!, to.z - z[n - 1]!];
    const reach = Math.min(n - 2, 14);
    for (let k = 0; k < reach; k++) {
      const w = (1 - k / reach) ** 2;
      const i = n - 1 - k;
      x[i] = x[i]! + dx * w;
      z[i] = z[i]! + dz * w;
      level[i] = Math.max(to.level, level[i]! + (to.level - level[i]!) * w);
    }
  } else for (let k = 0; k < 22; k++) thin(n - 1 - k, k);
  if (!joins(0)) for (let k = 0; k < 22; k++) thin(k, k);
}
