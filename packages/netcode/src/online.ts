import type { ActionBody } from '@switchback/protocol';
import {
  clamp, createPose, F, FixedClock, Mode, VEHICLE_STATE_SIZE, NEUTRAL_INPUT, readPose, SimWorld, STEP_SECONDS, TRUCK_STATE_SIZE, Winch, X, type ControlInput, type Truck, type TruckPose, type TruckState,
} from '@switchback/sim';
import type { GameMap } from '@switchback/world';
import { decodeSnapshot, encodeInputs, MAX_INPUT_FRAMES, quantize, type InputFrame, type Snapshot, type TruckSnapshot } from './codec.ts';
import type { Actor, Drive } from './drive.ts';
import { IDLE_EXPEDITION, isHeld, type ExpeditionState } from './expedition.ts';
import { HELD_FRAME } from './host.ts';
import type { TowNotice, TowState } from './towing.ts';
import { blendPose, BodyTrack, TrafficTracks, TruckTrack, type BodyPose } from './tracks.ts';

const RING = 256;
/** Ticks between the local truck and the server when the first snapshot arrives. */
const INITIAL_LEAD = 8;
/** Inputs should reach the server at least this many ticks before they are needed. */
const TARGET_MARGIN = 2;
const MARGIN_WINDOW = 20;
/** Remote trucks are drawn this many ticks behind the newest snapshot. */
const REMOTE_DELAY = 6;
/** Longest extrapolation, in ticks, before a remote truck freezes. */
const EXTRAPOLATE = 6;
/** Trucks this close are simulated locally, so that contact feels solid. */
const NEAR = 14;
const FAR = 20;
const BARREL_REACH = 25;
const TRAFFIC_REACH = 40;
const LANE_FIELDS = [F.s, F.v, F.aside, F.wait, F.timer, F.drift] as const;
const SNAP_DISTANCE = 5;
const FRAMES_PER_SEND = 2;

const COASTING: Readonly<InputFrame> = Object.freeze({ ...NEUTRAL_INPUT, recover: false });

interface Remote {
  history: TruckSnapshot[];
  ticks: number[];
  input: ControlInput;
}

interface ActorRecord extends Actor {
  track: TruckTrack;
  remote: Remote | null;
}

export interface NetStats {
  /** Distance between prediction and server at each snapshot, in metres. */
  corrections: number[];
  /** The same for snapshots with a recovery or a nearby truck or barrel in play. */
  eventCorrections: number[];
  replayedTicks: number;
  snapshots: number;
  /** Snapshots taken while the server was missing an input from this driver. */
  late: number;
  /** Newest reported input margin in ticks. */
  margin: number;
  rate: number;
  resyncs: number;
}

/**
 * A drive in a shared room. The local truck answers immediately and runs slightly ahead of the
 * server. Each snapshot rewinds it to the server's state and replays the inputs since then.
 */
export class OnlineDrive implements Drive {
  readonly sim: SimWorld;
  readonly clock = new FixedClock();
  readonly slot: number;
  readonly barrels: readonly BodyPose[];
  readonly traffic: readonly BodyPose[];
  readonly stats: NetStats = { corrections: [], eventCorrections: [], replayedTicks: 0, snapshots: 0, late: 0, margin: 0, rate: 1, resyncs: 0 };
  /** Server tick that the local truck has been predicted to. */
  tick = 0;
  /** Kept up to date by whoever listens to the room. */
  expedition: ExpeditionState = IDLE_EXPEDITION;
  notices: TowNotice[] = [];
  private readonly send: (bytes: Uint8Array) => void;
  private readonly request: (action: ActionBody) => void;
  private serverTow: TowState | null = null;
  private readonly records = new Map<number, ActorRecord>();
  private readonly barrelTracks: BodyTrack[];
  private readonly trafficTracks: TrafficTracks;
  /** The predicted highway at each recent tick. */
  private readonly trafficStates: Float32Array[];
  private readonly inputs: InputFrame[] = Array.from({ length: RING }, () => COASTING);
  private readonly inputTicks = new Float64Array(RING).fill(-1);
  private readonly states = Array.from({ length: RING }, () => new Float32Array(TRUCK_STATE_SIZE));
  private readonly stateTicks = new Float64Array(RING).fill(-1);
  private readonly margins: number[] = [];
  private lastInput: InputFrame = COASTING;
  private outbox: InputFrame[] = [];
  private outboxTick = 0;
  private inbox: Snapshot | null = null;
  private newest = -1;
  private snapshotAge = 0;
  private remoteTick = 0;
  private settle = 0;

