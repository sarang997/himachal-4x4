import RAPIER from '@dimforge/rapier3d-compat';
import { Built, Cover, drynessAt, hash2, heightAt, lineOf, REAL_HEIGHT, RoadKind, ROAD_STEP, sampleOf, type RoadLine, type RoadNet, type Spot, type Vec3 } from '@switchback/world';
import { STEP_SECONDS } from '../clock.ts';
import { Group, groups } from '../ground.ts';
import { clamp } from '../math.ts';
import type { Truck } from '../truck.ts';
import type { Happenings, HappeningKind } from './happenings.ts';
import type { Being, RoadTraffic, RoadUser } from './road-traffic.ts';
import type { Roaming } from './roaming.ts';

export type CreatureName = 'sheep' | 'goat' | 'cow_walk' | 'yak' | 'mule' | 'dog' | 'monkey' | 'monkey_sit' | 'man' | 'woman' | 'woman_load' | 'shepherd' | 'child';
export type GroupName = 'flock' | 'cattle' | 'yaks' | 'mules' | 'monkeys' | 'dogs' | 'people' | 'school';

/** Metres from its middle to its nose and to its side, walking and running speed, and whether a truck cannot push past it. */
interface Build { readonly long: number; readonly wide: number; readonly walk: number; readonly run: number; readonly solid: boolean; readonly tall: number }
const BUILDS: Readonly<Record<CreatureName, Build>> = {
  sheep: { long: 0.5, wide: 0.24, walk: 0.95, run: 4.6, solid: false, tall: 0.8 }, goat: { long: 0.55, wide: 0.2, walk: 1.05, run: 5, solid: false, tall: 1 },
  cow_walk: { long: 1.15, wide: 0.34, walk: 0.8, run: 3.4, solid: true, tall: 1.4 }, yak: { long: 1.2, wide: 0.44, walk: 0.75, run: 3.4, solid: true, tall: 1.5 },
  mule: { long: 1, wide: 0.56, walk: 1.15, run: 3.6, solid: true, tall: 1.6 }, dog: { long: 0.42, wide: 0.14, walk: 1.3, run: 6, solid: false, tall: 0.7 },
  monkey: { long: 0.38, wide: 0.15, walk: 1.1, run: 5.5, solid: false, tall: 0.6 }, monkey_sit: { long: 0.25, wide: 0.17, walk: 0, run: 5.5, solid: false, tall: 0.6 },
  man: { long: 0.25, wide: 0.28, walk: 1.3, run: 4.4, solid: false, tall: 1.7 }, woman: { long: 0.25, wide: 0.27, walk: 1.15, run: 4, solid: false, tall: 1.6 },
  woman_load: { long: 0.42, wide: 0.32, walk: 0.95, run: 3.6, solid: false, tall: 1.6 }, shepherd: { long: 0.3, wide: 0.32, walk: 1.05, run: 4.2, solid: false, tall: 1.7 },
  child: { long: 0.2, wide: 0.2, walk: 1.2, run: 4.6, solid: false, tall: 1.2 },
};
const VOICE: Partial<Record<CreatureName, HappeningKind>> = { sheep: 'sheep', goat: 'goat', cow_walk: 'cow', yak: 'yak', mule: 'mule', dog: 'dog', monkey: 'monkey', monkey_sit: 'monkey', shepherd: 'whistle' };

const POOL = 60;
/** Metres of road that share one chance of meeting somebody. */
const SLOT = 96;
/** Metres at which groups come into being and are forgotten. */
const NEAR = 175;
const FAR = 300;
const GONE = 345;
/** Metres around the truck that stay empty when a drive starts. */
const FRONT = 45;
/** Room around the truck that nobody is ever found in. */
const HALF_WIDE = 1.02;
const HALF_LONG = 2.2;
/** Seconds before the truck arrives at which they start to run. */
const NOTICE = 1.9;
const SOLIDS = 10;

/** One animal or person. Positions are those of the physics window, before and after the last tick. */
export class Walker {
  here = false;
  kind: CreatureName = 'sheep';
  /** Which of its kind it is, for its colours and size. */
  look = 0;
  size = 1;
  group: Company | null = null;
  s = 0;
  aside = 0;
  /** Along the road toward higher samples, and to the left of it, in m/s. */
  vs = 0;
  va = 0;
  /** Its own place in the group. */
  ds = 0;
  da = 0;
  /** Seconds for which it runs. */
  fright = 0;
  /** How far its head is down, from 0 to 1, and where it wants it. */
  graze = 0;
  /** Distance walked, for its steps, and how fast that grows. */
  gone = 0;
  pace = 0;
  yaw = 0;
  turned = 0;
  /** How steeply the ground rises the way it faces. */
  slope = 0;
  /** Which way the road runs here, and how its neighbours push it along and across. */
  hx = 0;
  hz = 1;
  ps = 0;
  pa = 0;
  readonly at: Vec3 = { x: 0, y: -900, z: 0 };
  readonly was: Vec3 = { x: 0, y: -900, z: 0 };
  /** Goes up whenever it is put somewhere else. */
  jumps = 0;
}

