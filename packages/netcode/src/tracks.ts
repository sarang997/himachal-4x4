import { createPose, multiplyQuat, type TruckPose, type Vehicle } from '@switchback/sim';
import type { Quat, Vec3 } from '@switchback/world';

export interface BodyPose {
  position: Vec3;
  rotation: Quat;
}

const IDENTITY: Readonly<Quat> = Object.freeze({ x: 0, y: 0, z: 0, w: 1 });
const conjugate = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Normalised blend along the shorter arc. Accurate for the small steps between ticks. */
export function blendQuat(a: Quat, b: Quat, t: number, out: Quat): Quat {
  const s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -t : t;
  const k = 1 - t;
  const x = a.x * k + b.x * s;
  const y = a.y * k + b.y * s;
  const z = a.z * k + b.z * s;
  const w = a.w * k + b.w * s;
  const n = 1 / (Math.hypot(x, y, z, w) || 1);
  return Object.assign(out, { x: x * n, y: y * n, z: z * n, w: w * n });
}

export function blendPose(a: Readonly<TruckPose>, b: Readonly<TruckPose>, t: number, out: TruckPose): TruckPose {
  out.position.x = mix(a.position.x, b.position.x, t);
  out.position.y = mix(a.position.y, b.position.y, t);
  out.position.z = mix(a.position.z, b.position.z, t);
  blendQuat(a.rotation, b.rotation, t, out.rotation);
  out.wheels.forEach((w, i) => {
    const p = a.wheels[i]!;
    const q = b.wheels[i]!;
    w.suspensionLength = mix(p.suspensionLength, q.suspensionLength, t);
    w.steer = mix(p.steer, q.steer, t);
    // Spin wraps at a full turn, so blend along the short way round.
    const turn = q.spin - p.spin;
    w.spin = p.spin + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
  });
  out.braking = b.braking;
  out.reversing = b.reversing;
  return out;
}

/** Visual error left over from a correction. It fades instead of jumping. */
export class Residual {
  private readonly p: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly q: Quat = { ...IDENTITY };

  clear(): void {
    Object.assign(this.p, { x: 0, y: 0, z: 0 });
    Object.assign(this.q, IDENTITY);
  }

  /** Records that the true pose moved from `from` to `to` without real motion. Returns the distance. */
  absorb(from: Readonly<BodyPose>, to: Readonly<BodyPose>): number {
    const dx = from.position.x - to.position.x;
    const dy = from.position.y - to.position.y;
    const dz = from.position.z - to.position.z;
    this.p.x += dx;
    this.p.y += dy;
    this.p.z += dz;
    Object.assign(this.q, multiplyQuat(multiplyQuat(this.q, from.rotation), conjugate(to.rotation)));
    return Math.hypot(dx, dy, dz);
  }

  fade(dt: number, rate = 9): void {
    const k = Math.exp(-rate * dt);
    this.p.x *= k;
    this.p.y *= k;
    this.p.z *= k;
    blendQuat(IDENTITY, this.q, k, this.q);
  }

  apply(pose: BodyPose): void {
    pose.position.x += this.p.x;
    pose.position.y += this.p.y;
    pose.position.z += this.p.z;
    Object.assign(pose.rotation, multiplyQuat(this.q, pose.rotation));
  }

  get distance(): number {
    return Math.hypot(this.p.x, this.p.y, this.p.z);
  }
}

/** Moves a pose by the same rigid correction that took `from` to `to`. */
function shift(pose: BodyPose, from: Readonly<BodyPose>, to: Readonly<BodyPose>): void {
  pose.position.x += to.position.x - from.position.x;
  pose.position.y += to.position.y - from.position.y;
  pose.position.z += to.position.z - from.position.z;
  Object.assign(pose.rotation, multiplyQuat(multiplyQuat(to.rotation, conjugate(from.rotation)), pose.rotation));
}

/** The last two simulated poses of a truck, blended for display. */
export class TruckTrack {
  previous = createPose();
  current = createPose();
  readonly view = createPose();
  readonly residual = new Residual();

  /** Adds the pose of a new tick. `read` fills in the pose it is given. */
  record(read: (out: TruckPose) => void): void {
    [this.previous, this.current] = [this.current, this.previous];
    read(this.current);
  }

  /** Drops history, so that a teleport is not drawn as motion. */
  snap(read: (out: TruckPose) => void): void {
    read(this.current);
    read(this.previous);
    this.residual.clear();
  }