  constructor(map: GameMap, slot: number, send: (bytes: Uint8Array) => void, request: (action: ActionBody) => void = () => undefined) {
    this.sim = new SimWorld(map);
    this.slot = slot;
    this.send = send;
    this.request = request;
    this.barrelTracks = this.sim.barrels.map((b) => {
      const track = new BodyTrack();
      track.snap(b.translation(), b.rotation());
      return track;
    });
    this.barrels = this.barrelTracks.map((t) => t.view);
    this.trafficTracks = new TrafficTracks(this.sim.traffic);
    this.traffic = this.trafficTracks.views;
    const size = (this.sim.traffic?.vehicles.length ?? 0) * VEHICLE_STATE_SIZE;
    this.trafficStates = Array.from({ length: RING }, () => new Float32Array(size));
  }

  get truck(): Truck | null {
    return this.records.get(this.slot)?.truck ?? null;
  }

  get actors(): ReadonlyMap<number, Actor> {
    return this.records;
  }

  /** The server decides who is attached. Length and tension come from the local simulation while both trucks are in it. */
  get tow(): TowState | null {
    const { serverTow } = this;
    const { winch } = this.sim;
    return serverTow?.attached && winch ? { ...serverTow, length: winch.length, tension: winch.tension } : serverTow;
  }

  act(action: ActionBody): void {
    this.request(action);
  }

  takeNotices(): TowNotice[] {
    return this.notices.splice(0);
  }

  /** Seconds since the newest snapshot arrived. */
  get staleness(): number {
    return this.snapshotAge;
  }

  /** Accepts a snapshot from the network. Only the newest one is used for correction. */
  receive(bytes: unknown): void {
    const s = decodeSnapshot(bytes);
    if (!s || s.tick <= this.newest) return;
    this.newest = s.tick;
    this.snapshotAge = 0;
    this.stats.snapshots++;
    this.inbox = s;
    for (const t of s.trucks) {
      const record = this.records.get(t.slot);
      if (!record?.remote) continue;
      const { remote } = record;
      record.horn = t.input.horn === true;
      remote.history.push(t);
      remote.ticks.push(s.tick);
      if (remote.history.length > 14) {
        remote.history.shift();
        remote.ticks.shift();
      }
    }
  }

  /** Forgets everything in flight. The next snapshot starts the prediction afresh. */
  reset(): void {
    this.inbox = null;
    this.newest = -1;
    this.margins.length = 0;
    this.outbox = [];
    this.inputTicks.fill(-1);
    this.stateTicks.fill(-1);
    this.settle = 0;
    this.tick = 0;
  }

  advance(dt: number, sample: (truck: Truck) => InputFrame): void {
    this.snapshotAge += dt;
    if (this.inbox) {
      this.reconcile(this.inbox);
      this.inbox = null;
    }
    const { truck } = this;
    if (!truck || this.tick === 0) return;
    // Without news from the server, holding still beats driving off into a guess.
    if (this.snapshotAge < 1) this.clock.advance(dt * this.stats.rate, () => this.predict(quantize(sample(truck))));
    if (this.outbox.length >= FRAMES_PER_SEND) this.flush();
    this.display(dt);
  }

  dispose(): void {
    this.records.clear();
    this.sim.dispose();
  }

