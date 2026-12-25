import { NEUTRAL_INPUT, SimWorld, type ControlInput, type Truck } from '@switchback/sim';
import type { Action } from '@switchback/protocol';
import { headingAt, nearestSample, type GameMap, type SpawnPad } from '@switchback/world';
import { BARREL_STATE_SIZE, decodeInputs, encodeSnapshot, type BarrelSnapshot, type InputFrame } from './codec.ts';
import { Expedition, isHeld } from './expedition.ts';
import { TowDesk } from './towing.ts';

export const SNAPSHOT_INTERVAL = 3;
/** Ticks of silence before the server takes over the pedals: 250 ms. */
const SILENCE_LIMIT = 15;
/** Inputs further ahead than this are refused. */
const MAX_LEAD = 90;
const RING = 128;
const SPAWN_CLEARANCE = 4;
/** Snapshots between full barrel updates. */
const FULL_BARRELS_EVERY = 20;

const NEUTRAL_FRAME: Readonly<InputFrame> = Object.freeze({ ...NEUTRAL_INPUT, recover: false });
/** What every truck in the line-up does until the start, whatever its driver presses. */
export const HELD_FRAME: Readonly<InputFrame> = Object.freeze({ ...NEUTRAL_INPUT, handbrake: true, recover: false });

interface Seat {
  readonly slot: number;
  readonly truck: Truck;
  readonly ticks: Float64Array;
  readonly frames: InputFrame[];
  newest: number;
  lastInput: number;
  last: InputFrame;
  silent: number;
  /** A recovery that arrived too late for its tick. It still has to happen, once. */
  owedRecovery: boolean;
  connected: boolean;
  missed: number;
  lastAction: number;
}

/** Stops the truck and then holds it, whatever slope it is on. */
function parked(truck: Truck, lowRange: boolean): ControlInput {
  const v = truck.forwardSpeed;
  const rolling = Math.abs(v) > 1.5;
  // The pedals swap roles in reverse, so the brake is whichever one opposes the selected direction.
  const forward = truck.currentGear === 1;
  return {
    throttle: rolling && !forward ? 1 : 0, brake: rolling && forward ? 1 : 0, steer: 0, handbrake: !rolling, lowRange,
  };
}

/** The authoritative drive: one physics world, up to one truck per spawn pad. */
export class DriveHost {
  readonly world: SimWorld;
  readonly expedition: Expedition;
  readonly towing: TowDesk;
  readonly capacity: number;
  tick = 0;
  private readonly seats = new Map<number, Seat>();
  private readonly awake: boolean[];
  private snapshots = 0;
  private sendAllBarrels = true;

  constructor(map: GameMap) {
    this.world = new SimWorld(map);
    this.expedition = new Expedition(this.world);
    this.towing = new TowDesk(this.world);
    this.capacity = map.spawns.length;
    this.awake = map.barrels.map(() => true);
  }

  get slots(): number[] {
    return [...this.seats.keys()];
  }

  /** Seats a driver at camp, or close to the others when they are out on a run. Returns the slot, or null when the drive is full. */
  join(callsign = ''): number | null {
    let slot = 0;
    while (this.seats.has(slot)) slot++;
    if (slot >= this.capacity) return null;
    const { pad, checkpoint } = this.arrival(slot);
    const truck = this.world.addTruck(String(slot), pad);
    truck.reset(pad, checkpoint);
    this.seats.set(slot, {
      slot,
      truck,
      ticks: new Float64Array(RING).fill(-1),
      frames: Array.from({ length: RING }, () => NEUTRAL_FRAME),
      newest: this.tick,
      lastInput: this.tick,
      last: NEUTRAL_FRAME,
      silent: 0,
      owedRecovery: false,
      connected: true,
      missed: 0,
      lastAction: 0,
    });
    this.expedition.join(slot, callsign || `Driver ${slot + 1}`);
    this.sendAllBarrels = true;
    return slot;
  }

  leave(slot: number): void {
    if (!this.seats.delete(slot)) return;
    this.towing.leave(slot);
    this.expedition.leave(slot);
    this.world.removeTruck(String(slot));
  }

  /** A dropped driver keeps the seat, and the truck brings itself to a stop. */
  setConnected(slot: number, connected: boolean): void {
    const seat = this.seats.get(slot);
    if (!seat) return;
    seat.connected = connected;
    seat.newest = this.tick;
    seat.silent = SILENCE_LIMIT + 1;
    this.expedition.setConnected(slot, connected);
    this.towing.setConnected(slot, connected);
    this.sendAllBarrels = true;
  }

  /** Queues inputs from a driver. Returns false when the message is malformed. */
  receive(slot: number, bytes: unknown): boolean {
    const message = decodeInputs(bytes);
    if (!message) return false;
    const seat = this.seats.get(slot);
    if (!seat) return true;
    message.frames.forEach((frame, i) => {
      const tick = message.firstTick + i;
      if (tick > this.tick + MAX_LEAD) return;
      // A tick is accepted once. Repeats and rewrites are ignored.
      if (tick <= seat.newest && (tick <= this.tick || seat.ticks[tick % RING] === tick)) {
        if (tick <= this.tick && tick > seat.lastInput && frame.recover) seat.owedRecovery = true;
        return;
      }
      if (tick <= this.tick) {
        if (frame.recover) seat.owedRecovery = true;
        seat.newest = Math.max(seat.newest, tick);
        return;
      }
      seat.ticks[tick % RING] = tick;
      seat.frames[tick % RING] = frame;
      seat.newest = Math.max(seat.newest, tick);
    });
    return true;
  }

