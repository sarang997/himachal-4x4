import RAPIER from '@dimforge/rapier3d-compat';
import type { Highway, Quat, Vec3 } from '@switchback/world';
import { STEP_SECONDS } from './clock.ts';
import { Group, groups } from './ground.ts';
import { clamp, multiplyQuat } from './math.ts';
import type { Truck } from './truck.ts';

export interface VehicleKind {
  readonly name: string;
  /** Metres. */
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly wheelbase: number;
  /** Kilograms. */
  readonly mass: number;
  /** Speed on an open road, in m/s. */
  readonly cruise: number;
  /** Hardest pull away, in m/s². */
  readonly pull: number;
  /** Sideways acceleration that its driver accepts in a bend, in m/s². */
  readonly lean: number;
}

export const VEHICLES = {
  bus: { name: 'bus', length: 9.6, width: 2.45, height: 3.1, wheelbase: 5, mass: 11500, cruise: 10, pull: 0.8, lean: 1.7 },
  lorry: { name: 'lorry', length: 7.6, width: 2.4, height: 3.2, wheelbase: 4.2, mass: 14000, cruise: 8.5, pull: 0.6, lean: 1.5 },
  jeep: { name: 'jeep', length: 4.3, width: 1.78, height: 1.9, wheelbase: 2.65, mass: 1750, cruise: 13, pull: 1.8, lean: 2.6 },
  car: { name: 'car', length: 3.65, width: 1.6, height: 1.5, wheelbase: 2.4, mass: 880, cruise: 12.5, pull: 1.7, lean: 2.6 },
  pickup: { name: 'pickup', length: 4.75, width: 1.75, height: 1.95, wheelbase: 2.95, mass: 1900, cruise: 11.5, pull: 1.3, lean: 2.2 },
  bike: { name: 'bike', length: 2.1, width: 0.75, height: 1.65, wheelbase: 1.38, mass: 260, cruise: 12.5, pull: 2.2, lean: 3 },
} as const satisfies Record<string, VehicleKind>;
export type VehicleName = keyof typeof VEHICLES;

/** Who is on the road, in the order they set off. Odd places drive toward lower samples. */
const FLEET: readonly VehicleName[] = [
  'bus', 'lorry', 'car', 'jeep', 'lorry', 'bike', 'pickup', 'car', 'jeep', 'bus', 'bike', 'pickup', 'car', 'lorry', 'lorry', 'car', 'jeep', 'jeep', 'car', 'bike', 'pickup', 'lorry',
];

/** Driving along the road, thrown about by a collision, or pulling itself back into lane. */
export const Mode = { Lane: 0, Loose: 1, Return: 2 } as const;

/** Per vehicle: mode, place, speed, sideways shift, seconds held up, seconds in this mode, steering angle to the lane, then the pose and velocity of a loose one. */
export const VEHICLE_STATE_SIZE = 20;
export const F = { mode: 0, s: 1, v: 2, aside: 3, wait: 4, timer: 5, drift: 6, pose: 7 } as const;
export type VehicleState = Float32Array;

/** Physics bodies exist only this close to a truck. */
export const REACH = 45;
/** A blow that changes the speed by this much, in m/s, takes the vehicle out of its driver's hands. */
const KNOCK = 0.6;
export const RETURN_SECONDS = 2.4;
/** Extra room beyond bare width before something counts as in the way. */
const ELBOW = 0.22;
const BRAKE = 2.2;
/** Gap left to something parked, which is enough to steer around it. Long vehicles need more. */
const STAND_OFF = 5.4;
const HARDEST = 7.5;
const ON_ROAD = groups(Group.Traffic, Group.Truck | Group.Barrel);
const KNOCKED = groups(Group.Traffic);

/** Anything on the road that others must allow for. */
interface Occupant {
  s: number;
  /** Metres left of the middle, seen by someone driving toward higher samples. */
  aside: number;
  /** Along the road toward higher samples, in m/s. */
  speed: number;
  halfLength: number;
  halfWidth: number;
  vehicle: Vehicle | null;
}

export interface Bystander { x: number; z: number; vx: number; vz: number }