  /** Runs one new tick locally and queues its input for the server. */
  private predict(input: InputFrame): void {
    this.tick++;
    this.remember(input);
    this.records.get(this.slot)!.horn = input.horn === true;
    const { placements } = this.truck!;
    this.simulate(this.tick, input);
    for (const r of this.records.values()) {
      if (!r.truck) continue;
      if (r.local && r.truck.placements !== placements) {
        r.track.snap(this.reader(r));
        r.jumps++;
      } else {
        r.track.record(this.reader(r));
      }
    }
    this.sim.barrels.forEach((b, i) => this.barrelTracks[i]!.record(b.translation(), b.rotation()));
    this.trafficTracks.record();
  }

  private remember(input: InputFrame): void {
    const i = this.tick % RING;
    this.inputs[i] = input;
    this.inputTicks[i] = this.tick;
    this.lastInput = input.recover ? { ...input, recover: false } : input;
    if (this.outbox.length === 0) this.outboxTick = this.tick;
    this.outbox.push(input);
  }

  private flush(): void {
    for (let i = 0; i < this.outbox.length; i += MAX_INPUT_FRAMES) {
      this.send(encodeInputs(this.outboxTick + i, this.outbox.slice(i, i + MAX_INPUT_FRAMES)));
    }
    this.outbox = [];
  }

  private simulate(tick: number, wanted: InputFrame): void {
    const input = isHeld(this.expedition, this.slot, tick) ? HELD_FRAME : wanted;
    const inputs = new Map<string, ControlInput>();
    for (const r of this.records.values()) if (r.truck) inputs.set(String(r.slot), r.local ? input : r.remote!.input);
    const own = this.truck!;
    if (input.recover) own.recover();
    this.sim.step(inputs);
    own.captureState(this.states[tick % RING]);
    this.sim.traffic?.capture(this.trafficStates[tick % RING]);
    this.stateTicks[tick % RING] = tick;
  }

  private reconcile(s: Snapshot): void {
    this.updateRoster(s);
    this.serverTow = s.tow;
    const own = s.trucks.find((t) => t.slot === this.slot);
    if (!own) return;
    const first = this.tick === 0;
    if (!first && own.lastInput < s.tick) this.stats.late++;
    const target = this.chooseTarget(s.tick, own.margin);

    const i = s.tick % RING;
    const predicted = this.stateTicks[i] === s.tick ? this.states[i]! : null;
    const miss = predicted ? mismatch(predicted, own.state) : Infinity;
    const [px, , pz] = own.state as unknown as [number, number, number];
    const near = this.chooseNearby(s, px, pz);
    const barrels = s.barrels.filter((b) => {
      const still = Math.hypot(b.state[7]!, b.state[8]!, b.state[9]!) < 0.02;
      const at = this.sim.barrels[b.index]?.translation();
      return at && !(still && Math.hypot(at.x - b.state[0]!, at.y - b.state[1]!, at.z - b.state[2]!) < 0.02);
    });
    const barrelNear = barrels.some((b) => Math.hypot(b.state[0]! - px, b.state[2]! - pz) < BARREL_REACH);
    const distance = predicted ? Math.hypot(predicted[0]! - own.state[0]!, predicted[1]! - own.state[1]!, predicted[2]! - own.state[2]!) : 0;
    const crash = this.watchTraffic(s, predicted !== null, px, pz);
    const eventful = near || barrelNear || crash || (predicted !== null && predicted[X.placements] !== own.state[X.placements]);

    for (const b of barrels) this.restoreBarrel(b.index, b.state);
    if (target !== this.tick || near || barrelNear || crash || miss > 1) {
      this.rewind(s, own, target, first);
    } else {
      this.sim.winch = null;
      this.correctTraffic(s);
      for (const b of barrels) {
        const body = this.sim.barrels[b.index]!;
        this.barrelTracks[b.index]!.correct(body.translation(), body.rotation());
      }
    }
    if (!first && predicted) {
      const list = eventful ? this.stats.eventCorrections : this.stats.corrections;
      list.push(distance);
      if (list.length > 4000) list.splice(0, 1000);
    }
  }

