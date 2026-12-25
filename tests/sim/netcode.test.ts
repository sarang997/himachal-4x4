import { describe, expect, it } from 'vitest';
import { decodeInputs, decodeSnapshot, encodeInputs, encodeSnapshot, quantize, type InputFrame } from '@switchback/netcode';
import { cleanCallsign, createFingerprint, formatInvite, isCompatible, parseInvite } from '@switchback/protocol';
import { Bumper, F, FIGURE_EIGHT, Mode, NEUTRAL_INPUT, RouteDriver, TRUCK_STATE_SIZE, tuningHash, VEHICLE_STATE_SIZE } from '@switchback/sim';
import { terrainChecksum } from '@switchback/world';
import { map, report } from './helpers.ts';
import { Net, quantile, type Player } from './net-harness.ts';

const frame = (f: Partial<InputFrame> = {}): InputFrame => ({ ...NEUTRAL_INPUT, recover: false, ...f });
const at = (p: { body: { translation(): { x: number; y: number; z: number } } }) => p.body.translation();
const apart = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('messages', () => {
  it('round-trips inputs through their quantised form', () => {
    const frames = [frame({ throttle: 1, steer: -1 }), frame({ brake: 0.5, handbrake: true, lowRange: true, recover: true, horn: true })];
    const decoded = decodeInputs(encodeInputs(4_000_000_000, frames))!;
    expect(decoded.firstTick).toBe(4_000_000_000);
    expect(decoded.frames).toEqual(frames.map(quantize));
    expect(decoded.frames.map((f) => f.horn)).toEqual([false, true]);
    expect(quantize(quantize(frames[1]!))).toEqual(quantize(frames[1]!));
  });

  it('refuses malformed inputs', () => {
    const good = encodeInputs(5, [frame()]);
    for (const bad of [null, 'text', new Uint8Array(0), good.slice(0, 7), new Uint8Array([...good, 0]), new Uint8Array([0, 0, 0, 0, 0]), new Uint8Array([0, 0, 0, 0, 255])]) {
      expect(decodeInputs(bad)).toBeNull();
    }
  });

  it('round-trips snapshots exactly and refuses truncated ones', () => {
    const state = Float32Array.from({ length: TRUCK_STATE_SIZE }, (_, i) => Math.sin(i) * 100);
    const barrel = Float32Array.from({ length: 13 }, (_, i) => i / 3);
    // One vehicle in its lane, whose pose is not sent, and one knocked loose.
    const traffic = Float32Array.from({ length: VEHICLE_STATE_SIZE * 2 }, (_, i) => (i < F.pose || i >= VEHICLE_STATE_SIZE ? i / 7 : 0));
    traffic[0] = Mode.Lane;
    traffic[VEHICLE_STATE_SIZE] = Mode.Loose;
    const s = { tick: 99, trucks: [{ slot: 3, connected: true, margin: -7, lastInput: 98, input: quantize(frame({ throttle: 1 })), state }], barrels: [{ index: 5, state: barrel }], traffic };
    const tow = { attached: true, towed: 3, puller: 1, ends: [Bumper.Rear, Bumper.Front] as const, length: 7.25, tension: 12_500 };
    for (const full of [{ ...s, tow: null }, { ...s, tow }, { ...s, tow: { ...tow, attached: false, ends: [Bumper.Front, Bumper.Rear] as const } }]) {
      const bytes = encodeSnapshot(full);
      expect(decodeSnapshot(bytes)).toEqual(full);
      expect(decodeSnapshot(bytes.slice(0, -1))).toBeNull();
      expect(decodeSnapshot(new Uint8Array([...bytes, 0]))).toBeNull();
    }
  });
});

describe('invites and callsigns', () => {
  it('parses only links it could have made', () => {
    const key = 'abcdefghijklmnop_-12';
    expect(parseInvite(formatInvite('Room_1-x', key))).toEqual({ roomId: 'Room_1-x', key });
    for (const bad of ['', '#join=', '#join=room', '#join=room.short', `#join=../x.${key}`, `#join=room.${key}?`]) expect(parseInvite(bad)).toBeNull();
  });

  it('cleans callsigns without rejecting other scripts', () => {
    expect(cleanCallsign('  Asha \n  K. ')).toBe('Asha K.');
    expect(cleanCallsign('सारथी')).toBe('सारथी');
    expect(cleanCallsign('a\u202Eb\u0000')).toBe('ab');
    expect(cleanCallsign('x'.repeat(500))).toHaveLength(16);
    expect(cleanCallsign({ toString: () => 'x' })).toBe('');
  });

  it('matches only identical versions, maps and tuning', () => {
    const mine = createFingerprint(map, tuningHash(), terrainChecksum(map));
    expect(isCompatible(mine, { ...mine, extra: 1 })).toBe(true);
    for (const change of [{ protocol: 0 }, { mapVersion: -1 }, { seed: 1 }, { tuning: 'x' }, { terrain: 'x' }]) expect(isCompatible(mine, { ...mine, ...change })).toBe(false);
    expect(isCompatible(mine, null)).toBe(false);
  });
});