  /** Moves history along with a world that has been given a new middle. */
  rebase(dx: number, dz: number): void {
    for (const { position } of [this.previous, this.current]) {
      position.x += dx;
      position.z += dz;
    }
  }

  /** Replaces the current pose with a corrected one. Returns how far it moved. */
  correct(read: (out: TruckPose) => void): number {
    const before = structuredClone(this.current);
    read(this.current);
    shift(this.previous, before, this.current);
    return this.residual.absorb(before, this.current);
  }

  display(alpha: number, dt: number): TruckPose {
    blendPose(this.previous, this.current, alpha, this.view);
    this.residual.fade(dt);
    this.residual.apply(this.view);
    return this.view;
  }
}

/** The same for a loose object without wheels. */
export class BodyTrack {
  private previous: BodyPose = { position: { x: 0, y: 0, z: 0 }, rotation: { ...IDENTITY } };
  private current: BodyPose = { position: { x: 0, y: 0, z: 0 }, rotation: { ...IDENTITY } };
  readonly view: BodyPose = { position: { x: 0, y: 0, z: 0 }, rotation: { ...IDENTITY } };
  private readonly residual = new Residual();

  record(p: Vec3, q: Quat): void {
    [this.previous, this.current] = [this.current, this.previous];
    Object.assign(this.current.position, { x: p.x, y: p.y, z: p.z });
    Object.assign(this.current.rotation, { x: q.x, y: q.y, z: q.z, w: q.w });
  }

  snap(p: Vec3, q: Quat): void {
    this.record(p, q);
    this.record(p, q);
    this.residual.clear();
  }

  /** Moves history along with a world that has been given a new middle. */
  rebase(dx: number, dz: number): void {
    for (const { position } of [this.previous, this.current]) {
      position.x += dx;
      position.z += dz;
    }
  }

  /** Metres from the newest pose to a point. */
  gap(p: Vec3): number {
    const at = this.current.position;
    return Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z);
  }

  correct(p: Vec3, q: Quat): void {
    const before = structuredClone(this.current);
    Object.assign(this.current.position, { x: p.x, y: p.y, z: p.z });
    Object.assign(this.current.rotation, { x: q.x, y: q.y, z: q.z, w: q.w });
    shift(this.previous, before, this.current);
    this.residual.absorb(before, this.current);
  }

  display(alpha: number, dt: number): BodyPose {
    const { previous: a, current: b, view } = this;
    view.position.x = mix(a.position.x, b.position.x, alpha);
    view.position.y = mix(a.position.y, b.position.y, alpha);
    view.position.z = mix(a.position.z, b.position.z, alpha);
    blendQuat(a.rotation, b.rotation, alpha, view.rotation);
    this.residual.fade(dt);
    this.residual.apply(view);
    return view;
  }
}

/** Further than this between ticks is a trip through the tunnel, not motion. */
const VEHICLE_JUMP = 4;

/** Everyone else on the highway, blended for display. */
export class TrafficTracks {
  readonly views: readonly BodyPose[];
  private readonly traffic: { readonly vehicles: readonly Vehicle[] } | null;
  private readonly tracks: BodyTrack[];

  constructor(traffic: { readonly vehicles: readonly Vehicle[] } | null) {
    this.traffic = traffic;
    this.tracks = (traffic?.vehicles ?? []).map((v) => {
      const track = new BodyTrack();
      track.snap(v.position, v.rotation);
      return track;
    });
    this.views = this.tracks.map((t) => t.view);
  }

  record(): void {
    this.traffic?.vehicles.forEach((v, i) => {
      const track = this.tracks[i]!;
      if (track.gap(v.position) > VEHICLE_JUMP) track.snap(v.position, v.rotation);
      else track.record(v.position, v.rotation);
    });
  }

  correct(): void {
    this.traffic?.vehicles.forEach((v, i) => {
      const track = this.tracks[i]!;
      if (track.gap(v.position) > VEHICLE_JUMP * 2) track.snap(v.position, v.rotation);
      else track.correct(v.position, v.rotation);
    });
  }

  /** Moves history along with a world that has been given a new middle. */
  rebase(dx: number, dz: number): void {
    for (const t of this.tracks) t.rebase(dx, dz);
  }

  display(alpha: number, dt: number): void {
    for (const t of this.tracks) t.display(alpha, dt);
  }
}
