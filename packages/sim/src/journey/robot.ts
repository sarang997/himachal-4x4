import { Built, ROAD_SHAPES, ROAD_STEP, type Leg, type RoadNet, type Spot } from '@switchback/world';
import { NEUTRAL_INPUT, type ControlInput } from '../controls.ts';
import { clamp, yawOf } from '../math.ts';
import type { Truck } from '../truck.ts';
import type { RoadTraffic } from './road-traffic.ts';
import type { Roaming } from './roaming.ts';

/** Drives a truck along a journey, in the left lane and at a sensible speed. Tests and benchmarks use it to see every road. */
export class RoadRobot {
  readonly legs: readonly Leg[];
  leg = 0;
  /** Metres along the current road. */
  s: number;
  /** Metres from the truck to the line it should be on. */
  astray = 0;
  /** Times it had to back out of something. */
  stuck = 0;
  travelled = 0;
  /** How far it trusts the road, as a share of a dry one. On snow and ice it brakes earlier and takes bends slowly. */
  trust = 1;
  /** Everyone else on the road, if it has to mind them. */
  traffic: RoadTraffic | null = null;
  /** Which lane of a wide road it drives in, and whether it is on the wrong side to get past something. */
  private chosen = -1;
  private passing = false;
  private mull = 0;
  private readonly net: RoadNet;
  private readonly roaming: Roaming;
  private readonly top: number;
  private readonly grip: number;
  private still = 0;
  private backing = 0;
  private lane: number | null = null;
  private readonly ahead: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };
  private readonly here: Spot = { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 };

  /** `top` is in m/s. `grip` is the sideways acceleration it dares to use in bends. */
  constructor(net: RoadNet, roaming: Roaming, legs: readonly Leg[], top = 30, grip = 3.4) {
    this.net = net;
    this.roaming = roaming;
    this.legs = legs;
    this.top = top;
    this.grip = grip;
    this.s = legs[0]!.from * ROAD_STEP;
  }

  get finished(): boolean {
    return this.leg >= this.legs.length;
  }

  /** Metres left to drive. */
  get left(): number {
    let sum = 0;
    for (let i = this.leg; i < this.legs.length; i++) sum += Math.abs(this.legs[i]!.to * ROAD_STEP - (i === this.leg ? this.s : this.legs[i]!.from * ROAD_STEP));
    return sum;
  }

  drive(truck: Truck): ControlInput {
    const leg = this.legs[this.leg];
    const speed = truck.forwardSpeed;
    if (!leg) return { ...NEUTRAL_INPUT, brake: speed > 0.5 ? 1 : 0, handbrake: true };
    const p = this.roaming.toWorld(truck.body.translation());
    const way = Math.sign(leg.to - leg.from) as 1 | -1;
    // Move the marker along the road until it is level with the truck.
    const road = this.net.land.roads[leg.road]!;
    for (let k = 0; k < 6; k++) {
      this.net.spot(leg.road, this.s, 0, this.here);
      const along = ((p.x - this.here.x) * this.here.hx + (p.z - this.here.z) * this.here.hz) * way;
      if (Math.abs(along) < 0.4) break;
      const step = clamp(along, -4, 4);
      // A road does not start before its beginning.
      if ((this.s + step * way - leg.from * ROAD_STEP) * way < 0) break;
      this.s += step * way;
      this.travelled += step;
    }
    const end = leg.to * ROAD_STEP;
    if ((end - this.s) * way < 6) {
      this.leg++;
      if (this.finished) return { ...NEUTRAL_INPUT, brake: 1 };
      this.s = this.legs[this.leg]!.from * ROAD_STEP;
      return this.drive(truck);
    }
    const i = clamp(Math.round(this.s / ROAD_STEP), 0, road.count - 1);
    const lanes = ROAD_SHAPES[road.kind[i]!]!.lanes;
    // It changes lanes over a few seconds, also where the road itself becomes narrower.
    const wantedLane = this.pickLane(leg.road, way, speed, lanes, road.paved[i]!);
    this.lane = this.lane === null ? wantedLane : this.lane + clamp(wantedLane - this.lane, -0.025, 0.025);
    const { lane } = this;
    // Look far ahead on straights, but close by in bends, where aiming across the corner would cut it.
    const turning = Math.abs(road.bend[i]!) + Math.abs(road.bend[clamp(i + way * 2, 0, road.count - 1)]!);
    const reach = clamp(4.2 + Math.max(0, speed) * 0.62, 4.2, Math.max(5, 5.5 / Math.sqrt(Math.max(0.02, turning))));
    this.point(this.leg, this.s + way * reach, lane, this.ahead);
    const off = (p.x - this.here.x) * this.here.hz - (p.z - this.here.z) * this.here.hx - way * lane;
    this.astray = Math.abs(off);

    // Slow in good time for whatever is coming.
    const { trust } = this;
    const brakes = 2 * 2.6 * trust;
    let wanted = this.top * (0.4 + 0.6 * trust);
    let left = end;
    let [r, s, w, l] = [road, this.s, way, this.leg];
    for (let d = 0; d < 20 + (speed * speed * 0.2) / trust; d += ROAD_STEP) {
      const at = Math.round((s + w * d) / ROAD_STEP);
      if ((left - s - w * d) * w < 0) {
        const next = this.legs[++l];
        if (!next) {
          wanted = Math.min(wanted, Math.sqrt(2 * 2.2 * Math.max(0.5, d)));
          break;
        }
        // Junctions are taken slowly.
        wanted = Math.min(wanted, Math.sqrt(16 * trust + brakes * d));
        r = this.net.land.roads[next.road]!;
        w = Math.sign(next.to - next.from) as 1 | -1;
        s = next.from * ROAD_STEP - w * d;
        left = next.to * ROAD_STEP;
        continue;
      }
      const k = clamp(at, 0, r.count - 1);
      const kind = ROAD_SHAPES[r.kind[k]!]!;
      const bend = Math.max(Math.abs(r.bend[k]!), Math.abs(r.bend[Math.max(0, k - 1)]!) * 0.7);
      const slow = Math.min(kind.sealed ? this.top : 9.5, Math.sqrt((this.grip * trust * (kind.sealed ? 1 : 0.6)) / Math.max(bend, 1e-4)), r.built[k] === Built.Tunnel ? 22 : 99);
      wanted = Math.min(wanted, Math.sqrt(slow * slow + brakes * d));
    }

    if (this.traffic) {
      // Both where it is and where it is going must be free.
      for (const out of new Set([lane, wantedLane])) {
        const { gap, speed: lead } = this.traffic.ahead(leg.road, this.s, way, way * out, 0.95, 160);
        if (gap < 160) wanted = Math.min(wanted, Math.sqrt(Math.max(0, lead) ** 2 + 2 * 2.4 * Math.max(0, gap - 4.5 - Math.max(0, speed) * 0.45)));
      }
    }

    let error = Math.atan2(this.ahead.x - p.x, this.ahead.z - p.z) - yawOf(truck.body.rotation());
    error = Math.atan2(Math.sin(error), Math.cos(error));
    // Drifting off the line is corrected as well as pointing the wrong way.
    const steer = clamp(error * (2.7 - Math.min(1.3, speed * 0.05)) - clamp(off * way * 0.12, -0.3, 0.3), -1, 1);
    this.still = Math.abs(speed) < 0.3 ? this.still + 1 : 0;
    if (this.still > 150) {
      this.backing = 150;
      this.stuck++;
      this.still = 0;
    }
    if (this.backing > 0) {
      this.backing--;
      return { throttle: 0, brake: 0.7, steer: -steer, handbrake: false, lowRange: false };
    }
    const over = speed - wanted;
    return { throttle: clamp(0.25 - over * 0.6, 0, 1), brake: over > 0.8 ? clamp((over - 0.8) * 0.35, 0, 1) : 0, steer, handbrake: false, lowRange: false };
  }

  /** The lane to be in, as metres left of the middle: past slow lorries, and round whatever stands in the way. */
  private pickLane(road: number, way: 1 | -1, speed: number, lanes: readonly number[], paved: number): number {
    const { traffic } = this;
    if (this.chosen < 0 || this.chosen >= lanes.length) this.chosen = lanes.length > 1 ? lanes.length - 2 : 0;
    const own = lanes[this.chosen]!;
    if (!traffic) return own;
    if (--this.mull < 0) {
      this.mull = 20;
      const ahead = traffic.ahead(road, this.s, way, way * own, 0.95, 120);
      if (lanes.length > 1) {
        for (const k of [this.chosen - 1, this.chosen + 1]) {
          if (k < 0 || k >= lanes.length) continue;
          const there = traffic.ahead(road, this.s, way, way * lanes[k]!, 0.95, 120);
          const back = traffic.ahead(road, this.s + way * 4, -way as 1 | -1, way * lanes[k]!, 0.95, 40);
          if (there.gap > ahead.gap + 18 && back.gap > 6 + Math.max(0, -back.speed - speed) * 2.5) {
            this.chosen = k;
            break;
          }
        }
      } else if (this.passing) {
        const level = traffic.ahead(road, this.s - way * 9, way, way * own, 0.95, 26);
        const facing = traffic.ahead(road, this.s, way, -way * Math.min(own, paved - 1), 0.95, 110);
        if (level.gap > 24) this.passing = false;
        else if (facing.other && facing.speed < 0.3 && facing.gap < 12 + Math.max(0, speed) * 3.4) {
          // Someone is coming. It drops back behind whoever it meant to pass.
          this.passing = false;
          if (speed < 2) this.backing = 130;
        }
      } else if (ahead.other && ahead.gap < 22 && ahead.speed < 7 && ahead.speed > -0.6 && own > 0 && traffic.mayPass(road, this.s, way, speed, ahead.gap, ahead.other)) this.passing = true;
    }
    return this.passing && lanes.length === 1 ? -Math.min(lanes[0]!, paved - 1) : lanes[this.chosen]!;
  }

  /** A place further along the journey, past junctions where needed. */
  private point(l: number, s: number, lane: number, out: Spot): void {
    const leg = this.legs[l]!;
    const way = Math.sign(leg.to - leg.from);
    const over = (s - leg.to * ROAD_STEP) * way;
    const next = this.legs[l + 1];
    if (over <= 0 || !next) {
      this.net.spot(leg.road, s, way * lane, out);
      return;
    }
    const turn = Math.sign(next.to - next.from);
    this.net.spot(next.road, next.from * ROAD_STEP + turn * over, turn * Math.min(lane, ROAD_SHAPES[this.net.land.roads[next.road]!.kind[next.from]!]!.lanes[0]!), out);
  }
}
