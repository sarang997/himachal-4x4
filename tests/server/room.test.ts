import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Client, type Room } from '@colyseus/sdk';
import { decodeSnapshot, encodeInputs, type ExpeditionState, type TowNotice } from '@switchback/netcode';
import { createFingerprint, MESSAGE, parseHealthReport, RefusalCode, ROOM_NAME, type HealthReport, type RosterEntry, type Welcome } from '@switchback/protocol';
import { NEUTRAL_INPUT, stateSpeed, tuningHash } from '@switchback/sim';
import { DEFAULT_MAP, getMap, terrainChecksum } from '@switchback/world';
import { DriveRoom } from '../../apps/server/src/drive-room.ts';
import { startServer, type RunningServer } from '../../apps/server/src/server.ts';

const KEY = 'a-test-invite-key-000001';
const options = (extra: object = {}) => ({ ...createFingerprint(getMap(DEFAULT_MAP)!, tuningHash(), terrainChecksum(getMap(DEFAULT_MAP)!)), key: KEY, callsign: 'Asha', ...extra });

let server: RunningServer;
let open: Room[] = [];
const client = () => new Client(`http://127.0.0.1:${server.port}`);

/** Joins and keeps the latest roster and snapshot. */
async function enter(connect: Promise<Room>) {
  const room = await connect;
  open.push(room);
  room.reconnection.enabled = false;
  const seen = {
    room, roster: [] as RosterEntry[], snapshot: null as ReturnType<typeof decodeSnapshot>,
    welcome: null as Welcome | null, expedition: null as ExpeditionState | null, notices: [] as TowNotice[],
  };
  room.onMessage(MESSAGE.welcome, (w: Welcome) => { seen.welcome = w; });
  room.onMessage(MESSAGE.expedition, (e: ExpeditionState) => { seen.expedition = e; });
  room.onMessage(MESSAGE.tow, (n: TowNotice) => { seen.notices.push(n); });
  room.onMessage(MESSAGE.roster, (r: RosterEntry[]) => { seen.roster = r; });
  room.onMessage(MESSAGE.snapshot, (b: Uint8Array) => { seen.snapshot = decodeSnapshot(b); });
  await expect.poll(() => seen.snapshot).not.toBeNull();
  return seen;
}

const health = async (): Promise<HealthReport> => parseHealthReport(await (await fetch(`http://127.0.0.1:${server.port}/health`)).json())!;
/** Closes the socket without the code that means a deliberate goodbye. */
const cut = (room: Room): void => (room.connection.transport as unknown as { ws: WebSocket }).ws.close();

beforeAll(async () => {
  server = await startServer({ port: 0, host: '127.0.0.1' });
});
afterEach(async () => {
  await Promise.all(open.map((r) => (r.connection.isOpen ? r.leave() : null)));
  open = [];
  DriveRoom.reconnectSeconds = 15;
  DriveRoom.maxRooms = 50;
  await expect.poll(async () => (await health()).rooms, { timeout: 5000 }).toBe(0);
});
afterAll(() => server.stop());

describe('drive room', () => {
  it('seats four with distinct slots and refuses a fifth', async () => {
    const first = await enter(client().create(ROOM_NAME, options()));
    for (const callsign of ['Two', 'Three', 'Four']) await enter(client().joinById(first.room.roomId, options({ callsign })));
    await expect.poll(() => first.roster.map((r) => r.slot)).toEqual([0, 1, 2, 3]);
    await expect(client().joinById(first.room.roomId, options())).rejects.toThrow(/locked/);
    expect((await health()).drivers).toBe(4);
  });

  it('refuses a wrong key, another version, and creation without a key', async () => {
    const { room } = await enter(client().create(ROOM_NAME, options()));
    await expect(client().joinById(room.roomId, options({ key: 'some-other-key-00000001' }))).rejects.toMatchObject({ code: RefusalCode.BadInvite });
    await expect(client().joinById(room.roomId, options({ mapVersion: -1 }))).rejects.toMatchObject({ code: RefusalCode.Incompatible });
    await expect(client().create(ROOM_NAME, options({ key: undefined }))).rejects.toMatchObject({ code: RefusalCode.BadInvite });
  });

  it('never lists a private drive for others to find', async () => {
    const { room } = await enter(client().create(ROOM_NAME, options()));
    await expect(client().join(ROOM_NAME, options())).rejects.toThrow();
    expect(room.connection.isOpen).toBe(true);
  });

  it('outlives its creator', async () => {
    const creator = await enter(client().create(ROOM_NAME, options()));
    const guest = await enter(client().joinById(creator.room.roomId, options({ callsign: 'Tenzin' })));
    await creator.room.leave();
    await expect.poll(() => guest.roster.map((r) => r.callsign)).toEqual(['Tenzin']);
    const { tick } = guest.snapshot!;
    await expect.poll(() => guest.snapshot!.tick).toBeGreaterThan(tick + 10);
    expect(guest.snapshot!.trucks.map((t) => t.slot)).toEqual([1]);
  });

  it('holds a dropped seat, stops the truck, then lets the seat and the room go', async () => {
    DriveRoom.reconnectSeconds = 3;
    const stays = await enter(client().create(ROOM_NAME, options()));
    const drops = await enter(client().joinById(stays.room.roomId, options({ callsign: 'Tenzin' })));
    const from = drops.snapshot!.tick + 3;
    const throttle = Array.from({ length: 40 }, () => ({ ...NEUTRAL_INPUT, throttle: 1, recover: false }));
    drops.room.sendBytes(MESSAGE.input, encodeInputs(from, throttle));
    drops.room.sendBytes(MESSAGE.input, encodeInputs(from + 40, throttle));
    const speed = (): number => stateSpeed(stays.snapshot!.trucks.find((t) => t.slot === 1)!.state);
    await expect.poll(speed, { timeout: 3000 }).toBeGreaterThan(2);
    cut(drops.room);
    await expect.poll(() => stays.roster.find((r) => r.slot === 1)?.connected).toBe(false);
    await expect.poll(() => Math.abs(speed()), { timeout: 2500 }).toBeLessThan(0.1);
    await expect.poll(() => stays.roster.length, { timeout: 4000 }).toBe(1);

    // The last driver drops as well. The room waits out the window and then closes.
    DriveRoom.reconnectSeconds = 1;
    cut(stays.room);
    await new Promise((r) => setTimeout(r, 400));
    expect((await health()).rooms).toBe(1);
    await expect.poll(async () => (await health()).rooms, { timeout: 4000 }).toBe(0);
  });

  it('puts out a client that keeps sending rubbish', async () => {
    const { room } = await enter(client().create(ROOM_NAME, options()));
    let closed = false;
    room.onLeave(() => { closed = true; });
    for (let i = 0; i < 30; i++) room.sendBytes(MESSAGE.input, new Uint8Array([1, 2, 3]));
    await expect.poll(() => closed, { timeout: 3000 }).toBe(true);
  });

  it('stops opening rooms at its limit', async () => {
    DriveRoom.maxRooms = 1;
    await enter(client().create(ROOM_NAME, options()));
    await expect(client().create(ROOM_NAME, options())).rejects.toMatchObject({ code: RefusalCode.Busy });
  });
});

