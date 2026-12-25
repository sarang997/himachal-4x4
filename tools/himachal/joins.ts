/** Makes roads meet their neighbours at the same height for as long as they run side by side. */
import { DESIGNS } from './plan.ts';
import { CLASSES, ROAD_STEP, type Join, type Road } from './network.ts';

/** Metres between the edges of two roads from which each may go its own way. */
const CLEAR = 2.5;
/** Samples of the other road that are searched either side of the join. */
const NEARBY = 150;

/** Height of a road beside a place, and the metres between the edges of that road and of one that is `half` wide. */
function beside(parent: Road, near: number, x: number, z: number, half: number): { y: number; gap: number } {
  let [least, y, wide] = [Infinity, 0, 0];
  for (let j = Math.max(0, near - NEARBY); j < Math.min(parent.x.length - 1, near + NEARBY); j++) {
    const [ax, az] = [parent.x[j]!, parent.z[j]!];
    const [dx, dz] = [parent.x[j + 1]! - ax, parent.z[j + 1]! - az];
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (d >= least) continue;
    least = d;
    y = parent.y[j]! + (parent.y[j + 1]! - parent.y[j]!) * t;
    wide = DESIGNS[CLASSES[parent.kind[j]!]!].half;
  }
  return { y, gap: least - wide - half };
}

/** Most that the rise from one sample to the next may change where a road leaves its neighbour, in metres. */
const FOLD = 0.2;
/** Metres between the end of a road and the one it joins that are put down to rounding. */
const TOUCHING = 4;
/** Samples of the other road that are searched either side of the join for the best place to branch off. */
const ALONG = 200;

/**
 * Leads a road that stops short of the one it joins the rest of the way. Roads over flat land follow the real line from
 * its first point, and the road that they join may have had its corners eased away from there. The link is an arc that
 * runs straight on from the end of the road, and meets the other road as squarely as it can.
 */
function reach(road: Road, parent: Road, near: number, atEnd: boolean): { x: number[]; z: number[]; sample: number } | null {
  const n = road.x.length;
  const [i, inner] = atEnd ? [n - 1, n - 4] : [0, 3];
  const [ex, ez] = [road.x[i]!, road.z[i]!];
  // Direction in which the road would go on if it did not stop.
  const l = Math.hypot(ex - road.x[inner]!, ez - road.z[inner]!) || 1;
  const [ox, oz] = [(ex - road.x[inner]!) / l, (ez - road.z[inner]!) / l];
  let best: { x: number[]; z: number[]; sample: number } | null = null;
  let least = Infinity;
  for (let j = Math.max(2, near - ALONG); j < Math.min(parent.x.length - 2, near + ALONG); j++) {
    if (parent.built[j]) continue;
    const [dx, dz] = [parent.x[j]! - ex, parent.z[j]! - ez];
    const d = Math.hypot(dx, dz);
    // The circle that leaves the road straight and passes through this place turns by twice the angle to it.
    const half = Math.atan2(dx * oz - dz * ox, dx * ox + dz * oz);
    if (Math.abs(half) > 1) continue;
    const radius = Math.abs(half) < 1e-4 ? Infinity : d / (2 * Math.sin(Math.abs(half)));
    if (radius < DESIGNS[CLASSES[road.kind[i]!]!].radii[0]! * 1.2) continue;
    const length = radius === Infinity ? d : radius * 2 * Math.abs(half);
    const heading = Math.atan2(ox, oz) + 2 * half;
    const along = Math.atan2(parent.x[j + 2]! - parent.x[j - 2]!, parent.z[j + 2]! - parent.z[j - 2]!);
    const square = Math.abs(Math.cos(heading - along));
    const cost = length * (1 + 2 * square * square) + Math.abs(half) * 60;
    if (square > 0.7 || cost >= least) continue;
    least = cost;
    const count = Math.max(1, Math.round(length / ROAD_STEP));
    best = { x: [], z: [], sample: j };
    for (let k = 1; k <= count; k++) {
      const turned = (2 * half * k) / count;
      const chord = radius === Infinity ? (d * k) / count : 2 * radius * Math.sin(Math.abs(turned) / 2);
      const way = Math.atan2(ox, oz) + turned / 2;
      best.x.push(ex + Math.sin(way) * chord);
      best.z.push(ez + Math.cos(way) * chord);
    }
  }
  return best;
}

