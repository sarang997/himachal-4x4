import { ROAD_SHAPES, ROAD_STEP, type Land, type Leg, type OnRoad, type PlaceData, type RoadNet } from '@switchback/world';

/** How much faster the roads can be driven than the usual pace on them. Robots need 44.6 minutes from Delhi to Manali, and the paces alone would give 56. */
const BRISK = 1.26;
/** Metres along the road from the middle of a place to where it ends. */
export const REACH: Readonly<Record<PlaceData['kind'], number>> = { city: 420, town: 240, village: 110, sight: 90, pass: 90 };
/** Metres from a junction at which its directions are compared, because side roads leave main roads at a slant. */
const ARM = 40;
/** Metres that the truck may be beyond the end of a leg before it counts as having missed the turn. */
const SLACK = 26;
/** Seconds off the way, or facing the wrong way, before anything is said. */
const LOST = 2.2;
const BACKWARD = 1.2;

export type Side = 'Left' | 'Right' | 'Keep left' | 'Keep right' | 'Sharp left' | 'Sharp right' | 'Straight on';

export interface Turn {
  /** Metres at the wheel from the start of the way. */
  readonly at: number;
  readonly side: Side;
  /** The next town after it, or the destination. */
  readonly toward: string;
  /** Number of the leg that begins there. */
  readonly leg: number;
}

export interface Left { readonly metres: number; readonly km: number; readonly seconds: number }

interface Point { readonly road: number; readonly sample: number }

/** Seconds from the start of each road to each of its samples, worked out when first asked for. */
const TIMES = new WeakMap<Land, Float32Array[]>();

function timesOf(land: Land, road: number): Float32Array {
  let all = TIMES.get(land);
  if (!all) TIMES.set(land, all = []);
  let list = all[road];
  if (!list) {
    const { kind, count } = land.roads[road]!;
    list = all[road] = new Float32Array(count);
    for (let i = 1; i < count; i++) list[i] = list[i - 1]! + ROAD_STEP / (ROAD_SHAPES[kind[i]!]!.pace * BRISK);
  }
  return list;
}

/** Which way a turn goes, from the angle between the old direction and the new one. Positive is left. */
export function sideOf(angle: number, forks: boolean): Side {
  const size = Math.abs(angle);
  if (size < 0.32 && !forks) return 'Straight on';
  if (size < 0.62) return angle > 0 ? 'Keep left' : 'Keep right';
  if (size > 2.3) return angle > 0 ? 'Sharp left' : 'Sharp right';
  return angle > 0 ? 'Left' : 'Right';
}

/** A way along the roads to a place, with its turns. */
export class Way {
  readonly legs: readonly Leg[];
  readonly to: PlaceData;
  readonly turns: readonly Turn[];
  /** Places along it, in order, with the metres from its start. */
  readonly passes: readonly { readonly place: PlaceData; readonly at: number }[];
  readonly metres: number;
  /** Metres at the wheel to the start of each leg. */
  private readonly starts: readonly number[];
  /** Metres between the end of each leg and the start of the next, which are not always in the same place. */
  private readonly gaps: readonly number[];
  private readonly land: Land;

  constructor(land: Land, legs: readonly Leg[], to: PlaceData) {
    this.land = land;
    this.legs = legs;
    this.to = to;
    const starts: number[] = [];
    let sum = 0;
    for (const leg of legs) {
      starts.push(sum);
      sum += Math.abs(leg.to - leg.from) * ROAD_STEP;
    }
    this.starts = starts;
    this.metres = sum;
    this.gaps = legs.map((leg, k) => {
      const next = legs[k + 1];
      if (!next) return 0;
      const [r, q] = [land.roads[leg.road]!, land.roads[next.road]!];
      return Math.hypot(r.x[leg.to]! - q.x[next.from]!, r.z[leg.to]! - q.z[next.from]!);
    });
    this.passes = legs.flatMap((leg, k) => land.data.places
      .filter((p) => p.road === leg.road && p.sample >= Math.min(leg.from, leg.to) && p.sample <= Math.max(leg.from, leg.to))
      .map((place) => ({ place, at: starts[k]! + Math.abs(place.sample - leg.from) * ROAD_STEP }))
      .sort((a, b) => a.at - b.at));
    this.turns = legs.slice(1).map((leg, k) => {
      const at = starts[k + 1]! + this.beyond(k);
      const next = this.passes.find((p) => p.at > at + 60 && p.place.kind !== 'village' && p.place.kind !== 'sight');
      return { at, side: this.side(legs[k]!, leg), toward: (next?.place ?? to).name, leg: k + 1 };
      // Going straight on is what everyone does without being told.
    }).filter((t) => t.side !== 'Straight on');
  }

