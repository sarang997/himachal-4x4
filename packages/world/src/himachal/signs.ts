import { hash2 } from '../noise.ts';
import { Surface } from '../surfaces.ts';
import type { BoxProp } from '../types.ts';
import { REAL_HEIGHT } from './climate.ts';
import { plotAt, rowHome } from './homes.ts';
import type { Land } from './land.ts';
import { RoadNet, tunnelsOf } from './net.ts';
import { Built, RoadKind, ROAD_STEP, type PlaceData } from './pack.ts';
import { lineOf, type RoadLine } from './roads.ts';
import { besideRoad, sitesOf } from './sites.ts';
import { inTheWay } from './things.ts';

/** What a board looks like. */
export type SignLook = 'route' | 'place' | 'summit' | 'stone' | 'tunnel' | 'notice' | 'hairpin' | 'warning' | 'limit';
export type SignTone = 'green' | 'blue' | 'white' | 'yellow' | 'orange';
export type SignMark = 'left' | 'right' | 'steepUp' | 'steepDown' | 'rocks' | 'bridge' | 'school' | 'cattle' | 'horn' | 'none';

/** One line of a board. `arrow` counts eighths of a turn to the left: 0 is ahead, 2 is left and -2 is right. */
export interface SignRow { readonly text: string; readonly km?: number; readonly arrow?: number }

/** A post or beam in the board's own axes: x to the right of whoever reads it, y up, z toward them. Middle, then half size. */
export type Strut = readonly [x: number, y: number, z: number, hx: number, hy: number, hz: number];

/** A board, stone or panel beside or above a road. */
export interface Sign {
  readonly look: SignLook;
  readonly tone: SignTone;
  readonly mark: SignMark;
  readonly rows: readonly SignRow[];
  /** Real altitude, kilometre of the road, number of a bend, percent of a slope or a speed, by what it is. */
  readonly number: number;
  /** Foot of its middle, in world coordinates. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Unit direction that it faces, toward the traffic that it is for. */
  readonly fx: number;
  readonly fz: number;
  readonly wide: number;
  readonly tall: number;
  /** Metres from its foot to its lower edge. */
  readonly up: number;
  readonly struts: readonly Strut[];
  /** Whether its posts stop a truck. */
  readonly solid: boolean;
  /** The same for boards that show the same. */
  readonly key: string;
  readonly road: number;
  readonly sample: number;
  /** 1 for those who drive toward higher samples. */
  readonly way: 1 | -1;
}

/** Roads of the whole country and of the state. The rest belong to the villages. Their milestones tell them apart. */
const NATIONAL = /^(trunk|rohtang|shimla|kangra|atal|kinnaur)$/;
const STATE = /^(parvati|naggar|kibber|koksar|sangla|kalpa|kasauli|chail|naina)$/;
/** Goals that are worth naming from far away. */
const GOALS = /^(Delhi|Ambala|Chandigarh|Shimla|Mandi|Kullu|Manali|Keylong|Kaza|Rampur|Reckong Peo|Dharamshala)$/;

/** Short lines for the yellow boards of the mountain roads. */
export const SAFETY: readonly (readonly [string, string])[] = [
  ['Drive like the view', 'is worth the wait'], ['The mountain has time.', 'Take some too'], ['Hot chai ahead.', 'Arrive to drink it'], ['Slow wheels', 'see more snow'],
  ['This bend gives', 'no second take'], ['A horn for the bend,', 'a smile for the cow'], ['Your mother called.', 'She said go slowly'], ['Low gear,', 'high spirits'],
  ['Leave the racing', 'to the river'], ['Wide sky,', 'narrow road'], ['Gaze at the stars', 'from a parked car'], ['The next bend', 'keeps its secrets'],
  ['Hands cut this road.', 'Treat it kindly'], ['Clouds may overtake.', 'You should not'], ['You read this in time.', 'Well driven'], ['A calm foot', 'climbs any pass'],
  ['Let the goats', 'win this one'], ['Rest the engine,', 'feed the soul'], ['Home is a place', 'you reach gently'], ['Brake early,', 'boast later'],
  ['The hills were here first.', 'Give way'], ['Keep left,', 'keep laughing'], ['Beds are for dreams.', 'Bends are not'], ['Stop for the photo,', 'not in the photo'],
  ['Snow falls softly.', 'Trucks do not'], ['Sing loudly,', 'steer softly'], ['The valley looks best', 'from the road'], ['Patience is', 'the strongest gear'],
  ['No hurry today.', 'The peaks will wait'], ['Seat belts hug', 'like family'],
];

export interface Goal { readonly place: number; readonly name: string; readonly km: number; readonly size: number }

/** Real distances along the roads, for whoever writes the boards. */
export class Guide {
  readonly net: RoadNet;
  private readonly land: Land;
  /** Real kilometres from every place to every junction, place by place. */
  private readonly far: Float64Array;
  private readonly homes: readonly number[];
  private readonly sizes: readonly number[];