  /** Restores the server's state and replays every input up to `target`. */
  private rewind(s: Snapshot, own: TruckSnapshot, target: number, first: boolean): void {
    const local = this.records.get(this.slot)!;
    const placements = new Map([...this.records.values()].map((r) => [r, r.state[X.placements]]));
    local.truck!.restoreState(own.state);
    for (const t of s.trucks) {
      const r = this.records.get(t.slot)!;
      if (r.truck && !r.local) r.truck.restoreState(t.state);
    }
    this.restoreWinch(s.tow);
    if (s.traffic.length === this.trafficStates[0]!.length) this.sim.traffic?.restore(s.traffic);
    const from = this.tick;
    for (let tick = s.tick + 1; tick <= target; tick++) {
      const i = tick % RING;
      let input = this.inputs[i]!;
      if (this.inputTicks[i] !== tick) {
        // Skipped ticks still need an input on both sides.
        input = this.lastInput;
        if (tick > from) {
          this.tick = tick;
          this.remember(input);
        }
      }
      this.simulate(tick, input);
      this.stats.replayedTicks++;
    }
    this.tick = target;

    for (const r of this.records.values()) {
      if (!r.truck) continue;
      const read = this.reader(r);
      const moved = r.track.correct(read);
      if (first || moved > SNAP_DISTANCE || (r.state[X.placements] !== placements.get(r) && moved > 0.5)) {
        r.track.snap(read);
        r.jumps++;
      }
    }
    this.sim.barrels.forEach((b, i) => this.barrelTracks[i]!.correct(b.translation(), b.rotation()));
    this.trafficTracks.correct();
  }

  /** Tells local traffic about drivers it cannot see, and returns true when a collision nearby has to be replayed. */
  private watchTraffic(s: Snapshot, known: boolean, px: number, pz: number): boolean {
    const { traffic } = this.sim;
    if (!traffic || s.traffic.length !== this.trafficStates[0]!.length) return false;
    traffic.bystanders = s.trucks.filter((t) => this.records.get(t.slot)?.truck === null).map((t) => {
      const [x, , z] = t.state as unknown as number[];
      return { x: x!, z: z!, vx: t.state[7]!, vz: t.state[9]! };
    });
    if (!known) return true;
    const predicted = this.trafficStates[s.tick % RING]!;
    for (let k = 0; k < s.traffic.length; k += VEHICLE_STATE_SIZE) {
      const [mode, guess] = [s.traffic[k + F.mode]!, predicted[k + F.mode]!];
      if (mode === Mode.Lane && guess === Mode.Lane) continue;
      const at = mode === Mode.Lane ? predicted : s.traffic;
      if (Math.hypot(at[k + F.pose]! - px, at[k + F.pose + 2]! - pz) > TRAFFIC_REACH) continue;
      const off = Math.hypot(...[0, 1, 2].map((i) => s.traffic[k + F.pose + i]! - predicted[k + F.pose + i]!));
      if (mode !== guess || off > 0.02) return true;
    }
    return false;
  }

  /** Nudges each vehicle by however far its prediction was out. Those driving themselves need no replay. */
  private correctTraffic(s: Snapshot): void {
    const { traffic } = this.sim;
    if (!traffic || s.traffic.length !== this.trafficStates[0]!.length) return;
    const predicted = this.trafficStates[s.tick % RING]!;
    let changed = false;
    traffic.vehicles.forEach((v, i) => {
      const k = i * VEHICLE_STATE_SIZE;
      const server = s.traffic.subarray(k, k + VEHICLE_STATE_SIZE);
      const guess = predicted.subarray(k, k + VEHICLE_STATE_SIZE);
      if (server.every((x, j) => Math.abs(x - guess[j]!) < 0.004)) return;
      changed = true;
      if (server[F.mode] !== Mode.Lane || guess[F.mode] !== Mode.Lane || v.mode !== Mode.Lane) {
        traffic.restoreOne(v, server);
        return;
      }
      const next = v.state.slice();
      const off = LANE_FIELDS.map((f) => server[f]! - guess[f]!);
      LANE_FIELDS.forEach((f, j) => { next[f]! += off[j]!; });
      next[F.s] = traffic.wrap(next[F.s]!);
      next[F.v] = Math.max(0, next[F.v]!);
      traffic.restoreOne(v, next);
      // Later snapshots are compared with what would have been predicted from here.
      for (let t = s.tick; t <= this.tick; t++) {
        const state = this.trafficStates[t % RING]!;
        LANE_FIELDS.forEach((f, j) => { state[k + f]! += off[j]!; });
      }
    });
    if (changed) this.trafficTracks.correct();
  }