/** Makes sure that every road starts and ends on the road it joins. Samples are added where one stopped short, and joins further along move with them. */
export function closeGaps(roads: Road[], say: (line: string) => void = () => undefined): void {
  for (let r = 0; r < roads.length; r++) {
    for (const atEnd of [false, true]) {
      const road = roads[r]!;
      const join = atEnd ? road.end : road.start;
      if (!join) continue;
      const parent = roads[join.road]!;
      const n = road.x.length;
      const i = atEnd ? n - 1 : 0;
      const gap = Math.hypot(parent.x[join.sample]! - road.x[i]!, parent.z[join.sample]! - road.z[i]!);
      if (gap <= TOUCHING) continue;
      const link = reach(road, parent, join.sample, atEnd);
      if (!link) throw new Error(`${road.id} stops ${gap.toFixed(0)} m short of ${parent.id}, and no way to it was found`);
      const more = link.x.length;
      const lead = <T extends Float64Array | Uint8Array>(old: T, value: (k: number) => number): T => {
        const out = new (old.constructor as new (length: number) => T)(n + more);
        out.set(old, atEnd ? 0 : more);
        // The link was made outward from the end of the road.
        for (let k = 1; k <= more; k++) out[atEnd ? n - 1 + k : more - k] = value(k);
        return out;
      };
      const pace = Math.abs(road.real[atEnd ? n - 1 : 12]! - road.real[atEnd ? n - 13 : 0]!) / 12;
      roads[r] = {
        ...road,
        x: lead(road.x, (k) => link.x[k - 1]!), z: lead(road.z, (k) => link.z[k - 1]!),
        y: lead(road.y, (k) => road.y[i]! + (parent.y[link.sample]! - road.y[i]!) * (k / more)),
        kind: lead(road.kind, () => road.kind[i]!), built: lead(road.built, () => 0),
        real: lead(road.real, (k) => Math.max(0, road.real[i]! + (atEnd ? 1 : -1) * pace * k)),
        ...(atEnd ? { end: { road: join.road, sample: link.sample } } : { start: { road: join.road, sample: link.sample } }),
      };
      say(`${road.id} stopped ${gap.toFixed(0)} m short of its join with ${parent.id}. ${more * ROAD_STEP} m were added to meet it at sample ${link.sample}`);
      if (atEnd) continue;
      for (const other of roads) {
        if (other.start?.road === r) other.start = { road: r, sample: other.start.sample + more };
        if (other.end?.road === r) other.end = { road: r, sample: other.end.sample + more };
      }
    }
  }
}

/** Works through the roads in the order they were laid, so that every road meets a neighbour that is already settled. */
export function settleJoins(roads: readonly Road[], say: (line: string) => void = () => undefined): void {
  for (const road of roads) {
    const settle = (join: Join | null, first: number, way: 1 | -1): void => {
      if (!join) return;
      const parent = roads[join.road]!;
      const n = road.x.length;
      const { y } = road;
      const before = Float64Array.from(y);
      let shared = 0;
      for (let k = 0; k < 60; k++) {
        const i = first + way * k;
        if (i < 0 || i >= n) break;
        const design = DESIGNS[CLASSES[road.kind[i]!]!];
        const at = beside(parent, join.sample, road.x[i]!, road.z[i]!, design.half);
        if (at.gap > CLEAR) break;
        y[i] = at.y;
        shared = k;
      }
      // From there it climbs or falls back to its own line, a little steeper than usual, and without a sharp fold at either end.
      let end = shared;
      let slope = shared > 0 ? y[first + way * shared]! - y[first + way * (shared - 1)]! : 0;
      for (let k = shared + 1; k < 400; k++) {
        const i = first + way * k;
        if (i < 0 || i >= n) break;
        const most = DESIGNS[CLASSES[road.kind[i]!]!].climb * ROAD_STEP * 1.25;
        const own = before[i]! - before[i - way]!;
        const left = before[i]! - y[i - way]! - own;
        // It eases off in time to arrive on its own line with the slope of that line.
        const wish = Math.min(most, Math.max(-most, own + Math.sign(left) * Math.sqrt(1.6 * FOLD * Math.abs(left))));
        const next = Math.min(slope + FOLD, Math.max(slope - FOLD, wish));
        end = k;
        if (Math.abs(left) < 0.05 && Math.abs(own - slope) < FOLD) break;
        y[i] = y[i - way]! + next;
        slope = next;
      }
      // What little is left between the two is spread out.
      for (let pass = 0; pass < 2; pass++) {
        const old = Float64Array.from(y);
        for (let k = shared + 2; k < end + 6; k++) {
          const i = first + way * k;
          if (i < 2 || i >= n - 2) break;
          y[i] = (old[i - 2]! + old[i - 1]! * 2 + old[i]! * 3 + old[i + 1]! * 2 + old[i + 2]!) / 9;
        }
      }
      if (shared * ROAD_STEP > 40 || end - shared > 20) say(`${road.id} runs beside ${parent.id} for ${shared * ROAD_STEP} m and is back on its own line after ${end * ROAD_STEP} m`);
    };
    settle(road.start, 0, 1);
    settle(road.end, road.x.length - 1, -1);
  }
}