export class Vehicle {
  readonly index: number;
  readonly kind: VehicleKind;
  readonly name: VehicleName;
  /** 1 toward higher samples, -1 toward lower ones. */
  readonly way: 1 | -1;
  readonly body: RAPIER.RigidBody;
  readonly state: VehicleState = new Float32Array(VEHICLE_STATE_SIZE);
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly rotation: Quat = { x: 0, y: 0, z: 0, w: 1 };
  readonly occupant: Occupant;
  /** Metres per second gained in the last tick, over a second. Negative while braking. */
  acceleration = 0;
  /** Times it was put somewhere rather than driven there. */
  jumps = 0;
  readonly collider: RAPIER.Collider;
  readonly command: Vec3 = { x: 0, y: 0, z: 0 };
  /** False while it waits unseen for its next turn on the road. */
  here = true;
  /** Times it has sounded its horn, and seconds that it still flashes its headlamps. */
  honks = 0;
  flash = 0;

  constructor(index: number, name: VehicleName, way: 1 | -1, world: RAPIER.World) {
    this.index = index;
    this.name = name;
    this.kind = VEHICLES[name];
    this.way = way;
    const { length, width, height, mass } = this.kind;
    const lift = name === 'bike' ? 0.15 : 0.22;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.1).setAngularDamping(0.6).setEnabled(false));
    const tall = height - lift;
    const inertia = (a: number, b: number): number => (mass * (a * a + b * b)) / 12;
    const desc = RAPIER.ColliderDesc.roundCuboid(width / 2 - 0.08, tall / 2 - 0.08, length / 2 - 0.08, 0.08).setTranslation(0, lift + tall / 2, 0)
      .setMassProperties(mass, { x: 0, y: height * 0.32 - lift - tall / 2, z: 0 }, { x: inertia(height, length), y: inertia(width, length), z: inertia(width, height) }, { x: 0, y: 0, z: 0, w: 1 });
    this.collider = world.createCollider(desc.setFriction(0.5).setRestitution(0.08).setCollisionGroups(ON_ROAD), this.body);
    this.occupant = { s: 0, aside: 0, speed: 0, halfLength: length / 2, halfWidth: width / 2, vehicle: this };
  }

  get mode(): number { return this.state[F.mode]!; }
  get s(): number { return this.state[F.s]!; }
  get speed(): number { return this.state[F.v]!; }
  /** Seconds that something has held it up. */
  get waiting(): number { return this.state[F.wait]!; }

  /** Starts driving, being thrown about or returning to the lane. */
  enter(mode: number): void {
    this.state[F.mode] = mode;
    this.state[F.timer] = this.state[F.wait] = 0;
    if (mode === Mode.Loose) return;
    this.body.setGravityScale(0, true);
    this.collider.setCollisionGroups(ON_ROAD);
  }

  /** Whether something has hit it so hard in the last physics step that its driver lost control. */
  knocked(): boolean {
    const l = this.body.linvel();
    if (Math.hypot(l.x - this.command.x, l.y - this.command.y, l.z - this.command.z) <= KNOCK) return false;
    this.enter(Mode.Loose);
    this.body.setGravityScale(1, true);
    this.collider.setCollisionGroups(KNOCKED);
    return true;
  }

  /** Gives the body the velocity that takes it from where it was to where it is now, or takes it out of the physics world. */
  carry(before: Vec3, turned: Quat, close: boolean): void {
    const { position, rotation, body } = this;
    if (!close) {
      if (body.isEnabled()) body.setEnabled(false);
      return;
    }
    if (!body.isEnabled()) {
      body.setEnabled(true);
      body.setGravityScale(0, true);
    }
    const jumped = Math.hypot(position.x - before.x, position.z - before.z) > 3;
    body.setTranslation(jumped ? position : before, true);
    body.setRotation(jumped ? rotation : turned, true);
    const rate = jumped ? 0 : 1 / STEP_SECONDS;
    this.command.x = (position.x - before.x) * rate;
    this.command.y = (position.y - before.y) * rate;
    this.command.z = (position.z - before.z) * rate;
    body.setLinvel(this.command, true);
    const d = multiplyQuat(rotation, { x: -turned.x, y: -turned.y, z: -turned.z, w: turned.w });
    const sign = d.w < 0 ? -2 * rate : 2 * rate;
    body.setAngvel({ x: d.x * sign, y: d.y * sign, z: d.z * sign }, true);
  }

  /** Copies the pose and velocity of a loose body into the state. */
  read(): void {
    const p = this.body.translation();
    const q = this.body.rotation();
    const l = this.body.linvel();
    const a = this.body.angvel();
    this.state.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w, l.x, l.y, l.z, a.x, a.y, a.z], F.pose);
  }

  /** The other way round. */
  write(): void {
    const s = this.state.subarray(F.pose) as unknown as number[];
    this.body.setEnabled(true);
    this.body.setTranslation({ x: s[0]!, y: s[1]!, z: s[2]! }, true);
    this.body.setRotation({ x: s[3]!, y: s[4]!, z: s[5]!, w: s[6]! }, true);
    this.body.setLinvel({ x: s[7]!, y: s[8]!, z: s[9]! }, true);
    this.body.setAngvel({ x: s[10]!, y: s[11]!, z: s[12]! }, true);
  }
}