  constructor(land: Land) {
    this.land = land;
    const net = (this.net = new RoadNet(land));
    const { places } = land.data;
    const n = net.nodes.length;
    this.far = new Float64Array(places.length * n).fill(Infinity);
    this.homes = places.map((p) => this.stretchAt(p.road, p.sample));
    this.sizes = places.map((p) => (GOALS.test(p.name) ? 4 : p.kind === 'city' ? 3 : p.kind === 'town' ? 2 : 1));
    const lengths = net.stretches.map((s) => this.between(s.road, s.from, s.to));
    const done = new Uint8Array(n);
    places.forEach((p, k) => {
      const s = net.stretches[this.homes[k]!]!;
      const row = this.far.subarray(k * n, (k + 1) * n);
      row[s.a] = this.between(p.road, p.sample, s.from);
      row[s.b] = Math.min(row[s.b]!, this.between(p.road, p.sample, s.to));
      done.fill(0);
      for (;;) {
        let at = -1;
        for (let i = 0; i < n; i++) if (!done[i] && row[i]! < Infinity && (at < 0 || row[i]! < row[at]!)) at = i;
        if (at < 0) break;
        done[at] = 1;
        for (const e of net.nodes[at]!) {
          const t = net.stretches[e]!;
          const other = t.a === at ? t.b : t.a;
          row[other] = Math.min(row[other]!, row[at]! + lengths[e]!);
        }
      }
    });
  }

  /** Real kilometres between two samples of a road. */
  between(road: number, a: number, b: number): number {
    const { km } = this.land.roads[road]!;
    return Math.abs(km[a]! - km[b]!);
  }

  /** The stretch that a sample of a road belongs to. */
  stretchAt(road: number, sample: number): number {
    let best = 0;
    let least = Infinity;
    this.net.stretches.forEach((s, n) => {
      if (s.road !== road) return;
      const gap = Math.max(s.from - sample, sample - s.to, 0);
      if (gap < least) [least, best] = [gap, n];
    });
    return best;
  }

  /**
   * Real kilometres to a place for someone who drives on in the direction `way`, or Infinity when turning round is
   * shorter. Give the stretch for someone who stands in a junction and is about to take it.
   */
  ahead(place: number, road: number, sample: number, way: 1 | -1, arm?: number): number {
    return this.along(place, road, sample, way, arm ?? this.stretchAt(road, sample), arm === undefined ? -0.01 : 0.01);
  }

  private along(place: number, road: number, sample: number, way: 1 | -1, stretch: number, slack: number): number {
    const s = this.net.stretches[stretch]!;
    const n = this.net.nodes.length;
    const up = this.between(road, sample, s.to) + this.far[place * n + s.b]!;
    const down = this.between(road, sample, s.from) + this.far[place * n + s.a]!;
    let [on, back] = way === 1 ? [up, down] : [down, up];
    if (this.homes[place] === stretch) {
      const p = this.land.data.places[place]!;
      const direct = this.between(road, sample, p.sample);
      if ((p.sample - sample) * way > 0) on = Math.min(on, direct);
      else back = Math.min(back, direct);
    }
    return on <= back + slack ? on : Infinity;
  }

  /** The next place of at least size `small` that is `least` real kilometres away or more. */
  next(road: number, sample: number, way: 1 | -1, least: number, small: number): { readonly name: string; readonly km: number } | null {
    const stretch = this.stretchAt(road, sample);
    let [best, near] = [-1, Infinity];
    for (let k = 0; k < this.sizes.length; k++) {
      if (this.sizes[k]! < small) continue;
      const km = this.along(k, road, sample, way, stretch, -0.01);
      if (km >= least && km < near) [near, best] = [km, k];
    }
    return best < 0 ? null : { name: this.land.data.places[best]!.name, km: near };
  }

  /**
   * Up to `most` places ahead, near ones first: the next of at least size `small`, a larger one beyond it, and a famous
   * goal. `least` is how many real kilometres away the first has to be.
   */
  goals(road: number, sample: number, way: 1 | -1, most: number, least: number, small: number, luck: number, arm?: number): Goal[] {
    const list: Goal[] = [];
    const [stretch, slack] = [arm ?? this.stretchAt(road, sample), arm === undefined ? -0.01 : 0.01];
    this.land.data.places.forEach((p, place) => {
      const km = this.along(place, road, sample, way, stretch, slack);
      if (km >= least && km < Infinity) list.push({ place, name: p.name, km, size: this.sizes[place]! });
    });
    list.sort((a, b) => a.km - b.km);
    const out: Goal[] = [];
    const next = (size: number, skip = 0): void => {
      const beyond = out.length ? out[out.length - 1]!.km + 0.6 : 0;
      const fit = list.filter((g) => g.km > beyond && g.size >= size);
      const g = fit[Math.min(skip, fit.length - 1)];
      if (g && out.length < most) out.push(g);
    };
    next(small);
    if (out.length === 0) next(1);
    if (most > 2) next(2);
    next(4, most > 2 && luck < 0.45 ? 1 : 0);
    if (out.length < most) next(2);
    if (out.length < Math.min(2, most)) next(1);
    return out;
  }
}

