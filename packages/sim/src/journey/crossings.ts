import { ROAD_SHAPES, ROAD_STEP, type RoadLine, type RoadNet, type Spot } from '@switchback/world';
import { clamp } from '../math.ts';

/** Which way along a road: toward higher samples, or lower ones. */
export type Way = 1 | -1;

/** One way through a junction, from one stretch of road into another. */
export interface Crossing {
  /** The stretch that it leads to, and which way that is driven. */
  readonly stretch: number;
  readonly way: Way;
  /** True where the road simply goes on. */
  readonly through: boolean;
  /** Metres along the old road at which the turn starts, and along the new road at which it ends. */
  readonly leave: number;
  readonly join: number;
  /** Radians turned to the left. */
  readonly angle: number;
  /** Whether it has to wait for a gap in the other traffic. */
  readonly yields: boolean;
}

/** The way that a vehicle takes from one road to another, as a string of points. */
export class Curve {
  readonly long: number;
  private readonly at: Float64Array;
  private readonly points: Float64Array;

  constructor(from: Readonly<Spot>, fromWay: Way, to: Readonly<Spot>, toWay: Way) {
    const [ax, az, bx, bz] = [from.hx * fromWay, from.hz * fromWay, to.hx * toWay, to.hz * toWay];
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const chord = Math.hypot(dx, dz);
    const angle = Math.acos(clamp(ax * bx + az * bz, -1, 1));
    // Handles that make a turn of this angle as round as it can be.
    const handle = angle < 0.1 ? chord : (2 * chord * Math.tan(angle / 4)) / Math.sin(angle / 2);
    this.points = new Float64Array((STEPS + 1) * 3);
    this.at = new Float64Array(STEPS + 1);
    for (let k = 0; k <= STEPS; k++) {
      const t = k / STEPS;
      const [t2, t3] = [t * t, t * t * t];
      const [h00, h10, h01, h11] = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, 3 * t2 - 2 * t3, t3 - t2];
      const o = k * 3;
      this.points[o] = h00 * from.x + h10 * ax * handle + h01 * to.x + h11 * bx * handle;
      this.points[o + 1] = from.y + (to.y - from.y) * t;
      this.points[o + 2] = h00 * from.z + h10 * az * handle + h01 * to.z + h11 * bz * handle;
      if (k > 0) this.at[k] = this.at[k - 1]! + Math.hypot(this.points[o]! - this.points[o - 3]!, this.points[o + 2]! - this.points[o - 1]!);
    }
    this.long = this.at[STEPS]!;
  }

  spot(s: number, out: { x: number; y: number; z: number }): void {
    let k = 1;
    while (k < STEPS && this.at[k]! < s) k++;
    const f = (s - this.at[k - 1]!) / (this.at[k]! - this.at[k - 1]! || 1);
    const o = k * 3;
    out.x = this.points[o - 3]! + (this.points[o]! - this.points[o - 3]!) * f;
    out.y = this.points[o - 2]! + (this.points[o + 1]! - this.points[o - 2]!) * f;
    out.z = this.points[o - 1]! + (this.points[o + 2]! - this.points[o - 1]!) * f;
  }
}

const STEPS = 18;
/** Metres past the place where the edges of two roads part at which a turn begins or ends. */
const CLEAR = 1.5;