/**
 * Everyone else on the highway. Vehicles keep to a lane and a safe gap, slow for bends and react to trucks. One that is
 * hit hard becomes an ordinary physics body until it can drive on. The road is a loop, closed by the tunnel.
 */
export class Traffic {
  readonly highway: Highway;
  readonly vehicles: Vehicle[];
  /** Trucks that exist elsewhere but not in this world, such as distant players. */
  bystanders: readonly Bystander[] = [];
  private readonly loop: number;
  /** Fastest safe speed for 1 m/s² of lean at each sample, already allowing for braking, in each direction. */
  private readonly bends: Float32Array;
  private readonly near: Int16Array;
  private readonly guests: Occupant[] = [];
  private readonly all: Occupant[] = [];

  constructor(highway: Highway, world: RAPIER.World) {
    this.highway = highway;
    const { road } = highway;
    this.loop = road.length;
    this.bends = measureBends(highway);
    this.near = findNearest(highway);
    this.vehicles = FLEET.map((name, i) => {
      const way = i % 2 === 0 ? 1 : -1;
      const v = new Vehicle(i, name, way, world);
      const spacing = this.loop / Math.ceil(FLEET.length / 2);
      v.state[F.s] = ((Math.floor(i / 2) + (way === 1 ? 0.35 : 0.8) + (((i * 7) % 5) - 2) * 0.07) * spacing) % this.loop;
      v.state[F.v] = Math.min(v.kind.cruise, this.limit(v, v.s)) * 0.9;
      this.pose(v, v.position, v.rotation);
      return v;
    });
  }

  /** Moves every driver on by one tick and hands nearby vehicles to the physics world. */
  drive(trucks: Iterable<Truck>): void {
    const near: Vec3[] = [];
    this.guests.length = 0;
    for (const truck of trucks) {
      const p = truck.body.translation();
      const l = truck.body.linvel();
      near.push(p);
      this.admit(p.x, p.y, p.z, l.x, l.z);
    }
    for (const b of this.bystanders) this.admit(b.x, null, b.z, b.vx, b.vz);
    this.all.length = 0;
    for (const v of this.vehicles) {
      this.settle(v);
      this.all.push(v.occupant);
    }
    this.all.push(...this.guests);
    for (const v of this.vehicles) {
      v.state[F.timer]! += STEP_SECONDS;
      if (v.mode === Mode.Lane) this.steer(v);
      else if (v.mode === Mode.Loose) this.recover(v, near);
      else if (v.state[F.timer]! >= RETURN_SECONDS) v.enter(Mode.Lane);
    }
    for (const v of this.vehicles) this.present(v, near);
  }

  /** Reads back what the physics step did, and spots anything that was hit. */
  afterStep(): void {
    for (const v of this.vehicles) {
      if (!v.body.isEnabled()) continue;
      if (v.mode === Mode.Loose) {
        this.readBody(v);
        continue;
      }
      if (v.knocked()) this.readBody(v);
    }
  }

  capture(out: Float32Array = new Float32Array(this.vehicles.length * VEHICLE_STATE_SIZE)): Float32Array {
    this.vehicles.forEach((v, i) => out.set(v.state, i * VEHICLE_STATE_SIZE));
    return out;
  }