/** One way out of a junction: the stretch it follows, from which sample and in which direction, and how it is shown on a board. */
export interface Arm { readonly stretch: number; readonly road: number; readonly sample: number; readonly way: 1 | -1; readonly arrow: number; readonly angle: number }

/** The ways out of the junction at the end of a stretch, as someone who drives toward it sees them. Straight on comes first. */
export function armsAt(land: Land, net: RoadNet, stretch: number, way: 1 | -1): Arm[] {
  const s = net.stretches[stretch]!;
  const node = way === 1 ? s.b : s.a;
  const r = land.roads[s.road]!;
  const end = way === 1 ? s.to : s.from;
  const before = Math.min(s.to, Math.max(s.from, end - way * 7));
  const [hx, hz] = [r.x[end]! - r.x[before]!, r.z[end]! - r.z[before]!];
  const arms = net.nodes[node]!.filter((e) => e !== stretch).map((e) => {
    const t = net.stretches[e]!;
    const out: 1 | -1 = t.a === node ? 1 : -1;
    const sample = out === 1 ? t.from : t.to;
    const q = land.roads[t.road]!;
    const at = Math.min(t.to, Math.max(t.from, sample + out * 14));
    // Some roads start a little way from the one that they belong to, so only their own direction counts.
    const [dx, dz] = [q.x[at]! - q.x[sample]!, q.z[at]! - q.z[sample]!];
    // The left of a heading is (z, -x).
    return { stretch: e, road: t.road, sample, way: out, angle: Math.atan2(dx * hz - dz * hx, dx * hx + dz * hz), arrow: 0 };
  });
  if (arms.length === 0) return arms;
  const through = arms.reduce((a, b) => (Math.abs(b.angle) < Math.abs(a.angle) ? b : a));
  const eighths = (angle: number): number => Math.max(-3, Math.min(3, Math.round(angle / (Math.PI / 4))));
  const on = Math.abs(through.angle) < 0.7 ? 0 : eighths(through.angle);
  return arms.map((arm) => {
    // Ways that leave at a small angle still turn off from the one that goes straight on.
    const arrow = arm === through ? on : arm.angle > through.angle ? Math.max(eighths(arm.angle), on + 1) : Math.min(eighths(arm.angle), on - 1);
    return { ...arm, arrow };
  }).sort((a, b) => Math.abs(a.arrow) - Math.abs(b.arrow) || b.arrow - a.arrow);
}

/** A bend of a road. Positive turns left for someone going toward higher samples. Hairpins in a flight are numbered. */
export interface Bend { readonly from: number; readonly to: number; readonly turn: number; number: number; of: number }
export const HAIRPIN_TURN = 2.25;

export function bendsOf(r: RoadLine): Bend[] {
  const out: Bend[] = [];
  const least = 0.013;
  for (let i = 2; i < r.count - 2;) {
    const way = Math.sign(r.bend[i]!);
    if (Math.abs(r.bend[i]!) < least) { i++; continue; }
    let [turn, last, gap] = [0, i, 0];
    for (let k = i; k < r.count - 2 && gap < 3; k++) {
      if (r.bend[k]! * way >= least) {
        turn += r.bend[k]! * ROAD_STEP;
        last = k;
        gap = 0;
      } else gap++;
    }
    if (Math.abs(turn) > 0.75 && Math.abs(turn) / ((last - i + 1) * ROAD_STEP) > 0.019) out.push({ from: i, to: last, turn, number: 0, of: 0 });
    i = last + 1;
  }
  const tight = out.filter((b) => Math.abs(b.turn) > HAIRPIN_TURN && r.kind[b.from]! >= RoadKind.Highway && r.kind[b.from]! <= RoadKind.Rough);
  for (let a = 0; a < tight.length;) {
    let b = a;
    while (b + 1 < tight.length && tight[b + 1]!.from - tight[b]!.to < 150) b++;
    const flight = tight.slice(a, b + 1);
    if (flight.length > 2) {
      // They count from the bottom.
      if (r.y[flight[0]!.from]! > r.y[flight[flight.length - 1]!.from]!) flight.reverse();
      flight.forEach((h, n) => { h.number = n + 1; h.of = flight.length; });
    }
    a = b + 1;
  }
  return out;
}