/** Knows how to get from one road to another at every junction. */
export class Crossings {
  private readonly net: RoadNet;
  private readonly byRoad: readonly (readonly number[])[];
  private readonly known = new Map<number, readonly Crossing[]>();
  private readonly a: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };
  private readonly b: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };

  constructor(net: RoadNet) {
    this.net = net;
    const byRoad: number[][] = net.land.roads.map(() => []);
    net.stretches.forEach((s, k) => byRoad[s.road]!.push(k));
    for (const list of byRoad) list.sort((p, q) => net.stretches[p]!.from - net.stretches[q]!.from);
    this.byRoad = byRoad;
  }

  /** The stretch of a road that a place on it belongs to. */
  stretchAt(road: number, s: number): number {
    const list = this.byRoad[road]!;
    for (const k of list) if (s <= this.net.stretches[k]!.to * ROAD_STEP) return k;
    return list[list.length - 1]!;
  }

  /** Metres along its road at which a stretch ends for someone driving that way. */
  end(stretch: number, way: Way): number {
    const s = this.net.stretches[stretch]!;
    return (way === 1 ? s.to : s.from) * ROAD_STEP;
  }

  /** Every way on from the end of a stretch. */
  from(stretch: number, way: Way): readonly Crossing[] {
    const key = stretch * 2 + (way === 1 ? 1 : 0);
    let list = this.known.get(key);
    if (!list) this.known.set(key, list = this.explore(stretch, way));
    return list;
  }

  private explore(stretch: number, way: Way): Crossing[] {
    const { net } = this;
    const { roads } = net.land;
    const here = net.stretches[stretch]!;
    const node = way === 1 ? here.b : here.a;
    const out: Crossing[] = [];
    const goesOn = net.nodes[node]!.some((k) => k !== stretch && net.stretches[k]!.road === here.road);
    for (const k of new Set(net.nodes[node])) {
      const there = net.stretches[k]!;
      if (k === stretch) continue;
      const way2: Way = there.a === node ? 1 : -1;
      const edge = (way2 === 1 ? there.from : there.to) * ROAD_STEP;
      const end = this.end(stretch, way);
      if (there.road === here.road) {
        // Out of a loop that closes on itself there is no way straight on.
        if (way2 === way) out.push({ stretch: k, way, through: true, leave: end, join: edge, angle: 0, yields: false });
        continue;
      }
      const [mine, other] = [roads[here.road]!, roads[there.road]!];
      const theyGoOn = net.nodes[node]!.filter((n) => net.stretches[n]!.road === there.road).length > 1;
      let leave = end - way * 7;
      let join = edge + way2 * 7;
      if (goesOn) {
        // Off the main road into one that starts here.
        const far = this.apart(there.road, edge, way2, mine, end);
        if (far === null) continue;
        net.spot(there.road, edge + way2 * far, 0, this.b);
        const level = this.beside(here.road, end, this.b);
        if (this.divided(mine, level) && ((this.b.x - this.a.x) * this.a.hz - (this.b.z - this.a.z) * this.a.hx) * way < 0) continue;
        leave = level - way * 9;
        join = edge + way2 * far;
      } else if (theyGoOn) {
        // Out of a side road onto the main one.
        const far = this.apart(here.road, end, -way as Way, other, edge);
        if (far === null) continue;
        net.spot(here.road, end - way * far, 0, this.b);
        const level = this.beside(there.road, edge, this.b);
        if (this.divided(other, level) && ((this.b.x - this.a.x) * this.a.hz - (this.b.z - this.a.z) * this.a.hx) * way2 < 0) continue;
        leave = end - way * far;
        join = level + way2 * 9;
      }
      const last = (road: RoadLine): number => (road.count - 1) * ROAD_STEP;
      if (leave < 0 || leave > last(mine) || join < 0 || join > last(other)) continue;
      net.spot(here.road, leave, 0, this.a);
      net.spot(there.road, join, 0, this.b);
      const [ax, az, bx, bz] = [this.a.hx * way, this.a.hz * way, this.b.hx * way2, this.b.hz * way2];
      const angle = Math.atan2(az * bx - ax * bz, ax * bx + az * bz);
      out.push({ stretch: k, way: way2, through: false, leave, join, angle, yields: theyGoOn || (goesOn && angle < -0.35) });
    }
    return out;
  }

  /** Metres from a junction at which one road is clear of the tarmac of another, or null if they never part. */
  private apart(road: number, end: number, away: Way, main: RoadLine, at: number): number | null {
    const own = this.net.land.roads[road]!;
    const middle = Math.round(at / ROAD_STEP);
    for (let d = 4; d < 170; d += 2) {
      const s = end + away * d;
      if (s < 0 || s > (own.count - 1) * ROAD_STEP) return null;
      this.net.spot(road, s, 0, this.a);
      let least = Infinity;
      const reach = Math.ceil(d / ROAD_STEP) + 6;
      for (let i = Math.max(0, middle - reach); i <= Math.min(main.count - 1, middle + reach); i++) {
        least = Math.min(least, Math.hypot(main.x[i]! - this.a.x, main.z[i]! - this.a.z) - main.paved[i]!);
      }
      if (least > own.paved[Math.round(s / ROAD_STEP)]! * 0.5 + CLEAR) return d;
    }
    return null;
  }

  /** Metres along a road, near `at`, that are level with a place. Leaves that spot in `a`. */
  private beside(road: number, at: number, p: Readonly<Spot>): number {
    const line = this.net.land.roads[road]!;
    const middle = Math.round(at / ROAD_STEP);
    let best = middle;
    let least = Infinity;
    for (let i = Math.max(0, middle - 48); i <= Math.min(line.count - 1, middle + 48); i++) {
      const d = Math.hypot(line.x[i]! - p.x, line.z[i]! - p.z);
      if (d < least) [least, best] = [d, i];
    }
    this.net.spot(road, best * ROAD_STEP, 0, this.a);
    return best * ROAD_STEP;
  }

  private divided(road: RoadLine, s: number): boolean {
    return ROAD_SHAPES[road.kind[clamp(Math.round(s / ROAD_STEP), 0, road.count - 1)]!]!.median > 0;
  }
}
