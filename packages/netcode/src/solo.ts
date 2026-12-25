import type { ActionBody } from '@switchback/protocol';
import { FixedClock, readPose, SimWorld, TRUCK_STATE_SIZE, type Truck, type TruckPose } from '@switchback/sim';
import type { GameMap, SpawnPad } from '@switchback/world';
import { quantize, type InputFrame } from './codec.ts';
import type { Actor, Drive } from './drive.ts';
import { Expedition, isHeld, type ExpeditionState } from './expedition.ts';
import { HELD_FRAME } from './host.ts';
import type { TowNotice } from './towing.ts';
import { BodyTrack, TrafficTracks, TruckTrack } from './tracks.ts';

/** Practice drive. The shared simulation runs locally, with no server involved. */
export class SoloDrive implements Drive {
  readonly sim: SimWorld;
  readonly clock = new FixedClock();
  readonly slot = 0;
  readonly truck: Truck;
  readonly actors: ReadonlyMap<number, Actor>;
  readonly barrels;
  readonly traffic;
  /** There is nobody else to be towed by. */
  readonly tow = null;
  private readonly run: Expedition;
  private readonly actor: Actor;
  private readonly track = new TruckTrack();
  private readonly barrelTracks: BodyTrack[];
  private readonly trafficTracks: TrafficTracks;
  private readonly state = new Float32Array(TRUCK_STATE_SIZE);

  constructor(map: GameMap, spawn: SpawnPad = map.spawns[0]!) {
    this.sim = new SimWorld(map);
    this.truck = this.sim.addTruck('0', spawn);
    this.run = new Expedition(this.sim);
    this.run.join(0, '');
    this.barrelTracks = this.sim.barrels.map(() => new BodyTrack());
    this.barrels = this.barrelTracks.map((t) => t.view);
    this.trafficTracks = new TrafficTracks(this.sim.traffic);
    this.traffic = this.trafficTracks.views;
    this.actor = { slot: 0, local: true, pose: this.track.view, state: this.state, truck: this.truck, connected: true, horn: false, jumps: 0 };
    this.actors = new Map([[0, this.actor]]);
    this.track.snap(this.read);
    this.sim.barrels.forEach((b, i) => this.barrelTracks[i]!.snap(b.translation(), b.rotation()));
    this.display(1, 0);
  }

  get tick(): number {
    return this.sim.tick;
  }

  get expedition(): ExpeditionState {
    return this.run.state;
  }

  act(action: ActionBody): void {
    if (action.kind === 'ready') this.run.setReady(0, action.ready);
    else if (action.kind === 'withdraw') this.run.withdraw(0);
  }

  takeNotices(): TowNotice[] {
    return [];
  }

  advance(dt: number, sample: (truck: Truck) => InputFrame): void {
    this.clock.advance(dt, () => this.step(sample));
    this.display(this.clock.alpha, dt);
  }

  /** Runs one tick outside the clock, for scripted fast-forwarding. */
  step(sample: (truck: Truck) => InputFrame): void {
    const { placements } = this.truck;
    const wanted = quantize(sample(this.truck));
    this.actor.horn = wanted.horn === true;
    const input = isHeld(this.expedition, 0, this.tick + 1) ? HELD_FRAME : wanted;
    if (input.recover) this.truck.recover();
    this.sim.step(new Map([['0', input]]));
    this.run.step(this.tick);
    if (this.truck.placements !== placements) {
      this.track.snap(this.read);
      this.actor.jumps++;
    } else {
      this.track.record(this.read);
    }
    this.sim.barrels.forEach((b, i) => this.barrelTracks[i]!.record(b.translation(), b.rotation()));
    this.trafficTracks.record();
  }

  dispose(): void {
    this.sim.dispose();
  }

  private readonly read = (out: TruckPose): void => { readPose(this.truck.captureState(this.state), out); };

  private display(alpha: number, dt: number): void {
    this.track.display(alpha, dt);
    for (const b of this.barrelTracks) b.display(alpha, dt);
    this.trafficTracks.display(alpha, dt);
  }
}
