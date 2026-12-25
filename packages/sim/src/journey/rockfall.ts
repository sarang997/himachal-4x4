import RAPIER from '@dimforge/rapier3d-compat';
import { Built, hash2, heightAt, RoadKind, ROAD_STEP, smoothstep, type RoadLine, type RoadNet } from '@switchback/world';
import { STEP_SECONDS } from '../clock.ts';
import { Group, groups, type GroundQuery } from '../ground.ts';
import { clamp } from '../math.ts';
import type { Happenings } from './happenings.ts';
import type { Being, RoadTraffic } from './road-traffic.ts';
import { WINDOW, type Roaming } from './roaming.ts';
import type { JourneyWeather } from './weather.ts';

/** Metres from the middle of each rock to its farthest corner. */
export const ROCK_SIZES: readonly number[] = [0.55, 0.48, 0.42, 0.37, 0.33, 0.3, 0.27, 0.24, 0.21, 0.19, 0.17, 0.155, 0.14, 0.13];
/** Flat sides of a rock. */
const SIDES = 11;
/** Rocks smaller than this are no reason for a driver to stop. */
const NOTICED = 0.18;
/** Seconds between the first stones and the first rock, and until the last one has come down. */
const WARNING = 1.3;
const COMING = 4.2;
/** Seconds for which rocks that lie in the free lane still roll on, and after which whatever is left there is gone. */
const RESTLESS = 13;
const STUCK = 19;
/** Seconds after which the road has been cleared, and metres that the truck may be away from it. */
const CLEARED = 180;
const PAST = 250;
/** Metres past the middle of the road that no rock may reach from the side of the hill. */
const FREE = -0.36;
const GRAVITY = 9.81;

/** Unit normals and distances of the sides of each rock. */
const CUTS = ROCK_SIZES.map((_, rock) => Array.from({ length: SIDES }, (_unused, k) => {
  // Spread evenly over a ball, and then pushed about.
  const y = clamp(1 - (2 * (k + 0.5)) / SIDES + (hash2(rock, k, 701) - 0.5) * 0.3, -1, 1);
  const a = k * 2.39996 + hash2(rock, k, 702) * 0.9;
  const r = Math.sqrt(1 - y * y);
  return [Math.sin(a) * r, y, Math.cos(a) * r, 0.56 + hash2(rock, k, 703) * 0.3] as const;
}));

/** How far the surface of a rock is from its middle in a direction, as a share of its size: a ball with its sides knocked flat. */
export function rockReach(rock: number, x: number, y: number, z: number): number {
  let reach = 1;
  for (const [nx, ny, nz, d] of CUTS[rock]!) {
    const toward = nx * x + ny * y + nz * z;
    if (toward > 0.01) reach = Math.min(reach, d / toward);
  }
  return reach;
}