describe('expedition and winch', () => {
  it('departs once everybody is ready, and tells a late joiner about the run', async () => {
    const a = await enter(client().create(ROOM_NAME, options()));
    const b = await enter(client().joinById(a.room.roomId, options({ callsign: 'Tenzin' })));
    a.room.send(MESSAGE.action, { id: 1, kind: 'ready', ready: true });
    await expect.poll(() => b.expedition?.ready).toEqual([0]);
    expect(b.expedition!.phase).toBe('lobby');
    b.room.send(MESSAGE.action, { id: 1, kind: 'ready', ready: true });
    await expect.poll(() => a.expedition?.phase).toBe('countdown');
    expect(a.expedition!.roster.map((d) => d.callsign)).toEqual(['Asha', 'Tenzin']);
    const late = await enter(client().joinById(a.room.roomId, options({ callsign: 'Late' })));
    await expect.poll(() => late.expedition?.roster.length).toBe(2);
    await expect.poll(() => a.expedition?.phase, { timeout: 5000 }).toBe('running');
    // Both leave, which cancels the run for whoever remains.
    await a.room.leave();
    await expect.poll(() => late.expedition?.roster.map((d) => d.slot)).toEqual([1]);
    await b.room.leave();
    await expect.poll(() => late.expedition?.phase).toBe('lobby');
    expect(late.expedition!.result).toBeNull();
  });

  it('attaches a winch by agreement, tells only the two drivers, and drops it with a connection', async () => {
    DriveRoom.reconnectSeconds = 1;
    const a = await enter(client().create(ROOM_NAME, options()));
    const b = await enter(client().joinById(a.room.roomId, options({ callsign: 'Tenzin' })));
    const c = await enter(client().joinById(a.room.roomId, options({ callsign: 'Watching' })));
    a.room.send(MESSAGE.action, { id: 1, kind: 'tow', puller: 1 });
    await expect.poll(() => c.snapshot!.tow).toMatchObject({ attached: false, towed: 0, puller: 1 });
    // The bystander cannot agree for somebody else.
    c.room.send(MESSAGE.action, { id: 1, kind: 'accept', towed: 0 });
    b.room.send(MESSAGE.action, { id: 1, kind: 'accept', towed: 0 });
    await expect.poll(() => c.snapshot!.tow?.attached).toBe(true);
    expect(c.snapshot!.tow!.puller).toBe(1);
    await expect.poll(() => a.notices.map((n) => n.code)).toEqual(['attached']);
    cut(b.room);
    await expect.poll(() => a.snapshot!.tow).toBeNull();
    await expect.poll(() => a.notices.at(-1)).toMatchObject({ code: 'lost', by: 1 });
    expect(c.notices).toEqual([]);
  });

  it('puts out a client that keeps sending nonsense actions', async () => {
    const a = await enter(client().create(ROOM_NAME, options()));
    let left = false;
    a.room.onLeave(() => { left = true; });
    for (const bad of [null, 7, 'tow', {}, { id: 0, kind: 'release' }, { id: 1.5, kind: 'release' }, { id: 1, kind: 'tow', puller: '1' }, { id: 1, kind: 'fly' }]) a.room.send(MESSAGE.action, bad);
    await new Promise((r) => setTimeout(r, 200));
    expect(left).toBe(false);
    for (let i = 0; i < 20; i++) a.room.send(MESSAGE.action, { id: i });
    await expect.poll(() => left).toBe(true);
  });
});