  /** Steers the local clock so that inputs arrive just in time, and jumps when far off. */
  private chooseTarget(serverTick: number, margin: number): number {
    const { stats } = this;
    if (this.tick === 0) {
      this.settle = MARGIN_WINDOW;
      return serverTick + INITIAL_LEAD;
    }
    stats.margin = margin;
    if (this.settle > 0) this.settle--;
    else this.margins.push(margin);
    if (this.margins.length > MARGIN_WINDOW) this.margins.shift();
    if (this.tick <= serverTick || this.tick - serverTick > RING / 2) {
      stats.resyncs++;
      this.margins.length = 0;
      this.settle = MARGIN_WINDOW;
      return serverTick + INITIAL_LEAD;
    }
    if (this.margins.length < 6) {
      stats.rate = 1;
      return this.tick;
    }
    const worst = Math.min(...this.margins);
    if (worst < -5) {
      stats.resyncs++;
      this.margins.length = 0;
      this.settle = MARGIN_WINDOW;
      return this.tick + Math.min(60, TARGET_MARGIN - worst);
    }
    stats.rate = 1 + clamp((TARGET_MARGIN - worst) * 0.01, -0.03, 0.05);
    return this.tick;
  }

  /** Moves remote trucks in and out of the local world. Returns true when any is in it. */
  private chooseNearby(s: Snapshot, px: number, pz: number): boolean {
    let any = false;
    // The other end of a cable always matters, however long it is.
    const { tow } = s;
    const partner = !tow?.attached ? -1 : tow.towed === this.slot ? tow.puller : tow.puller === this.slot ? tow.towed : -1;
    for (const t of s.trucks) {
      const r = this.records.get(t.slot)!;
      if (r.local) continue;
      r.remote!.input = t.input;
      const distance = Math.hypot(t.state[0]! - px, t.state[2]! - pz);
      const near = distance < (r.truck ? FAR : NEAR) || t.slot === partner;
      if (near && !r.truck) {
        r.truck = this.sim.addTruck(String(t.slot), { x: t.state[0]!, z: t.state[2]!, yaw: 0 });
        r.truck.restoreState(t.state);
        // Carry on from the pose on screen and let the difference fade.
        const shown = structuredClone(r.track.view);
        r.track.snap((out) => Object.assign(out, structuredClone(shown)));
      } else if (!near && r.truck) {
        this.sim.removeTruck(String(t.slot));
        r.truck = null;
        const shown = structuredClone(r.track.view);
        const pose = this.interpolate(r, createPose());
        r.track.residual.clear();
        r.track.residual.absorb(shown, pose);
      }
      any ||= near;
    }
    return any;
  }

  /** Hooks up the same cable as the server, when both of its trucks are simulated here. */
  private restoreWinch(tow: TowState | null): void {
    const puller = tow?.attached ? this.records.get(tow.puller)?.truck : null;
    const towed = tow?.attached ? this.records.get(tow.towed)?.truck : null;
    this.sim.winch = tow && puller && towed ? new Winch(puller, towed, tow.ends, tow.length) : null;
  }

  private updateRoster(s: Snapshot): void {
    for (const t of s.trucks) {
      let r = this.records.get(t.slot);
      if (!r) {
        const local = t.slot === this.slot;
        const track = new TruckTrack();
        track.snap((out) => { readPose(t.state, out); });
        track.display(1, 0);
        r = {
          slot: t.slot, local, pose: track.view, state: t.state, connected: t.connected, horn: false, jumps: 0, track,
          truck: local ? this.sim.addTruck(String(t.slot), { x: t.state[0]!, z: t.state[2]!, yaw: 0 }) : null,
          remote: local ? null : { history: [t], ticks: [s.tick], input: t.input },
        };
        this.records.set(t.slot, r);
      }
      r.connected = t.connected;
      if (!r.truck) r.state = t.state;
    }
    for (const [slot, r] of this.records) {
      if (s.trucks.some((t) => t.slot === slot)) continue;
      if (r.truck) this.sim.removeTruck(String(slot));
      this.records.delete(slot);
    }
  }