/** Animals and people that belong together. */
export class Company {
  readonly name: GroupName;
  readonly key: number;
  readonly road: number;
  readonly way: 1 | -1;
  readonly members: Walker[] = [];
  /** Vehicles that are close. */
  readonly passing: RoadUser[] = [];
  readonly seed: number;
  /** The middle of the group. */
  s: number;
  aside: number;
  /** Where across the road it wants to be, and how far its members stray from there. */
  home = 0;
  spread = 0.5;
  /** Seconds left of walking or standing. */
  mood = 0;
  walking = true;
  /** Seconds for which it keeps to the side of the road. */
  yields = 0;
  /** Which side that is. */
  side: 1 | -1 = 1;
  /** Seconds for which somebody has waited for it. */
  held = 0;
  voice = 2;
  turns = 0;
  constructor(name: GroupName, key: number, road: number, s: number, way: 1 | -1, seed: number) {
    this.name = name;
    this.key = key;
    this.road = road;
    this.s = s;
    this.way = way;
    this.seed = seed;
    this.aside = 0;
  }
}

const freshBeing = (): Being => ({ road: -1, s: 0, aside: 0, speed: 0, halfLength: 0.5, halfWidth: 0.3, x: 0, y: 0, z: 0, vx: 0, vz: 0, user: null, fixed: false });

