import type { SimWorld, Truck } from '@switchback/sim';

export const COUNTDOWN_TICKS = 180;

/** One driver's part in a timed run. */
export interface RunDriver {
  readonly slot: number;
  readonly callsign: string;
  /** Checkpoints passed so far, in order. */
  readonly checkpoint: number;
  readonly recoveries: number;
  /** Ticks from the start to the last checkpoint, or null while still driving. */
  readonly finish: number | null;
}

export interface RunResult {
  readonly ticks: number;
  readonly recoveries: number;
  readonly drivers: readonly RunDriver[];
}

/** What every player needs to know about the timed run. Plain data, so it can be sent as it is. */
export interface ExpeditionState {
  readonly phase: 'lobby' | 'countdown' | 'running';
  /** Slots of drivers who are ready for the next run. */
  readonly ready: readonly number[];
  /** Tick at which the current run starts or started. */
  readonly start: number;
  /** Drivers in the current run. Fixed at departure, and only ever shrinks. */
  readonly roster: readonly RunDriver[];
  /** The last finished run, until the next one departs. */
  readonly result: RunResult | null;
}

export const IDLE_EXPEDITION: ExpeditionState = Object.freeze({ phase: 'lobby', ready: [], start: 0, roster: [], result: null });

/** Trucks in the run stand still at their pads until the start. */
export const isHeld = (state: ExpeditionState, slot: number, tick: number): boolean =>
  state.phase === 'countdown' && tick < state.start && state.roster.some((d) => d.slot === slot);

/**
 * The timed run: a shared start, ordered checkpoints and one finish for everybody still in it.
 * Whoever owns the simulation runs this, which is the server in a shared drive.
 */
export class Expedition {
  state: ExpeditionState = IDLE_EXPEDITION;
  /** Goes up with every change, so that owners know when to tell the players. */
  revision = 0;
  private readonly world: SimWorld;
  private readonly seats = new Map<number, { callsign: string; connected: boolean }>();
  private tick = 0;

  constructor(world: SimWorld) {
    this.world = world;
  }

  join(slot: number, callsign: string): void {
    this.seats.set(slot, { callsign, connected: true });
  }

  /** Gives up a seat for good. A run goes on without the driver, and ends if nobody is left in it. */
  leave(slot: number): void {
    this.seats.delete(slot);
    this.setReady(slot, false);
    this.withdraw(slot);
  }

  /** A dropped driver stays in the run while the seat is held, but the next one waits for them. */
  setConnected(slot: number, connected: boolean): void {
    const seat = this.seats.get(slot);
    if (seat) seat.connected = connected;
    if (!connected) this.setReady(slot, false);
  }

  /** Marks a driver as ready for the next run. It departs once everybody is. */
  setReady(slot: number, ready: boolean): void {
    const { phase, ready: list } = this.state;
    if (phase !== 'lobby' || list.includes(slot) === ready || (ready && !this.seats.get(slot)?.connected)) return;
    this.change({ ready: ready ? [...list, slot].sort() : list.filter((s) => s !== slot) });
  }

  /** Takes a driver out of the run. They can go on driving and helping. */
  withdraw(slot: number): void {
    const { phase, roster } = this.state;
    if (phase === 'lobby' || !roster.some((d) => d.slot === slot)) return;
    const left = roster.filter((d) => d.slot !== slot);
    if (left.length === 0) this.change({ phase: 'lobby', roster: [], ready: [] });
    else this.change({ roster: left });
  }

  /** Call after the world has stepped to `tick`. Returns true when a run has just been set up. */
  step(tick: number): boolean {
    this.tick = tick;
    const { phase, ready } = this.state;
    if (phase === 'lobby') {
      if (this.seats.size === 0 || ![...this.seats.keys()].every((slot) => ready.includes(slot))) return false;
      this.depart();
      return true;
    }
    if (phase === 'countdown' && tick >= this.state.start) this.change({ phase: 'running' });
    if (this.state.phase === 'running') this.track();
    return false;
  }

  /** Everyone lines up at camp with a clean sheet. */
  private depart(): void {
    const { map } = this.world;
    const roster = [...this.seats].sort(([a], [b]) => a - b).map(([slot, { callsign }], i) => {
      this.truck(slot)?.reset(map.spawns[i % map.spawns.length]!);
      return { slot, callsign, checkpoint: 0, recoveries: 0, finish: null };
    });
    this.world.resetBarrels();
    this.change({ phase: 'countdown', ready: [], start: this.tick + COUNTDOWN_TICKS, roster, result: null });
  }

  private track(): void {
    const { roster, start } = this.state;
    let changed = false;
    const now = roster.map((d) => {
      const truck = this.truck(d.slot);
      // A finished driver's sheet is closed, whatever they do while waiting for the others.
      if (!truck || d.finish !== null) return d;
      const { checkpoint, done } = truck.progress;
      const passed = done ? this.world.map.checkpoints.length : checkpoint;
      if (passed === d.checkpoint && truck.recoveries === d.recoveries) return d;
      changed = true;
      return { ...d, checkpoint: passed, recoveries: truck.recoveries, finish: done ? this.tick - start : null };
    });
    if (now.every((d) => d.finish !== null)) {
      const result = { ticks: Math.max(...now.map((d) => d.finish!)), recoveries: now.reduce((n, d) => n + d.recoveries, 0), drivers: now };
      this.change({ phase: 'lobby', roster: [], ready: [], result });
    } else if (changed) {
      this.change({ roster: now });
    }
  }

  private truck(slot: number): Truck | undefined {
    return this.world.trucks.get(String(slot));
  }

  private change(part: Partial<ExpeditionState>): void {
    this.state = { ...this.state, ...part };
    this.revision++;
  }
}