  private restoreBarrel(index: number, s: Float32Array): void {
    const body = this.sim.barrels[index]!;
    body.setTranslation({ x: s[0]!, y: s[1]!, z: s[2]! }, true);
    body.setRotation({ x: s[3]!, y: s[4]!, z: s[5]!, w: s[6]! }, true);
    body.setLinvel({ x: s[7]!, y: s[8]!, z: s[9]! }, true);
    body.setAngvel({ x: s[10]!, y: s[11]!, z: s[12]! }, true);
  }

  private reader(r: ActorRecord): (out: TruckPose) => void {
    return (out) => {
      if (r.state.length !== TRUCK_STATE_SIZE || !r.local) r.state = new Float32Array(TRUCK_STATE_SIZE);
      readPose(r.truck!.captureState(r.state), out);
    };
  }

  private display(dt: number): void {
    // The remote timeline runs at normal speed and leans gently toward its target.
    const wanted = this.newest + Math.min(3, this.snapshotAge / STEP_SECONDS) - REMOTE_DELAY;
    const error = wanted - this.remoteTick;
    if (Math.abs(error) > 30) this.remoteTick = wanted;
    else this.remoteTick += (dt / STEP_SECONDS) * (1 + clamp(error * 0.04, -0.12, 0.12));
    for (const r of this.records.values()) {
      if (r.truck) {
        r.pose = r.track.display(this.clock.alpha, dt);
      } else {
        this.interpolate(r, r.track.view);
        r.track.residual.fade(dt);
        r.track.residual.apply(r.track.view);
        r.pose = r.track.view;
      }
    }
    for (const b of this.barrelTracks) b.display(this.clock.alpha, dt);
    this.trafficTracks.display(this.clock.alpha, dt);
  }

  private interpolate(r: ActorRecord, out: TruckPose): TruckPose {
    const { history, ticks } = r.remote!;
    let k = ticks.length - 1;
    while (k > 0 && ticks[k - 1]! >= this.remoteTick) k--;
    const b = history[k]!;
    if (k === 0) return readPose(b.state, out);
    if (this.remoteTick > ticks[k]!) return extrapolate(b.state, Math.min(EXTRAPOLATE, this.remoteTick - ticks[k]!), out);
    const a = history[k - 1]!;
    // A recovery is a jump, not a journey.
    if (a.state[X.placements] !== b.state[X.placements]) return readPose(a.state, out);
    return blendPose(readPose(a.state, POSE_A), readPose(b.state, POSE_B), (this.remoteTick - ticks[k - 1]!) / (ticks[k]! - ticks[k - 1]!), out);
  }
}

const POSE_A = createPose();
const POSE_B = createPose();

function extrapolate(s: TruckState, ticks: number, out: TruckPose): TruckPose {
  readPose(s, out);
  const t = ticks * STEP_SECONDS;
  out.position.x += s[7]! * t;
  out.position.y += s[8]! * t;
  out.position.z += s[9]! * t;
  return out;
}

/** Worst difference between two states, scaled so that 1 is just worth correcting. */
function mismatch(a: TruckState, b: TruckState): number {
  let worst = 0;
  for (let i = 0; i < 13; i++) {
    const scale = i < 3 ? 0.01 : i < 7 ? 0.003 : 0.05;
    worst = Math.max(worst, Math.abs(a[i]! - b[i]!) / scale);
  }
  for (const i of [X.gear, X.direction, X.lowRange, X.recoveries, X.checkpoint, X.laps, X.placements]) if (a[i] !== b[i]) return Infinity;
  return Math.max(worst, Math.abs(a[X.steer]! - b[X.steer]!) / 0.01);
}