/** Flocks, cattle, pack animals, monkeys and people on foot, wherever the player has got to. */
export class Wayfarers {
  readonly walkers: readonly Walker[] = Array.from({ length: POOL }, () => new Walker());
  readonly companies: Company[] = [];
  private readonly net: RoadNet;
  private readonly roaming: Roaming;
  private readonly flow: RoadTraffic;
  private readonly happenings: Happenings;
  private readonly seed: number;
  private readonly beings: Being[] = Array.from({ length: 48 }, freshBeing);
  private readonly bodies: { readonly body: RAPIER.RigidBody; readonly collider: RAPIER.Collider; walker: Walker | null }[] = [];
  private readonly met = new Set<number>();
  private readonly pieces: number[] = [];
  private readonly spot: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };
  private readonly honks = new Map<number, number>();
  private tick = 0;
  /** The truck on its road: metres along and aside, speed along and across, or no road at all. */
  private readonly truck = { road: -1, s: 0, aside: 0, vs: 0, va: 0, x: 0, y: 0, z: 0, fx: 0, fz: 1, speed: 0 };

  constructor(net: RoadNet, roaming: Roaming, flow: RoadTraffic, happenings: Happenings, world: RAPIER.World, seed = 100) {
    this.net = net;
    this.roaming = roaming;
    this.flow = flow;
    this.happenings = happenings;
    this.seed = seed;
    for (let i = 0; i < SOLIDS; i++) {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -900 - i * 4, 0).setEnabled(false));
      const collider = world.createCollider(RAPIER.ColliderDesc.roundCuboid(0.24, 0.42, 0.85, 0.1).setTranslation(0, 0.92, 0).setFriction(0.3).setCollisionGroups(groups(Group.Traffic, Group.Truck | Group.Barrel)), body);
      this.bodies.push({ body, collider, walker: null });
    }
  }

  /** Puts everyone where they would be around a place, at an hour of the day. */
  settle(x: number, z: number, hour: number): void {
    for (const c of [...this.companies]) this.dismiss(c);
    this.met.clear();
    this.gather(x, z, hour, FRONT, FAR);
  }

  /** Moves everything along with a world that has been given a new middle. */
  rebase(dx: number, dz: number): void {
    for (const w of this.walkers) for (const p of [w.at, w.was]) {
      p.x += dx;
      p.z += dz;
    }
    for (const { body, walker } of this.bodies) if (walker) body.setTranslation({ x: walker.at.x, y: walker.at.y, z: walker.at.z }, false);
  }

  /** Someone at a place in the world sounds a horn. */
  hear(x: number, z: number, hx: number, hz: number): void {
    const { origin } = this.roaming;
    for (const c of this.companies) {
      let close = false;
      for (const w of c.members) {
        const [dx, dz] = [w.at.x + origin.x - x, w.at.z + origin.z - z];
        const ahead = dx * hx + dz * hz;
        if (ahead > -3 && ahead < 40 && Math.abs(dx * hz - dz * hx) < 12) close = true;
      }
      if (close) this.giveWay(c, 9 + hash2(c.seed, this.tick, 971) * 4);
    }
  }

  /** Puts a group on the road at once, for tests and pictures. */
  place(name: GroupName, road: number, s: number, way: 1 | -1 = 1, aside: number | null = null): Company | null {
    const c = this.form(name, -1 - this.tick - this.companies.length, road, s, way, Math.round(s) + road * 7919);
    if (c && aside !== null) {
      c.home = c.aside = aside;
      for (const w of c.members) w.aside = aside + w.da;
    }
    if (c) for (const w of c.members) this.stand(w, c, true);
    return c;
  }

  /** One tick for everyone. Call it before the drivers look at the road. */
  step(trucks: Iterable<Truck>, hour: number, horn: boolean): void {
    this.tick++;
    const { origin } = this.roaming;
    const t = this.truck;
    for (const { body } of trucks) {
      const [p, v, q] = [body.translation(), body.linvel(), body.rotation()];
      Object.assign(t, { x: p.x, y: p.y, z: p.z, fx: 2 * (q.x * q.z + q.w * q.y), fz: 1 - 2 * (q.x * q.x + q.y * q.y), speed: Math.hypot(v.x, v.z) });
      const l = Math.hypot(t.fx, t.fz) || 1;
      t.fx /= l;
      t.fz /= l;
      t.vs = v.x;
      t.va = v.z;
      break;
    }
    const [wx, wz] = [t.x + origin.x, t.z + origin.z];
    if (this.tick % 20 === 0) this.gather(wx, wz, hour, NEAR, FAR);
    if (horn && this.tick % 15 === 0) this.hear(wx, wz, t.fx, t.fz);
    if (this.tick % 10 === 0) this.listen();
    for (let i = this.companies.length - 1; i >= 0; i--) {
      const c = this.companies[i]!;
      this.net.spot(c.road, c.s, 0, this.spot);
      if (this.tick % 20 === 0 && Math.hypot(this.spot.x - wx, this.spot.z - wz) > GONE) this.dismiss(c);
      else this.lead(c);
    }
    for (const w of this.walkers) if (w.here) this.walk(w, w.group!);
    this.embody();
    this.report();
  }

  // --- Who is where -----------------------------------------------------------------------------------------------

  /** Looks at the roads between two distances, and brings in whoever chance has put there for this hour. */
  private gather(x: number, z: number, hour: number, least: number, most: number): void {
    const { land } = this.net;
    this.pieces.length = 0;
    let last = -1;
    for (const piece of land.roadIndex.within(x - most, z - most, x + most, z + most, this.pieces)) {
      const [road, i] = [lineOf(piece), sampleOf(piece)];
      const slot = Math.floor((i * ROAD_STEP) / SLOT);
      const key = road * 16384 + slot;
      if (key === last || this.met.has(key)) continue;
      last = key;
      const line = land.roads[road]!;
      const s = (slot + 0.2 + hash2(key, 1, this.seed + 961) * 0.6) * SLOT;
      const k = Math.round(s / ROAD_STEP);
      if (k < 8 || k > line.count - 9) continue;
      const d = Math.hypot(line.x[k]! - x, line.z[k]! - z);
      if (d < least || d > most) continue;
      this.met.add(key);
      const name = this.fate(key, line, k, hour);
      if (name) this.form(name, key, road, s, hash2(key, 2, this.seed + 961) < 0.5 ? 1 : -1, key + Math.floor(hour) * 131);
    }
    if (this.met.size > 400) {
      for (const key of this.met) {
        const line = land.roads[Math.floor(key / 16384)]!;
        const k = Math.min(line.count - 1, Math.round(((key % 16384) + 0.5) * SLOT / ROAD_STEP));
        if (Math.hypot(line.x[k]! - x, line.z[k]! - z) > most * 2.5) this.met.delete(key);
      }
    }
  }

  /** Who is on a stretch of road at an hour of the day, if anyone. */
  private fate(key: number, line: RoadLine, k: number, hour: number): GroupName | null {
    for (let i = Math.max(0, k - 8); i <= Math.min(line.count - 1, k + 8); i++) if (line.built[i] !== Built.Open) return null;
    const { land } = this.net;
    const [x, z, kind] = [line.x[k]!, line.z[k]!, line.kind[k]!];
    const real = line.y[k]! * REAL_HEIGHT;
    const town = land.settled(x, z);
    const dry = drynessAt(x, z);
    const cover = land.coverAt(x + 14, z + 14);
    const wide = kind <= RoadKind.FourLane;
    const day = hour > 6 && hour < 19;
    const rare = day ? 1 : 0.12;
    const school = (hour > 7.2 && hour < 8.9) || (hour > 13.5 && hour < 15);
    let r = hash2(key, Math.floor(hour), this.seed + 962);
    const chance = (p: number): boolean => (r -= p) < 0;
    if (wide) {
      // Nobody walks in the lanes of a highway, but there are people beside it wherever it runs through a town.
      if (chance(0.012 * rare)) return 'cattle';
      if (town <= 0) return null;
      return chance(0.16 * rare) ? 'people' : chance(0.05) ? 'dogs' : null;
    }
    if (kind >= RoadKind.Hill && real > 700 && real < 4300 && town < 0.35 && chance(0.055 * (day ? 1 : 0.05))) return 'flock';
    if (kind === RoadKind.Highway && real > 900 && real < 2200 && town < 0 && chance(0.012 * rare)) return 'flock';
    if (dry > 0.5 && real > 3000 && town < 0.4 && chance(0.05 * rare)) return 'yaks';
    if (town > -0.9 && real < 2200 && chance((town > 0 ? 0.065 : 0.045) * rare)) return 'cattle';
    if (kind >= RoadKind.Hill && real > 1200 && real < 4200 && town < 0.2 && chance(0.022 * rare)) return 'mules';
    if ((cover === Cover.Trees || cover === Cover.Shrub) && real > 500 && real < 2700 && town < 0.1 && chance(0.06 * (day ? 1 : 0))) return 'monkeys';
    if (town > -0.6 && chance(town > 0 ? 0.09 : 0.03)) return 'dogs';
    if (school && town > -0.8 && chance(0.13)) return 'school';
    if (town > -1 && chance((town > 0 ? 0.4 : 0.16) * rare)) return 'people';
    return null;
  }

  private form(name: GroupName, key: number, road: number, s: number, way: 1 | -1, seed: number): Company | null {
    const r = (k: number): number => hash2(seed, k, this.seed + 963);
    const span = (k: number, a: number, b: number): number => a + Math.floor(r(k) * (b - a + 0.999));
    const who: CreatureName[] = [];
    if (name === 'flock') {
      who.push('shepherd', 'dog');
      const goats = 0.2 + r(3) * 0.35;
      for (let n = span(1, 12, 26), i = 0; i < n; i++) who.push(r(20 + i) < goats ? 'goat' : 'sheep');
    } else if (name === 'cattle') for (let n = span(1, 1, 4), i = 0; i < n; i++) who.push('cow_walk');
    else if (name === 'yaks') for (let n = span(1, 3, 6), i = 0; i < n; i++) who.push('yak');
    else if (name === 'mules') {
      who.push('man');
      for (let n = span(1, 3, 6), i = 0; i < n; i++) who.push('mule');
    } else if (name === 'monkeys') for (let n = span(1, 3, 7), i = 0; i < n; i++) who.push(r(20 + i) < 0.55 ? 'monkey_sit' : 'monkey');
    else if (name === 'dogs') for (let n = span(1, 1, 2), i = 0; i < n; i++) who.push('dog');
    else if (name === 'school') for (let n = span(1, 2, 5), i = 0; i < n; i++) who.push('child');
    else for (let n = span(1, 1, 3), i = 0; i < n; i++) who.push(r(20 + i) < 0.4 ? 'man' : r(20 + i) < 0.7 ? 'woman' : 'woman_load');
    const free = this.walkers.filter((w) => !w.here);
    if (free.length < who.length) return null;

    const line = this.net.land.roads[road]!;
    const k = clamp(Math.round(s / ROAD_STEP), 0, line.count - 1);
    const [paved, level] = [line.paved[k]!, line.level[k]!];
    const c = new Company(name, key, road, s, way, seed);
    c.side = r(4) < 0.5 ? 1 : -1;
    const verge = (paved + level) / 2 + 0.1;
    if (name === 'flock') {
      // They fill the road, a little more on one side.
      c.home = c.side * paved * 0.22;
      c.spread = paved * 0.72;
    } else if (name === 'mules') c.home = c.side * paved * 0.66;
    else if (name === 'cattle' && line.kind[k]! > RoadKind.FourLane && r(5) < 0.6) c.home = c.side * paved * 0.5;
    else if (name === 'yaks') c.home = c.side * paved * 0.6;
    else c.home = c.side * verge;
    if (name !== 'flock') c.spread = name === 'cattle' || name === 'yaks' ? 1.3 : name === 'monkeys' ? 1 : 0.35;
    c.aside = c.home;
    c.mood = 4 + r(6) * 14;
    c.walking = name !== 'monkeys' && r(7) < 0.75;
    const pick = (list: readonly CreatureName[]): number => list.reduce((n, w) => n + (w === 'sheep' || w === 'goat' ? 1 : 0), 0);
    const flock = pick(who);
    who.forEach((kind, i) => {
      const w = free[i]!;
      const [a, b] = [r(100 + i), r(140 + i)];
      w.here = true;
      w.kind = kind;
      w.group = c;
      w.look = a * 0.61 + b * 0.39;
      w.size = kind === 'child' ? 0.9 + a * 0.25 : kind === 'sheep' || kind === 'goat' ? 0.82 + a * 0.3 : 0.92 + a * 0.14;
      if (name === 'flock') {
        // The shepherd walks behind them, and the dog wherever it is needed.
        if (i === 0) [w.ds, w.da] = [-way * (flock * 0.3 + 2.6), c.side * -0.6];
        else if (i === 1) [w.ds, w.da] = [way * flock * 0.12, c.side * (c.spread + 0.7)];
        else [w.ds, w.da] = [((i - 2 + a * 0.9) / flock - 0.5) * flock * 0.6, (b * 2 - 1) * c.spread];
      } else if (name === 'mules') [w.ds, w.da] = i === 0 ? [way * 2.4, 0.5] : [-way * (i - 1) * 3.1, (a - 0.5) * 0.3];
      else if (name === 'cattle' || name === 'yaks') [w.ds, w.da] = [(i - (who.length - 1) / 2) * 3 + (a - 0.5) * 1.4, (b * 2 - 1) * c.spread];
      else if (name === 'monkeys') [w.ds, w.da] = [(i - (who.length - 1) / 2) * 1.5 + (a - 0.5), (b * 2 - 1) * c.spread];
      else [w.ds, w.da] = [(i - (who.length - 1) / 2) * (i % 2 ? 0.7 : 1.1), (i % 2 ? 0.45 : -0.35)];
      w.s = s + w.ds;
      w.aside = c.aside + w.da;
      w.vs = w.va = w.fright = 0;
      w.graze = 0;
      w.gone = b * 5;
      w.turned = way === 1 ? 0 : Math.PI;
      if (name === 'monkeys' || name === 'cattle' || name === 'yaks') w.turned = a * 6.28 - 3.14;
      w.jumps++;
      c.members.push(w);
      this.stand(w, c, true);
    });
    this.companies.push(c);
    return c;
  }

  private dismiss(c: Company): void {
    for (const w of c.members) {
      w.here = false;
      w.group = null;
      w.at.y = w.was.y = -900;
      w.jumps++;
    }
    this.companies.splice(this.companies.indexOf(c), 1);
  }

  // --- What they do -----------------------------------------------------------------------------------------------

  private giveWay(c: Company, seconds: number): void {
    if (c.yields <= 0) {
      // To the side that most of them are on already.
      c.side = c.members.reduce((sum, w) => sum + w.aside, 0) >= 0 ? 1 : -1;
      const first = c.members[c.name === 'flock' ? 2 : 0]!;
      if (c.name === 'flock') this.say('whistle', c.members[0]!, 0.8);
      this.say(VOICE[first.kind], first, 0.7);
      if (c.members.length > 2) this.say('hooves', c.members[2]!, 0.5);
    }
    c.yields = Math.max(c.yields, seconds);
  }

  /** Drivers who sound their horns, and those who have waited long enough. */
  private listen(): void {
    for (const c of this.companies) {
      let waits = false;
      c.passing.length = 0;
      for (const v of this.flow.vehicles) {
        if (!v.here || v.road !== c.road || v.turn?.curve) continue;
        const ahead = (c.s - v.along) * v.dir;
        if (Math.abs(ahead) < 46) c.passing.push(v);
        // Nobody walks back onto the road while something is still going by.
        if (c.yields > 0 && Math.abs(ahead) < 20 && !v.broken) c.yields = Math.max(c.yields, 1.6);
        if (ahead < -4 || ahead > 34) continue;
        if (v.speed < 1.2 && !v.broken && !v.halt) waits = true;
        const heard = this.honks.get(v.index);
        if (heard !== undefined && v.honks !== heard) this.giveWay(c, 10);
      }
      c.held = waits ? c.held + 1 / 6 : Math.max(0, c.held - 1 / 12);
      if (c.held > 7) this.giveWay(c, 12);
    }
    for (const v of this.flow.vehicles) this.honks.set(v.index, v.honks);
  }

  /** Moves the middle of a group, and decides what it does next. */
  private lead(c: Company): void {
    const line = this.net.land.roads[c.road]!;
    const k = clamp(Math.round(c.s / ROAD_STEP), 0, line.count - 1);
    const [paved, level] = [line.paved[k]!, line.level[k]!];
    c.yields = Math.max(0, c.yields - STEP_SECONDS);
    c.mood -= STEP_SECONDS;
    if (c.mood <= 0) {
      const r = (n: number): number => hash2(c.seed, ++c.turns * 8 + n, 972);
      c.walking = !c.walking || c.name === 'mules' || c.name === 'people' || c.name === 'school';
      if (c.name === 'monkeys') c.walking = false;
      c.mood = c.walking ? 14 + r(1) * 22 : 5 + r(2) * 11;
      // Now and then they cross.
      if (r(3) < (c.name === 'flock' ? 0.15 : c.name === 'people' || c.name === 'school' ? 0.06 : 0.3) && Math.abs(c.home) < paved + 2 && line.kind[k]! > RoadKind.FourLane) c.home = -c.home;
    }
    const verge = (paved + level) / 2 + 0.1;
    const wanted = c.yields > 0 ? c.side * verge : c.home;
    c.aside += clamp(wanted - c.aside, -0.9 * STEP_SECONDS, 0.9 * STEP_SECONDS) * (c.yields > 0 ? 2.4 : 1);
    const pace = c.name === 'flock' ? 0.85 : BUILDS[c.members[c.members.length - 1]!.kind].walk;
    // No further than the next bridge, tunnel or end of the road.
    const next = clamp(k + c.way * 8, 0, line.count - 1);
    if (c.walking && line.built[next] === Built.Open && next > 4 && next < line.count - 5) c.s += c.way * pace * STEP_SECONDS;
    c.voice -= STEP_SECONDS;
    if (c.voice > 0) return;
    const r = hash2(c.seed, this.tick, 973);
    c.voice = (c.name === 'flock' ? 0.8 : 4) + r * (c.name === 'flock' ? 2.4 : 11);
    const w = c.members[Math.floor(hash2(c.seed, this.tick, 974) * c.members.length)]!;
    const bells = c.name === 'mules' || ((c.name === 'yaks' || c.name === 'cattle' || c.name === 'flock') && r < 0.4);
    this.say(bells ? 'bell' : VOICE[w.kind], w, bells ? 0.45 : 0.35 + r * 0.3);
  }

  private say(kind: HappeningKind | undefined, w: Walker, strength: number): void {
    if (kind) this.happenings.add(kind, w.at.x, w.at.y + 0.8, w.at.z, strength);
  }

  /** One of them: toward its own place in the group, clear of its neighbours, and out of the way of the truck. */
  private walk(w: Walker, c: Company): void {
    const build = BUILDS[w.kind];
    const line = this.net.land.roads[c.road]!;
    const k = clamp(Math.round(w.s / ROAD_STEP), 0, line.count - 1);
    const [paved, level] = [line.paved[k]!, line.level[k]!];
    const t = this.truck;
    w.was.x = w.at.x;
    w.was.y = w.at.y;
    w.was.z = w.at.z;
    w.fright = Math.max(0, w.fright - STEP_SECONDS);

    // Its own place, which wanders a little.
    const stray = c.yields > 0 ? Math.min(1, (level - paved) * 0.42 / Math.max(0.1, c.spread)) : 1;
    let toS = c.s + w.ds - w.s;
    const toA = c.aside + w.da * stray - w.aside;
    if (c.name === 'flock' && w.kind === 'dog') toS += Math.sin(this.tick * 0.006 + c.seed) * 5;
    const still = !c.walking && c.yields <= 0;
    const slack = still ? 1.3 : 0.35;
    const far = Math.hypot(toS, toA);
    let speed = far < slack ? 0 : Math.min(build.walk * (c.yields > 0 ? 2.2 : 1.5), (far - slack) * 1.4 + 0.25);
    if (c.walking && c.yields <= 0) speed = Math.min(build.walk * 1.45, far * 0.9);
    if (w.kind === 'monkey_sit' && w.fright <= 0) speed = 0;
    let [vs, va] = far > 0.01 ? [(toS / far) * speed, (toA / far) * speed] : [0, 0];
    if (c.walking && w.kind !== 'monkey_sit') vs += c.way * (c.name === 'flock' ? 0.85 : build.walk) * (far < 3 ? 1 : 0.4) * 0.9;

    // The truck. Sideways is measured from the line that it drives along.
    const { hx, hz } = w;
    const [dx, dz] = [w.at.x - t.x, w.at.z - t.z];
    if (Math.abs(dx) < 45 && Math.abs(dz) < 45 && Math.abs(w.at.y - t.y) < 6) {
      const back = t.vs * t.fx + t.va * t.fz < -0.3 ? -1 : 1;
      const ahead = (dx * t.fx + dz * t.fz) * back;
      const side = dx * t.fz - dz * t.fx;
      const half = HALF_WIDE + build.wide + 0.55;
      const reach = HALF_LONG + build.long + 0.7 + t.speed * NOTICE;
      if (ahead > -HALF_LONG - build.long && ahead < reach && Math.abs(side) < half + 0.25) {
        const [hs, ha] = [t.fx * hx + t.fz * hz, t.fx * hz - t.fz * hx];
        // To the nearer side, unless there is no road left on it.
        let to = side >= 0 ? 1 : -1;
        const left = w.aside * Math.sign(hs || 1);
        if (left * to > level - 0.5 && Math.abs(side) < 0.8) to = -to;
        const fast = t.speed > 2.5 ? build.run : Math.max(build.walk * 1.6, 1.8);
        // Left of the truck, in the directions of the road.
        const [ls, la] = [-ha * to, hs * to];
        vs = ls * fast + vs * 0.3;
        va = la * fast;
        if (w.fright <= 0 && t.speed > 2.5) {
          if (hash2(this.tick, w.look * 997, 975) < 0.22) this.say(VOICE[w.kind], w, 0.8);
          if (hash2(this.tick, w.look * 991, 976) < 0.12) this.say('hooves', w, 0.6);
        }
        if (t.speed > 2.5) w.fright = Math.max(w.fright, 0.9);
      }
    }
    // Other vehicles: out of their way, and never into their side.
    let wall = 0;
    let past = 0;
    for (const v of c.passing) {
      if (!v.here || v.road !== c.road) continue;
      const half = v.kind.length / 2 + build.long;
      const ahead = (w.s - v.along) * v.dir;
      if (ahead < -half - 0.3 || ahead > half + 1.2 + v.speed * 1.5) continue;
      const middle = v.dir * v.out;
      const band = v.kind.width / 2 + build.wide + 0.2;
      const off = w.aside - middle;
      if (Math.abs(off) > band + 0.8) continue;
      const to = off >= 0 ? 1 : -1;
      if (Math.abs(off) >= band) {
        if (va * to < 0) va = 0;
      } else {
        va = to * (v.speed > 1.5 ? build.run * 0.8 : Math.max(1.6, build.walk * 1.5));
        if (v.speed > 3) w.fright = Math.max(w.fright, 0.5);
      }
      if (Math.abs(ahead) < half) [wall, past] = [middle + to * (band - 0.12), to];
    }
    // Neighbours keep a little apart. Half of them look around in each tick.
    if (((this.tick + Math.floor(w.look * 997)) & 1) === 0) {
      w.ps = w.pa = 0;
      const eager = w.fright > 0 ? 2.6 : 1.3;
      for (const o of c.members) {
        const a = w.s - o.s;
        if (a > 2.2 || a < -2.2 || o === w) continue;
        const b = w.aside - o.aside;
        const other = BUILDS[o.kind];
        const room = (build.wide + other.wide) * 1.25 + (build.long + other.long) * 0.22;
        const d2 = a * a + b * b;
        if (d2 > room * room || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const push = ((room - d) / (room * d)) * eager;
        w.ps += a * push;
        w.pa += b * push;
      }
    }
    vs += w.ps;
    va += w.pa;
    const quick = 1 - Math.exp(-(w.fright > 0 ? 12 : 4) * STEP_SECONDS);
    w.vs += (vs - w.vs) * quick;
    w.va += (va - w.va) * quick;
    if (Math.hypot(w.vs, w.va) < 0.07 && w.fright <= 0) w.vs = w.va = 0;
    const edge = level - 0.25 + (w.fright > 0 ? 0.6 : 0);
    w.s = clamp(w.s + w.vs * STEP_SECONDS, 4, (line.count - 2) * ROAD_STEP);
    w.aside += w.va * STEP_SECONDS;
    if (Math.abs(w.aside) > edge) w.aside += clamp(Math.sign(w.aside) * edge - w.aside, -1.5 * STEP_SECONDS, 1.5 * STEP_SECONDS);
    if (past !== 0 && (w.aside - wall) * past < 0) w.aside += clamp(wall - w.aside, -9 * STEP_SECONDS, 9 * STEP_SECONDS);
    this.stand(w, c, false);

    // Whatever happens, nobody is ever under the truck.
    const [ex, ez] = [w.at.x - t.x, w.at.z - t.z];
    const ahead = ex * t.fx + ez * t.fz;
    const side = ex * t.fz - ez * t.fx;
    const out = HALF_WIDE + build.wide - Math.abs(side);
    if (out > 0 && Math.abs(ahead) < HALF_LONG + build.long && Math.abs(w.at.y - t.y) < 3.5) {
      // The heavy ones step aside, unless the truck was set down right on top of them.
      const under = Math.abs(ahead) < 1.5 && Math.abs(side) < 0.95;
      const to = (side >= 0 ? 1 : -1) * (build.solid && !under ? Math.min(out, 2.4 * STEP_SECONDS) : out);
      const [px, pz] = [t.fz * to, -t.fx * to];
      w.s += px * w.hx + pz * w.hz;
      w.aside += px * w.hz - pz * w.hx;
      w.at.x += px;
      w.at.z += pz;
      w.fright = Math.max(w.fright, 0.8);
    }

    // Which way it faces, and how its legs go.
    const [mx, mz] = [w.at.x - w.was.x, w.at.z - w.was.z];
    const moved = Math.hypot(mx, mz);
    w.pace += (moved / STEP_SECONDS - w.pace) * 0.15;
    w.gone += moved;
    if (w.pace > 0.18 && moved > 1e-5) {
      const turn = Math.atan2(mx, mz) - w.yaw;
      w.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, (w.fright > 0 ? 9 : 4.5) * STEP_SECONDS);
    }
    if ((this.tick + Math.floor(w.look * 997)) % 6 === 0) {
      const l = build.long * 0.7;
      const climb = (this.ground(w.at.x + Math.sin(w.yaw) * l, w.at.z + Math.cos(w.yaw) * l, w.at.y) - this.ground(w.at.x - Math.sin(w.yaw) * l, w.at.z - Math.cos(w.yaw) * l, w.at.y)) / (2 * l);
      // People stand upright on any slope.
      w.slope += ((l < 0.25 ? 0 : clamp(climb, -0.45, 0.45)) - w.slope) * 0.4;
    }
    const hungry = still && w.pace < 0.25 && w.fright <= 0 && (w.kind === 'sheep' || w.kind === 'goat' || w.kind === 'cow_walk' || w.kind === 'yak') && hash2(Math.floor(w.look * 4096), c.turns, 977) < 0.65;
    w.graze += clamp((hungry ? 1 : 0) - w.graze, -1.6 * STEP_SECONDS, 0.9 * STEP_SECONDS);
  }

  /** Height of the ground at a place in the window, or `otherwise` beyond it. */
  private ground(x: number, z: number, otherwise: number): number {
    const { map } = this.roaming;
    const half = map.size / 2 - 1;
    const y = Math.abs(x) < half && Math.abs(z) < half ? heightAt(map, x, z) : otherwise;
    return Math.abs(y - otherwise) < 1.6 ? y : otherwise;
  }

  /** Works out where someone stands in the window from their place on the road. */
  private stand(w: Walker, c: Company, fresh: boolean): void {
    const { origin } = this.roaming;
    const { spot } = this;
    this.net.spot(c.road, w.s, w.aside, spot);
    w.at.x = spot.x - origin.x;
    w.at.z = spot.z - origin.z;
    w.at.y = this.ground(w.at.x, w.at.z, spot.y);
    w.hx = spot.hx;
    w.hz = spot.hz;
    if (!fresh) return;
    w.yaw = Math.atan2(spot.hx, spot.hz) + w.turned;
    Object.assign(w.was, w.at);
  }

  // --- Being in the way -------------------------------------------------------------------------------------------

  /** Gives bodies to the heavy ones that are nearest to the truck. */
  private embody(): void {
    const t = this.truck;
    for (const b of this.bodies) {
      const w = b.walker;
      if (w && (!w.here || !BUILDS[w.kind].solid || Math.hypot(w.at.x - t.x, w.at.z - t.z) > 44)) {
        b.walker = null;
        b.body.setEnabled(false);
      }
    }
    for (const w of this.walkers) {
      if (!w.here || !BUILDS[w.kind].solid || Math.hypot(w.at.x - t.x, w.at.z - t.z) > 38) continue;
      let b = this.bodies.find((o) => o.walker === w);
      const turn = { x: 0, y: Math.sin(w.yaw / 2), z: 0, w: Math.cos(w.yaw / 2) };
      if (!b) {
        b = this.bodies.find((o) => o.walker === null);
        if (!b) return;
        b.walker = w;
        b.body.setTranslation(w.at, false);
        b.body.setRotation(turn, false);
        b.body.setEnabled(true);
        continue;
      }
      b.body.setNextKinematicTranslation(w.at);
      b.body.setNextKinematicRotation(turn);
    }
  }

  /** Tells drivers who is in their way. Those who stand close together count as one. */
  private report(): void {
    const { walkers } = this.flow;
    walkers.length = 0;
    const { origin } = this.roaming;
    for (const c of this.companies) {
      const line = this.net.land.roads[c.road]!;
      const paved = line.paved[clamp(Math.round(c.s / ROAD_STEP), 0, line.count - 1)]!;
      for (const side of [1, -1]) {
        let [n, a, b, near, wide, x, y, z, v] = [0, Infinity, -Infinity, Infinity, -Infinity, 0, 0, 0, 0];
        const put = (): void => {
          const o = this.beings[walkers.length];
          if (n === 0 || !o) return;
          Object.assign(o, { road: c.road, s: (a + b) / 2, aside: (near + wide) / 2, speed: v / n, halfLength: (b - a) / 2, halfWidth: (wide - near) / 2, x: x / n, y: y / n, z: z / n, vx: 0, vz: 0 });
          walkers.push(o);
          [n, a, b, near, wide, x, y, z, v] = [0, Infinity, -Infinity, Infinity, -Infinity, 0, 0, 0, 0];
        };
        for (const w of c.members) {
          if ((w.aside >= 0 ? 1 : -1) !== side || Math.abs(w.aside) > paved + 0.15) continue;
          const { long, wide: half } = BUILDS[w.kind];
          // Far from the others it counts for itself.
          if (n > 0 && (w.s - long > b + 7 || w.s + long < a - 7)) put();
          n++;
          a = Math.min(a, w.s - long);
          b = Math.max(b, w.s + long);
          near = Math.min(near, w.aside - half);
          wide = Math.max(wide, w.aside + half);
          x += w.at.x + origin.x;
          y += w.at.y;
          z += w.at.z + origin.z;
          v += w.vs;
        }
        put();
      }
    }
  }
}