const divided = (kind: number): boolean => kind <= RoadKind.FourLane;
/** Size of boards with directions, samples that they stand before a junction, samples between boards with distances, and speed limits outside and inside towns, by kind of road. */
const ROUTE = [
  { wide: 6.4, tall: 3.2, before: 46, every: 330, pace: 100, town: 80 }, { wide: 5.2, tall: 2.6, before: 38, every: 300, pace: 80, town: 60 }, { wide: 3.4, tall: 1.7, before: 18, every: 420, pace: 50, town: 40 },
  { wide: 2.8, tall: 1.4, before: 14, every: 420, pace: 40, town: 30 }, { wide: 2.1, tall: 1.05, before: 10, every: 460, pace: 20, town: 20 }, { wide: 1.6, tall: 0.8, before: 8, every: 600, pace: 20, town: 20 },
] as const;
/** Samples of the trunk road under the viaduct of the metro, whose piers fill the middle strip. */
const VIADUCT = [60, 1020] as const;
const ALL: readonly [number, number] = [0, Infinity];

interface Draft { readonly look: SignLook; readonly tone: SignTone; readonly mark?: SignMark; readonly rows?: readonly SignRow[]; readonly number?: number }

/** Finds every board of one road. */
function signsOn(land: Land, guide: Guide, l: number): Sign[] {
  const out: Sign[] = [];
  const r = land.roads[l]!;
  const { id } = land.data.roads[l]!;
  const { places } = land.data;
  const book = sitesOf(land);
  const rank = NATIONAL.test(id) ? 0 : STATE.test(id) ? 1 : 2;
  const tone = (['green', 'blue', 'white'] as const)[rank]!;
  const busy = { 1: new Uint8Array(r.count), [-1]: new Uint8Array(r.count) } as Record<1 | -1, Uint8Array>;
  const mark = (i: number, way: 1 | -1, room: number): void => { busy[way].fill(1, Math.max(0, i - room), i + room + 1); };
  const open = (i: number, reach: number): boolean => {
    if (i < 5 || i > r.count - 6) return false;
    for (let k = i - reach; k <= i + reach; k++) if (r.built[k] !== Built.Open) return false;
    return true;
  };
  const push = (draft: Draft, i: number, way: 1 | -1, aside: number, up: number, wide: number, tall: number, struts: readonly Strut[], solid: boolean): void => {
    const { look, tone, mark = 'none', rows = [], number = 0 } = draft;
    out.push({
      look, tone, mark, rows, number, ...besideRoad(r, i, aside), y: r.y[i]!, fx: -r.hx[i]! * way, fz: -r.hz[i]! * way, up, wide, tall, struts, solid,
      key: `${look}|${tone}|${mark}|${number}|${(wide / tall).toFixed(1)}|${rows.map((q) => `${q.text}~${q.km ?? ''}~${q.arrow ?? ''}`).join('|')}`, road: l, sample: i, way,
    });
  };

  /** Puts up a board at the left of the traffic, at the first free place near the one wanted. Its words may depend on where that is. */
  const stand = (draft: Draft | ((i: number) => Draft), wanted: number, way: 1 | -1, wide: number, tall: number, low: number, slack = 5, room = 4, between = ALL): boolean => {
    for (let k = 0; k <= slack * 2; k++) {
      const i = wanted - way * (k % 2 ? (k + 1) / 2 : -k / 2);
      if (i < between[0] || i > between[1] || !open(i, 2) || busy[way][i] || (i % 9 >= 3 && i % 9 <= 5)) continue;
      if (r.lay[i]! * way > 0.05 || r.drift[i]! > 2.6) continue;
      const kind = r.kind[i]!;
      const least = r.paved[i]! + wide / 2 + (kind >= RoadKind.Rough ? 0.3 : 0.5);
      const off = divided(kind) ? r.level[i]! + wide / 2 - (kind === RoadKind.Expressway ? 0.4 : 0.9) : Math.max(least, r.level[i]! - 0.35);
      const { x, z } = besideRoad(r, i, way * off);
      const fall = way === 1 ? r.fallLeft[i]! : r.fallRight[i]!;
      // Feet need ground under them, and no board may be swallowed by a wall of rock.
      if (wide > 1.5 && off + wide / 2 > r.level[i]! + 0.9 && (fall > 3 || fall < -4)) continue;
      if (inTheWay(land, x, z, l, i, wide / 2 + 0.9) || book.taken(x, z, wide / 2 - 1)) continue;
      if (wide > 1.35 && !divided(kind) && (rowHome(land, l, plotAt(i - 1), way) || rowHome(land, l, plotAt(i + 1), way))) continue;
      const up = low + Math.max(0, r.drift[i]! - 0.4);
      const thick = wide > 4 ? 0.09 : wide > 2 ? 0.055 : 0.038;
      const post = (at: number): Strut => [at, (up + tall - 1.24) / 2, -0.03 - thick, thick, (up + tall + 1.16) / 2, thick];
      push(typeof draft === 'function' ? draft(i) : draft, i, way, way * off, up, wide, tall, wide > 1.5 ? [post(-wide * 0.34), post(wide * 0.34)] : [post(0)], wide > 2);
      mark(i, way, room);
      return true;
    }
    return false;
  };

  /** Panels on a frame above the lanes of one direction. */
  const gantry = (drafts: (i: number) => readonly Draft[], wanted: number, way: 1 | -1, between = ALL): boolean => {
    for (let k = 0; k < 14; k++) {
      const i = wanted - way * k;
      if (i < between[0] || i > between[1] || !open(i, 3) || busy[way][i] || i % 9 < 2 || i % 9 > 7 || !divided(r.kind[i]!) || (l === 0 && i > VIADUCT[0] && i < VIADUCT[1])) continue;
      const roomy = r.paved[i]! > 13;
      const [inner, outer, middle] = [roomy ? 1 : 0.55, r.paved[i]! + 1.5, (r.median[i]! + r.paved[i]!) / 2];
      const [foot, over] = [besideRoad(r, i, way * outer), besideRoad(r, i, way * middle)];
      if (inTheWay(land, foot.x, foot.z, l, i, 1) || inTheWay(land, over.x, over.z, l, i, 7) || book.taken(foot.x, foot.z, 0)) continue;
      const panels = drafts(i);
      const wide = panels.length > 1 ? (roomy ? 6.2 : 4.3) : roomy ? 8.4 : 6.6;
      const [tall, up] = [wide / 2, 5.9];
      const [across, reach, legs] = [(2 * middle - outer - inner) / 2, (outer - inner) / 2, [middle - outer, middle - inner]];
      const frame: Strut[] = [
        ...legs.map((x): Strut => [x, (up + tall - 1) / 2, -0.32, 0.17, (up + tall + 1) / 2, 0.17]), [across, up + tall * 0.72, -0.32, reach, 0.13, 0.13], [across, up + tall * 0.2, -0.32, reach, 0.1, 0.1],
      ];
      panels.forEach((d, n) => {
        const shift = panels.length > 1 ? (n === 0 ? -1 : 1) * (wide / 2 + 0.15) : 0;
        // Right of the reader is toward the middle of the road.
        push(d, i, way, way * (middle - shift), up, wide, tall, n > 0 ? [] : frame.map(([x, y, z, hx, hy, hz]): Strut => [x - shift, y, z, hx, hy, hz]), n === 0);
      });
      mark(i, way, 6);
      return true;
    }
    return false;
  };

  const rounded = (km: number): number => Math.max(1, Math.round(km));

  // Junctions come first, because a wrong turn costs the most.
  guide.net.stretches.forEach((s, n) => {
    if (s.road !== l || s.to - s.from < 12) return;
    for (const way of [1, -1] as const) {
      const end = way === 1 ? s.to : s.from;
      const arms = armsAt(land, guide.net, n, way);
      if (arms.length < 2) continue;
      const kind = r.kind[Math.min(r.count - 1, Math.max(0, end - way * 12))]!;
      const size = ROUTE[kind]!;
      // Side roads without a place on them go by their own name. Loose ends go without.
      const unnamed = ({ road, arrow }: Arm): SignRow[] => (land.data.roads[road]!.name.length > 20 ? [] : [{ text: land.data.roads[road]!.name, arrow }]);
      /** Where each way leads, with distances from the board. */
      const groups = (i: number, each: number): SignRow[][] => arms.map((arm) => {
        const goals = guide.goals(arm.road, arm.sample, arm.way, each, 0.2, 1, 1, arm.stretch);
        const more = guide.between(l, i, end);
        return goals.length ? goals.map((g) => ({ text: g.name, km: rounded(g.km + more), arrow: arm.arrow })) : unnamed(arm);
      });
      const before = Math.min(size.before, Math.floor((s.to - s.from) * 0.45));
      const at = end - way * before;
      const each = arms.length > 2 ? 1 : 2;
      // They stand between this junction and the one before.
      const room: readonly [number, number] = way === 1 ? [s.from + 2, s.to - 5] : [s.from + 5, s.to - 2];
      if (groups(at, each).flat().length === 0) continue;
      const words = (i: number): Draft => ({ look: 'route', tone, rows: groups(i, each).flat().slice(0, 4) });
      if (divided(kind)) {
        const panels = (i: number): Draft[] => {
          const [on, ...off] = groups(i, 2);
          const [main, side] = [on!, off.flat().slice(0, 3)].map((rows): Draft => ({ look: 'route', tone: 'green', rows }));
          if (side!.rows!.length === 0) return [main!];
          return arms[1]!.arrow > arms[0]!.arrow ? [side!, main!] : [main!, side!];
        };
        if (!gantry(panels, at, way, room)) stand(words, at, way, size.wide, size.tall, 2.3, 9, 4, room);
        if (s.to - s.from > before * 3) stand((i) => ({ look: 'route', tone: 'blue', rows: groups(i, 1).flat().slice(0, 3) }), at - way * (kind === RoadKind.Expressway ? 62 : 48), way, size.wide, size.tall, 2.3, 8, 4, room);
      } else if (!stand(words, at, way, size.wide, size.tall * (arms.length > 2 ? 1.25 : 1), kind >= RoadKind.Rough ? 1.25 : 1.6, 8, 4, room)) {
        // A small one fits where there are houses or cliffs.
        stand((i) => ({ look: 'route', tone, rows: groups(i, 1).flat().slice(0, 3) }), end - way * Math.max(6, before - 2), way, 1.3, 0.8, 1.7, 8, 2, room);
      }
    }
  });

  // Tunnels have names, and it is good to know how long they are.
  const tunnels = tunnelsOf([r]);
  tunnels.forEach((t, n) => {
    const away = (p: { readonly x: number; readonly z: number }): number => Math.hypot(p.x - r.x[t.from]!, p.z - r.z[t.from]!);
    const near = places.filter((p) => p.kind !== 'sight' && p.kind !== 'pass').reduce((a, b) => (away(b) < away(a) ? b : a));
    const text = id === 'atal' ? 'Atal Tunnel' : `${near.name} Tunnel${tunnels.length > 1 ? ` ${n + 1}` : ''}`;
    const [km, wide] = [guide.between(l, t.from, t.to), divided(r.kind[t.from]!) ? 3.6 : 2.6];
    for (const way of [1, -1] as const) stand({ look: 'tunnel', tone: 'blue', rows: [{ text, km: Math.round(km * 10) / 10 }] }, (way === 1 ? t.from : t.to) - way * (divided(r.kind[t.from]!) ? 30 : 17), way, wide, wide / 2, 1.8, 10);
  });

  // Passes and sights are named where they are, and towns where their houses begin.
  for (const p of places) {
    if (p.road !== l || (p.kind !== 'pass' && p.kind !== 'sight')) continue;
    for (const way of [1, -1] as const) {
      const at = Math.min(r.count - 10, Math.max(9, p.sample - way * 3));
      const wide = r.kind[at]! >= RoadKind.Track ? 2 : 2.8;
      stand({ look: 'summit', tone: 'yellow', rows: [{ text: p.name }], number: Math.round(r.y[p.sample]! * REAL_HEIGHT) }, at, way, wide, wide * 0.58, 1.05, 14);
    }
  }
  for (const way of [1, -1] as const) {
    let [inside, left, last] = [false, -1000, ''];
    /** The place whose houses these are. Large ones reach farther. */
    const townAt = (i: number): PlaceData => {
      let [near, least] = [places[0]!, Infinity];
      for (const p of places) {
        const d = p.kind === 'sight' || p.kind === 'pass' ? Infinity : Math.hypot(p.x - r.x[i]!, p.z - r.z[i]!) / (p.kind === 'city' ? 3 : p.kind === 'town' ? 1.7 : 1);
        if (d < least) [least, near] = [d, p];
      }
      return near;
    };
    for (let i = way === 1 ? 6 : r.count - 7; i > 5 && i < r.count - 6; i += way * 3) {
      const town = land.settled(r.x[i]!, r.z[i]!);
      if (inside && town < -0.12) [inside, left] = [false, i];
      if (town < 0.04) continue;
      const near = townAt(i);
      // Some towns run into the next one, and ragged edges are not another town.
      if (near.name === last && (inside || Math.abs(i - left) < 160)) continue;
      inside = true;
      last = near.name;
      const kind = r.kind[i]!;
      const wide = divided(kind) ? 4.2 : kind >= RoadKind.Rough ? 1.9 : 2.5;
      stand({ look: 'place', tone: near.kind === 'village' ? 'white' : 'blue', rows: [{ text: near.name }], number: Math.round(land.roads[near.road]!.y[near.sample]! * REAL_HEIGHT) }, i, way, wide, wide / 2, divided(kind) ? 2.1 : 1.5, 10);
      stand({ look: 'limit', tone: 'white', number: ROUTE[kind]!.town }, i + way * 8, way, 0.9, 0.9, 1.9, 6, 2);
      if (!divided(kind) && hash2(i, l, 902) < 0.6) stand({ look: 'warning', tone: 'white', mark: 'school' }, i + way * 26, way, 1, 0.9, 1.8, 6, 2);
    }
  }

  // Distances, after every junction and now and then on the way.
  for (const way of [1, -1] as const) {
    const told = (at: number, slack: number): void => {
      if (at < 12 || at > r.count - 13) return;
      const kind = r.kind[at]!;
      const size = ROUTE[kind]!;
      const luck = hash2(at, l * 2 + way, 903);
      const draft = (i: number): Draft => ({ look: 'route', tone, rows: guide.goals(l, i, way, 3, divided(kind) ? 4 : 1.5, divided(kind) ? 2 : 1, luck).map((g) => ({ text: g.name, km: rounded(g.km) })) });
      if (draft(at).rows!.length === 0) return;
      if (divided(kind) && hash2(at, l * 2 + way, 904) < 0.62 && gantry((i) => [draft(i)], at, way)) return;
      stand(draft, at, way, size.wide, size.tall, divided(kind) ? 2.3 : kind >= RoadKind.Rough ? 1.25 : 1.6, slack);
    };
    for (const s of guide.net.stretches) if (s.road === l && s.to - s.from > 70) told((way === 1 ? s.from : s.to) + way * (divided(r.kind[way === 1 ? s.from : s.to]!) ? 40 : 22), 8);
    for (let i = 0; i < r.count;) {
      const { every } = ROUTE[r.kind[i]!]!;
      told(i + Math.floor((0.35 + hash2(i, l * 2 + way, 905) * 0.4) * every), 14);
      i += every;
    }
  }

  // Bends, for those who come from a straighter piece of road.
  const bends = bendsOf(r);
  for (const way of [1, -1] as const) {
    let [last, heard] = [-1000, -1000];
    for (const b of way === 1 ? bends : [...bends].reverse()) {
      const [entry, exit] = way === 1 ? [b.from, b.to] : [b.to, b.from];
      const kind = r.kind[entry]!;
      const free = Math.abs(entry - last);
      last = exit;
      if (divided(kind) || kind > RoadKind.Rough) continue;
      const turn: SignMark = b.turn * way > 0 ? 'left' : 'right';
      const at = entry - way * (kind === RoadKind.Highway ? 14 : kind === RoadKind.Hill ? 10 : 7);
      if (b.number > 0) stand({ look: 'hairpin', tone: 'yellow', mark: turn, rows: [{ text: `${b.number}/${b.of}` }] }, at, way, 1.1, 1.5, 1.45, 7, 3);
      else if (Math.abs(b.turn) > HAIRPIN_TURN) stand({ look: 'hairpin', tone: 'yellow', mark: turn }, at, way, 1.1, 1.1, 1.6, 7, 3);
      else if (free > 22 && Math.abs(b.turn) > 0.95) stand({ look: 'warning', tone: 'white', mark: turn }, at, way, 1, 0.9, 1.8, 6, 3);
      // The hill on the inside of a bend hides whoever comes the other way.
      const mid = (b.from + b.to) >> 1;
      if ((b.turn > 0 ? r.fallLeft : r.fallRight)[mid]! < -2.4 && Math.abs(entry - heard) > 210 && stand({ look: 'notice', tone: 'yellow', mark: 'horn', rows: [{ text: 'Sound horn' }] }, entry - way * 5, way, 1.3, 0.8, 1.5, 4, 3)) heard = entry;
    }
  }

  // What the slope, the hillside and the bridges ask for.
  const climb = (i: number, way: 1 | -1, over: number): number => (r.y[Math.min(r.count - 1, Math.max(0, i + way * over))]! - r.y[i]!) / (over * ROAD_STEP);
  const warn = (mark: SignMark, i: number, way: 1 | -1, slack: number, number = 0): boolean => stand({ look: 'warning', tone: 'white', mark, number }, i, way, 1, 0.9, 1.8, slack, 3);
  for (const way of [1, -1] as const) {
    // Samples until the next board of each sort may come.
    let [steep, gear, rocks, limit, words] = [0, 0, 0, 0, 60];
    for (let i = way === 1 ? 12 : r.count - 13; i > 11 && i < r.count - 12; i += way) {
      const kind = r.kind[i]!;
      [steep, gear, rocks, limit, words] = [steep - 1, gear - 1, rocks - 1, limit - 1, words - 1];
      if (kind > RoadKind.Rough) continue;
      const town = i % 6 === 0 || limit < 0 ? land.settled(r.x[i]!, r.z[i]!) : -2;
      if (r.kind[i - way] !== kind || limit < 0) {
        limit = 520;
        stand({ look: 'limit', tone: 'white', number: town > 0 ? ROUTE[kind]!.town : ROUTE[kind]!.pace }, i + way * 6, way, 0.9, 0.9, 1.9, 8, 2);
      }
      if (divided(kind)) continue;
      if (r.built[i + way * 10] === Built.Bridge && r.built[i + way * 9] !== Built.Bridge) warn('bridge', i, way, 5);
      if (i % 6) continue;
      const slope = climb(i, way, 44);
      if (gear < 0 && slope < -0.06 && climb(i, way, 190) < -0.052) {
        gear = 620;
        stand({ look: 'notice', tone: 'yellow', rows: [{ text: 'Use low gear' }, { text: 'Long way down' }] }, i, way, 2.2, 1.1, 1.4, 12);
      } else if (steep < 0 && Math.abs(slope) > 0.078) {
        steep = 230;
        warn(slope < 0 ? 'steepDown' : 'steepUp', i, way, 8, Math.round(Math.abs(slope) * 100));
      }
      const fall = (at: number): number => (way === 1 ? r.fallLeft : r.fallRight)[at]!;
      if (rocks < 0 && fall(i) < -6.5 && fall(i + way * 8) < -6.5) {
        rocks = 190 + Math.floor(hash2(i, l, 907) * 160);
        warn('rocks', i, way, 8);
      }
      if (words < 0) {
        words = 250 + Math.floor(hash2(i, l * 2 + way, 908) * 260);
        stand({ look: 'notice', tone: 'yellow', rows: SAFETY[Math.floor(hash2(i, l * 2 + way, 909) * SAFETY.length)]!.map((text) => ({ text })) }, i, way, 2.4, 1.2, 1.3, 14);
      }
      if (town > -0.8 && hash2(i, l * 2 + way, 910) < 0.012) warn('cattle', i, way, 5);
    }
  }

  // Milestones for every real kilometre, where they are not too close together.
  const top = (['yellow', 'green', 'orange'] as const)[rank]!;
  for (const way of [1, -1] as const) {
    let last = -1000;
    for (let i = 14; i < r.count - 18; i++) {
      if (Math.floor(r.km[i]!) === Math.floor(r.km[i - 1]!) || i - last < 16) continue;
      for (let at = i; at < i + 4; at++) {
        const aside = way * (divided(r.kind[at]!) ? r.level[at]! - 0.7 : r.paved[at]! + 0.62);
        const { x, z } = besideRoad(r, at, aside);
        if (!open(at, 1) || busy[way][at] || (at % 9 >= 3 && at % 9 <= 5) || r.drift[at]! > 0.5 || r.lay[at]! * way > 0.05 || inTheWay(land, x, z, l, at, 1.2)) continue;
        const next = guide.next(l, at, way, 0.5, rank === 2 ? 1 : 2) ?? guide.next(l, at, way, 0.5, 1);
        if (!next) break;
        push({ look: 'stone', tone: top, rows: [{ text: next.name, km: rounded(next.km) }], number: Math.floor(r.km[i]!) }, at, way, aside, 0, 0.62, 0.95, [], true);
        last = i;
        break;
      }
    }
  }
  return out;
}