  /** Carries out a one-off request. Each id counts once, and ids that arrive out of order are ignored. */
  act(slot: number, action: Action): void {
    const seat = this.seats.get(slot);
    if (!seat || action.id <= seat.lastAction) return;
    seat.lastAction = action.id;
    if (action.kind === 'ready') this.expedition.setReady(slot, action.ready);
    else if (action.kind === 'withdraw') this.expedition.withdraw(slot);
    else if (action.kind === 'tow') this.towing.ask(slot, action.puller);
    else if (action.kind === 'accept') this.towing.accept(slot, action.towed);
    else this.towing.release(slot);
  }

  lastAction(slot: number): number {
    return this.seats.get(slot)?.lastAction ?? 0;
  }

  step(): void {
    this.tick++;
    const inputs = new Map<string, ControlInput>();
    for (const seat of this.seats.values()) inputs.set(String(seat.slot), this.take(seat));
    this.world.step(inputs);
    if (this.expedition.step(this.tick)) this.sendAllBarrels = true;
    this.towing.step(this.tick);
  }

  /** True on ticks that should be broadcast. */
  get snapshotDue(): boolean {
    return this.tick % SNAPSHOT_INTERVAL === 0;
  }

  snapshot(): Uint8Array {
    const all = this.sendAllBarrels || this.snapshots++ % FULL_BARRELS_EVERY === 0;
    this.sendAllBarrels = false;
    const barrels: BarrelSnapshot[] = [];
    this.world.barrels.forEach((body, index) => {
      const awake = !body.isSleeping();
      // The snapshot after a barrel falls asleep still carries its final resting pose.
      if (all || awake || this.awake[index]) barrels.push({ index, state: barrelState(body) });
      this.awake[index] = awake;
    });
    return encodeSnapshot({
      tick: this.tick,
      trucks: [...this.seats.values()].map((s) => ({
        slot: s.slot, connected: s.connected, margin: s.newest - this.tick, lastInput: s.lastInput, input: s.last, state: s.truck.captureState(),
      })),
      barrels,
      tow: this.towing.state,
      traffic: this.world.traffic?.capture() ?? new Float32Array(0),
    });
  }

  /** Ticks for which a connected driver's input did not arrive in time. */
  missedInputs(slot: number): number {
    return this.seats.get(slot)?.missed ?? 0;
  }

  dispose(): void {
    this.seats.clear();
    this.world.dispose();
  }

  private take(seat: Seat): ControlInput {
    const i = this.tick % RING;
    if (isHeld(this.expedition.state, seat.slot, this.tick)) {
      if (seat.ticks[i] === this.tick) seat.lastInput = this.tick;
      seat.last = HELD_FRAME;
      seat.owedRecovery = false;
      seat.silent = 0;
      return seat.last;
    }
    if (seat.connected && seat.ticks[i] === this.tick) {
      seat.last = seat.frames[i]!;
      seat.lastInput = this.tick;
      seat.silent = 0;
    } else {
      if (seat.connected && seat.silent <= SILENCE_LIMIT) seat.missed++;
      seat.silent++;
      // Briefly assume that nothing changed. The recovery flag must never repeat.
      seat.last = seat.silent > SILENCE_LIMIT || !seat.connected
        ? { ...parked(seat.truck, seat.last.lowRange), recover: false }
        : { ...seat.last, recover: false };
    }
    if (seat.last.recover || seat.owedRecovery) {
      seat.truck.recover();
      seat.owedRecovery = false;
    }
    return seat.last;
  }

  /** Where a new driver starts. Someone who joins during a run appears behind the last of the others, ready to help. */
  private arrival(slot: number): { pad: SpawnPad; checkpoint: number } {
    const { map } = this.world;
    const driving = this.expedition.state.roster.filter((d) => d.finish === null);
    const checkpoint = driving.length > 0 ? Math.min(...driving.map((d) => d.checkpoint)) : 0;
    const passed = map.checkpoints[checkpoint - 1];
    const trail = map.trails[0];
    if (!passed || !trail) return { pad: this.clearPad([map.spawns[slot]!, ...map.spawns]), checkpoint: 0 };
    const gate = nearestSample(trail, passed.x, passed.z);
    const pads = [8, 15, 22].flatMap((back) => [-1.8, 1.8].map((aside) => {
      const i = Math.max(0, gate - back);
      const h = headingAt(trail, i);
      return { x: trail.x[i]! + h.z * aside, z: trail.z[i]! - h.x * aside, yaw: Math.atan2(h.x, h.z) };
    }));
    return { pad: this.clearPad(pads), checkpoint };
  }

  private clearPad(pads: readonly SpawnPad[]): SpawnPad {
    const free = (pad: SpawnPad): boolean => [...this.world.trucks.values()].every((t) => {
      const p = t.body.translation();
      return Math.hypot(p.x - pad.x, p.z - pad.z) > SPAWN_CLEARANCE;
    });
    return pads.find(free) ?? pads[0]!;
  }
}

function barrelState(body: SimWorld['barrels'][number]): Float32Array {
  const p = body.translation();
  const q = body.rotation();
  const v = body.linvel();
  const w = body.angvel();
  const s = new Float32Array(BARREL_STATE_SIZE);
  s.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z]);
  return s;
}
