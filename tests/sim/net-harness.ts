import { DriveHost, OnlineDrive, type ExpeditionState, type InputFrame, type TowNotice } from '@switchback/netcode';
import { initPhysics, NEUTRAL_INPUT, type Truck } from '@switchback/sim';
import type { Action, ActionBody } from '@switchback/protocol';
import type { GameMap } from '@switchback/world';
import { map, mulberry32 } from './helpers.ts';

const TICK = 1000 / 60;

type Message = Uint8Array | { action: Action } | { expedition: ExpeditionState } | { notice: TowNotice };

/** One direction of an ordered connection with delay and jitter, like a WebSocket. */
class Link {
  private readonly queue: { at: number; message: Message }[] = [];
  private last = 0;
  private readonly delay: number;
  private readonly jitter: number;
  private readonly random: () => number;
  open = true;

  constructor(delay: number, jitter: number, random: () => number) {
    this.delay = delay;
    this.jitter = jitter;
    this.random = random;
  }

  send(now: number, message: Message): void {
    if (!this.open) return;
    // Ordered delivery: a late packet holds back everything behind it.
    this.last = Math.max(this.last, now + this.delay + (this.random() * 2 - 1) * this.jitter);
    this.queue.push({ at: this.last, message });
  }

  receive(now: number, deliver: (message: Message) => void): void {
    while (this.queue.length > 0 && this.queue[0]!.at <= now) deliver(this.queue.shift()!.message);
  }

  cut(): void {
    this.open = false;
    this.queue.length = 0;
  }
}

export type Sampler = (truck: Truck, seconds: number) => Partial<InputFrame>;

export interface Player {
  drive: OnlineDrive;
  slot: number;
  up: Link;
  down: Link;
  sample: Sampler;
  frameMs: number;
  nextFrame: number;
  /** While set, the page is frozen and draws nothing. */
  frozen: boolean;
}

/** A host and its players in virtual time, so that every run is identical. */
export class Net {
  readonly host: DriveHost;
  readonly players: Player[] = [];
  now = 0;
  private readonly random = mulberry32(7);
  private nextTick = TICK;
  private told = 0;
  private readonly map: GameMap;

  static async create(on: GameMap = map): Promise<Net> {
    await initPhysics();
    return new Net(on);
  }

  private constructor(on: GameMap) {
    this.map = on;
    this.host = new DriveHost(on);
  }

  /** Adds a player. `rtt` and `jitter` are in milliseconds for the round trip and each packet. */
  join(sample: Sampler, { rtt = 100, jitter = 20, frameMs = TICK } = {}): Player {
    const slot = this.host.join();
    if (slot === null) throw new Error('full');
    const up = new Link(rtt / 2, jitter / 2, this.random);
    const down = new Link(rtt / 2, jitter / 2, this.random);
    let id = 0;
    const act = (body: ActionBody): void => up.send(this.now, { action: { ...body, id: ++id } });
    const player: Player = {
      slot, up, down, sample, frameMs, frozen: false, nextFrame: this.now + this.random() * frameMs,
      drive: new OnlineDrive(this.map, slot, (bytes) => up.send(this.now, bytes), act),
    };
    this.players.push(player);
    return player;
  }

  run(seconds: number, each?: () => void): void {
    const end = this.now + seconds * 1000;
    while (this.now < end) {
      const next = Math.min(this.nextTick, ...this.players.map((p) => p.nextFrame));
      this.now = next;
      if (next === this.nextTick) {
        this.nextTick += TICK;
        for (const p of this.players) p.up.receive(this.now, (m) => {
          if (m instanceof Uint8Array) this.host.receive(p.slot, m);
          else if ('action' in m) this.host.act(p.slot, m.action);
        });
        this.host.step();
        const { expedition, towing } = this.host;
        if (this.told !== expedition.revision) {
          this.told = expedition.revision;
          for (const p of this.players) p.down.send(this.now, { expedition: expedition.state });
        }
        for (const notice of towing.notices.splice(0)) for (const p of this.players) p.down.send(this.now, { notice });
        if (this.host.snapshotDue) {
          const bytes = this.host.snapshot();
          for (const p of this.players) p.down.send(this.now, bytes);
        }
        each?.();
        continue;
      }
      for (const p of this.players) {
        if (p.nextFrame !== next) continue;
        p.nextFrame += p.frameMs;
        if (p.frozen) continue;
        p.down.receive(this.now, (m) => {
          if (m instanceof Uint8Array) p.drive.receive(m);
          else if ('expedition' in m) p.drive.expedition = m.expedition;
          else if ('notice' in m) p.drive.notices.push(m.notice);
        });
        p.drive.advance(p.frameMs / 1000, (truck) => ({ ...NEUTRAL_INPUT, recover: false, ...p.sample(truck, this.now / 1000) }));
      }
    }
  }

  truck(slot: number): Truck {
    return this.host.world.trucks.get(String(slot))!;
  }

  dispose(): void {
    for (const p of this.players) p.drive.dispose();
    this.host.dispose();
  }
}

export const quantile = (values: readonly number[], q: number): number => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(s.length * q) - 1)] ?? 0;
};
