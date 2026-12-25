import { PATCH, type Reach, type Stand } from './stand-maker.ts';
import type { TileSource } from './tile-source.ts';

interface Listener { add(stand: Stand): void; remove(stand: Stand): void }
interface Slot { readonly key: string; readonly px: number; readonly pz: number; readonly away: number }

/** Seconds ahead that patches are asked for. */
const AHEAD = 2.5;
/** Metres that the player moves before the list is made anew. */
const STEP = 24;
/** Jobs handed out at once. */
const MOST = { near: 3, far: 3 } as const;

/** Bytes of meshes that go to the graphics card in one frame. A patch that is larger than this comes by itself. */
const LOAD = 160_000;
/** Patches taken away in one frame. */
const LEAVE = 2;

/** Keeps the patches of plants and buildings around the player, and asks workers for the ones that are missing. */
export class Stands {
  private readonly source: TileSource;
  private readonly need: Readonly<Record<Reach, number>>;
  private readonly listeners: readonly Listener[];
  private readonly held = { near: new Map<string, Stand>(), far: new Map<string, Stand>() };
  private readonly asked = { near: new Set<string>(), far: new Set<string>() };
  private wanted: Record<Reach, Slot[]> = { near: [], far: [] };
  private last = { x: NaN, z: NaN };
  /** Patches that have been made and wait to be drawn, and those that are out of reach and wait to be let go. */
  private readonly arrived: Stand[] = [];
  private readonly leaving: Stand[] = [];

  constructor(source: TileSource, need: Readonly<Record<Reach, number>>, listeners: readonly Listener[]) {
    this.source = source;
    this.need = need;
    this.listeners = listeners;
  }

  /** Waits until everything around a place in the world is there. */
  async prepare(x: number, z: number): Promise<void> {
    this.choose(x, z);
    await Promise.all((['near', 'far'] as const).flatMap((reach) => this.wanted[reach].filter((s) => !this.held[reach].has(s.key)).map((s) => this.ask(reach, s))));
    this.settle(Infinity);
  }

  update(x: number, z: number, vx: number, vz: number): void {
    const [ax, az] = [x + vx * AHEAD, z + vz * AHEAD];
    if (!(Math.hypot(ax - this.last.x, az - this.last.z) < STEP)) this.choose(ax, az);
    for (const reach of ['near', 'far'] as const) {
      for (const slot of this.wanted[reach]) {
        if (this.asked[reach].size >= MOST[reach]) break;
        if (!this.held[reach].has(slot.key) && !this.asked[reach].has(slot.key)) void this.ask(reach, slot);
      }
    }
    this.settle(LOAD);
  }

  /** Draws what has arrived, a little in each frame, because every new mesh costs time to hand over. */
  private settle(most: number): void {
    for (let n = 0; n < LEAVE || most === Infinity; n++) {
      const stand = this.leaving.pop();
      if (!stand) break;
      for (const l of this.listeners) l.remove(stand);
    }
    for (let sent = 0; this.arrived.length > 0 && sent < most;) {
      const stand = this.arrived.shift()!;
      // It may have been left behind again while it waited.
      if (this.held[stand.reach].get(`${stand.px},${stand.pz}`) !== stand) continue;
      for (const l of this.listeners) l.add(stand);
      sent += Math.max(20_000, stand.bytes);
    }
  }

  get missing(): number {
    return (['near', 'far'] as const).reduce((n, reach) => n + this.wanted[reach].filter((s) => !this.held[reach].has(s.key)).length, this.arrived.length);
  }

  private choose(x: number, z: number): void {
    this.last = { x, z };
    for (const reach of ['near', 'far'] as const) {
      const { size } = PATCH[reach];
      const most = this.need[reach];
      const slots: Slot[] = [];
      for (let pz = Math.floor((z - most) / size); pz <= Math.floor((z + most) / size); pz++) {
        for (let px = Math.floor((x - most) / size); px <= Math.floor((x + most) / size); px++) {
          const away = apart(x, z, px, pz, size);
          if (away <= most) slots.push({ key: `${px},${pz}`, px, pz, away });
        }
      }
      this.wanted[reach] = slots.sort((a, b) => a.away - b.away);
      for (const [key, stand] of this.held[reach]) {
        if (apart(x, z, stand.px, stand.pz, size) < most + size) continue;
        this.held[reach].delete(key);
        this.leaving.push(stand);
      }
    }
  }

  private async ask(reach: Reach, { key, px, pz }: Slot): Promise<void> {
    this.asked[reach].add(key);
    const stand = await this.source.stand(reach, px, pz);
    this.asked[reach].delete(key);
    // The player may have been moved far away in the meantime.
    if (apart(this.last.x, this.last.z, px, pz, PATCH[reach].size) > this.need[reach] + PATCH[reach].size) return;
    this.held[reach].set(key, stand);
    this.arrived.push(stand);
  }
}

/** Metres from a place to the nearest point of a patch. */
function apart(x: number, z: number, px: number, pz: number, size: number): number {
  const dx = Math.max(px * size - x, 0, x - (px + 1) * size);
  const dz = Math.max(pz * size - z, 0, z - (pz + 1) * size);
  return Math.hypot(dx, dz);
}
