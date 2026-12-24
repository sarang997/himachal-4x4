import type { Quat, Vec3 } from '@switchback/world';
import { STEP_SECONDS } from './clock.ts';
import { clamp, rotate } from './math.ts';
import type { Truck } from './truck.ts';
import { TUNING } from './tuning.ts';

/** Which bumper a cable is hooked to. */
export const Bumper = { Front: 0, Rear: 1 } as const;
export type Bumper = (typeof Bumper)[keyof typeof Bumper];

/** Where the cable meets a bumper, relative to the chassis origin. */
export const bumperAnchor = (end: Bumper): Vec3 => ({ x: 0, y: TUNING.winch.anchorHeight, z: end === Bumper.Front ? TUNING.winch.anchorReach : -TUNING.winch.anchorReach });

export interface Placed {
  readonly position: Vec3;
  readonly rotation: Quat;
}

export function anchorPoint({ position: p, rotation }: Placed, end: Bumper): Vec3 {
  const a = rotate(rotation, bumperAnchor(end));
  return { x: p.x + a.x, y: p.y + a.y, z: p.z + a.z };
}

export const placeOf = (truck: Truck): Placed => ({ position: truck.body.translation(), rotation: truck.body.rotation() });

export interface Hitch {
  readonly ends: readonly [Bumper, Bumper];
  readonly from: Vec3;
  readonly to: Vec3;
  readonly distance: number;
}

/** The closest pair of bumpers on two trucks. */
export function closestBumpers(a: Placed, b: Placed): Hitch {
  let best: Hitch | null = null;
  for (const i of [Bumper.Front, Bumper.Rear]) {
    const from = anchorPoint(a, i);
    for (const j of [Bumper.Front, Bumper.Rear]) {
      const to = anchorPoint(b, j);
      const distance = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
      if (!best || distance < best.distance) best = { ends: [i, j], from, to, distance };
    }
  }
  return best!;
}

/**
 * A winch cable between two trucks. It pulls equally on both when taut, never pushes, and lets
 * cable out rather than exceed its rated force.
 */
export class Winch {
  readonly puller: Truck;
  readonly towed: Truck;
  readonly ends: readonly [Bumper, Bumper];
  /** Cable off the drum, in metres. */
  length: number;
  /** Newtons, as applied on the last tick. */
  tension = 0;
  private readonly placements: readonly [number, number];

  constructor(puller: Truck, towed: Truck, ends: readonly [Bumper, Bumper], length: number) {
    this.puller = puller;
    this.towed = towed;
    this.ends = ends;
    this.length = length;
    this.placements = [puller.placements, towed.placements];
  }

  holds(truck: Truck): boolean {
    return truck === this.puller || truck === this.towed;
  }

  /** False once either truck has been put somewhere else. The cable must not drag it back. */
  get intact(): boolean {
    return this.puller.placements === this.placements[0] && this.towed.placements === this.placements[1];
  }

  /** Both ends of the cable. */
  get line(): { from: Vec3; to: Vec3 } {
    return { from: anchorPoint(placeOf(this.puller), this.ends[0]), to: anchorPoint(placeOf(this.towed), this.ends[1]) };
  }

  get distance(): number {
    const { from: a, to: b } = this.line;
    return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }

  /** Call after both trucks have set their own forces for the tick, and before the world steps. */
  apply(): void {
    const w = TUNING.winch;
    const { from: a, to: b } = this.line;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const distance = Math.hypot(dx, dy, dz) || 1e-6;
    // The motor slows as the load grows and stalls before the brake slips.
    const load = Math.max(0, (distance - this.length) * w.stiffness);
    if (this.length > w.shortest) this.length = Math.max(w.shortest, this.length - w.reelSpeed * clamp(1 - load / w.stallForce, 0, 1) * STEP_SECONDS);
    this.length = Math.fround(Math.max(this.length, distance - w.maxForce / w.stiffness));

    const stretch = distance - this.length;
    this.tension = 0;
    if (stretch <= 0) return;
    const n = { x: dx / distance, y: dy / distance, z: dz / distance };
    const va = this.puller.body.velocityAtPoint(a);
    const vb = this.towed.body.velocityAtPoint(b);
    const parting = (vb.x - va.x) * n.x + (vb.y - va.y) * n.y + (vb.z - va.z) * n.z;
    this.tension = clamp(stretch * w.stiffness + parting * w.damping, 0, w.maxForce);
    const t = this.tension;
    this.puller.body.addForceAtPoint({ x: n.x * t, y: n.y * t, z: n.z * t }, a, true);
    this.towed.body.addForceAtPoint({ x: -n.x * t, y: -n.y * t, z: -n.z * t }, b, true);
  }
}