const CELL = 128;
/** Metres that a sign may stand from the middle of its road. */
const ASIDE = 26;

/** Every sign of the world, found road by road as they are asked for. */
export class SignBook {
  readonly guide: Guide;
  private readonly land: Land;
  private readonly made: (readonly Sign[] | undefined)[] = [];
  private readonly cells = new Map<number, Sign[]>();
  private readonly pieces: number[] = [];

  constructor(land: Land) {
    this.land = land;
    this.guide = new Guide(land);
  }

  on(road: number): readonly Sign[] {
    const known = this.made[road];
    if (known) return known;
    const list = signsOn(this.land, this.guide, road);
    this.made[road] = list;
    for (const sign of list) {
      const key = this.key(Math.floor(sign.x / CELL), Math.floor(sign.z / CELL));
      const cell = this.cells.get(key);
      if (cell) cell.push(sign);
      else this.cells.set(key, [sign]);
    }
    return list;
  }

  /** Signs whose foot stands in a rectangle, in an order that does not depend on what was asked for before. */
  within(x0: number, z0: number, x1: number, z1: number): Sign[] {
    const out: Sign[] = [];
    let last = -1;
    for (const piece of this.land.roadIndex.within(x0 - ASIDE, z0 - ASIDE, x1 + ASIDE, z1 + ASIDE, this.pieces)) {
      const l = lineOf(piece);
      if (l !== last) this.on(last = l);
    }
    for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
        for (const s of this.cells.get(this.key(i, j)) ?? []) if (s.x >= x0 && s.x < x1 && s.z >= z0 && s.z < z1) out.push(s);
      }
    }
    return out.sort((a, b) => a.road - b.road || a.sample - b.sample || a.way - b.way || a.x - b.x);
  }

  private key(i: number, j: number): number {
    return (j + 1024) * 2048 + i + 1024;
  }
}

const books = new WeakMap<Land, SignBook>();

export function signBook(land: Land): SignBook {
  let book = books.get(land);
  if (!book) books.set(land, book = new SignBook(land));
  return book;
}

/** Boxes that stand in for milestones and the posts of large boards in physics. */
export function signSolids(signs: readonly Sign[], name: string): BoxProp[] {
  const out: BoxProp[] = [];
  signs.forEach((s, n) => {
    if (!s.solid) return;
    const parts: readonly Strut[] = s.look === 'stone' ? [[0, 0.3, 0, 0.26, 0.55, 0.13]] : s.struts;
    parts.forEach(([x, y, z, hx, hy, hz], k) => out.push({
      kind: 'box', id: `${name},b${n}.${k}`, surface: Surface.Rock, half: { x: hx, y: hy, z: hz }, pitch: 0, facing: { x: s.fx, z: s.fz },
      position: { x: s.x + s.fz * x + s.fx * z, y: s.y + y, z: s.z - s.fx * x + s.fz * z },
    }));
  });
  return out;
}