  restore(state: Readonly<Float32Array>): void {
    this.vehicles.forEach((v, i) => this.restoreOne(v, state.subarray(i * VEHICLE_STATE_SIZE, (i + 1) * VEHICLE_STATE_SIZE)));
  }

  restoreOne(v: Vehicle, state: Readonly<Float32Array>): void {
    v.state.set(state);
    const loose = v.mode === Mode.Loose;
    v.body.setGravityScale(loose ? 1 : 0, true);
    v.collider.setCollisionGroups(loose ? KNOCKED : ON_ROAD);
    if (loose) v.write();
    else v.body.setEnabled(false);
    this.pose(v, v.position, v.rotation);
  }

  /** Where a vehicle stands, from its state alone. */
  pose(v: Vehicle, position: Vec3, rotation: Quat): void {
    const p = v.state;
    if (v.mode === Mode.Loose) {
      Object.assign(position, { x: p[F.pose]!, y: p[F.pose + 1]!, z: p[F.pose + 2]! });
      Object.assign(rotation, { x: p[F.pose + 3]!, y: p[F.pose + 4]!, z: p[F.pose + 5]!, w: p[F.pose + 6]! });
      return;
    }
    // Both axles follow the lane, so long vehicles swing through a bend as they should.
    const half = v.kind.wheelbase / 2;
    const aside = this.lateral(v);
    const swing = p[F.drift]! * half;
    this.place(p[F.s]! + v.way * half, aside + swing, NOSE);
    this.place(p[F.s]! - v.way * half, aside - swing, TAIL);
    const dx = NOSE.x - TAIL.x;
    const dy = NOSE.y - TAIL.y;
    const dz = NOSE.z - TAIL.z;
    position.x = (NOSE.x + TAIL.x) / 2;
    position.y = (NOSE.y + TAIL.y) / 2;
    position.z = (NOSE.z + TAIL.z) / 2;
    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
    Object.assign(rotation, multiplyQuat({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, { x: Math.sin(pitch / 2), y: 0, z: 0, w: Math.cos(pitch / 2) }));
    if (v.mode !== Mode.Return) return;
    const t = clamp(p[F.timer]! / RETURN_SECONDS, 0, 1);
    const k = 1 - t * t * (3 - 2 * t);
    position.x += (p[F.pose]! - position.x) * k;
    position.y += (p[F.pose + 1]! - position.y) * k;
    position.z += (p[F.pose + 2]! - position.z) * k;
    lean(rotation, { x: p[F.pose + 3]!, y: p[F.pose + 4]!, z: p[F.pose + 5]!, w: p[F.pose + 6]! }, k);
  }

  /** Metres left of the middle for someone driving toward higher samples. Everybody keeps left. */
  private lateral(v: Vehicle): number {
    return v.way * this.highway.lane + v.state[F.aside]!;
  }

  private place(s: number, aside: number, out: Vec3): void {
    const { road } = this.highway;
    const at = this.wrap(s) / road.step;
    const i = Math.min(road.count - 2, Math.floor(at));
    const f = at - i;
    const a = Math.max(0, i - 1);
    const b = Math.min(road.count - 1, i + 2);
    // The direction turns smoothly between samples.
    const hx = (road.x[i + 1]! - road.x[a]!) * (1 - f) + (road.x[b]! - road.x[i]!) * f;
    const hz = (road.z[i + 1]! - road.z[a]!) * (1 - f) + (road.z[b]! - road.z[i]!) * f;
    const h = Math.sqrt(hx * hx + hz * hz) || 1;
    out.x = road.x[i]! + (road.x[i + 1]! - road.x[i]!) * f + (hz / h) * aside;
    out.y = road.y[i]! + (road.y[i + 1]! - road.y[i]!) * f;
    out.z = road.z[i]! + (road.z[i + 1]! - road.z[i]!) * f - (hx / h) * aside;
  }

  /** Keeps a place within the loop. */
  wrap(s: number): number {
    return s < 0 ? s + this.loop : s >= this.loop ? s - this.loop : s;
  }

  /** Notes a truck that is on the road. */
  private admit(x: number, y: number | null, z: number, vx: number, vz: number): void {
    const found = this.locate(x, z);
    if (!found || (y !== null && Math.abs(y - this.highway.road.y[found.i]!) > 3)) return;
    this.guests.push({ s: found.i * this.highway.road.step, aside: found.aside, speed: vx * found.hx + vz * found.hz, halfLength: 2.05, halfWidth: 0.95, vehicle: null });
  }

  private locate(x: number, z: number): { i: number; aside: number; hx: number; hz: number } | null {
    const ix = Math.round(x) + 512;
    const iz = Math.round(z) + 512;
    if (ix < 0 || iz < 0 || ix > 1024 || iz > 1024) return null;
    const i = this.near[iz * 1025 + ix]!;
    if (i < 0) return null;
    const { road } = this.highway;
    const a = Math.max(0, i - 1);
    const b = Math.min(road.count - 1, i + 1);
    const hx = road.x[b]! - road.x[a]!;
    const hz = road.z[b]! - road.z[a]!;
    const h = Math.sqrt(hx * hx + hz * hz) || 1;
    return { i, hx: hx / h, hz: hz / h, aside: ((x - road.x[i]!) * hz - (z - road.z[i]!) * hx) / h };
  }

  private settle(v: Vehicle): void {
    const o = v.occupant;
    if (v.mode === Mode.Loose) {
      const found = this.locate(v.state[F.pose]!, v.state[F.pose + 2]!);
      // Off the road it is in nobody's way.
      o.aside = found ? found.aside : 1e3;
      if (found) o.s = found.i * this.highway.road.step;
      o.speed = 0;
      return;
    }
    o.s = v.s;
    o.aside = this.lateral(v);
    o.speed = v.mode === Mode.Lane ? v.speed * v.way : 0;
  }

  private limit(v: Vehicle, s: number): number {
    const { road } = this.highway;
    const i = Math.min(road.count - 1, Math.floor(this.wrap(s) / road.step));
    return this.bends[(v.way === 1 ? 0 : road.count) + i]! * Math.sqrt(v.kind.lean);
  }

  /** Metres of clear road ahead in the band around `aside`, and what is at the end of it. */
  private look(v: Vehicle, aside: number, range: number): { gap: number; other: Occupant | null } {
    let gap = range;
    let other: Occupant | null = null;
    for (const o of this.all) {
      if (o.vehicle === v) continue;
      let ahead = (o.s - v.s) * v.way;
      if (ahead < -this.loop / 2) ahead += this.loop;
      else if (ahead > this.loop / 2) ahead -= this.loop;
      if (ahead <= 0 || Math.abs(o.aside - aside) > o.halfWidth + v.kind.width / 2 + ELBOW) continue;
      const free = ahead - o.halfLength - v.kind.length / 2;
      if (free < gap) {
        gap = free;
        other = o;
      }
    }
    return { gap, other };
  }

  private steer(v: Vehicle): void {
    const st = v.state;
    const { kind, way } = v;
    const speed = st[F.v]!;
    const own = way * this.highway.lane;
    const { gap, other } = this.look(v, this.lateral(v), 90);
    let cruise = Math.min(kind.cruise, this.limit(v, st[F.s]! + way * speed * 0.3));

    // Give a little room to anyone who strays toward the middle.
    let wanted = 0;
    const stopped = other !== null && Math.abs(other.speed) < 0.6 && (other.vehicle === null || other.vehicle.mode !== Mode.Lane);
    const passing = Math.abs(st[F.aside]!) > 0.7;
    if (gap < 9 && speed < 1.2 && other) st[F.wait]! += STEP_SECONDS;
    else if (gap > 14 || speed > 2.5) st[F.wait] = Math.max(0, st[F.wait]! - STEP_SECONDS * 2);
    if (passing || (stopped && st[F.wait]! > 3.5)) {
      wanted = this.overtake(v, own);
      if (wanted !== 0) cruise = Math.min(cruise, 4.5);
    }
    if (wanted === 0 && !passing) {
      for (const g of this.guests) {
        const ahead = (g.s - st[F.s]!) * way;
        if (ahead > -4 && ahead < 26 && Math.abs(g.aside - own) < 3.2 && (g.aside - own) * way < 0) wanted = way * 0.42;
      }
    }
    // Sideways movement comes from steering, so it needs forward speed.
    const angle = clamp((wanted - st[F.aside]!) * 1.1, -0.55, 0.55) * (Math.abs(wanted) > 0.7 || passing ? 1 : 0.3);
    st[F.drift]! += clamp(angle - st[F.drift]!, -1.6 * STEP_SECONDS, 1.6 * STEP_SECONDS);
    st[F.aside]! += st[F.drift]! * speed * STEP_SECONDS;

    // Intelligent driver model: hurry toward the cruising speed, and hold back by how fast the gap closes.
    const ratio = speed / Math.max(0.5, cruise);
    let a = speed > cruise ? Math.max(-BRAKE, (cruise - speed) * 2.5) : kind.pull * (1 - ratio * ratio * ratio * ratio);
    // Whatever it is steering around no longer counts, short of touching it.
    const rounding = stopped && wanted !== 0 && gap > 0.15;
    // It creeps when the gap gets tight.
    if (rounding) a = clamp((clamp(gap * 0.7, 0.3, 1.7) - speed) * 2, -BRAKE, kind.pull);
    else if (other) {
      const lead = clamp(other.speed * way, -4, 40);
      const room = (stopped ? STAND_OFF + kind.length * 0.4 : 2.2) + Math.max(0, speed * 1.25 + (speed * (speed - lead)) / (2 * Math.sqrt(kind.pull * BRAKE)));
      const squeeze = room / Math.max(0.3, gap);
      a -= kind.pull * squeeze * squeeze;
    }
    a = clamp(a, -HARDEST, kind.pull);
    v.acceleration += (a - v.acceleration) * 0.2;
    st[F.v] = gap < (rounding ? 0.15 : 0.6) && other ? 0 : Math.max(0, speed + a * STEP_SECONDS);
    const next = st[F.s]! + way * st[F.v]! * STEP_SECONDS;
    st[F.s] = this.wrap(next);
    if (next !== this.wrap(next)) v.jumps++;
  }

  /** Sideways shift that clears whatever is parked in the lane, or 0 to stay in it. */
  private overtake(v: Vehicle, own: number): number {
    const { way, kind } = v;
    let target = 0;
    for (const o of this.all) {
      if (o.vehicle === v || Math.abs(o.speed) > 0.6) continue;
      const ahead = (o.s - v.s) * way;
      if (ahead < -(o.halfLength + kind.length / 2 + 1.5) || ahead > 16) continue;
      if (Math.abs(o.aside - own) > o.halfWidth + kind.width / 2 + ELBOW) continue;
      // Always round the outside, on the other lane.
      const clear = o.aside - way * (o.halfWidth + kind.width / 2 + 0.45) - own;
      if (Math.abs(clear) > Math.abs(target)) target = clear;
    }
    // No room on the tarmac to get by.
    if (Math.abs(own + target) > this.highway.lane + 1.2) return 0;
    if (target === 0 || Math.abs(v.state[F.aside]!) > 0.7) return target;
    // Pull out only when nobody is coming.
    for (const o of this.all) {
      const ahead = (o.s - v.s) * way;
      if (o.vehicle !== v && ahead > 0 && ahead < 60 && o.speed * way < -0.6) return 0;
    }
    return target;
  }

  private recover(v: Vehicle, near: readonly Vec3[]): void {
    const st = v.state;
    const k = F.pose;
    const moving = Math.hypot(st[k + 7]!, st[k + 8]!, st[k + 9]!) > 0.4;
    if (moving) st[F.timer] = Math.min(st[F.timer]!, 1);
    const closest = Math.min(Infinity, ...near.map((p) => Math.hypot(p.x - st[k]!, p.z - st[k + 2]!)));
    const upright = 1 - 2 * (st[k + 3]! * st[k + 3]! + st[k + 5]! * st[k + 5]!) > 0.86;
    const found = this.locate(st[k]!, st[k + 2]!);
    if (upright && found && st[F.timer]! > 5 && closest > v.kind.length / 2 + 4) {
      const s = found.i * this.highway.road.step;
      if (!this.occupied(v, s)) {
        st[F.s] = s;
        st[F.v] = st[F.aside] = st[F.drift] = 0;
        v.enter(Mode.Return);
      }
    } else if (st[F.timer]! > 20 && closest > 70) {
      // Wrecked or off the road. It is towed away unseen, and sets off again from the tunnel.
      const s = v.way === 1 ? this.loop - 14 : 14;
      if (this.occupied(v, s)) return;
      st[F.s] = s;
      st[F.v] = st[F.aside] = st[F.drift] = 0;
      v.enter(Mode.Lane);
      v.jumps++;
    }
  }

  private occupied(v: Vehicle, s: number): boolean {
    const lane = v.way * this.highway.lane;
    return this.all.some((o) => o.vehicle !== v && Math.abs(o.aside - lane) < 2 && Math.abs(o.s - s) < o.halfLength + v.kind.length / 2 + 2);
  }

  /** Works out the pose at the end of this tick, and gives nearby bodies the velocity that takes them there. */
  private present(v: Vehicle, near: readonly Vec3[]): void {
    const { position, rotation, body } = v;
    if (v.mode === Mode.Loose) {
      if (!body.isEnabled()) v.write();
      return;
    }
    const before = { ...position };
    const turned = { ...rotation };
    this.pose(v, position, rotation);
    v.carry(before, turned, near.some((p) => Math.abs(p.x - position.x) < REACH && Math.abs(p.z - position.z) < REACH));
  }

  private readBody(v: Vehicle): void {
    v.read();
    this.pose(v, v.position, v.rotation);
  }
}

const NOSE: Vec3 = { x: 0, y: 0, z: 0 };
const TAIL: Vec3 = { x: 0, y: 0, z: 0 };

/** Turns `q` toward `to` by `t`. */
export function lean(q: Quat, to: Quat, t: number): void {
  const s = q.x * to.x + q.y * to.y + q.z * to.z + q.w * to.w < 0 ? -t : t;
  const [x, y, z, w] = [q.x * (1 - t) + to.x * s, q.y * (1 - t) + to.y * s, q.z * (1 - t) + to.z * s, q.w * (1 - t) + to.w * s];
  const n = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
  Object.assign(q, { x: x * n, y: y * n, z: z * n, w: w * n });
}

function measureBends({ road }: Highway): Float32Array {
  const n = road.count;
  const raw = new Float32Array(n).fill(30);
  for (let i = 5; i < n - 5; i++) {
    const [ax, az] = [road.x[i]! - road.x[i - 5]!, road.z[i]! - road.z[i - 5]!];
    const [bx, bz] = [road.x[i + 5]! - road.x[i]!, road.z[i + 5]! - road.z[i]!];
    const turn = Math.abs(ax * bz - az * bx) / (Math.sqrt(ax * ax + az * az) * Math.sqrt(bx * bx + bz * bz));
    // The inside lane has the tighter line.
    raw[i] = Math.min(30, Math.sqrt(Math.max(3, (5 * road.step) / Math.max(1e-4, turn) - 2.2)));
  }
  const out = new Float32Array(n * 2);
  // Brake gently before each bend, whichever way it is approached.
  let v = 30;
  for (let i = n - 1; i >= 0; i--) out[i] = v = Math.min(raw[i]!, Math.sqrt(v * v + 1.5 * road.step));
  v = 30;
  for (let i = 0; i < n; i++) out[n + i] = v = Math.min(raw[i]!, Math.sqrt(v * v + 1.5 * road.step));
  return out;
}

/** Nearest road sample for every metre cell within 7 m of the open road, or -1. */
function findNearest({ road, portals }: Highway): Int16Array {
  const near = new Int16Array(1025 * 1025).fill(-1);
  const best = new Map<number, number>();
  for (let i = portals[0]; i <= portals[1]; i++) {
    for (let dz = -7; dz <= 7; dz++) {
      for (let dx = -7; dx <= 7; dx++) {
        const ix = Math.round(road.x[i]!) + dx;
        const iz = Math.round(road.z[i]!) + dz;
        const d = (ix - road.x[i]!) ** 2 + (iz - road.z[i]!) ** 2;
        const k = (iz + 512) * 1025 + ix + 512;
        if (d < 49 && d < (best.get(k) ?? Infinity)) {
          best.set(k, d);
          near[k] = i;
        }
      }
    }
  }
  return near;
}