  /** The leg and the metres along the way of a place on a road, or null when it is not on the way. The spot nearest to `about` counts. */
  locate(road: number, s: number, about: number): { readonly at: number; readonly leg: number } | null {
    let best: { at: number; leg: number } | null = null;
    this.legs.forEach((leg, k) => {
      const [a, b] = [leg.from * ROAD_STEP, leg.to * ROAD_STEP];
      const slack = SLACK + this.gaps[k]!;
      if (leg.road !== road || s < Math.min(a, b) - slack || s > Math.max(a, b) + slack) return;
      const at = this.starts[k]! + Math.min(Math.abs(b - a), Math.max(0, (s - a) * Math.sign(b - a)));
      if (best === null || Math.abs(at - about) < Math.abs(best.at - about)) best = { at, leg: k };
    });
    return best;
  }

  /** The leg at some metres along the way. */
  legAt(at: number): number {
    let k = this.legs.length - 1;
    while (k > 0 && this.starts[k]! > at) k--;
    return k;
  }

  /** What is still to be driven from `at` metres along it. */
  left(at = 0): Left {
    let [km, seconds] = [0, 0];
    for (let k = this.legAt(at); k < this.legs.length; k++) {
      const leg = this.legs[k]!;
      const done = Math.max(0, at - this.starts[k]!) / ROAD_STEP;
      const now = Math.min(Math.max(leg.from, leg.to), Math.max(Math.min(leg.from, leg.to), Math.round(leg.from + Math.sign(leg.to - leg.from) * done)));
      const times = timesOf(this.land, leg.road);
      const line = this.land.roads[leg.road]!;
      km += Math.abs(line.km[leg.to]! - line.km[now]!);
      seconds += Math.abs(times[leg.to]! - times[now]!);
    }
    return { metres: Math.max(0, this.metres - at), km, seconds };
  }

  /** Metres from the end of a leg to where its road really passes the next one, which is where to turn off. */
  private beyond(k: number): number {
    const gap = this.gaps[k]!;
    if (gap < SLACK) return 0;
    const [leg, next] = [this.legs[k]!, this.legs[k + 1]!];
    const [r, q] = [this.land.roads[leg.road]!, this.land.roads[next.road]!];
    const reach = Math.ceil(gap / ROAD_STEP);
    let [best, least] = [leg.to, gap];
    for (let i = Math.max(0, leg.to - reach); i <= Math.min(r.count - 1, leg.to + reach); i++) {
      const d = Math.hypot(r.x[i]! - q.x[next.from]!, r.z[i]! - q.z[next.from]!);
      if (d < least) [best, least] = [i, d];
    }
    return (best - leg.to) * Math.sign(leg.to - leg.from) * ROAD_STEP;
  }

  private side(before: Leg, after: Leg): Side {
    const [r, q] = [this.land.roads[before.road]!, this.land.roads[after.road]!];
    const arm = ARM / ROAD_STEP;
    const [w, v] = [Math.sign(before.to - before.from), Math.sign(after.to - after.from)];
    const at = (line: typeof r, i: number): [number, number] => {
      const k = Math.min(line.count - 1, Math.max(0, i));
      return [line.x[k]!, line.z[k]!];
    };
    const [cx, cz] = at(r, before.to);
    const [px, pz] = at(r, before.to - w * arm);
    const [ox, oz] = at(q, after.from + v * arm);
    const [sx, sz] = at(q, after.from);
    const [inX, inZ, outX, outZ] = [cx - px, cz - pz, ox - sx, oz - sz];
    const angle = Math.atan2(outX * inZ - outZ * inX, outX * inX + outZ * inZ);
    // Where the old road goes on as well, what matters is on which side of it the new one leaves.
    const on = before.to + w * arm;
    if (on < 0 || on > r.count - 1) return sideOf(angle, false);
    const [nx, nz] = at(r, on);
    const [goX, goZ] = [nx - cx, nz - cz];
    const beside = Math.atan2(outX * goZ - outZ * goX, outX * goX + outZ * goZ);
    return sideOf(Math.sign(beside) === Math.sign(angle) ? angle : beside * 0.5, true);
  }
}