describe('prediction at 100 ms round trip with 20 ms of jitter', () => {
  it('stays within half a metre of the server on a straight trail', async () => {
    const net = await Net.create();
    const p = net.join((_, t) => ({ throttle: t > 2 ? 1 : 0 }));
    net.run(8);
    const { corrections, eventCorrections, resyncs, margin } = p.drive.stats;
    report('straight trail p95 correction', quantile(corrections, 0.95), 'm');
    report('straight trail worst correction', Math.max(...corrections), 'm');
    expect(corrections.length).toBeGreaterThan(120);
    expect(eventCorrections).toHaveLength(0);
    expect(quantile(corrections, 0.95)).toBeLessThan(0.5);
    expect(resyncs).toBe(0);
    expect(margin).toBeGreaterThanOrEqual(0);
    expect(net.host.missedInputs(p.slot)).toBeLessThan(10);
    // The local truck runs ahead of the server, and both really moved.
    expect(net.truck(p.slot).forwardSpeed).toBeGreaterThan(12);
    net.dispose();
  });

  it('holds up through a figure eight on an uneven frame rate', async () => {
    const net = await Net.create();
    const driver = new RouteDriver(FIGURE_EIGHT, true);
    const p = net.join((truck) => driver.drive(truck), { frameMs: 1000 / 47 });
    net.run(25);
    report('figure eight p95 correction', quantile(p.drive.stats.corrections, 0.95), 'm');
    expect(quantile(p.drive.stats.corrections, 0.95)).toBeLessThan(0.5);
    net.dispose();
  });

  it('draws the local truck without visible jumps', async () => {
    const net = await Net.create();
    const p = net.join((_, t) => ({ throttle: t > 2 ? 1 : 0, steer: t > 5 ? Math.sin(t * 2) : 0 }));
    net.run(3);
    let last = { ...p.drive.actors.get(p.slot)!.pose.position };
    let worst = 0;
    net.run(7, () => {
      const now = p.drive.actors.get(p.slot)!.pose.position;
      const speed = p.drive.truck!.forwardSpeed;
      worst = Math.max(worst, apart(now, last) - (Math.abs(speed) / 60) * 2.2);
      last = { ...now };
    });
    report('largest unexplained step of the drawn truck', Math.max(0, worst), 'm');
    expect(worst).toBeLessThan(0.12);
    net.dispose();
  });
});

