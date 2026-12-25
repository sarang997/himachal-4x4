import type { ActionBody } from '@switchback/protocol';
import { FixedClock, Happenings, JourneyWeather, readPose, RoadTraffic, Roaming, Rockfall, SimWorld, TRUCK_STATE_SIZE, Wayfarers, type Truck, type TruckPose } from '@switchback/sim';
import { Built, REAL_HEIGHT, ROAD_STEP, RoadNet, smoothstep, tunnelsOf, type Land, type SpawnPad } from '@switchback/world';
import { quantize, type InputFrame } from './codec.ts';
import type { Actor, Drive } from './drive.ts';
import { IDLE_EXPEDITION, type ExpeditionState } from './expedition.ts';
import type { TowNotice } from './towing.ts';
import { TrafficTracks, TruckTrack } from './tracks.ts';

/** Metres from a tunnel mouth at which the way inside is opened. */
const MOUTH = 150;
/** Ticks between looks at the sky. */
const GLANCE = 6;

export interface JourneyOptions {
  /** Hour of the day at which it starts. */
  readonly hour?: number;
  /** Any number. Each has weather of its own. */
  readonly seed?: number;
}

/** A drive across the whole of Himachal. The world is too large to load, so physics follows the truck around it. */
export class JourneyDrive implements Drive {
  readonly sim: SimWorld;
  readonly clock = new FixedClock();
  readonly slot = 0;
  readonly truck: Truck;
  readonly actors: ReadonlyMap<number, Actor>;
  readonly barrels = [];
  readonly traffic;
  /** There is nobody else to be towed by. */
  readonly tow = null;
  readonly expedition: ExpeditionState = IDLE_EXPEDITION;
  readonly roaming: Roaming;
  readonly net: RoadNet;
  readonly flow: RoadTraffic;
  readonly weather: JourneyWeather;
  /** What can be heard of the world around the truck. */
  readonly happenings = new Happenings();
  /** Animals and people on foot. */
  readonly wayfarers: Wayfarers;
  /** Rocks that come down on the hill roads. */
  readonly rockfall: Rockfall;
  private readonly tunnels;
  private readonly actor: Actor;
  private readonly track = new TruckTrack();
  private readonly trafficTracks: TrafficTracks;
  private readonly state = new Float32Array(TRUCK_STATE_SIZE);
  private readonly shift = { x: 0, z: 0 };
  private jumps = 0;

  constructor(land: Land, start: SpawnPad, { hour = 8, seed = 100 }: JourneyOptions = {}) {
    this.net = new RoadNet(land);
    this.weather = new JourneyWeather(seed, hour);
    this.tunnels = tunnelsOf(land.roads);
    this.roaming = new Roaming(land, start);
    this.sim = new SimWorld(this.roaming.map);
    this.roaming.attach(this.sim);
    this.truck = this.sim.addTruck('0');
    this.flow = this.sim.flow = new RoadTraffic(this.net, this.roaming, this.sim.physics);
    this.rockfall = new Rockfall(this.net, this.roaming, this.sim.physics, this.sim.ground, this.flow, this.weather, this.happenings);
    this.roaming.weather = this.weather.feel;
    this.glance(0);
    this.flow.settle(start.x, start.z);
    this.wayfarers = new Wayfarers(this.net, this.roaming, this.flow, this.happenings, this.sim.physics, seed);
    this.wayfarers.settle(start.x, start.z, hour);
    this.trafficTracks = new TrafficTracks(this.flow);
    this.traffic = this.trafficTracks.views;
    this.actor = { slot: 0, local: true, pose: this.track.view, state: this.state, truck: this.truck, connected: true, horn: false, jumps: 0 };
    this.actors = new Map([[0, this.actor]]);
    this.sim.beforeMotion = () => {
      const p = this.truck.body.translation();
      if (this.sim.tick % 12 === 0) this.openTunnels(p.x, p.y, p.z);
      if (this.sim.tick % GLANCE === 0) this.glance(GLANCE / 60);
      this.roaming.follow(p.x, p.z);
      this.wayfarers.step(this.sim.trucks.values(), this.weather.hour, this.actor.horn);
      this.rockfall.step(this.truck.body.translation(), this.truck.body.linvel());
    };
    this.roaming.followers.push((dx, dz) => {
      this.truck.rebase(dx, dz);
      this.track.rebase(dx, dz);
      this.flow.rebase(dx, dz);
      this.wayfarers.rebase(dx, dz);
      this.rockfall.rebase(dx, dz);
      this.trafficTracks.rebase(dx, dz);
      this.shift.x += dx;
      this.shift.z += dz;
    });
    this.track.snap(this.read);
    this.display(1, 0);
  }

  get tick(): number {
    return this.sim.tick;
  }

  /** How far everything has been moved since the last call, or null. */
  takeShift(): { x: number; z: number } | null {
    if (this.shift.x === 0 && this.shift.z === 0) return null;
    const out = { ...this.shift };
    this.shift.x = this.shift.z = 0;
    return out;
  }

