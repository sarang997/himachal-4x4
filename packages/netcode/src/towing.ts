import { TUNING, Winch, type Bumper, type SimWorld, type Truck } from '@switchback/sim';

/** Ticks before an unanswered request lapses. */
export const TOW_REQUEST_TICKS = 12 * 60;
/** Ticks that a driver who was turned down must wait before asking the same person again. */
const DECLINE_COOLDOWN = 4 * 60;
/** How often the cable is checked for obstructions, and how many checks in a row must fail. */
const CHECK_EVERY = 6;
const CHECKS_TO_RELEASE = 3;
/** A pending request survives a little drifting apart. */
const REQUEST_SLACK = 2;

/** A request for a tow, or the attached cable. `towed` is whoever asked and `puller` whoever agreed. */
export interface TowState {
  readonly attached: boolean;
  readonly towed: number;
  readonly puller: number;
  /** Bumpers of the puller and the towed truck. */
  readonly ends: readonly [Bumper, Bumper];
  /** Metres of cable off the drum. */
  readonly length: number;
  readonly tension: number;
}

export type TowCode =
  | 'attached' | 'released' | 'declined' | 'cancelled' | 'unanswered' | 'far' | 'blocked' | 'busy' | 'cooldown'
  | 'obstructed' | 'stretched' | 'moved' | 'lost';

/** Something that happened to a tow. `by` caused it, where that is a person. */
export interface TowNotice {
  readonly code: TowCode;
  readonly towed: number;
  readonly puller: number;
  readonly by?: number;
}

/** Owns the only winch in a drive: who asked, who agreed, and every reason to let go. */
export class TowDesk {
  /** Notices since the owner last took them. */
  notices: TowNotice[] = [];
  private readonly world: SimWorld;
  private request: { towed: number; puller: number; expires: number } | null = null;
  private pair: { towed: number; puller: number; winch: Winch } | null = null;
  private readonly refusals = new Map<string, number>();
  private readonly absent = new Set<number>();
  private failed = 0;
  private tick = 0;

  constructor(world: SimWorld) {
    this.world = world;
  }

  get state(): TowState | null {
    const { pair, request } = this;
    if (pair) {
      const { ends, length, tension } = pair.winch;
      return { attached: true, towed: pair.towed, puller: pair.puller, ends, length, tension };
    }
    return request && { attached: false, towed: request.towed, puller: request.puller, ends: [0, 0], length: 0, tension: 0 };
  }

  ask(towed: number, puller: number): void {
    const a = this.truck(puller);
    const b = this.truck(towed);
    if (!a || !b || a === b) return;
    // Two drivers who ask each other have agreed.
    if (this.request?.towed === puller && this.request.puller === towed) return this.accept(towed, puller);
    if (this.pair || this.request) return this.say('busy', towed, puller);
    if (this.absent.has(puller)) return this.say('lost', towed, puller, puller);
    if ((this.refusals.get(`${towed}>${puller}`) ?? 0) > this.tick) return this.say('cooldown', towed, puller);
    const hitch = this.world.hitch(a, b);
    if (typeof hitch === 'string') return this.say(hitch, towed, puller);
    this.request = { towed, puller, expires: this.tick + TOW_REQUEST_TICKS };
  }

  /** Attaches the cable, if this really is the request that `by` was shown. */
  accept(by: number, from: number): void {
    const { request } = this;
    if (!request || request.puller !== by || request.towed !== from) return;
    this.request = null;
    const puller = this.truck(by)!;
    const towed = this.truck(from)!;
    // The trucks may have moved since the question was asked.
    const hitch = this.world.hitch(puller, towed);
    if (typeof hitch === 'string') return this.say(hitch, from, by);
    const winch = new Winch(puller, towed, hitch.ends, Math.fround(hitch.distance));
    this.world.winch = winch;
    this.pair = { towed: from, puller: by, winch };
    this.failed = 0;
    this.say('attached', from, by);
  }

  /** Declines, cancels or lets go, whichever applies to this driver. */
  release(by: number): void {
    const { pair, request } = this;
    if (pair && (pair.towed === by || pair.puller === by)) return this.letGo('released', by);
    if (!request) return;
    const { towed, puller } = request;
    if (by !== towed && by !== puller) return;
    this.request = null;
    if (by === towed) return this.say('cancelled', towed, puller, by);
    this.refusals.set(`${towed}>${puller}`, this.tick + DECLINE_COOLDOWN);
    this.say('declined', towed, puller, by);
  }

  /** A driver's connection broke or came back. The winch never holds on to somebody who is not there. */
  setConnected(slot: number, connected: boolean): void {
    if (connected) {
      this.absent.delete(slot);
      return;
    }
    this.absent.add(slot);
    this.drop(slot);
  }

  /** Call before a truck is taken out of the world. */
  leave(slot: number): void {
    this.drop(slot);
    this.absent.delete(slot);
    for (const key of this.refusals.keys()) if (key.split('>').includes(String(slot))) this.refusals.delete(key);
  }

  /** Call after the world has stepped to `tick`. */
  step(tick: number): void {
    this.tick = tick;
    const { pair, request } = this;
    if (request) {
      const a = this.truck(request.puller)!;
      const b = this.truck(request.towed)!;
      const far = tick % CHECK_EVERY === 0 && Math.hypot(...difference(a, b)) > TUNING.winch.reach + 2 * TUNING.winch.anchorReach + REQUEST_SLACK;
      if (tick < request.expires && !far) return;
      this.request = null;
      this.say(far ? 'far' : 'unanswered', request.towed, request.puller);
    }
    if (!pair) return;
    // The simulation drops the cable by itself when either truck is recovered or reset.
    if (this.world.winch !== pair.winch) return this.letGo('moved');
    if (pair.winch.distance > TUNING.winch.breakLength) return this.letGo('stretched');
    if (tick % CHECK_EVERY !== 0) return;
    const hitch = pair.winch.line;
    this.failed = this.world.obstructed(hitch.from, hitch.to, pair.winch.puller, pair.winch.towed) ? this.failed + 1 : 0;
    if (this.failed >= CHECKS_TO_RELEASE) this.letGo('obstructed');
  }

  private drop(slot: number): void {
    const { pair, request } = this;
    if (pair && (pair.towed === slot || pair.puller === slot)) this.letGo('lost', slot);
    if (request && (request.towed === slot || request.puller === slot)) {
      this.request = null;
      this.say('lost', request.towed, request.puller, slot);
    }
  }

  private letGo(code: TowCode, by?: number): void {
    const { towed, puller } = this.pair!;
    this.pair = null;
    this.world.winch = null;
    this.say(code, towed, puller, by);
  }

  private say(code: TowCode, towed: number, puller: number, by?: number): void {
    this.notices.push({ code, towed, puller, ...(by === undefined ? {} : { by }) });
  }

  private truck(slot: number): Truck | undefined {
    return this.world.trucks.get(String(slot));
  }
}

function difference(a: Truck, b: Truck): [number, number, number] {
  const p = a.body.translation();
  const q = b.body.translation();
  return [q.x - p.x, q.y - p.y, q.z - p.z];
}