/** The shortest way between two points on the roads, or null when there is none. */
export function findWay(net: RoadNet, start: Point, to: PlaceData): Way | null {
  const legs = net.route(start, { road: to.road, sample: to.sample });
  return legs && new Way(net.land, legs, to);
}

/** Where the truck is on the roads. */
export interface Fix {
  readonly on: OnRoad | null;
  /** Whether it faces toward higher samples of that road. */
  readonly up: boolean;
}

export type GuideEvent = 'arrived' | 'new way';

/** Follows the truck along a way, and finds another when it leaves it. */
export class Guide {
  way: Way | null = null;
  /** Metres along the way. */
  at = 0;
  /** Facing away from the destination. */
  wrong = false;
  private readonly net: RoadNet;
  /** Number of the leg that the truck is on. */
  private leg = 0;
  private to: PlaceData | null = null;
  private off = 0;
  private back = 0;

  constructor(net: RoadNet) {
    this.net = net;
  }

  get destination(): PlaceData | null {
    return this.to;
  }

  /** Chooses where to go, or nowhere. The way is worked out from the next fix. */
  choose(to: PlaceData | null): void {
    this.to = to;
    this.way = null;
    this.at = this.off = this.back = this.leg = 0;
    this.wrong = false;
  }

  follow({ on, up }: Fix, dt: number): GuideEvent | null {
    const { to } = this;
    if (!to || !on) return null;
    if (!this.way) {
      this.plan(on, to);
      if (!this.way) return null;
      // It may stand the wrong way round from the start, which is worth saying at once.
      this.back = BACKWARD;
    }
    const way: Way = this.way;
    const found = way.locate(on.road, on.s, this.at);
    if (!found) {
      this.off += dt;
      if (this.off < LOST) return null;
      // Somebody who drives on the wrong way was already told.
      const told = this.wrong;
      this.plan(on, to);
      this.back = BACKWARD;
      return told ? null : 'new way';
    }
    this.at = found.at;
    this.leg = found.leg;
    this.off = 0;
    if (way.metres - found.at < REACH[to.kind] * 0.5) {
      this.choose(null);
      return 'arrived';
    }
    const leg = way.legs[found.leg]!;
    this.back = leg.to > leg.from !== up ? this.back + dt : 0;
    this.wrong = this.back > BACKWARD;
    return null;
  }

  /** The next turn and the metres to it, or null when the road only has to be followed. */
  get turn(): { readonly turn: Turn; readonly metres: number } | null {
    const turn = this.way?.turns.find((t) => t.leg > this.leg && t.at > this.at - 30);
    return turn ? { turn, metres: Math.max(0, turn.at - this.at) } : null;
  }

  get left(): Left | null {
    return this.way && this.way.left(this.at);
  }

  private plan(on: OnRoad, to: PlaceData): void {
    this.way = findWay(this.net, { road: on.road, sample: Math.min(this.net.land.roads[on.road]!.count - 1, Math.round(on.s / ROAD_STEP)) }, to);
    this.at = this.off = this.leg = 0;
  }
}

const near = (metres: number): string => (metres < 200 ? Math.round(metres / 10) * 10 : Math.round(metres / 50) * 50).toLocaleString('en');

/** Time at the wheel in words. */
export function lasting(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const distance = (km: number): string => `${km < 10 ? Math.max(0.1, km).toFixed(1) : Math.round(km).toLocaleString('en')} km`;

/** What the driver has to do next, in one line. */
export function advice(guide: Guide): string {
  const { destination, way, turn } = guide;
  if (!destination) return '';
  if (!way) return `Find a road to reach ${destination.name}`;
  if (guide.wrong) return `Turn round, ${destination.name} is behind you`;
  if (!turn) return `Follow the road to ${destination.name}`;
  const { side, toward } = turn.turn;
  return turn.metres < 15 ? `${side} here to ${toward}` : `${side} to ${toward} in ${near(turn.metres)} m`;
}
