import type RAPIER from '@dimforge/rapier3d-compat';
import { Built, hash2, lineOf, REAL_HEIGHT, RoadKind, ROAD_SHAPES, ROAD_STEP, sampleOf, type Quat, type RoadLine, type RoadNet, type Spot, type Vec3 } from '@switchback/world';
import { STEP_SECONDS } from '../clock.ts';
import { clamp, multiplyQuat } from '../math.ts';
import { F, lean, Mode, REACH, RETURN_SECONDS, Vehicle, type VehicleName } from '../traffic.ts';
import type { Truck } from '../truck.ts';
import { Crossings, Curve, type Crossing, type Way } from './crossings.ts';
import type { Roaming } from './roaming.ts';

/** Vehicles that can be on the road at once. */
const POOL: readonly (readonly [VehicleName, number])[] = [['bus', 7], ['lorry', 15], ['jeep', 9], ['car', 14], ['pickup', 6], ['bike', 9]];
/** Vehicles per metre of each kind of road at the busiest time of day, both ways together. */
const DENSITY: readonly number[] = [1 / 27, 1 / 36, 1 / 62, 1 / 95, 1 / 260, 1 / 1700];
/** How common each vehicle is on each kind of road. */
const MIX: readonly Readonly<Record<VehicleName, number>>[] = [
  { bus: 9, lorry: 26, jeep: 14, car: 34, pickup: 9, bike: 8 },
  { bus: 10, lorry: 27, jeep: 13, car: 28, pickup: 9, bike: 13 },
  { bus: 12, lorry: 24, jeep: 16, car: 24, pickup: 10, bike: 14 },
  { bus: 11, lorry: 20, jeep: 25, car: 18, pickup: 12, bike: 14 },
  { bus: 4, lorry: 22, jeep: 34, car: 4, pickup: 14, bike: 22 },
  { bus: 0, lorry: 0, jeep: 45, car: 0, pickup: 15, bike: 40 },
];
/** Share of the usual speed of a road at which each one likes to go. */
const HASTE: Readonly<Record<VehicleName, number>> = { bus: 0.96, lorry: 0.76, jeep: 1.08, car: 1.12, pickup: 0.98, bike: 1.02 };
/** How much a climb slows them down. */
const LOADED: Readonly<Record<VehicleName, number>> = { bus: 3.6, lorry: 5.2, jeep: 0.8, car: 1.2, pickup: 1.4, bike: 0.8 };
/** Seconds they keep to whoever is in front. */
const HEADWAY: Readonly<Record<VehicleName, number>> = { bus: 1.15, lorry: 1.5, jeep: 1, car: 1, pickup: 1.15, bike: 0.8 };

/** Metres from the player at which vehicles come and go. */
const BORN = [430, 640] as const;
const GONE = 760;
/** Metres around the player that are left free when a drive starts. */
const FRONT = 34;
const BRAKE = 2.3;
const HARDEST = 7.8;
const ELBOW = 0.24;
/** Metres ahead at which drivers look for something in the way. */
const SIGHT = 130;
/** Seconds after which nobody expects a truck that stands on the road to drive on. */
const PARKED = 4;
/** Metres sideways for each metre ahead, at the sharpest. */
const SHARPEST = 0.42;
/** Steepest side force, for 1 m/s² of lean, while braking gently for a bend. */
const EASE = 1.5;

/** Anything on the roads that drivers must allow for, in world coordinates. */
export interface Being {
  road: number;
  /** Metres along its road, and left of the middle for someone going toward higher samples. */
  s: number;
  aside: number;
  /** Along the road toward higher samples, in m/s. */
  speed: number;
  halfLength: number;
  halfWidth: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  readonly user: RoadUser | null;
  /** True for things that will not go away by themselves. */
  fixed: boolean;
}

const being = (user: RoadUser | null): Being => ({ road: -1, s: 0, aside: 0, speed: 0, halfLength: 2, halfWidth: 0.95, x: 0, y: 0, z: 0, vx: 0, vz: 0, user, fixed: false });

/** A bus stop, or a tea stall that a driver has set his heart on. */
interface Halt { readonly s: number; readonly out: number; seconds: number; arrived: boolean }

/** On its way from one road to another. */
interface Turn {
  readonly to: Crossing;
  readonly road: number;
  curve: Curve | null;
  /** Metres along the curve, below zero before it starts. */
  gone: number;
  /** Where the old road was left, and the new one is met. */
  readonly a: { road: number; way: Way; s: number; out: number };
  readonly b: { road: number; way: Way; s: number; out: number };
  entered: boolean;
}

/** One vehicle of the pool, with whatever its driver has in mind. */
export class RoadUser extends Vehicle {
  road = 0;
  dir: Way = 1;
  /** Metres along its road. The 32 bits of the state are too coarse for a road of 60 km. */
  along = 0;
  /** Metres left of the middle, as its driver sees it. */
  out = 0;
  /** Which lane it wants, counted from the middle. */
  lane = 0;
  /** What makes this driver faster or slower than others. */
  haste = 1;
  /** Seconds until lanes are thought about again. */
  mull = 0;
  /** Driving on the wrong side to get past something. */
  passing = false;
  /** Seconds for which it lets others by. */
  polite = 0;
  /** Standing at the edge of the road with its hazard lights on. */
  broken = false;
  halt: Halt | null = null;
  stretch = 0;
  turn: Turn | null = null;
  /** Whether the way on from the end of this stretch has been chosen. */
  chosen: Crossing | 'end' | null = null;
  /** Seconds for which nobody has needed a horn. */
  quiet = 0;
  readonly self: Being = being(this);

  override get s(): number {
    return this.along;
  }
}