function hull(rock: number, size: number): RAPIER.ColliderDesc {
  const n = size > 0.25 ? 40 : 24;
  const points = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const y = 1 - (2 * (k + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const [x, z] = [Math.sin(k * 2.39996) * r, Math.cos(k * 2.39996) * r];
    const reach = rockReach(rock, x, y, z) * size;
    points.set([x * reach, y * reach, z * reach], k * 3);
  }
  return RAPIER.ColliderDesc.convexHull(points) ?? RAPIER.ColliderDesc.ball(size * 0.8);
}

/** One of the rocks that can come down. */
export interface Rock {
  readonly index: number;
  readonly size: number;
  readonly body: RAPIER.RigidBody;
  /** False while it waits for its turn. */
  here: boolean;
  /** Seconds until it breaks off. */
  delay: number;
  /** Place and turn at the end of the last tick and of the one before, 7 numbers each. */
  readonly pose: Float32Array;
  /** Speed at the end of the last tick. */
  readonly v: { x: number; y: number; z: number };
  /** Hard knocks so far, and how hard the last one was, from 0 to 1. */
  knocks: number;
  blow: number;
  quiet: number;
  /** Comes to rest on the side of the hill. The others roll on over the edge. */
  stays: boolean;
  /** Metres along the road, and from its middle away from the hill. */
  s: number;
  out: number;
  asleep: boolean;
}

/** Where the hill is coming down. */
export interface Slide {
  readonly road: number;
  readonly sample: number;
  /** 1 when the hill stands left of the road, for someone going toward higher samples. */
  readonly side: 1 | -1;
  /** Where the first stones break off, in physics coordinates. */
  x: number;
  y: number;
  z: number;
  /** The way down from there. */
  readonly dx: number;
  readonly dz: number;
  /** Seconds since it began. */
  age: number;
  readonly strength: number;
}

const being = (): Being => ({ road: -1, s: 0, aside: 0, speed: 0, halfLength: 1, halfWidth: 1, x: 0, y: 0, z: 0, vx: 0, vz: 0, user: null, fixed: true });

/**
 * Rocks that break off steep cuttings above the hill roads, mostly while it rains. They are ordinary bodies: they bounce,
 * roll and push. The lane away from the hill always stays free, so that nobody is stuck behind them for good.
 */
export class Rockfall {
  readonly rocks: readonly Rock[];
  /** The one that is going on, or whose rocks still lie on the road. */
  slide: Slide | null = null;
  /** How many there have been. */
  count = 0;
  private readonly net: RoadNet;
  private readonly roaming: Roaming;
  private readonly ground: GroundQuery;
  private readonly flow: RoadTraffic;
  private readonly weather: JourneyWeather;
  private readonly happenings: Happenings;
  /** What drivers see: rocks that lie on the side of the hill, and those that are still coming down. */
  private readonly pile = being();
  private readonly storm = being();
  private readonly strays: readonly Being[];
  private tick = 0;
  private rest = 25;
  /** Whether everything lies still, and whether tyres could touch any of it. */
  private still = false;
  private close = false;

  constructor(net: RoadNet, roaming: Roaming, physics: RAPIER.World, ground: GroundQuery, flow: RoadTraffic, weather: JourneyWeather, happenings: Happenings) {
    this.net = net;
    this.roaming = roaming;
    this.ground = ground;
    this.flow = flow;
    this.weather = weather;
    this.happenings = happenings;
    this.rocks = ROCK_SIZES.map((size, index) => {
      const body = physics.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, -500 - index * 5, 0).setLinearDamping(0.05).setAngularDamping(0.5).setCcdEnabled(true).setEnabled(false));
      physics.createCollider(hull(index, size).setDensity(2500).setFriction(0.85).setRestitution(0.16).setCollisionGroups(groups(Group.Barrel)), body);
      return { index, size, body, here: false, delay: 0, pose: new Float32Array(14), v: { x: 0, y: 0, z: 0 }, knocks: 0, blow: 0, quiet: 0, stays: false, s: 0, out: 0, asleep: false };
    });
    this.strays = this.rocks.map(being);
  }

  /** Lets the hill move on by one tick. Call this before physics moves anything, with the truck's place and speed. */
  step(p: { readonly x: number; readonly y: number; readonly z: number }, v: { readonly x: number; readonly z: number }): void {
    this.tick++;
    const { slide } = this;
    if (!slide) {
      if (this.tick % 60 !== 0) return;
      this.rest--;
      if (this.rest < 0 && !this.weather.sheltered && Math.hypot(v.x, v.z) > 2 && hash2(this.tick, this.weather.seed, 711) < this.risk) this.begin(p, v);
      return;
    }
    slide.age += STEP_SECONDS;
    const away = Math.hypot(slide.x - p.x, slide.z - p.z);
    if (away > PAST || (slide.age > CLEARED && (away > 70 || slide.age > CLEARED + 60))) return this.clear();
    const line = this.net.land.roads[slide.road]!;
    for (const rock of this.rocks) {
      if (rock.delay > 0 && (rock.delay -= STEP_SECONDS) <= 0) this.release(rock, slide, line);
      if (rock.here && !rock.asleep) this.guide(rock, slide, line);
    }
    if (this.tick % 5 === 0 && !(this.still && slide.age > STUCK + 2 && this.tick % 60 !== 0)) this.tell(slide, line);
    // Tyres only have to feel for rocks that are near them.
    if (this.tick % 10 === 0 && away < 60 !== this.close) this.reach(away < 60);
  }

  /** Reads back what physics did, and hears what struck what. */
  afterStep(): void {
    if (!this.slide || (this.still && !this.close && this.tick % 12 !== 0)) return;
    this.still = this.slide.age > COMING + 1;
    for (const rock of this.rocks) {
      if (!rock.here) continue;
      const { pose, body, v } = rock;
      pose.copyWithin(7, 0, 7);
      rock.asleep = !body.isEnabled() || body.isSleeping();
      if (rock.asleep) continue;
      this.still = false;
      const p = body.translation();
      const q = body.rotation();
      const l = body.linvel();
      pose[0] = p.x; pose[1] = p.y; pose[2] = p.z;
      pose[3] = q.x; pose[4] = q.y; pose[5] = q.z; pose[6] = q.w;
      const jolt = Math.hypot(l.x - v.x, l.y - v.y + GRAVITY * STEP_SECONDS, l.z - v.z);
      v.x = l.x; v.y = l.y; v.z = l.z;
      rock.quiet -= STEP_SECONDS;
      if (jolt > 1.7 && rock.quiet <= 0) {
        rock.quiet = 0.14;
        rock.blow = clamp((jolt / 11) * (0.35 + rock.size * 1.5), 0.04, 1);
        rock.knocks++;
        this.happenings.add('rock', p.x, p.y, p.z, rock.blow);
      }
      // Whatever slips through the ground, or leaves the part of it that is there, is gone.
      const edge = WINDOW / 2 - 2;
      if (Math.abs(p.x) > edge || Math.abs(p.z) > edge) body.setEnabled(false);
      else if (p.y < heightAt(this.roaming.map, p.x, p.z) - 1.2) this.put(rock);
    }
  }

  /** Moves everything along with a world that has been given a new middle. */
  rebase(dx: number, dz: number): void {
    const { slide } = this;
    if (!slide) return;
    slide.x += dx;
    slide.z += dz;
    const edge = WINDOW / 2 - 3;
    for (const rock of this.rocks) {
      if (!rock.here) continue;
      const p = rock.body.translation();
      const [x, z] = [p.x + dx, p.z + dz];
      rock.body.setTranslation({ x, y: p.y, z }, false);
      for (const k of [0, 7]) {
        rock.pose[k]! += dx;
        rock.pose[k + 2]! += dz;
      }
      // Rocks that are left behind stay where they lie, without ground to lie on.
      const inside = Math.abs(x) < edge && Math.abs(z) < edge;
      if (inside !== rock.body.isEnabled()) rock.body.setEnabled(inside);
    }
  }

  /** Takes every rock off the road. */
  clear(): void {
    for (const rock of this.rocks) this.put(rock);
    this.still = this.close = false;
    for (const b of [this.pile, this.storm, ...this.strays]) this.show(b, false);
    this.slide = null;
    this.rest = 100;
  }

  /** Chance in a second that something comes down on a road below a steep hill. */
  private get risk(): number {
    const { now, wet, melt, altitude } = this.weather;
    const rain = smoothstep(0.08, 0.55, now.rain);
    return 1 / 1700 + rain / 170 + Math.max(0, wet - rain) / 400 + (melt * smoothstep(3100, 3600, altitude)) / 320;
  }

  /** Looks for a steep place ahead of the truck, and starts a rockfall there if there is one. Tests and photographs may ask for it, too. */
  begin(p: { readonly x: number; readonly y: number; readonly z: number }, v: { readonly x: number; readonly z: number }, near = 45, far = 140): boolean {
    if (this.slide) this.clear();
    const w = this.roaming.toWorld(p);
    const on = this.net.nearest(w.x, w.z, 14, p.y);
    if (!on) return false;
    const line = this.net.land.roads[on.road]!;
    const here = Math.round(on.s / ROAD_STEP);
    const h = clamp(here, 0, line.count - 1);
    const way = v.x * line.hx[h]! + v.z * line.hz[h]! < 0 ? -1 : 1;
    // Far enough ahead to see it, and to stop.
    const wish = clamp(28 + Math.hypot(v.x, v.z) * 5.5, near, far) + hash2(this.tick, 1, 712) * 20;
    let best = -1;
    let most = 0;
    for (let d = Math.ceil(near / ROAD_STEP); d <= far / ROAD_STEP; d++) {
      const i = here + d * way;
      const steep = this.steepness(on.road, line, i);
      const worth = steep - Math.abs(d * ROAD_STEP - wish) * 0.035;
      if (steep > 0 && (best < 0 || worth > most)) [best, most] = [i, worth];
    }
    return best >= 0 && this.start(on.road, best);
  }

  /** Metres that the hill stands above a sample of a road, or 0 where nothing can fall on it. */
  private steepness(road: number, line: RoadLine, i: number): number {
    if (i < 14 || i > line.count - 15) return 0;
    const kind = line.kind[i]!;
    if (kind < RoadKind.Highway || kind > RoadKind.Rough || line.steep[i]! < 0.45 || line.drift[i]! > 0.6 || Math.abs(line.bend[i]!) > 0.06) return 0;
    const rise = -Math.min(line.fallLeft[i]!, line.fallRight[i]!);
    if (rise < 3.2) return 0;
    for (let k = i - 10; k <= i + 10; k++) if (line.built[k] !== Built.Open) return 0;
    for (let k = i - 3; k <= i + 3; k++) if (line.lay[k] !== 0 || line.kind[k] !== kind) return 0;
    const { land } = this.net;
    if (land.settled(line.x[i]!, line.z[i]!) > -0.35) return 0;
    const l = this.roaming.toLocal({ x: line.x[i]!, z: line.z[i]! });
    if (Math.abs(l.x) > WINDOW / 2 - 34 || Math.abs(l.z) > WINDOW / 2 - 34) return 0;
    // Side roads and hairpins below would be hit as well.
    const side = line.fallLeft[i]! < line.fallRight[i]! ? 1 : -1;
    for (const out of [14, 26]) {
      const on = this.net.nearest(line.x[i]! + side * line.hz[i]! * out, line.z[i]! - side * line.hx[i]! * out, 9);
      if (on && (on.road !== road || Math.abs(on.s / ROAD_STEP - i) > 12)) return 0;
    }
    for (const v of this.flow.vehicles) if (v.here && v.self.road === road && Math.abs(v.self.s - i * ROAD_STEP) < 24) return 0;
    return rise;
  }

  private start(road: number, sample: number): boolean {
    const line = this.net.land.roads[road]!;
    const side = line.fallLeft[sample]! < line.fallRight[sample]! ? 1 : -1;
    const [ux, uz] = [side * line.hz[sample]!, -side * line.hx[sample]!];
    const top = this.ledge(line, sample * ROAD_STEP, side, 10);
    if (top.up < 3) return false;
    const seed = ++this.count * 31 + this.weather.seed + sample * 7;
    const strength = 0.45 + 0.55 * hash2(seed, 1, 713);
    this.slide = { road, sample, side, x: top.x, y: top.y, z: top.z, dx: -ux, dz: -uz, age: 0, strength };
    const many = Math.round(6 + 8 * strength);
    this.rocks.forEach((rock, i) => {
      // The big ones are fewer, and come down after the first small ones.
      const picked = i < 3 ? hash2(seed, i, 714) < 0.35 + strength * 0.5 : i < many + 3;
      rock.stays = hash2(seed, i, 715) < 0.72;
      rock.delay = picked ? WARNING + (COMING - WARNING) * (0.15 + 0.85 * hash2(seed, i, 716)) * (i < 3 ? 1 : 0.8) : 0;
    });
    this.happenings.add('rockfall', top.x, top.y, top.z, strength);
    this.tell(this.slide, line);
    return true;
  }

  /** A place on the hill above the road from which something could fall about `up` metres. */
  private ledge(line: RoadLine, s: number, side: 1 | -1, up: number): { x: number; y: number; z: number; up: number } {
    const i = clamp(Math.round(s / ROAD_STEP), 0, line.count - 1);
    const o = this.roaming.origin;
    const [cx, cz] = [line.x[i]! + line.hx[i]! * (s - i * ROAD_STEP) - o.x, line.z[i]! + line.hz[i]! * (s - i * ROAD_STEP) - o.z];
    let best = { x: cx, y: line.y[i]!, z: cz, up: -1 };
    for (let d = line.level[i]! + 0.8; d < line.level[i]! + 15; d += 0.8) {
      const [x, z] = [cx + side * line.hz[i]! * d, cz - side * line.hx[i]! * d];
      const y = heightAt(this.roaming.map, x, z);
      // Terraces hold what falls on them.
      if (y - line.y[i]! < (d - line.level[i]!) * 0.55) break;
      if (y - line.y[i]! > best.up) best = { x, y, z, up: y - line.y[i]! };
      if (best.up >= up) break;
    }
    return best;
  }

  private release(rock: Rock, slide: Slide, line: RoadLine): void {
    const { index: k, size, body, pose, v } = rock;
    const seed = this.count * 57 + this.weather.seed;
    const r = (n: number): number => hash2(seed, k * 16 + n, 717);
    const s = slide.sample * ROAD_STEP + (r(0) - 0.5) * (5 + 8 * slide.strength);
    const from = this.ledge(line, s, slide.side, 6 + 6 * r(1));
    const quick = 1.2 + r(2) * 2;
    const slip = (r(3) - 0.5) * 1.6;
    Object.assign(v, { x: slide.dx * quick - slide.dz * slip, y: 0.4, z: slide.dz * quick + slide.dx * slip });
    const a = r(4) * 6.283;
    const turn = { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) };
    const at = { x: from.x, y: from.y + size * 1.05, z: from.z };
    body.setEnabled(true);
    body.setTranslation(at, true);
    body.setRotation(turn, true);
    body.setLinvel(v, true);
    // Rolling downhill already.
    body.setAngvel({ x: (slide.dz * quick) / size * 0.6, y: r(5) - 0.5, z: (-slide.dx * quick) / size * 0.6 }, true);
    for (const n of [0, 7]) pose.set([at.x, at.y, at.z, turn.x, turn.y, turn.z, turn.w], n);
    rock.here = true;
    rock.asleep = false;
    rock.knocks = rock.quiet = 0;
    this.place(rock, slide, line);
    if (this.close) this.ground.addMovable(body);
  }

  private reach(close: boolean): void {
    this.close = close;
    for (const { here, body } of this.rocks) {
      if (close && here) this.ground.addMovable(body);
      else this.ground.removeMovable(body);
    }
  }

  private put(rock: Rock): void {
    rock.delay = 0;
    if (!rock.here) return;
    rock.here = false;
    rock.body.setEnabled(false);
    this.ground.removeMovable(rock.body);
  }

  /** Works out where along and across the road a rock is. */
  private place(rock: Rock, slide: Slide, line: RoadLine): number {
    const { origin } = this.roaming;
    const [x, z] = [rock.pose[0]! + origin.x, rock.pose[2]! + origin.z];
    let best = slide.sample;
    let least = Infinity;
    for (let i = Math.max(0, slide.sample - 14); i <= Math.min(line.count - 1, slide.sample + 14); i++) {
      const d = (line.x[i]! - x) ** 2 + (line.z[i]! - z) ** 2;
      if (d < least) [least, best] = [d, i];
    }
    const [dx, dz] = [x - line.x[best]!, z - line.z[best]!];
    rock.s = best * ROAD_STEP + dx * line.hx[best]! + dz * line.hz[best]!;
    rock.out = -slide.side * (dx * line.hz[best]! - dz * line.hx[best]!);
    return best;
  }

  /** Rocks lose their speed on the flat road, and those in the lane that has to stay free roll on until they are out of it. */
  private guide(rock: Rock, slide: Slide, line: RoadLine): void {
    const i = this.place(rock, slide, line);
    const { size, v, body, out } = rock;
    const paved = line.paved[i]!;
    if (out < -paved - 5 || out > paved + 1.5 || rock.pose[1]! > line.y[i]! + size + 0.45 || slide.age > STUCK + 1) return;
    const [ox, oz] = [-slide.side * line.hz[i]!, slide.side * line.hx[i]!];
    const speed = v.x * ox + v.z * oz;
    const flat = Math.hypot(v.x, v.z);
    let push = 0;
    if (out < -paved - (rock.stays ? 0 : 0.5)) {
      // Those that reach the ditch still have the hill behind them.
      if (speed < 1.8 && slide.age < RESTLESS - 4) push = 0.75;
    } else if (rock.stays && out < 0.6) {
      // Broken edges bite into the road.
      const bite = Math.min(flat, (2.2 + flat * 1.5) * STEP_SECONDS) / Math.max(flat, 0.01);
      body.setLinvel({ x: v.x * (1 - bite), y: v.y, z: v.z * (1 - bite) }, true);
      if (out + size > FREE && speed > -1.3) push = -1;
    } else if (out + size > FREE && out < paved + size + 0.25 && speed < 2.4) push = 1;
    if (push === 0 || slide.age > STUCK) return;
    if (slide.age > RESTLESS && flat < 0.3 && size >= NOTICED && slide.age > STUCK - 0.1) return this.put(rock);
    const force = push * 6.5 * STEP_SECONDS * body.mass();
    body.applyImpulse({ x: ox * force, y: 0, z: oz * force }, true);
  }

  /** Lets drivers know what lies on the road. */
  private tell(slide: Slide, line: RoadLine): void {
    const { pile, storm } = this;
    let falling = slide.age < COMING + 0.6;
    let [from, to, inner, outer] = [Infinity, -Infinity, Infinity, -Infinity];
    this.rocks.forEach((rock, k) => {
      const stray = this.strays[k]!;
      const i = clamp(Math.round(rock.s / ROAD_STEP), 0, line.count - 1);
      const on = rock.here && rock.size >= NOTICED && Math.abs(rock.out) < line.paved[i]! + rock.size * 0.5;
      const rolling = on && !rock.asleep && Math.hypot(rock.v.x, rock.v.z) > 0.5;
      if (rolling || (rock.here && !rock.asleep && rock.out < 0 && slide.age < RESTLESS && rock.v.y < -1.5)) falling = true;
      const loose = on && !rolling && rock.out + rock.size > FREE + 0.12;
      if (loose) this.mark(stray, slide, line, rock.s, rock.out, rock.size, rock.size);
      this.show(stray, loose);
      if (!on || loose || rolling) return;
      from = Math.min(from, rock.s - rock.size);
      to = Math.max(to, rock.s + rock.size);
      inner = Math.min(inner, rock.out - rock.size);
      outer = Math.max(outer, rock.out + rock.size);
    });
    // While stones still fall, nobody goes past at all.
    if (falling) this.mark(storm, slide, line, slide.sample * ROAD_STEP, 0, 5 + 5 * slide.strength, line.paved[slide.sample]!);
    this.show(storm, falling);
    if (to > from) this.mark(pile, slide, line, (from + to) / 2, (inner + Math.min(outer, -0.27)) / 2, (to - from) / 2 + 0.2, Math.max(0.1, (Math.min(outer, -0.27) - inner) / 2));
    this.show(pile, to > from);
  }

  private mark(b: Being, slide: Slide, line: RoadLine, s: number, out: number, halfLength: number, halfWidth: number): void {
    const i = clamp(Math.round(s / ROAD_STEP), 0, line.count - 1);
    const aside = -slide.side * out;
    b.road = slide.road;
    b.s = s;
    b.aside = aside;
    b.halfLength = halfLength;
    b.halfWidth = halfWidth;
    b.x = line.x[i]! + line.hz[i]! * aside;
    b.y = line.y[i]!;
    b.z = line.z[i]! - line.hx[i]! * aside;
  }

  private show(b: Being, there: boolean): void {
    const { obstacles } = this.flow;
    const k = obstacles.indexOf(b);
    if (there && k < 0) obstacles.push(b);
    else if (!there && k >= 0) obstacles.splice(k, 1);
  }
}
