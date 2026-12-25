import type { BodyPose } from '@switchback/netcode';
import { Mode, type Vehicle, type VehicleName } from '@switchback/sim';
import type { Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from './detailed-truck.ts';
import { paintOf, VEHICLE_WHEELS, wheelMatrix } from './fleet.ts';
import { Beams, type Shining } from './beams.ts';
import type { Particles, Puff } from './particles.ts';
import { geometryOf, type PropAsset, type ShapeName, type WheelName } from './props.ts';
import { FAIR, type Climate } from './scenery.ts';

/** Metres from the camera to where the low-detail models take over, and within which vehicles cast live shadows. */
const LOW_DETAIL = 46;
const SHADOWS = 52;
/** Beyond this, wheels are too small to be seen. */
const WHEELS = 300;
/** A vehicle that moves further than this in one frame was put there. */
const LEAP = 4;

/** How each body moves on its springs: natural frequency in Hz, radians per m/s² of cornering and of braking, and how far its middle is above the ground. */
const SPRINGS: Readonly<Record<VehicleName, { hz: number; roll: number; pitch: number; pivot: number }>> = {
  bus: { hz: 0.95, roll: 0.03, pitch: 0.013, pivot: 0.7 }, lorry: { hz: 1.15, roll: 0.027, pitch: 0.012, pivot: 0.7 }, jeep: { hz: 1.5, roll: 0.022, pitch: 0.017, pivot: 0.45 },
  car: { hz: 1.7, roll: 0.017, pitch: 0.016, pivot: 0.35 }, pickup: { hz: 1.45, roll: 0.02, pitch: 0.016, pivot: 0.45 }, bike: { hz: 1.8, roll: 0, pitch: 0.02, pivot: 0.3 },
};

const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** What the eye can tell about one vehicle: how it moves, worked out from where it is drawn. */
export interface Motion {
  readonly name: VehicleName;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  /** Forward speed and its rate of change, in m/s and m/s². */
  speed: number;
  acceleration: number;
  distance: number;
  braking: boolean;
  /** True after a collision, until it drives on. */
  struck: boolean;
  /** Seconds that something has held it up. */
  waiting: number;
  jumped: boolean;
  /** Times its driver has sounded the horn of his own accord. */
  honks: number;
}

class Ride implements Motion {
  readonly name: VehicleName;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  speed = 0;
  acceleration = 0;
  distance = 0;
  braking = false;
  struck = false;
  waiting = 0;
  jumped = true;
  honks = 0;
  readonly paint: THREE.Color;
  readonly dirt: number;
  readonly phase: number;
  yaw = 0;
  yawRate = 0;
  rolled = 0;
  steer = 0;
  roll = 0;
  rollRate = 0;
  pitch = 0;
  pitchRate = 0;
  smoke = 0;
  readonly base = new THREE.Matrix4();
  readonly body = new THREE.Matrix4();

  constructor(name: VehicleName, i: number, nth: number) {
    this.name = name;
    this.paint = paintOf(name, nth);
    this.dirt = 0.35 + ((i * 0.37) % 1) * 0.65;
    this.phase = i * 2.4;
  }
}

/** Instances of one model at one level of detail. */
class Bunch {
  readonly mesh: THREE.InstancedMesh;
  private readonly paint: THREE.InstancedBufferAttribute;
  private readonly lamps: THREE.InstancedBufferAttribute;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, capacity: number, shadow: boolean) {
    const geometry = new THREE.BufferGeometry();
    geometry.index = shape.index;
    for (const [name, value] of Object.entries(shape.attributes)) geometry.setAttribute(name, value);
    this.paint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.lamps = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    geometry.setAttribute('paint', this.paint.setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('lamps', this.lamps.setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Vehicles outside the view are left out one by one.
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    if (shadow) {
      this.mesh.castShadow = true;
      this.mesh.layers.set(SHADOW_LAYER);
    }
    this.clear();
  }

  clear(): void {
    this.mesh.count = 0;
  }

  add(m: THREE.Matrix4, paint: THREE.Color, dirt: number, lamps: THREE.Vector4): void {
    const i = this.mesh.count++;
    this.mesh.setMatrixAt(i, m);
    this.paint.setXYZW(i, paint.r, paint.g, paint.b, dirt);
    this.lamps.setXYZW(i, lamps.x, lamps.y, lamps.z, lamps.w);
  }

  finish(): void {
    this.mesh.visible = this.mesh.count > 0;
    if (!this.mesh.visible) return;
    this.mesh.instanceMatrix.needsUpdate = this.paint.needsUpdate = this.lamps.needsUpdate = true;
  }
}

type Level = 'high' | 'low' | 'shadow';

/** Everyone else on the road. One draw call covers each kind of vehicle, however many there are. */
export class TrafficView {
  readonly group = new THREE.Group();
  readonly rides: readonly Motion[];
  /** The weather that everyone drives through. Headlamps are on when it is dim. */
  sky: Climate = FAIR;
  /** Where the player's truck is. */
  own: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly beams: Beams;
  private readonly all: Ride[];
  private readonly bunches = new Map<string, Record<Level, Bunch>>();
  private readonly frustum = new THREE.Frustum();
  private readonly view = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private readonly lamps = new THREE.Vector4();
  private readonly q = new THREE.Quaternion();
  private readonly turn = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly w = new THREE.Matrix4();
  private readonly euler = new THREE.Euler();
  private readonly puff: Puff = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 1, gravity: 0, opacity: 1 };

  constructor(vehicles: readonly Vehicle[], asset: PropAsset, material: THREE.Material) {
    const seen = new Map<VehicleName, number>();
    this.all = vehicles.map((v, i) => {
      const nth = seen.get(v.name) ?? 0;
      seen.set(v.name, nth + 1);
      return new Ride(v.name, i, nth);
    });
    this.rides = this.all;
    const wheels = new Map<WheelName, number>();
    for (const [name, count] of seen) {
      this.stock(name, count, asset, material);
      const { model, places } = VEHICLE_WHEELS[name];
      wheels.set(model, (wheels.get(model) ?? 0) + places.length * count);
    }
    for (const [name, count] of wheels) this.stock(name, count, asset, material);
    this.beams = new Beams(vehicles.length);
    this.group.add(this.beams.group);
  }

  /** Whether a vehicle that drew up behind stands between the camera and the player's truck, where it would fill the picture. */
  private hides(ride: Ride, length: number, width: number, eye: Vec3): boolean {
    const { own } = this;
    const [dx, dz] = [own.x - eye.x, own.z - eye.z];
    const far = Math.hypot(dx, dz);
    if (ride.distance > 14 || far < 4) return false;
    const [s, c] = [Math.sin(ride.yaw), Math.cos(ride.yaw)];
    for (let away = -1; away < far - 2.4; away += 0.8) {
      const [x, z] = [eye.x + (dx / far) * away - ride.position.x, eye.z + (dz / far) * away - ride.position.z];
      if (Math.abs(x * s + z * c) < length / 2 + 0.3 && Math.abs(x * c - z * s) < width / 2 + 0.3) return true;
    }
    return false;
  }

  update(vehicles: readonly Vehicle[], poses: readonly BodyPose[], camera: THREE.Camera, particles: Particles, now: number, dt: number): void {
    this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    for (const levels of this.bunches.values()) for (const bunch of Object.values(levels)) bunch.clear();
    const { dim } = this.sky;
    this.all.forEach((ride, i) => {
      const vehicle = vehicles[i]!;
      if (!vehicle.here) {
        ride.distance = 1e6;
        ride.jumped = true;
        ride.speed = 0;
        return;
      }
      this.move(ride, poses[i]!, vehicle, now, dt);
      ride.honks = vehicle.honks;
      ride.distance = ride.position.distanceTo(camera.position);
      if (ride.distance < 110) this.exhale(ride, particles, now, dt);
      const { length, height } = vehicle.kind;
      this.sphere.center.copy(ride.position);
      this.sphere.center.y += height / 2;
      this.sphere.radius = length * 0.56;
      const blink = ride.struck || ride.waiting > 4 ? (now * 1.5 + ride.phase) % 1 < 0.5 ? 2.4 : 0.1 : 0.12;
      // Drivers flash their headlamps when they sound the horn.
      const flash = vehicle.flash > 0 && (vehicle.flash * 5) % 1 < 0.5 ? 1 : 0;
      this.lamps.set(1.25 + dim * 5 + flash * 5, (ride.braking ? 2.8 : 0.22) + dim * 1.1, 0.02, blink);
      const seen = this.frustum.intersectsSphere(this.sphere) && !this.hides(ride, length, vehicle.kind.width, camera.position);
      if (seen) this.draw(ride, ride.distance < LOW_DETAIL ? 'high' : 'low');
      if (dim > 0.2 || flash > 0) this.beams.add(ride, length, vehicle.kind.width, seen, Math.max(dim, flash * 0.7), camera.position);
      if (ride.distance < SHADOWS) this.draw(ride, 'shadow');
    });
    for (const levels of this.bunches.values()) for (const bunch of Object.values(levels)) bunch.finish();
    this.beams.finish();
  }

  /** Lamps that shone in the last frame. */
  get shining(): Shining {
    return this.beams.shining;
  }

  /** Shows one of everything, so that all of it is compiled before the drive starts. The next update puts it right. */
  reveal(): void {
    for (const levels of this.bunches.values()) for (const { mesh } of Object.values(levels)) Object.assign(mesh, { count: 1, visible: true });
    this.beams.reveal();
  }

  /** Moves what is remembered along with a world that was given a new middle. */
  shift(dx: number, dz: number): void {
    for (const ride of this.all) {
      ride.position.x += dx;
      ride.position.z += dz;
    }
  }

  dispose(): void {
    this.beams.dispose();
    this.group.removeFromParent();
    for (const levels of this.bunches.values()) for (const { mesh } of Object.values(levels)) mesh.dispose();
  }

  private stock(name: ShapeName, capacity: number, asset: PropAsset, material: THREE.Material): void {
    const { high, low } = asset.shapes[name];
    const [fine, coarse] = [geometryOf(high), geometryOf(low)];
    const levels = { high: new Bunch(fine, material, capacity, false), low: new Bunch(coarse, material, capacity, false), shadow: new Bunch(coarse, material, capacity, true) };
    this.bunches.set(name, levels);
    this.group.add(levels.high.mesh, levels.low.mesh, levels.shadow.mesh);
  }

  private draw(ride: Ride, level: Level): void {
    this.bunches.get(ride.name)![level].add(ride.body, ride.paint, ride.dirt, this.lamps);
    if (ride.distance > WHEELS) return;
    const wheels = VEHICLE_WHEELS[ride.name];
    const bunch = this.bunches.get(wheels.model)![level];
    const frame = ride.name === 'bike' ? ride.body : ride.base;
    wheels.places.forEach((place) => {
      wheelMatrix(wheels, place, place[1] > 0 ? ride.steer : 0, ride.rolled / wheels.radius, this.w);
      bunch.add(this.m.multiplyMatrices(frame, this.w), ride.paint, ride.dirt, this.lamps);
    });
  }

  /** Follows the pose, and works out speed, braking and how the body leans from it. */
  private move(ride: Ride, pose: BodyPose, vehicle: Vehicle, now: number, dt: number): void {
    const { position: p } = pose;
    this.q.copy(pose.rotation as THREE.Quaternion);
    const forward = this.turn.set(0, 0, 1).applyQuaternion(this.q);
    const yaw = Math.atan2(forward.x, forward.z);
    const [dx, dy, dz] = [p.x - ride.position.x, p.y - ride.position.y, p.z - ride.position.z];
    ride.jumped = Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > LEAP;
    ride.position.set(p.x, p.y, p.z);
    ride.struck = vehicle.mode === Mode.Loose;
    ride.waiting = vehicle.waiting;
    if (ride.jumped) {
      ride.yaw = yaw;
      ride.speed = Math.max(ride.speed, vehicle.speed);
      ride.velocity.copy(forward).multiplyScalar(ride.speed);
    } else if (dt > 1e-4) {
      ride.velocity.lerp(this.turn.set(dx / dt, dy / dt, dz / dt), damp(14, dt));
      const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
      const travelled = dx * fx + dz * fz;
      ride.rolled = (ride.rolled + travelled) % 1000;
      const before = ride.speed;
      ride.speed += (travelled / dt - before) * damp(10, dt);
      ride.acceleration += ((ride.speed - before) / dt - ride.acceleration) * damp(5, dt);
      ride.yawRate += (wrap(yaw - ride.yaw) / dt - ride.yawRate) * damp(6, dt);
      ride.yaw = yaw;
    }
    // A little slack between on and off stops the brake lights from flickering.
    ride.braking = ride.acceleration < (ride.braking ? -0.25 : -0.7) || Math.abs(ride.speed) < 0.35;

    const { wheelbase } = vehicle.kind;
    const curve = Math.abs(ride.speed) > 0.8 ? ride.yawRate / ride.speed : 0;
    ride.steer += (Math.max(-0.6, Math.min(0.6, Math.atan(curve * wheelbase))) - ride.steer) * damp(5, dt);
    const spring = SPRINGS[ride.name];
    const cornering = Math.max(-5, Math.min(5, ride.speed * ride.yawRate));
    const settle = ride.struck ? 0 : 1;
    const wantedRoll = (ride.name === 'bike' ? -Math.atan(cornering / 9.81) : cornering * spring.roll) * settle;
    const wantedPitch = -Math.max(-6, Math.min(4, ride.acceleration)) * spring.pitch * settle;
    const stiffness = (spring.hz * 2 * Math.PI) ** 2;
    const damping = 2 * 0.38 * spring.hz * 2 * Math.PI;
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 60) {
      const h = Math.min(left, 1 / 60);
      ride.rollRate += (stiffness * (wantedRoll - ride.roll) - damping * ride.rollRate) * h;
      ride.roll += ride.rollRate * h;
      ride.pitchRate += (stiffness * (wantedPitch - ride.pitch) - damping * ride.pitchRate) * h;
      ride.pitch += ride.pitchRate * h;
    }
    // Joints and patches in the road, and an engine that shakes at rest.
    const pace = Math.min(1, Math.abs(ride.speed) / 7);
    const d = ride.rolled;
    const bounce = pace * (Math.sin(d * 1.31 + ride.phase) + Math.sin(d * 2.17)) * 0.0045 + (1 - pace) * Math.sin(now * 61) * 0.0009;
    const rock = pace * Math.sin(d * 0.83 + ride.phase) * 0.0045;

    ride.base.compose(ride.position, this.q, ONE);
    this.m.makeRotationFromEuler(this.euler.set(ride.pitch + pace * Math.sin(d * 1.07) * 0.0028, 0, ride.roll + rock)).setPosition(0, spring.pivot + bounce, 0);
    ride.body.multiplyMatrices(ride.base, this.m).multiply(this.w.makeTranslation(0, -spring.pivot, 0));
  }

  /** Dust off the tyres, and black smoke from old diesels under load. */
  private exhale(ride: Ride, particles: Particles, now: number, dt: number): void {
    const diesel = ride.name === 'bus' || ride.name === 'lorry';
    const load = diesel ? Math.max(0, ride.acceleration * 1.6 + ride.velocity.y * 0.9 + 0.2) : 0;
    // Wheels raise dust from a dry road and mist from a wet one.
    const { wet } = this.sky;
    const misty = wet > 0.3 ? Math.max(0, ride.speed - 4) * (diesel ? 1.25 : 0.6) * wet : 0;
    const dusty = misty > 0 ? misty : Math.max(0, ride.speed - 5) * (diesel ? 0.32 : 0.16) * (1 - wet);
    ride.smoke += Math.min(misty > 0 ? 13 : 9, load * 5 + dusty) * dt;
    if (ride.smoke < 1) return;
    ride.smoke = 0;
    const p = this.puff;
    const black = load * 5 > dusty * (0.4 + Math.random());
    const { places } = VEHICLE_WHEELS[ride.name];
    const back = places[2] ?? places[1]!;
    this.turn.set(black ? -0.9 : (Math.random() < 0.5 ? 1 : -1) * back[0], black ? 0.55 : 0.12, back[1] - (black ? 1.4 : 0.4)).applyMatrix4(ride.base);
    p.x = this.turn.x;
    p.y = this.turn.y;
    p.z = this.turn.z;
    p.vx = ride.velocity.x * 0.3 + (Math.random() - 0.5) * 0.7;
    p.vz = ride.velocity.z * 0.3 + (Math.random() - 0.5) * 0.7;
    p.vy = black ? 0.9 : 0.35;
    const mist = !black && misty > 0;
    p.life = black ? 1.3 : mist ? 0.95 : 1.6;
    p.size = black ? 0.75 : mist ? (diesel ? 1.35 : 0.95) : 1.1;
    p.opacity = black ? Math.min(0.34, 0.1 + load * 0.16) : mist ? 0.15 : 0.13;
    if (mist) p.vy = 0.7 + Math.random() * 0.5;
    particles.emit(p, black ? SMOKE : mist ? MIST : DUST, now);
  }
}

const ONE = new THREE.Vector3(1, 1, 1);
const SMOKE = new THREE.Color(0.035, 0.033, 0.032);
const MIST = new THREE.Color(0.72, 0.76, 0.8);
const DUST = new THREE.Color(0xd2b98f).multiplyScalar(0.85);