describe('shared drives', () => {
  const settle = (net: Net, players: Player[], seconds = 2): void => {
    for (const p of players) p.sample = () => ({ handbrake: true });
    net.run(seconds);
  };

  it('seats four on separate pads and refuses a fifth', async () => {
    const net = await Net.create();
    const players = [0, 1, 2, 3].map(() => net.join(() => ({})));
    expect(net.host.join()).toBeNull();
    net.run(1.5);
    for (const a of players) {
      expect(a.drive.actors.size).toBe(4);
      for (const b of players) if (a !== b) expect(apart(at(net.truck(a.slot)), at(net.truck(b.slot)))).toBeGreaterThan(3);
    }
    net.dispose();
  });

  it('lets two trucks collide and agrees on where they ended up', async () => {
    const net = await Net.create();
    const a = net.join(() => ({}));
    const b = net.join(() => ({}));
    net.run(1);
    // Line the second truck up behind the first.
    const front = at(net.truck(a.slot));
    net.truck(b.slot).placeAt({ x: front.x + 0.3, z: front.z - 13, yaw: 0 });
    net.run(1);
    const start = { ...at(net.truck(a.slot)) };
    b.sample = (_, t) => ({ throttle: t < 5 ? 1 : 0 });
    net.run(3.5);
    settle(net, [a, b]);
    const pushed = apart(at(net.truck(a.slot)), start);
    report('distance a parked truck was shoved', pushed, 'm');
    expect(pushed).toBeGreaterThan(0.5);
    for (const viewer of [a, b]) {
      for (const seen of [a, b]) {
        const drawn = viewer.drive.actors.get(seen.slot)!.pose.position;
        expect(apart(drawn, at(net.truck(seen.slot))), `player ${viewer.slot} sees truck ${seen.slot}`).toBeLessThan(0.05);
      }
    }
    report('p95 correction around the collision', quantile(b.drive.stats.eventCorrections, 0.95), 'm');
    expect(quantile(b.drive.stats.eventCorrections, 0.95)).toBeLessThan(1);
    net.dispose();
  });

  it('shows distant trucks about 100 ms behind, moving smoothly', async () => {
    const net = await Net.create();
    const a = net.join((_, t) => ({ throttle: t > 1 ? 1 : 0 }));
    const b = net.join(() => ({ handbrake: true }));
    net.run(5);
    const lags: number[] = [];
    let last = { ...b.drive.actors.get(a.slot)!.pose.position };
    let worst = 0;
    net.run(2, () => {
      const seen = b.drive.actors.get(a.slot)!;
      const truth = at(net.truck(a.slot));
      const speed = net.truck(a.slot).forwardSpeed;
      expect(seen.truck).toBeNull();
      lags.push(apart(truth, seen.pose.position) / speed);
      worst = Math.max(worst, apart(seen.pose.position, last) / (speed / 60));
      last = { ...seen.pose.position };
    });
    report('remote truck delay behind the server', quantile(lags, 0.5) * 1000, 'ms');
    // 100 ms of interpolation plus the 50 ms one-way trip.
    expect(quantile(lags, 0.5)).toBeGreaterThan(0.08);
    expect(quantile(lags, 0.95)).toBeLessThan(0.24);
    expect(worst).toBeLessThan(2.5);
    net.dispose();
  });

  it('carries a horn to everyone, for as long as it is held', async () => {
    const net = await Net.create();
    const a = net.join((_, t) => ({ handbrake: true, horn: t > 1 && t < 2 }));
    const b = net.join(() => ({ handbrake: true }));
    const heard = { own: 0, other: 0, wrong: 0 };
    net.run(4, () => {
      if (a.drive.actors.get(a.slot)?.horn) heard.own += 1 / 60;
      if (b.drive.actors.get(a.slot)?.horn) heard.other += 1 / 60;
      if (a.drive.actors.get(b.slot)?.horn || b.drive.actors.get(b.slot)?.horn) heard.wrong++;
    });
    expect(heard.own).toBeCloseTo(1, 1);
    expect(Math.abs(heard.other - 1)).toBeLessThan(0.15);
    expect(heard.wrong).toBe(0);
    net.dispose();
  });

  it('gives both drivers the same barrels after one drives through them', async () => {
    const net = await Net.create();
    const a = net.join(() => ({}));
    const b = net.join(() => ({ handbrake: true }));
    net.run(0.5);
    const barrel = map.barrels[6]!.position;
    net.truck(a.slot).placeAt({ x: barrel.x, z: barrel.z - 14, yaw: 0 });
    net.run(0.7);
    const start = net.now / 1000;
    a.sample = (_, t) => ({ throttle: t < start + 2.6 ? 1 : 0, brake: 0 });
    net.run(3);
    settle(net, [a, b], 6);
    const truth = net.host.world.barrels.map((body) => ({ ...body.translation() }));
    expect(apart(truth[6]!, barrel)).toBeGreaterThan(1);
    for (const p of [a, b]) p.drive.barrels.forEach((seen, i) => expect(apart(seen.position, truth[i]!), `barrel ${i}`).toBeLessThan(0.1));
    net.dispose();
  });

  it('admits a late driver to the world as it is', async () => {
    const net = await Net.create();
    const a = net.join((_, t) => ({ throttle: t < 3 ? 1 : 0, handbrake: t >= 3 }));
    net.run(8);
    const late = net.join(() => ({ throttle: 0.5 }));
    net.run(2);
    expect(late.drive.actors.size).toBe(2);
    expect(apart(late.drive.actors.get(a.slot)!.pose.position, at(net.truck(a.slot)))).toBeLessThan(0.05);
    expect(net.truck(late.slot).forwardSpeed).toBeGreaterThan(2);
    net.dispose();
  });

  it('scores checkpoints on the server and shows every driver the same result', async () => {
    const net = await Net.create();
    const [gate] = map.checkpoints;
    const a = net.join((truck) => driver.drive(truck));
    const b = net.join(() => ({ handbrake: true }));
    const driver = new RouteDriver([{ x: gate!.x, z: gate!.z, speed: 9 }, { x: gate!.x, z: gate!.z + 12, speed: 9 }]);
    net.run(18);
    expect(net.truck(a.slot).progress.checkpoint).toBe(1);
    for (const p of [a, b]) expect(p.drive.actors.get(a.slot)!.state[31]).toBe(1);
    expect(net.truck(b.slot).progress.checkpoint).toBe(0);
    net.dispose();
  });
});

