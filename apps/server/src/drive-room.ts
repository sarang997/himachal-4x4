import { CloseCode, Room, ServerError, type Client } from '@colyseus/core';
import {
  cleanCallsign, createFingerprint, isCompatible, isInviteKey, MAX_DRIVERS, MESSAGE, parseAction, RECONNECT_SECONDS, RefusalCode, TICK_RATE, type RosterEntry, type Welcome,
} from '@switchback/protocol';
import { DriveHost, type TowNotice } from '@switchback/netcode';
import { tuningHash } from '@switchback/sim';
import { terrainChecksum, type GameMap } from '@switchback/world';
import { TickLoop, type TickStats } from './tick-loop.ts';

/** Stop queueing snapshots for a connection with this much unsent data. A newer one is on its way. */
const MAX_BUFFERED_BYTES = 48 * 1024;

interface Driver {
  readonly slot: number;
  readonly callsign: string;
}

type DriverClient = Client<{ userData: Driver }> & { ref: { bufferedAmount?: number } };

const live = new Set<DriveRoom>();

/** One private drive: an authoritative world that outlives whoever created it. */
export class DriveRoom extends Room {
  static map: GameMap;
  /** Seconds that a dropped driver's seat is held. */
  static reconnectSeconds = RECONNECT_SECONDS;
  static maxRooms = Number(process.env.MAX_ROOMS ?? 50);
  override maxClients = MAX_DRIVERS;
  override patchRate = null;
  // Twice the steady rate, which leaves room for a burst after a stall.
  override maxMessagesPerSecond = 90;
  private host!: DriveHost;
  private loop!: TickLoop;
  private key = '';
  private readonly drivers = new Map<number, Driver & { connected: boolean }>();
  private malformed = 0;
  private told = 0;
  skippedSnapshots = 0;

  override async onCreate(options: unknown): Promise<void> {
    const { key } = (options ?? {}) as { key?: unknown };
    if (!isInviteKey(key)) throw new ServerError(RefusalCode.BadInvite, 'The drive needs an invite key.');
    if (live.size >= DriveRoom.maxRooms) throw new ServerError(RefusalCode.Busy, 'The server is running as many drives as it can.');
    this.key = key;
    this.host = new DriveHost(DriveRoom.map);
    this.loop = new TickLoop(TICK_RATE, () => this.tick());
    this.onMessageBytes(MESSAGE.input, (client: DriverClient, bytes: unknown) => {
      if (client.userData && !this.host.receive(client.userData.slot, toBytes(bytes))) this.reject(client);
    });
    this.onMessage(MESSAGE.action, (client: DriverClient, value: unknown) => {
      const action = parseAction(value);
      if (!action) this.reject(client);
      else if (client.userData) this.host.act(client.userData.slot, action);
    });
    live.add(this);
    this.loop.start();
    await this.setPrivate(true);
  }

  override onAuth(_client: Client, options: unknown): boolean {
    const o = (options ?? {}) as Record<string, unknown>;
    if (o.key !== this.key) throw new ServerError(RefusalCode.BadInvite, 'This invite is not valid.');
    if (!isCompatible(createFingerprint(DriveRoom.map, tuningHash(), terrainChecksum(DriveRoom.map)), o)) {
      throw new ServerError(RefusalCode.Incompatible, 'This page is a different version from the drive.');
    }
    return true;
  }

  override onJoin(client: DriverClient, options: unknown): void {
    const given = cleanCallsign((options as { callsign?: unknown }).callsign);
    const slot = this.host.join(given);
    if (slot === null) throw new ServerError(RefusalCode.Full, 'This drive already has four drivers.');
    const callsign = given || `Driver ${slot + 1}`;
    client.userData = { slot, callsign };
    this.drivers.set(slot, { slot, callsign, connected: true });
    this.welcome(client);
  }