  act(action: ActionBody): void {
    void action;
    // Journeys have no timed run to be ready for.
  }

  takeNotices(): TowNotice[] {
    return [];
  }

  /** Sets off from somewhere else, given in world coordinates, and at another hour if one is given. */
  travel(pad: SpawnPad, hour?: number): void {
    this.rockfall.clear();
    this.roaming.setOpen([], true);
    this.roaming.jump(pad.x, pad.z);
    this.truck.reset({ ...this.roaming.toLocal(pad), yaw: pad.yaw });
    if (hour !== undefined) this.weather.hours = hour;
    this.weather.reset();
    this.glance(0);
    this.flow.settle(pad.x, pad.z);
    this.wayfarers.settle(pad.x, pad.z, this.weather.hour);
    this.trafficTracks.record();
    this.settle();
  }

  advance(dt: number, sample: (truck: Truck) => InputFrame): void {
    this.clock.advance(dt, () => this.step(sample));
    this.display(this.clock.alpha, dt);
  }

  /** Runs one tick outside the clock, for scripted fast-forwarding. */
  step(sample: (truck: Truck) => InputFrame): void {
    const input = quantize(sample(this.truck));
    this.actor.horn = input.horn === true;
    if (this.actor.horn && this.sim.tick % 15 === 0) {
      const p = this.roaming.toWorld(this.truck.body.translation());
      this.flow.hear(p.x, p.z);
    }
    if (input.recover) this.recover();
    const { placements } = this.truck;
    this.sim.step(new Map([['0', input]]));
    this.rockfall.afterStep();
    if (this.truck.placements !== placements) this.settle();
    else this.track.record(this.read);
    this.trafficTracks.record();
  }

  dispose(): void {
    this.sim.dispose();
  }

  /** Stands the truck on the nearest road, facing the way it was going, or where it last stood safely if there is none. */
  private recover(): void {
    const p = this.truck.body.translation();
    const here = this.roaming.toWorld(p);
    const road = this.net.nearest(here.x, here.z, 120);
    if (!road) this.truck.recover();
    else {
      const line = this.net.land.roads[road.road]!;
      const i = Math.min(line.count - 1, Math.round(road.s / ROAD_STEP));
      const v = this.truck.safePose.yaw;
      const pad = this.net.pad(road.road, i, Math.sin(v) * line.hx[i]! + Math.cos(v) * line.hz[i]! < 0 ? -1 : 1);
      this.roaming.follow(pad.x - this.roaming.origin.x, pad.z - this.roaming.origin.z);
      this.truck.recover({ ...this.roaming.toLocal(pad), yaw: pad.yaw });
    }
    this.settle();
  }

  /** Drops the truck's history after it has been put somewhere. */
  private settle(): void {
    this.shift.x = this.shift.z = 0;
    this.track.snap(this.read);
    this.actor.jumps = ++this.jumps;
  }

  /** The hill over a tunnel is solid ground, unless the truck is on the road that runs through it. */
  private openTunnels(x: number, y: number, z: number): void {
    const p = this.roaming.toWorld({ x, z });
    const open = this.tunnels.filter((t) => {
      const line = this.net.land.roads[t.road]!;
      for (let i = Math.max(0, t.from - 36); i <= Math.min(line.count - 1, t.to + 36); i += 2) {
        const reach = i < t.from || i > t.to ? 14 : MOUTH / 3;
        if (Math.abs(line.x[i]! - p.x) < reach && Math.abs(line.z[i]! - p.z) < reach && Math.abs(line.y[i]! - y) < 5) return true;
      }
      return false;
    });
    this.roaming.setOpen(open);
    const on = open.length > 0 ? this.net.nearest(p.x, p.z, 12, y) : null;
    this.weather.sheltered = on !== null && this.net.land.roads[on.road]!.built[Math.round(on.s / ROAD_STEP)] === Built.Tunnel;
  }

  /** Lets time and weather pass, and tells everyone on the road what to make of it. */
  private glance(dt: number): void {
    const { weather, flow } = this;
    const local = this.truck.body.translation();
    const { x, z } = this.roaming.toWorld(local);
    weather.altitude = local.y * REAL_HEIGHT;
    weather.advance(dt, x, local.y, z);
    flow.grip = weather.grip;
    // Roads empty after dark, and nobody crosses the high passes at night.
    const { hour, altitude } = weather;
    const awake = smoothstep(4.5, 8, hour) * smoothstep(23.5, 20, hour);
    flow.bustle = (0.3 + 0.7 * awake) * (1 - 0.7 * (1 - awake) * smoothstep(2600, 3300, altitude));
  }

  private readonly read = (out: TruckPose): void => { readPose(this.truck.captureState(this.state), out); };

  private display(alpha: number, dt: number): void {
    this.track.display(alpha, dt);
    this.trafficTracks.display(alpha, dt);
  }
}