describe('trouble', () => {
  it('stops an abandoned truck and holds it on a slope', async () => {
    const net = await Net.create();
    const p = net.join(() => ({ throttle: 1 }));
    net.run(0.5);
    net.truck(p.slot).placeAt({ x: 0, z: -110, yaw: 0 });
    net.run(5);
    expect(net.truck(p.slot).forwardSpeed).toBeGreaterThan(12);
    p.up.cut();
    p.down.cut();
    p.frozen = true;
    net.host.setConnected(p.slot, false);
    net.run(6);
    expect(Math.abs(net.truck(p.slot).forwardSpeed)).toBeLessThan(0.02);
    const rest = { ...at(net.truck(p.slot)) };
    net.run(5);
    expect(apart(at(net.truck(p.slot)), rest)).toBeLessThan(0.02);
    net.dispose();
  });

  it('neutralises a silent driver within a quarter of a second', async () => {
    const net = await Net.create();
    const p = net.join(() => ({ throttle: 1 }));
    net.run(4);
    p.frozen = true;
    net.run(0.4);
    const speed = net.truck(p.slot).forwardSpeed;
    net.run(1);
    expect(net.truck(p.slot).forwardSpeed).toBeLessThan(speed - 3);
    net.dispose();
  });

  it('catches up after the page freezes for two seconds', async () => {
    const net = await Net.create();
    const p = net.join((_, t) => ({ throttle: t > 1 ? 0.6 : 0 }));
    net.run(4);
    p.frozen = true;
    net.run(2);
    p.frozen = false;
    net.run(3);
    const { resyncs, corrections } = p.drive.stats;
    expect(resyncs).toBeGreaterThan(0);
    expect(resyncs).toBeLessThan(4);
    expect(quantile(corrections.slice(-20), 0.95)).toBeLessThan(0.1);
    expect(net.truck(p.slot).forwardSpeed).toBeGreaterThan(5);
    net.dispose();
  });

  it('performs a recovery exactly once, even when its packet is late', async () => {
    const net = await Net.create();
    let ask = false;
    const p = net.join(() => {
      const recover = ask;
      ask = false;
      return { throttle: 0.4, recover };
    });
    net.run(3);
    ask = true;
    net.run(1);
    expect(net.truck(p.slot).recoveries).toBe(1);
    // A recovery stamped for a tick that has already passed still counts, once.
    const stale = encodeInputs(net.host.tick - 1, [frame({ recover: true })]);
    p.frozen = true;
    net.run(0.5);
    net.host.receive(p.slot, encodeInputs(net.host.tick - 2, [frame({ recover: true })]));
    net.host.receive(p.slot, stale);
    net.run(0.2);
    expect(net.truck(p.slot).recoveries).toBe(2);
    net.dispose();
  });

  it('ignores inputs from the far future and never runs a truck faster than real time', async () => {
    const net = await Net.create();
    const p = net.join(() => ({}));
    const honest = net.join((_, t) => ({ throttle: t > 0.5 ? 1 : 0 }));
    p.frozen = true;
    for (let i = 0; i < 240; i++) {
      net.host.receive(p.slot, encodeInputs(net.host.tick + 1, Array.from({ length: 48 }, () => frame({ throttle: 1 }))));
      net.host.receive(p.slot, encodeInputs(net.host.tick + 5000, [frame({ throttle: 1, recover: true })]));
      net.run(1 / 60);
    }
    expect(net.truck(p.slot).recoveries).toBe(0);
    expect(net.truck(p.slot).forwardSpeed).toBeLessThan(net.truck(honest.slot).forwardSpeed * 1.35);
    net.dispose();
  });
});