  /** The connection broke. The seat waits while the truck brings itself to a stop. */
  override async onDrop(client: DriverClient, code?: number): Promise<void> {
    // Someone put out for misbehaving gives up the seat straight away.
    if (!client.userData || code === CloseCode.WITH_ERROR) return;
    this.setConnected(client.userData.slot, false);
    // Rejects when the window closes, after which onLeave frees the seat.
    this.allowReconnection(client, DriveRoom.reconnectSeconds).catch(() => undefined);
  }

  override onReconnect(client: DriverClient): void {
    if (!client.userData) return;
    this.setConnected(client.userData.slot, true);
    this.welcome(client);
  }

  override onLeave(client: DriverClient): void {
    if (!client.userData) return;
    this.host.leave(client.userData.slot);
    this.drivers.delete(client.userData.slot);
    this.sendRoster();
  }

  override onDispose(): void {
    live.delete(this);
    this.loop?.stop();
    this.host?.dispose();
  }

  get stats(): TickStats {
    return this.loop.stats();
  }

  get driverCount(): number {
    return this.drivers.size;
  }

  private tick(): void {
    this.host.step();
    const { expedition, towing } = this.host;
    if (this.told !== expedition.revision) {
      this.told = expedition.revision;
      this.broadcast(MESSAGE.expedition, expedition.state);
    }
    for (const notice of towing.notices.splice(0)) this.tellPair(notice);
    if (!this.host.snapshotDue || this.clients.length === 0) return;
    const bytes = this.host.snapshot();
    for (const client of this.clients as unknown as DriverClient[]) {
      if ((client.ref.bufferedAmount ?? 0) > MAX_BUFFERED_BYTES) this.skippedSnapshots++;
      else client.sendBytes(MESSAGE.snapshot, bytes);
    }
  }

  private setConnected(slot: number, connected: boolean): void {
    this.host.setConnected(slot, connected);
    const driver = this.drivers.get(slot);
    if (driver) driver.connected = connected;
    this.sendRoster();
  }

  /** Someone who keeps sending nonsense is put out. */
  private reject(client: DriverClient): void {
    if (++this.malformed > 20) client.leave(CloseCode.WITH_ERROR);
  }

  private tellPair(notice: TowNotice): void {
    for (const client of this.clients as unknown as DriverClient[]) {
      if (client.userData && [notice.towed, notice.puller].includes(client.userData.slot)) client.send(MESSAGE.tow, notice);
    }
  }

  private welcome(client: DriverClient): void {
    const { slot } = client.userData!;
    const message: Welcome = { slot, tick: this.host.tick, lastAction: this.host.lastAction(slot) };
    client.send(MESSAGE.welcome, message);
    client.send(MESSAGE.expedition, this.host.expedition.state);
    this.sendRoster();
  }

  private sendRoster(): void {
    const roster: RosterEntry[] = [...this.drivers.values()].sort((a, b) => a.slot - b.slot);
    this.broadcast(MESSAGE.roster, roster);
  }
}

const toBytes = (value: unknown): unknown => (ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : value);

/** Combined load of every running drive. The worst room speaks for the server. */
export function roomLoad(): { rooms: number; drivers: number; skippedSnapshots: number; stats: TickStats } {
  const total: TickStats = { tick: 0, backlogTicks: 0, droppedTicks: 0, stepMs: { p50: 0, p95: 0, p99: 0 } };
  let drivers = 0;
  let skippedSnapshots = 0;
  for (const room of live) {
    const s = room.stats;
    drivers += room.driverCount;
    skippedSnapshots += room.skippedSnapshots;
    total.tick = Math.max(total.tick, s.tick);
    total.backlogTicks = Math.max(total.backlogTicks, s.backlogTicks);
    total.droppedTicks += s.droppedTicks;
    for (const k of ['p50', 'p95', 'p99'] as const) total.stepMs[k] = Math.max(total.stepMs[k], s.stepMs[k]);
  }
  return { rooms: live.size, drivers, skippedSnapshots, stats: total };
}