/** Everyone on the roads around the player: a few dozen vehicles, wherever in the mountains or plains that is. */
export class RoadTraffic {
  readonly vehicles: readonly RoadUser[];
  /** Things on the road that are not vehicles, such as cattle and fallen rocks. */
  readonly obstacles: Being[] = [];
  /** Animals and people on foot, who are noted afresh in every tick. */
  readonly walkers: Being[] = [];
  /** 0 to 1, for how busy the hour is. */
  bustle = 1;
  /** Share of dry grip that is left, which makes drivers careful. */
  grip = 1;
  private readonly net: RoadNet;
  private readonly roaming: Roaming;
  private readonly crossings: Crossings;
  private readonly limits = new Map<number, Float32Array>();
  private readonly beings: Being[] = [];
  private readonly guests: Being[] = [];
  /** Seconds for which each of them has stood still. */
  private readonly stood: number[] = [];
  private readonly pieces: number[] = [];
  private tick = 0;
  /** Numbers for chance, so that every drive from the same place meets the same traffic. */
  private luck = 0;
  private wanted = 0;
  private readonly spare: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };
  private readonly other: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };

  constructor(net: RoadNet, roaming: Roaming, world: RAPIER.World) {
    this.net = net;
    this.roaming = roaming;
    this.crossings = new Crossings(net);
    const names = POOL.flatMap(([name, count]) => Array.from({ length: count }, () => name));
    this.vehicles = names.map((name, i) => new RoadUser(i, name, 1, world));
    for (const v of this.vehicles) this.retire(v);
  }

  /** Fills the roads around a place, as though everyone had been driving there all along. */
  settle(x: number, z: number): void {
    for (const v of this.vehicles) this.retire(v);
    this.refresh(x, z);
    for (let k = 0; k < 400 && this.active < this.wanted; k++) this.arrive(x, z, FRONT, BORN[1]);
  }

  get active(): number {
    let n = 0;
    for (const v of this.vehicles) if (v.here) n++;
    return n;
  }

  /** Moves everything along with a world that has been given a new middle. */
  rebase(dx: number, dz: number): void {
    for (const v of this.vehicles) {
      v.position.x += dx;
      v.position.z += dz;
      if (v.mode === Mode.Lane) continue;
      v.state[F.pose]! += dx;
      v.state[F.pose + 2]! += dz;
      if (v.mode === Mode.Loose && v.body.isEnabled()) v.write();
    }
  }

  /** Someone at a place sounds a horn. Whoever is just ahead of them makes room. */
  hear(x: number, z: number): void {
    const g = this.guests.find((b) => Math.hypot(b.x - x, b.z - z) < 3);
    if (!g || g.road < 0) return;
    for (const v of this.vehicles) {
      if (!v.here || v.mode !== Mode.Lane || v.road !== g.road) continue;
      const ahead = (v.along - g.s) * v.dir;
      if (ahead > 0 && ahead < 34 && v.polite <= 0 && hash2(this.tick, v.index, 931) < 0.8) v.polite = 6 + hash2(this.tick, v.index, 932) * 4;
    }
  }

  /** What is ahead of a place on the road, for a driver who is not one of these. */
  ahead(road: number, s: number, way: Way, aside: number, half: number, range: number): { gap: number; speed: number; other: Being | null } {
    let gap = range;
    let other: Being | null = null;
    for (const o of this.beings) {
      if (o.road !== road || this.guests.includes(o)) continue;
      const d = (o.s - s) * way;
      if (d <= 0 || Math.abs(o.aside - aside) > o.halfWidth + half + 0.3) continue;
      if (d - o.halfLength < gap) [gap, other] = [d - o.halfLength, o];
    }
    return { gap, speed: other ? other.speed * way : 0, other };
  }

  /** Whether a driver who is not one of these could get past what is in front on the wrong side of the road. */
  mayPass(road: number, s: number, way: Way, speed: number, gap: number, other: Being): boolean {
    const line = this.net.land.roads[road]!;
    const slow = Math.max(0, other.speed * way);
    const pace = slow < 0.6 ? 5 : Math.max(speed, slow + 4);
    const seconds = (gap + other.halfLength * 2 + 12) / Math.max(1.8, pace - slow) + 1;
    const far = pace * seconds;
    let turned = 0;
    for (let d = 0; d < Math.min(far, 300); d += ROAD_STEP) {
      turned += line.bend[clamp(Math.round((s + d * way) / ROAD_STEP), 0, line.count - 1)]! * ROAD_STEP;
      if (Math.abs(turned) > 0.75 && d > 24) return false;
    }
    const lane = ROAD_SHAPES[line.kind[clamp(Math.round(s / ROAD_STEP), 0, line.count - 1)]!]!.lanes[0]!;
    for (const o of this.beings) {
      if (o === other || o.road !== road || this.guests.includes(o)) continue;
      const ahead = (o.s - s) * way;
      if (o.speed * way < -0.6 ? ahead > 0 && ahead < far + 15 * seconds : ahead > -6 && ahead < far && Math.abs(o.aside * way + lane) < o.halfWidth + 1.2) return false;
    }
    return true;
  }

  /** Moves every driver on by one tick, and hands nearby vehicles to the physics world. */
  drive(trucks: Iterable<Truck>): void {
    this.tick++;
    const { origin } = this.roaming;
    const near: Vec3[] = [];
    let n = 0;
    for (const truck of trucks) {
      const p = truck.body.translation();
      near.push(p);
      const g = (this.guests[n++] ??= being(null));
      const l = truck.body.linvel();
      this.admit(g, p, l);
      this.stood[n - 1] = Math.hypot(l.x, l.z) < 0.3 ? (this.stood[n - 1] ?? 0) + STEP_SECONDS : 0;
      g.fixed = this.stood[n - 1]! > PARKED;
    }
    this.guests.length = n;
    const focus = near[0];
    if (focus && this.tick % 6 === 0) this.populate(focus.x + origin.x, focus.z + origin.z);

    this.beings.length = 0;
    for (const v of this.vehicles) {
      if (!v.here) continue;
      this.note(v);
      this.beings.push(v.self);
    }
    this.beings.push(...this.guests, ...this.obstacles, ...this.walkers);
    for (const v of this.vehicles) {
      if (!v.here) continue;
      v.state[F.timer]! += STEP_SECONDS;
      v.flash = Math.max(0, v.flash - STEP_SECONDS);
      if (v.mode === Mode.Lane) this.steer(v);
      else if (v.mode === Mode.Loose) this.recover(v, near);
      else if (v.state[F.timer]! >= RETURN_SECONDS) v.enter(Mode.Lane);
    }
    for (const v of this.vehicles) if (v.here) this.present(v, near);
  }

  /** Reads back what the physics step did, and spots anything that was hit. */
  afterStep(): void {
    for (const v of this.vehicles) {
      if (!v.here || !v.body.isEnabled()) continue;
      if (v.mode === Mode.Loose || v.knocked()) {
        v.read();
        this.pose(v, v.position, v.rotation);
      }
    }
  }

  // --- Coming and going -------------------------------------------------------------------------------------------

  private populate(x: number, z: number): void {
    if (this.tick % 30 === 0) this.refresh(x, z);
    const { origin } = this.roaming;
    for (const v of this.vehicles) {
      if (!v.here) continue;
      const d = Math.hypot(v.position.x + origin.x - x, v.position.z + origin.z - z);
      if (d > GONE || (v.chosen === 'end' && v.speed < 0.2 && d > 130 && !v.broken) || (v.mode === Mode.Loose && d > 170 && v.state[F.timer]! > 12) || (!v.broken && v.waiting > 24 && d > 140)) this.retire(v);
    }
    if (this.active < this.wanted) this.arrive(x, z, BORN[0], BORN[1]);
    else if (this.active > this.wanted + 6) {
      // An evening empties the roads slowly, out of sight.
      const far = this.vehicles.find((v) => v.here && Math.hypot(v.position.x + origin.x - x, v.position.z + origin.z - z) > BORN[0]);
      if (far) this.retire(far);
    }
  }

  /** Counts how many vehicles the roads around here should carry. */
  private refresh(x: number, z: number): void {
    const { land } = this.net;
    let sum = 0;
    const r = BORN[1];
    this.pieces.length = 0;
    for (const piece of land.roadIndex.within(x - r, z - r, x + r, z + r, [])) {
      const road = land.roads[lineOf(piece)]!;
      const i = sampleOf(piece);
      if ((road.x[i]! - x) ** 2 + (road.z[i]! - z) ** 2 > r * r) continue;
      this.pieces.push(piece);
      sum += DENSITY[road.kind[i]!]! * ROAD_STEP;
    }
    this.wanted = Math.min(this.vehicles.length - 3, Math.round(sum * this.bustle));
  }

  /** Tries once to put a vehicle on the road somewhere between two distances from a place. */
  private arrive(x: number, z: number, from: number, to: number): void {
    if (this.pieces.length === 0) return;
    const seed = ++this.luck;
    const piece = this.pieces[Math.floor(hash2(seed, 1, 941) * this.pieces.length)]!;
    const road = lineOf(piece);
    const i = sampleOf(piece);
    const line = this.net.land.roads[road]!;
    const kind = line.kind[i]!;
    if (hash2(seed, 2, 941) > DENSITY[kind]! / DENSITY[0]! || i < 4 || i > line.count - 5) return;
    const d = Math.hypot(line.x[i]! - x, line.z[i]! - z);
    if (d < from || d > to) return;
    const name = this.pick(kind, line.y[i]! * REAL_HEIGHT, hash2(seed, 3, 941));
    const v = this.vehicles.find((u) => !u.here && u.name === name);
    if (!v) return;

    const { lanes } = ROAD_SHAPES[kind]!;
    v.dir = hash2(seed, 4, 941) < 0.5 ? 1 : -1;
    v.lane = Math.floor(hash2(seed, 5, 941) * lanes.length);
    v.road = road;
    v.along = i * ROAD_STEP;
    v.out = lanes[v.lane]!;
    // Some never get where they were going.
    v.broken = kind >= RoadKind.FourLane && kind <= RoadKind.Hill && (name === 'lorry' || name === 'bus') && hash2(seed, 6, 941) < 0.05 && line.built[i] === Built.Open && line.lay[i] === 0;
    if (v.broken) v.out = line.paved[i]! - v.kind.width / 2 + 0.35;
    v.haste = 0.86 + hash2(seed, 7, 941) * 0.28;
    v.stretch = this.crossings.stretchAt(road, v.along);
    v.turn = v.halt = v.chosen = null;
    v.passing = false;
    v.polite = v.quiet = v.flash = v.honks = 0;
    v.mull = hash2(seed, 8, 941);
    v.state.fill(0);
    this.note(v);
    const room = v.kind.length + 9 + (v.broken ? 30 : 0);
    const { self } = v;
    for (const o of this.beings) if (o !== self && o.user?.here !== false && Math.abs(o.x - self.x) < room + o.halfLength && Math.abs(o.z - self.z) < room + o.halfLength && Math.abs(o.y - self.y) < 6) return;
    for (const u of this.vehicles) if (u.here && Math.abs(u.self.x - self.x) < room + u.self.halfLength && Math.abs(u.self.z - self.z) < room + u.self.halfLength && Math.abs(u.self.y - self.y) < 6) return;
    if (!v.broken) v.state[F.v] = this.free(v, line, i) * 0.92;
    v.here = true;
    v.enter(Mode.Lane);
    if (v.broken) v.state[F.wait] = 1e6;
    this.note(v);
    this.pose(v, v.position, v.rotation);
    v.jumps++;
  }

  private pick(kind: number, real: number, r: number): VehicleName {
    const mix = MIX[kind]!;
    const names = Object.keys(mix) as VehicleName[];
    // Lorries and jeeps are most of what crosses the high passes.
    const share = (name: VehicleName): number => mix[name] * (real > 3000 && (name === 'car' || name === 'bus') ? 0.5 : 1);
    let left = r * names.reduce((sum, name) => sum + share(name), 0);
    for (const name of names) if ((left -= share(name)) < 0) return name;
    return 'jeep';
  }

  private retire(v: RoadUser): void {
    v.here = false;
    v.enter(Mode.Lane);
    v.body.setEnabled(false);
    v.state[F.v] = 0;
    v.position.y = -900;
    v.self.road = -1;
    v.turn = null;
    v.jumps++;
  }

  // --- Knowing what is where --------------------------------------------------------------------------------------

  /** Notes a truck. It counts as being on a road only when it is. */
  private admit(g: Being, p: Vec3, l: Vec3): void {
    const { origin } = this.roaming;
    g.x = p.x + origin.x;
    g.y = p.y;
    g.z = p.z + origin.z;
    g.vx = l.x;
    g.vz = l.z;
    g.halfLength = 2.05;
    g.halfWidth = 0.95;
    const on = this.net.nearest(g.x, g.z, 22, p.y);
    g.road = -1;
    if (!on) return;
    const i = clamp(Math.round(on.s / ROAD_STEP), 0, this.net.land.roads[on.road]!.count - 1);
    const line = this.net.land.roads[on.road]!;
    if (on.distance > line.level[i]! + 0.5) return;
    g.road = on.road;
    g.s = on.s;
    g.aside = on.aside;
    g.speed = l.x * line.hx[i]! + l.z * line.hz[i]!;
  }

  private note(v: RoadUser): void {
    const { self } = v;
    self.halfLength = v.kind.length / 2;
    self.halfWidth = v.kind.width / 2;
    self.road = v.road;
    self.s = v.along;
    self.aside = v.dir * v.out;
    self.speed = v.speed * v.dir;
    self.fixed = v.broken;
    if (v.mode === Mode.Loose) {
      const { origin } = this.roaming;
      self.x = v.state[F.pose]! + origin.x;
      self.y = v.state[F.pose + 1]!;
      self.z = v.state[F.pose + 2]! + origin.z;
      self.vx = self.vz = self.speed = 0;
      self.fixed = true;
      const on = this.net.nearest(self.x, self.z, 12, self.y);
      self.road = on ? on.road : -1;
      if (on) [self.s, self.aside] = [on.s, on.aside];
      return;
    }
    if (v.mode === Mode.Return) self.speed = 0;
    this.locate(v, 0, 0, this.spare);
    [self.x, self.y, self.z] = [this.spare.x, this.spare.y, this.spare.z];
    self.vx = this.spare.hx * v.speed;
    self.vz = this.spare.hz * v.speed;
  }

  /** The place `offset` metres ahead of the middle of a vehicle, and which way it faces there. */
  private locate(v: RoadUser, offset: number, more: number, out: Spot): void {
    const { turn } = v;
    if (turn?.curve) {
      const g = turn.gone + offset;
      if (g >= 0 && g <= turn.curve.long) {
        turn.curve.spot(g, out);
        const f = Math.min(turn.curve.long, g + 0.5);
        turn.curve.spot(f, this.other);
        turn.curve.spot(f - 0.5, NOSE);
        const [dx, dz] = [this.other.x - NOSE.x, this.other.z - NOSE.z];
        const l = Math.hypot(dx, dz) || 1;
        out.hx = dx / l;
        out.hz = dz / l;
        out.x += out.hz * more;
        out.z -= out.hx * more;
        return;
      }
      const end = g < 0 ? turn.a : turn.b;
      this.net.spot(end.road, end.s + end.way * (g < 0 ? g : g - turn.curve.long), end.way * (end.out + more), out);
      out.hx *= end.way;
      out.hz *= end.way;
      return;
    }
    this.net.spot(v.road, v.along + v.dir * offset, v.dir * (v.out + more), out);
    out.hx *= v.dir;
    out.hz *= v.dir;
  }

  /** Metres of clear road ahead in the band around `out`, and what is at the end of it. */
  private look(v: RoadUser, out: number, range: number): { gap: number; other: Being | null } {
    let gap = range;
    let other: Being | null = null;
    const { self } = v;
    const half = v.kind.width / 2 + ELBOW;
    for (const o of this.beings) {
      if (o === self) continue;
      let free: number;
      if (o.road === self.road && !v.turn?.curve) {
        const ahead = (o.s - self.s) * v.dir;
        if (ahead <= 0 || ahead > range + 12) continue;
        // Bikes squeeze past what others wait behind.
        if (Math.abs(o.aside * v.dir - out) > o.halfWidth + half) continue;
        free = ahead - o.halfLength - self.halfLength;
      } else {
        // Other roads only matter where they meet this one.
        const [dx, dz] = [o.x - self.x, o.z - self.z];
        if (Math.abs(dx) > 24 || Math.abs(dz) > 24 || Math.abs(o.y - self.y) > 3) continue;
        const speed = Math.hypot(self.vx, self.vz);
        this.locate(v, 0, 0, this.spare);
        const { hx, hz } = this.spare;
        const ahead = dx * hx + dz * hz;
        const side = Math.abs(dx * hz - dz * hx);
        if (ahead <= 0 || ahead > 9 + speed * 1.1 || side > o.halfWidth + half + 0.3) continue;
        // Whoever comes the other way on another road is on his own side of it.
        if (o.vx * hx + o.vz * hz < -1) continue;
        free = ahead - o.halfLength - self.halfLength;
      }
      if (free < gap) {
        gap = free;
        other = o;
      }
    }
    return { gap, other };
  }

  /** Metres to whoever comes from behind in a band, and how fast they are. */
  private behind(v: RoadUser, out: number): { gap: number; speed: number } {
    let gap = 90;
    let speed = 0;
    for (const o of this.beings) {
      if (o === v.self || o.road !== v.road || Math.abs(o.aside * v.dir - out) > o.halfWidth + v.kind.width / 2 + ELBOW) continue;
      const back = (v.along - o.s) * v.dir;
      if (back < -(v.self.halfLength + o.halfLength) || back - o.halfLength - v.self.halfLength > gap) continue;
      gap = back - o.halfLength - v.self.halfLength;
      speed = o.speed * v.dir;
    }
    return { gap, speed };
  }

  /** Metres to the nearest one who comes toward it. */
  private oncoming(v: RoadUser, range: number, long = 0): number {
    let least = range;
    for (const o of this.beings) {
      if (o.road !== v.road || o.speed * v.dir > -0.6 || o.halfLength < long) continue;
      const ahead = (o.s - v.along) * v.dir;
      if (ahead > 0 && ahead < least) least = ahead;
    }
    return least;
  }

  /** Whether its driver can see that far along the road. */
  private sees(v: RoadUser, far: number): boolean {
    const line = this.net.land.roads[v.road]!;
    const start = Math.round(v.along / ROAD_STEP);
    let turned = 0;
    for (let d = 0; d * ROAD_STEP < far; d++) {
      const i = start + d * v.dir;
      if (i < 1 || i > line.count - 2) return false;
      turned += line.bend[i]! * ROAD_STEP;
      if (Math.abs(turned) > 0.75) return false;
    }
    return true;
  }

  // --- Driving ----------------------------------------------------------------------------------------------------

  /** Fastest speed for 1 m/s² of sideways lean at each sample, already allowing for braking, in each direction. */
  private limit(road: number): Float32Array {
    let out = this.limits.get(road);
    if (out) return out;
    const line = this.net.land.roads[road]!;
    const n = line.count;
    out = new Float32Array(n * 2);
    const raw = (i: number): number => Math.min(40, Math.sqrt(1 / Math.max(1e-4, Math.abs(line.bend[i]!), Math.abs(line.bend[Math.max(0, i - 1)]!) * 0.8, Math.abs(line.bend[Math.min(n - 1, i + 1)]!) * 0.8)));
    let v = 40;
    for (let i = n - 1; i >= 0; i--) out[i] = v = Math.min(raw(i), Math.sqrt(v * v + EASE * ROAD_STEP));
    v = 40;
    for (let i = 0; i < n; i++) out[n + i] = v = Math.min(raw(i), Math.sqrt(v * v + EASE * ROAD_STEP));
    this.limits.set(road, out);
    return out;
  }

  /** The speed that a driver would choose on an empty road. */
  private free(v: RoadUser, line: RoadLine, i: number): number {
    const { pace } = ROAD_SHAPES[line.kind[i]!]!;
    const [a, b] = [Math.max(0, i - 2), Math.min(line.count - 1, i + 2)];
    const climb = ((line.y[b]! - line.y[a]!) / ((b - a) * ROAD_STEP || 1)) * v.dir;
    const uphill = clamp(1 - Math.max(0, climb) * LOADED[v.name], 0.42, 1);
    const downhill = clamp(1 + Math.min(0, climb) * (LOADED[v.name] > 3 ? 2.4 : 0.9), 0.6, 1);
    const bends = this.limit(v.road)[(v.dir === 1 ? 0 : line.count) + i]! * Math.sqrt(v.kind.lean * this.grip);
    const town = this.net.land.settled(line.x[i]!, line.z[i]!) > 0.25 ? 0.72 : 1;
    return Math.min(pace * HASTE[v.name] * v.haste * uphill * downhill * town * (0.55 + 0.45 * this.grip), bends);
  }

  private steer(v: RoadUser): void {
    const st = v.state;
    const { kind } = v;
    const line = this.net.land.roads[v.road]!;
    const i = clamp(Math.round(v.along / ROAD_STEP), 0, line.count - 1);
    const shape = ROAD_SHAPES[line.kind[i]!]!;
    const speed = st[F.v]!;
    if (v.broken) return;
    v.quiet += STEP_SECONDS;
    v.lane = Math.min(v.lane, shape.lanes.length - 1);
    if (v.mull <= 0) {
      v.mull = 0.4 + hash2(this.tick, v.index, 951) * 0.35;
      this.consider(v, line, i);
    }
    v.mull -= STEP_SECONDS;
    v.polite = Math.max(0, v.polite - STEP_SECONDS);

    let cruise = this.cruising(v, line, i);
    if (v.passing) cruise = Math.max(cruise, Math.min(cruise * 1.3, 30));
    if (v.polite > 0) cruise *= 0.62;
    if (kind.length > 7 && line.kind[i]! >= RoadKind.Hill) cruise = Math.min(cruise, this.hairpin(v, line, i));
    cruise = Math.min(cruise, this.navigate(v), this.pullIn(v));

    // Where to be across the road.
    let wanted = this.lanePlace(v, line, i);
    if (v.halt) wanted = v.halt.out;
    const turning = v.turn?.curve;
    if (!turning) {
      const across = clamp((wanted - v.out) * 0.9, -1.35, 1.35);
      const angle = clamp(across / Math.max(speed, 2.2), -SHARPEST, SHARPEST);
      st[F.drift]! += clamp(angle - st[F.drift]!, -0.9 * STEP_SECONDS, 0.9 * STEP_SECONDS);
      v.out += st[F.drift]! * speed * STEP_SECONDS;
    } else st[F.drift]! *= 0.95;

    let { gap, other } = this.look(v, v.out, SIGHT);
    if (Math.abs(wanted - v.out) > 0.9) {
      const there = this.look(v, wanted, SIGHT);
      if (there.gap < gap) ({ gap, other } = there);
    }
    const lead = other ? (other.road === v.road ? other.speed * v.dir : other.vx * this.facing(v).hx + other.vz * this.spare.hz) : 0;

    // Intelligent driver model: hurry toward the cruising speed, and hold back by how fast the gap closes.
    const ratio = speed / Math.max(0.5, cruise);
    let a = speed > cruise ? Math.max(-BRAKE * 1.4, (cruise - speed) * 2.2) : kind.pull * (1 - ratio * ratio * ratio * ratio);
    if (other) {
      const standing = Math.abs(lead) < 0.6;
      const stop = standing && other.fixed ? Math.max(5.5 + kind.length * 0.35, this.swing(v, other)) : 2.1;
      const slow = Math.max(lead, -4);
      const room = (v.passing ? 1.6 : stop) + Math.max(0, speed * HEADWAY[v.name] * (v.passing ? 0.4 : 1) + (speed * (speed - slow)) / (2 * Math.sqrt(kind.pull * BRAKE)));
      const squeeze = room / Math.max(0.3, gap);
      a -= kind.pull * squeeze * squeeze;
      // Somebody comes the wrong way.
      if (lead < -2 && gap < 60) this.warn(v, 1.2);
    }
    a = clamp(a, -HARDEST * (0.35 + 0.65 * this.grip), kind.pull);
    v.acceleration += (a - v.acceleration) * 0.2;
    st[F.v] = gap < 0.5 && other ? 0 : Math.max(0, speed + a * STEP_SECONDS);

    if (gap < 10 && speed < 1 && other && !v.halt) {
      st[F.wait]! += STEP_SECONDS;
      if (st[F.wait]! > 2.5 && other.user === null) this.warn(v, 3.5 + hash2(v.index, this.tick, 952) * 5);
    } else if (gap > 14 || speed > 2.5) st[F.wait] = Math.max(0, st[F.wait]! - STEP_SECONDS * 2);

    if (this.caught(v, gap, ROAD_SHAPES[line.kind[i]!]!.median > 0 ? 0 : shape.lanes[0]!)) return;
    this.advance(v, st[F.v]! * STEP_SECONDS);
  }

  /** Metres of free road that a driver needs to swing out round something that stands in his way. */
  private swing(v: RoadUser, other: Being): number {
    if (other.road !== v.road) return 0;
    return Math.max(0, v.out - other.aside * v.dir + other.halfWidth + v.kind.width / 2 + ELBOW) / SHARPEST + 4;
  }

  /** Someone who is stuck on the wrong side rolls back until there is room in the right lane. */
  private caught(v: RoadUser, gap: number, lane: number): boolean {
    // Whoever still moves is on his way past.
    if (v.out > 0.3 || lane === 0 || v.turn?.curve || v.waiting < 2.5 || gap > 6 || v.speed > 0.2) return false;
    const back = this.behind(v, v.out);
    if (back.gap < 1.5) return false;
    v.passing = false;
    const free = this.behind(v, lane).gap > 1.5 && this.look(v, lane, 12).gap > 3;
    // Sideways when it can, and otherwise a slow roll backwards.
    if (free) v.out += 0.9 * STEP_SECONDS;
    v.state[F.v] = 0;
    v.along -= v.dir * 1.1 * STEP_SECONDS;
    return true;
  }

  /** Two long vehicles cannot meet inside a hairpin. Whoever drives downhill waits before it. */
  private hairpin(v: RoadUser, line: RoadLine, i: number): number {
    const tight = (k: number): boolean => Math.abs(line.bend[clamp(k, 0, line.count - 1)]!) > 0.055;
    if (tight(i)) return Infinity;
    let k = 1;
    while (k < 7 && !tight(i + k * v.dir)) k++;
    if (k === 7) return Infinity;
    const down = (line.y[clamp(i + 8 * v.dir, 0, line.count - 1)]! - line.y[i]!) * 1 < 0;
    const reach = this.oncoming(v, 46 + k * ROAD_STEP, 3);
    if (reach > (down ? 40 : 22) + k * ROAD_STEP) return Infinity;
    return Math.sqrt(2 * 1.3 * Math.max(0, k * ROAD_STEP - v.self.halfLength - 5));
  }

  /** Which way it points, left in `spare`. */
  private facing(v: RoadUser): Spot {
    this.locate(v, 0, 0, this.spare);
    return this.spare;
  }

  /** The free speed here, which only has to be worked out every few metres. */
  private cruising(v: RoadUser, line: RoadLine, i: number): number {
    if (v.turn?.curve) return v.turn.to.through ? 20 : clamp(8.5 - Math.abs(v.turn.to.angle) * 2.6, 3.2, 8) * (v.name === 'bus' || v.name === 'lorry' ? 0.8 : 1);
    return this.free(v, line, i);
  }

  private lanePlace(v: RoadUser, line: RoadLine, i: number): number {
    const shape = ROAD_SHAPES[line.kind[i]!]!;
    const edge = line.paved[i]! - v.kind.width / 2;
    if (shape.lanes[0] === 0) {
      // A track is a single lane. People meet by leaning toward their own edge.
      return this.oncoming(v, 38) < 38 || v.polite > 0 || this.crowded(v) ? Math.max(0.9, edge + 0.6) : 0;
    }
    if (v.passing) return -Math.min(shape.lanes[0]!, Math.max(0.4, edge));
    let own = shape.lanes[v.lane]!;
    if (shape.median === 0) {
      // Give a little room to anyone who strays toward the middle, or who asks for it.
      if (v.polite > 0) own = Math.max(own, edge + 0.45);
      else for (const g of this.guests) {
        // Something that is parked is driven round, on the other side.
        if (g.road !== v.road || g.fixed) continue;
        const ahead = (g.s - v.along) * v.dir;
        if (ahead > -4 && ahead < 30 && g.speed * v.dir < 2 && Math.abs(g.aside * v.dir) < v.kind.width / 2 + 1.1) own = Math.max(own, edge + 0.3);
      }
    }
    return own;
  }

  /** How far a road turns between two samples, in radians. */
  private turning(line: RoadLine, a: number, b: number): number {
    let sum = 0;
    for (let i = Math.max(0, Math.min(a, b)); i <= Math.min(line.count - 1, Math.max(a, b)); i++) sum += line.bend[i]! * ROAD_STEP;
    return sum;
  }

  private crowded(v: RoadUser): boolean {
    return this.guests.some((g) => g.road === v.road && Math.abs(g.s - v.along) < 26 && (g.s - v.along) * v.dir > -14);
  }

  /** Thinks about changing lanes, or about getting past whoever is in front. */
  private consider(v: RoadUser, line: RoadLine, i: number): void {
    if (v.turn?.curve || v.halt) return;
    const shape = ROAD_SHAPES[line.kind[i]!]!;
    const { lanes } = shape;
    const want = this.free(v, line, i);
    if (this.stopsHere(v, line)) return;
    if (shape.median > 0) {
      const leaving = v.turn !== null && !v.turn.to.through;
      const force = (k: number): number => {
        const { gap, other } = this.look(v, lanes[k]!, SIGHT);
        const lead = other ? other.speed * v.dir : want;
        const reach = 3 + v.speed * HEADWAY[v.name] + Math.max(0, (v.speed * (v.speed - lead)) / (2 * Math.sqrt(v.kind.pull * BRAKE)));
        // Traffic that is as fast as this driver wants to go is no reason to move.
        return (lead >= want && gap > reach ? 0 : -((reach / Math.max(0.5, gap)) ** 2) - Math.max(0, want - lead) * clamp(1.4 - gap / 90, 0, 1) * 0.25) + (leaving ? (k - lanes.length) * 2 : 0);
      };
      const here = force(v.lane);
      let best = v.lane;
      let gain = 0.55;
      for (const k of [v.lane + 1, v.lane - 1]) {
        if (k < 0 || k >= lanes.length) continue;
        const better = force(k) - here + (k > v.lane ? 0.35 : -0.05);
        const back = this.behind(v, lanes[k]!);
        const front = this.look(v, lanes[k]!, 40).gap;
        if (better < gain || back.gap < 3 + Math.max(0, back.speed - v.speed) * 2.4 || front < 5 + Math.max(0, v.speed * 0.3)) continue;
        [best, gain] = [k, better];
      }
      v.lane = best;
      return;
    }
    // Horn before a blind bend, as the signs ask.
    if (v.speed > 3 && Math.abs(this.turning(line, i + 2 * v.dir, i + 9 * v.dir)) > 1.15 && Math.abs(this.turning(line, i - 6 * v.dir, i)) < 0.7 && hash2(i >> 3, v.index, 955) < 0.42) this.warn(v, 8);
    if (shape.lanes[0] === 0) return;
    const own = lanes[0]!;
    const ahead = this.look(v, own, 60);
    if (v.passing) {
      const beside = ahead.other !== null && ahead.gap < 7;
      const level = this.beings.some((o) => o !== v.self && o.road === v.road && Math.abs(o.aside * v.dir - own) < o.halfWidth + v.kind.width / 2 && Math.abs(o.s - v.along) < o.halfLength + v.self.halfLength + 2.5);
      if (!beside && !level) v.passing = false;
      else if (!level && v.out > 0.2 && this.oncoming(v, 120) < 20 + v.speed * 3) v.passing = false;
      if (!v.passing) v.mull = 2.5;
      return;
    }
    const { other } = ahead;
    if (!other || v.polite > 0 || (v.turn && !v.turn.to.through)) return;
    const slow = other.speed * v.dir;
    if (slow < -0.6) return;
    const standing = slow < 0.6;
    if (standing ? ahead.gap > 15 || v.waiting < (other.fixed ? 0.8 : 3.2) : ahead.gap > 24 || slow > want * 0.74 || want - slow < 1.8) return;
    const pace = standing ? 4.5 : Math.max(v.speed, slow + 4);
    const seconds = (ahead.gap + other.halfLength * 2 + v.kind.length + 7) / Math.max(1.8, pace - slow) + 1;
    const far = pace * seconds;
    if (!this.sees(v, Math.min(far, standing ? 30 : 400)) && v.waiting < 14) return;
    if (this.oncoming(v, far + 15 * seconds) < far + 13 * seconds) return;
    if (this.look(v, -own, far).gap < far - 2 || this.behind(v, -own).gap < 6) return;
    // There must be room to pull in again beyond it.
    const beyond = (other.s - v.along) * v.dir + other.halfLength;
    if (this.beings.some((o) => o !== v.self && o !== other && o.road === v.road && Math.abs(o.aside * v.dir - own) < o.halfWidth + v.self.halfWidth && Math.abs((o.s - v.along) * v.dir - o.halfLength - beyond - v.kind.length / 2 - 4) < v.kind.length / 2 + 6 + o.halfLength)) return;
    // Nobody overtakes just before a junction.
    if ((this.crossings.end(v.stretch, v.dir) - v.along) * v.dir < far + 12) return;
    v.passing = true;
    // What it waited behind no longer counts, or it would give up at once.
    v.state[F.wait] = 0;
    this.warn(v, 6);
  }

  /** Sounds the horn, unless it has just done so. */
  private warn(v: RoadUser, patience: number): void {
    if (v.quiet < patience) return;
    v.quiet = 0;
    v.honks++;
    v.flash = 0.9;
  }

  /** Buses call at shelters, and anyone may fancy a cup of tea. */
  private stopsHere(v: RoadUser, line: RoadLine): boolean {
    if (v.turn && !v.turn.to.through) return false;
    for (const lay of line.lays) {
      const s = lay.mid * ROAD_STEP;
      const ahead = (s - v.along) * v.dir;
      if (ahead < 30 || ahead > 62 || lay.side !== v.dir) continue;
      const chance = lay.use === 'shelter' ? (v.name === 'bus' ? 0.95 : 0) : lay.use === 'dhaba' || lay.use === 'stall' ? (v.name === 'bus' ? 0.3 : 0.08) : 0;
      if (hash2(v.index + v.honks * 64, lay.seed, 953) > chance) continue;
      // Someone is there already.
      if (this.beings.some((o) => o.road === v.road && Math.abs(o.s - s) < 12 && o.aside * v.dir > line.paved[lay.mid]! - 0.6)) continue;
      v.halt = { s, out: line.paved[lay.mid]! + v.kind.width / 2 + 0.15, seconds: 6 + hash2(v.index, lay.seed, 954) * 9, arrived: false };
      return true;
    }
    return false;
  }

  /** Speed that brings it to a stop where it means to. */
  private pullIn(v: RoadUser): number {
    const { halt } = v;
    if (!halt) return Infinity;
    const left = (halt.s - v.along) * v.dir;
    if (left < -14) {
      v.halt = null;
      return Infinity;
    }
    if (halt.arrived) {
      if ((halt.seconds -= STEP_SECONDS) > 0) return 0;
      // Out again when nobody is coming from behind.
      const back = this.behind(v, ROAD_SHAPES[this.net.land.roads[v.road]!.kind[Math.round(v.along / ROAD_STEP)]!]!.lanes[v.lane]!);
      if (back.gap < 8 + back.speed * 2.5) return 0;
      v.halt = null;
      return Infinity;
    }
    if (left < 1.2 && v.speed < 0.6) halt.arrived = true;
    return Math.max(left > 0.4 ? 0.5 : 0, Math.sqrt(2 * 0.9 * Math.max(0, left)));
  }

  /** Chooses the way on at the next junction, and how fast it can be approached. */
  private navigate(v: RoadUser): number {
    const { turn } = v;
    if (turn) {
      if (turn.curve) return Infinity;
      const left = (turn.a.s - v.along) * v.dir;
      const nose = left - v.self.halfLength - 0.8;
      if (nose <= 1.4 && (!turn.to.yields || ((this.tick + v.index) % 8 === 0 && this.clear(v, turn)))) this.begin(v, turn);
      const slow = clamp(8.5 - Math.abs(turn.to.angle) * 2.6, 3.2, 8);
      const roll = Math.sqrt(slow * slow + 2 * 1.2 * Math.max(0, left));
      if (!turn.to.yields || turn.curve) return roll;
      // It rolls up to the edge, and looks.
      return Math.min(roll, nose < 0.3 ? 0 : Math.sqrt(2 * 1.3 * nose) + 0.4);
    }
    const end = this.crossings.end(v.stretch, v.dir);
    const left = (end - v.along) * v.dir;
    if (left > 175) return Infinity;
    if (v.chosen === null) this.choose(v);
    if (v.chosen === 'end') return left < 9 ? 0 : Math.sqrt(2 * 1.1 * (left - 8.5));
    if (v.chosen?.through && left <= 0) {
      v.stretch = v.chosen.stretch;
      v.chosen = null;
    }
    return Infinity;
  }

  private choose(v: RoadUser): void {
    const { roads } = this.net.land;
    const mine = roads[v.road]!;
    const ways = this.crossings.from(v.stretch, v.dir);
    const weight = (c: Crossing): number => {
      const s = this.net.stretches[c.stretch]!;
      const line = roads[s.road]!;
      const kind = line.kind[clamp(Math.round(c.join / ROAD_STEP), 0, line.count - 1)]!;
      if (MIX[kind]![v.name] === 0 || (c.leave - v.along) * v.dir < (c.through ? 0 : 26)) return 0;
      return DENSITY[kind]! * (c.through ? 4 : 1);
    };
    const total = ways.reduce((sum, c) => sum + weight(c), 0);
    let r = hash2(v.index, v.stretch + this.tick, 955) * total;
    for (const c of ways) {
      const w = weight(c);
      if (w === 0 || (r -= w) >= 0) continue;
      v.chosen = c;
      if (c.through) return;
      const road = this.net.stretches[c.stretch]!.road;
      const { lanes } = ROAD_SHAPES[roads[road]!.kind[clamp(Math.round(c.join / ROAD_STEP), 0, roads[road]!.count - 1)]!]!;
      v.turn = { to: c, road, curve: null, gone: 0, a: { road: v.road, way: v.dir, s: c.leave, out: v.out }, b: { road, way: c.way, s: c.join, out: lanes[lanes.length - 1]! }, entered: false };
      return;
    }
    // Carriageways that end are joined by a bend around the end of the median.
    const i = Math.round(this.crossings.end(v.stretch, v.dir) / ROAD_STEP);
    const kind = mine.kind[i]!;
    if (ways.length === 0 && ROAD_SHAPES[kind]!.median > 0) {
      const s = this.crossings.end(v.stretch, v.dir) - v.dir * 13;
      const to: Crossing = { stretch: v.stretch, way: -v.dir as Way, through: false, leave: s, join: s, angle: -Math.PI, yields: false };
      const out = ROAD_SHAPES[kind]!.lanes[v.lane]!;
      v.chosen = to;
      v.turn = { to, road: v.road, curve: null, gone: 0, a: { road: v.road, way: v.dir, s, out }, b: { road: v.road, way: to.way, s, out }, entered: false };
      return;
    }
    v.chosen = 'end';
  }

  /** Lays the curve through a junction from where the vehicle is now. */
  private begin(v: RoadUser, turn: Turn): void {
    turn.a.s = v.along + v.dir * (v.self.halfLength + 0.4);
    turn.a.out = v.out;
    turn.curve = this.curve(turn);
    turn.gone = -(v.self.halfLength + 0.4);
    v.state[F.drift] = 0;
  }

  private curve({ a, b }: Turn): Curve {
    this.net.spot(a.road, a.s, a.way * a.out, this.spare);
    this.net.spot(b.road, b.s, b.way * b.out, this.other);
    return new Curve(this.spare, a.way, this.other, b.way);
  }

  /** Whether the way through a junction is free, and nobody is about to come through it. */
  private clear(v: RoadUser, turn: Turn): boolean {
    const way = this.curve(turn);
    way.spot(way.long * 0.6, NOSE);
    const [x, y, z] = [NOSE.x, NOSE.y, NOSE.z];
    v.state[F.wait]! += STEP_SECONDS * 8;
    const patient = v.waiting < 9;
    for (const o of this.beings) {
      if (o === v.self || Math.abs(o.y - y) > 4) continue;
      const [dx, dz] = [x - o.x, z - o.z];
      const d = Math.hypot(dx, dz);
      if (d > 95) continue;
      // Whoever queues behind has to wait as well.
      if (o.road === v.road && o.user?.dir === v.dir && (v.along - o.s) * v.dir > 0) continue;
      const pace = Math.hypot(o.vx, o.vz);
      if (d < way.long + 8) {
        // Someone who waits too is only in the way when he stands on the very spot.
        for (let g = 1; g < way.long; g += 1.5) {
          way.spot(g, NOSE);
          if (Math.hypot(NOSE.x - o.x, NOSE.z - o.z) < o.halfWidth + v.self.halfWidth + (pace > 0.6 ? o.halfLength : 0.25)) return false;
        }
      }
      if (pace < 1 || (o.vx * dx + o.vz * dz) / (pace * (d || 1)) < 0.8) continue;
      if ((d - o.halfLength - 4) / pace < (patient ? 4 : 2)) return false;
    }
    return true;
  }

  /** Moves a vehicle on by a distance. */
  private advance(v: RoadUser, step: number): void {
    const { turn } = v;
    if (!turn?.curve) {
      v.along += v.dir * step;
      return;
    }
    turn.gone += step;
    if (!turn.entered) {
      v.along = turn.a.s + v.dir * Math.min(turn.gone, 0);
      if (turn.gone > turn.curve.long / 2) {
        turn.entered = true;
        v.road = turn.b.road;
        v.dir = turn.b.way;
        v.out = turn.b.out;
        const { lanes } = ROAD_SHAPES[this.net.land.roads[v.road]!.kind[clamp(Math.round(turn.b.s / ROAD_STEP), 0, this.net.land.roads[v.road]!.count - 1)]!]!;
        v.lane = Math.max(0, lanes.indexOf(turn.b.out));
        v.passing = false;
      }
    }
    if (turn.entered) v.along = clamp(turn.b.s + v.dir * (turn.gone - turn.curve.long), 0, (this.net.land.roads[v.road]!.count - 1) * ROAD_STEP);
    if (turn.gone < turn.curve.long + v.self.halfLength + 1) return;
    v.turn = null;
    v.chosen = null;
    v.stretch = this.crossings.stretchAt(v.road, v.along);
  }

  // --- Bodies -----------------------------------------------------------------------------------------------------

  /** Where a vehicle stands in the window. */
  private pose(v: RoadUser, position: Vec3, rotation: Quat): void {
    const p = v.state;
    if (v.mode === Mode.Loose) {
      Object.assign(position, { x: p[F.pose]!, y: p[F.pose + 1]!, z: p[F.pose + 2]! });
      Object.assign(rotation, { x: p[F.pose + 3]!, y: p[F.pose + 4]!, z: p[F.pose + 5]!, w: p[F.pose + 6]! });
      return;
    }
    // Both axles follow the lane, so long vehicles swing through a bend as they should.
    const half = v.kind.wheelbase / 2;
    const swing = p[F.drift]! * half;
    this.locate(v, half, swing, FRONT_AXLE);
    this.locate(v, -half, -swing, REAR_AXLE);
    const [dx, dy, dz] = [FRONT_AXLE.x - REAR_AXLE.x, FRONT_AXLE.y - REAR_AXLE.y, FRONT_AXLE.z - REAR_AXLE.z];
    const { origin } = this.roaming;
    position.x = (FRONT_AXLE.x + REAR_AXLE.x) / 2 - origin.x;
    position.y = (FRONT_AXLE.y + REAR_AXLE.y) / 2;
    position.z = (FRONT_AXLE.z + REAR_AXLE.z) / 2 - origin.z;
    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
    const roll = v.turn?.curve ? 0 : FRONT_AXLE.bank * v.dir;
    const level = multiplyQuat({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, { x: Math.sin(pitch / 2), y: 0, z: 0, w: Math.cos(pitch / 2) });
    Object.assign(rotation, multiplyQuat(level, { x: 0, y: 0, z: Math.sin(roll / 2), w: Math.cos(roll / 2) }));
    if (v.mode !== Mode.Return) return;
    const t = clamp(p[F.timer]! / RETURN_SECONDS, 0, 1);
    const k = 1 - t * t * (3 - 2 * t);
    position.x += (p[F.pose]! - position.x) * k;
    position.y += (p[F.pose + 1]! - position.y) * k;
    position.z += (p[F.pose + 2]! - position.z) * k;
    lean(rotation, { x: p[F.pose + 3]!, y: p[F.pose + 4]!, z: p[F.pose + 5]!, w: p[F.pose + 6]! }, k);
  }

  private present(v: RoadUser, near: readonly Vec3[]): void {
    const { position, rotation, body } = v;
    if (v.mode === Mode.Loose) {
      // Left far behind, a wreck stays as it is. The ground under it may no longer exist.
      const close = near.some((p) => Math.abs(p.x - position.x) < 100 && Math.abs(p.z - position.z) < 100);
      if (close && !body.isEnabled()) v.write();
      else if (!close && body.isEnabled()) body.setEnabled(false);
      return;
    }
    Object.assign(BEFORE, position);
    Object.assign(TURNED, rotation);
    this.pose(v, position, rotation);
    v.carry(BEFORE, TURNED, near.some((p) => Math.abs(p.x - position.x) < REACH && Math.abs(p.z - position.z) < REACH && Math.abs(p.y - position.y) < 20));
  }

  /** Drives on after a collision, once it stands on the road and nobody is close. */
  private recover(v: RoadUser, near: readonly Vec3[]): void {
    const st = v.state;
    const k = F.pose;
    if (Math.hypot(st[k + 7]!, st[k + 8]!, st[k + 9]!) > 0.4 && v.body.isEnabled()) st[F.timer] = Math.min(st[F.timer]!, 1);
    if (st[F.timer]! < 5) return;
    const upright = 1 - 2 * (st[k + 3]! * st[k + 3]! + st[k + 5]! * st[k + 5]!) > 0.86;
    const closest = Math.min(Infinity, ...near.map((p) => Math.hypot(p.x - st[k]!, p.z - st[k + 2]!)));
    const { self } = v;
    if (!upright || self.road < 0 || closest < v.kind.length / 2 + 4) return;
    const line = this.net.land.roads[self.road]!;
    const { lanes } = ROAD_SHAPES[line.kind[clamp(Math.round(self.s / ROAD_STEP), 0, line.count - 1)]!]!;
    // It goes on in whichever direction it faces.
    const [qx, qy, qz, qw] = [st[k + 3]!, st[k + 4]!, st[k + 5]!, st[k + 6]!];
    const [fx, fz] = [2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy)];
    this.net.spot(self.road, self.s, 0, this.spare);
    v.dir = fx * this.spare.hx + fz * this.spare.hz >= 0 ? 1 : -1;
    v.road = self.road;
    v.along = self.s;
    v.lane = lanes.length - 1;
    v.out = lanes[v.lane]!;
    if (this.beings.some((o) => o !== self && o.road === v.road && Math.abs(o.aside * v.dir - v.out) < 2 && Math.abs(o.s - v.along) < o.halfLength + self.halfLength + 2)) return;
    v.stretch = this.crossings.stretchAt(v.road, v.along);
    v.turn = v.halt = v.chosen = null;
    v.passing = false;
    st[F.v] = st[F.drift] = 0;
    v.enter(Mode.Return);
  }
}

const NOSE: Vec3 = { x: 0, y: 0, z: 0 };
const FRONT_AXLE: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };
const REAR_AXLE: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };
const BEFORE: Vec3 = { x: 0, y: 0, z: 0 };
const TURNED: Quat = { x: 0, y: 0, z: 0, w: 1 };
