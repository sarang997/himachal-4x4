import { NEUTRAL_INPUT, type ControlInput } from './controls.ts';
import type { Highway, Trail } from '@switchback/world';
import { clamp, yawOf } from './math.ts';
import type { Truck } from './truck.ts';

/** Tick-indexed script that exercises throttle, steering, braking, reverse and range. */
export function scriptedInput(tick: number): ControlInput {
  const t = tick / 60;
  const input = { ...NEUTRAL_INPUT };
  if (t < 1) return input;
  if (t < 4) return { ...input, throttle: 1 };
  if (t < 6.5) return { ...input, throttle: 0.7, steer: 1 };
  if (t < 9) return { ...input, throttle: 0.7, steer: -1 };
  if (t < 10.5) return { ...input, brake: 1 };
  if (t < 13) return { ...input, brake: 0.8, steer: 0.5, lowRange: true };
  if (t < 14) return { ...input, handbrake: true };
  return { ...input, throttle: 1, lowRange: true };
}

export interface Waypoint {
  readonly x: number;
  readonly z: number;
  /** Target speed in m/s on the way to this point. */
  readonly speed: number;
  readonly lowRange?: boolean;
  /** A place deep in a tunnel. It is passed once the truck has come out of the other end. */
  readonly tunnel?: boolean;
}

/** Simple closed-loop driver used by tests and benchmarks. Deterministic for a given truck state. */
export class RouteDriver {
  index = 0;
  laps = 0;
  /** Ticks spent going nowhere, then ticks left of backing out. Only looping drivers do this. */
  private still = 0;
  private backing = 0;
  private readonly route: readonly Waypoint[];
  private readonly loop: boolean;

  constructor(route: readonly Waypoint[], loop = false) {
    this.route = route;
    this.loop = loop;
  }

  get finished(): boolean {
    return this.index >= this.route.length;
  }

  drive(truck: Truck): ControlInput {
    const target = this.route[this.index];
    if (!target) return { ...NEUTRAL_INPUT, brake: truck.forwardSpeed > 0.5 ? 1 : 0, handbrake: true };
    const p = truck.body.translation();
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const gap = Math.hypot(dx, dz);
    if (target.tunnel ? gap > 200 : gap < 4) {
      this.index++;
      if (this.loop && this.finished) {
        this.index = 0;
        this.laps++;
      }
    }
    let error = Math.atan2(dx, dz) - yawOf(truck.body.rotation());
    error = Math.atan2(Math.sin(error), Math.cos(error));
    const over = truck.forwardSpeed - target.speed;
    const steer = clamp(error * 2.2, -1, 1);
    if (this.loop) {
      this.still = Math.abs(truck.forwardSpeed) < 0.3 ? this.still + 1 : 0;
      if (this.still > 90) this.backing = 130;
      if (this.backing > 0) {
        this.backing--;
        this.still = 0;
        return { throttle: 0, brake: 0.7, steer: -steer, handbrake: false, lowRange: false };
      }
    }
    return {
      throttle: clamp(-over * 0.6, 0, 1),
      brake: over > 1.5 ? clamp((over - 1.5) * 0.3, 0, 1) : 0,
      steer,
      handbrake: false,
      lowRange: target.lowRange ?? false,
    };
  }
}

/** Waypoints along part of a trail, slower where it bends. Pass `to` below `from` to drive it backwards. */
export function followTrail(trail: Trail, topSpeed: number, options: { from?: number; to?: number; offset?: number; lowRange?: boolean } = {}): Waypoint[] {
  const { from = 0, to = trail.count - 1, offset = 0, lowRange = false } = options;
  const way = Math.sign(to - from);
  const at = (i: number): number => clamp(i, 0, trail.count - 1);
  const points: Waypoint[] = [];
  for (let i = from; (to - i) * way >= 0; i += 6 * way) {
    // Curvature from the headings eight metres either side, looking a little ahead.
    const heading = (k: number): number => Math.atan2(trail.x[at(k + 4)]! - trail.x[at(k - 4)]!, trail.z[at(k + 4)]! - trail.z[at(k - 4)]!);
    let bend = 0;
    for (const ahead of [0, 8, 16]) {
      const turn = heading(at(i + (ahead + 6) * way)) - heading(at(i + (ahead - 6) * way));
      bend = Math.max(bend, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) / 12);
    }
    const h = heading(i);
    points.push({ x: trail.x[i]! + Math.cos(h) * offset, z: trail.z[i]! - Math.sin(h) * offset, speed: Math.min(topSpeed, Math.sqrt(3.2 / Math.max(bend, 0.004))), lowRange });
  }
  return points;
}

/** Up a trail and back down it, `aside` metres right of the middle both ways so that opposing trucks can pass. */
export function thereAndBack(trail: Trail, options: { from?: number; to?: number; aside?: number; up?: number; down?: number } = {}): Waypoint[] {
  const { from = 20, to = trail.count - 40, aside = 0, up = 11, down = 9 } = options;
  return [...followTrail(trail, up, { from, to, offset: -aside }), ...followTrail(trail, down, { from: to, to: from, offset: aside })];
}

/** Once around the highway in the left-hand lane and through the tunnel, starting just outside a mouth. `way` 1 climbs. */
export function highwayLap({ road, lane, portals }: Highway, way: 1 | -1, topSpeed: number): Waypoint[] {
  const [low, high] = [portals[0] + 26, portals[1] - 14];
  const [from, to] = way === 1 ? [low, high] : [portals[1] - 26, portals[0] + 14];
  const end = way === 1 ? portals[1] : portals[0];
  const x = road.x[end]!;
  const h = way * Math.sign(road.x[portals[1]]! - road.x[portals[1] - 5]!);
  // The mouths face along X, so the lane is a plain shift along Z.
  return [...followTrail(road, topSpeed, { from, to, offset: way * lane }), { x: x + h * 6, z: road.z[end]! - h * lane, speed: topSpeed, tunnel: true }];
}

/** Two loops around points either side of the spawn pad. */
export const FIGURE_EIGHT: readonly Waypoint[] = [
  { x: 0, z: -20, speed: 7 }, { x: 12, z: -8, speed: 6 }, { x: 16, z: 4, speed: 6 }, { x: 8, z: 14, speed: 6 },
  { x: 0, z: 4, speed: 6 }, { x: -4, z: -8, speed: 6 }, { x: -12, z: -20, speed: 6 }, { x: -16, z: -32, speed: 6 },
  { x: -8, z: -42, speed: 6 }, { x: 0, z: -32, speed: 6 }, { x: 0, z: -20, speed: 6 },
];

/** Longer tour used for benchmarks: pad, bumps, climb, creek and back. */
export const PROVING_LAP: readonly Waypoint[] = [
  { x: 0, z: -20, speed: 10 }, { x: 24, z: -30, speed: 7 }, { x: 32, z: -22, speed: 5 }, { x: 32, z: 4, speed: 4 },
  { x: 18, z: 22, speed: 8 }, { x: -6, z: 36, speed: 8 }, { x: -12, z: 46, speed: 7, lowRange: true },
  { x: -12, z: 78, speed: 6, lowRange: true }, { x: -12, z: 104, speed: 7 }, { x: -44, z: 112, speed: 7 },
  { x: -62, z: 80, speed: 9 }, { x: -62, z: 50, speed: 9 }, { x: -78, z: 30, speed: 6, lowRange: true },
  { x: -94, z: 10, speed: 6, lowRange: true }, { x: -92, z: -14, speed: 7 }, { x: -76, z: -24, speed: 6, lowRange: true },
  { x: -55, z: -30, speed: 8 }, { x: -20, z: -42, speed: 9 },
];
