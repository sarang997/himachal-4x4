import { describe, expect, it } from 'vitest';
import type { InputFrame } from '@switchback/netcode';
import type { Truck } from '@switchback/sim';
import { headingAt, nearestSample, Surface } from '@switchback/world';
import { bogs, launch, pad, report, shortcut, valley } from './helpers.ts';
import { Net, quantile, type Player } from './net-harness.ts';

const PARK: Partial<InputFrame> = { handbrake: true };

/** Keeps to the middle of the shortcut at up to `limit` m/s. */
function along(truck: Truck, limit: number, throttle = 0.6): Partial<InputFrame> {
  const p = truck.body.translation();
  const h = headingAt(shortcut, Math.min(shortcut.count - 1, nearestSample(shortcut, p.x, p.z) + 3));
  const q = truck.body.rotation();
  const error = Math.atan2(h.x, h.z) - Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
  return { throttle: truck.forwardSpeed < limit ? throttle : 0, lowRange: true, steer: Math.max(-1, Math.min(1, 2 * Math.atan2(Math.sin(error), Math.cos(error)))) };
}

const distance = (a: Truck, b: Truck): number => {
  const [p, q] = [a.body.translation(), b.body.translation()];
  return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
};

/** Two players over a delayed connection, each driving by whatever `plan` currently says. */
async function pair(at: readonly [number, number]) {
  const net = await Net.create(valley);
  const plan: [(t: Truck) => Partial<InputFrame>, (t: Truck) => Partial<InputFrame>] = [() => PARK, () => PARK];
  const players = [net.join((t) => plan[0](t)), net.join((t) => plan[1](t))] as [Player, Player];
  at.forEach((i, slot) => net.truck(slot).reset(pad(shortcut, i)));
  net.run(2);
  for (const p of players) p.drive.stats.eventCorrections.length = 0;
  return { net, players, plan };
}

describe('winching at 100 ms round trip with 20 ms of jitter', () => {
  it('attaches on both sides, tows smoothly and lets go on both sides', async () => {
    const { net, players: [towed, puller], plan } = await pair([40, 51]);
    towed.drive.act({ kind: 'tow', puller: 1 });
    net.run(0.4);
    expect(puller.drive.tow).toMatchObject({ attached: false, towed: 0, puller: 1 });
    puller.drive.act({ kind: 'accept', towed: 0 });
    net.run(0.4);
    for (const p of [towed, puller]) {
      expect(p.drive.tow!.attached).toBe(true);
      expect(p.drive.sim.winch).not.toBeNull();
      expect(p.drive.takeNotices().map((n) => n.code)).toEqual(['attached']);
    }
    // Uphill in low range with the towed driver coasting, so that the cable stays loaded.
    plan[0] = (t) => ({ ...along(t, 0), handbrake: false });
    plan[1] = (t) => along(t, 3.5, 0.8);
    let jump = 0;
    let last = towed.drive.actors.get(0)!.pose.position;
    last = { ...last };
    const tension: number[] = [];
    net.run(9, () => {
      const p = towed.drive.actors.get(0)!.pose.position;
      jump = Math.max(jump, Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z));
      last = { ...p };
      tension.push(net.host.towing.state!.tension);
    });
    const corrections = [towed, puller].flatMap((p) => p.drive.stats.eventCorrections);
    report('correction while towing, p95', quantile(corrections, 0.95), 'm');
    report('correction while towing, worst', Math.max(...corrections), 'm');
    report('mean cable load', tension.reduce((a, b) => a + b, 0) / tension.length / 1000, 'kN');
    report('longest step of the towed truck on screen', jump, 'm');
    expect(net.truck(1).forwardSpeed).toBeGreaterThan(1.5);
    expect(corrections.length).toBeGreaterThan(300);
    expect(quantile(corrections, 0.95)).toBeLessThan(0.05);
    expect(Math.max(...corrections)).toBeLessThan(0.25);
    // A frame can cover two ticks. More than that would show as a jerk.
    expect(jump).toBeLessThan(0.25);

    towed.drive.act({ kind: 'release' });
    net.run(0.4);
    for (const p of [towed, puller]) {
      expect(p.drive.tow).toBeNull();
      expect(p.drive.sim.winch).toBeNull();
      expect(p.drive.takeNotices().map((n) => n.code)).toEqual(['released']);
    }
    net.dispose();
  });

  it('rescues a bogged truck, survives a recovery on the cable, and works again after reconnecting', async () => {
    const { from, to } = bogs[1]!;
    const { net, players: [towed, puller], plan } = await pair([from - 7, to + 7]);
    launch(net.truck(0), 3);
    plan[0] = (t) => along(t, 2.5);
    net.run(9);
    const stuck = net.truck(0);
    expect(stuck.wheels.some((w) => w.surface === Surface.Bog)).toBe(true);
    const hitch = (): void => {
      towed.drive.act({ kind: 'tow', puller: 1 });
      net.run(0.4);
      puller.drive.act({ kind: 'accept', towed: 0 });
      net.run(0.4);
    };
    hitch();
    expect(net.host.towing.state!.attached).toBe(true);

    // The connection breaks under load. The cable goes at once, on the server and for the other driver.
    plan[1] = (t) => along(t, 2.5);
    net.run(1);
    net.host.setConnected(1, false);
    net.run(0.4);
    expect(net.host.world.winch).toBeNull();
    expect(towed.drive.tow).toBeNull();
    net.host.setConnected(1, true);
    puller.drive.reset();
    plan[1] = () => PARK;
    net.run(1);
    if (distance(net.truck(0), net.truck(1)) > 11) net.truck(1).reset(pad(shortcut, to + 7));
    net.run(0.6);
    hitch();
    expect(net.host.towing.state!.attached).toBe(true);
    for (const p of [towed, puller]) p.drive.stats.eventCorrections.length = 0;
    plan[1] = (t) => along(t, 2.5);
    net.run(14);
    expect(stuck.wheels.every((w) => w.surface !== Surface.Bog)).toBe(true);
    const corrections = [towed, puller].flatMap((p) => p.drive.stats.eventCorrections);
    report('correction during a rescue, p95', quantile(corrections, 0.95), 'm');
    report('correction during a rescue, worst', Math.max(...corrections), 'm');
    expect(quantile(corrections, 0.95)).toBeLessThan(0.1);

    // Recovering with the cable attached: both sides drop it, and nobody is dragged anywhere.
    let once = true;
    plan[0] = () => {
      const recover = once;
      once = false;
      return { ...PARK, recover };
    };
    plan[1] = () => PARK;
    const parked = { ...net.truck(1).body.translation() };
    net.run(1.5);
    expect(net.truck(0).recoveries).toBe(1);
    expect(net.host.towing.state).toBeNull();
    for (const p of [towed, puller]) expect(p.drive.sim.winch).toBeNull();
    const now = net.truck(1).body.translation();
    expect(Math.hypot(now.x - parked.x, now.z - parked.z)).toBeLessThan(4);
    net.dispose();
  });

  it('starts everybody on the same tick and shows the same run to both', async () => {
    const { net, players, plan } = await pair([40, 60]);
    for (const p of players) p.drive.act({ kind: 'ready', ready: true });
    plan[0] = plan[1] = () => ({ throttle: 1 });
    let early = 0;
    net.run(4, () => {
      for (const [i, p] of players.entries()) {
        const { expedition } = p.drive;
        if (expedition.phase === 'countdown' && net.host.tick < expedition.start) early = Math.max(early, Math.abs(net.truck(i).forwardSpeed));
      }
    });
    expect(early).toBeLessThan(0.1);
    for (const p of players) expect(p.drive.expedition).toEqual(net.host.expedition.state);
    expect(net.host.expedition.state.phase).toBe('running');
    expect(Math.abs(net.truck(0).forwardSpeed - net.truck(1).forwardSpeed)).toBeLessThan(0.3);
    expect(net.truck(0).forwardSpeed).toBeGreaterThan(1);
    for (const p of players) expect(p.drive.truck!.progress).toEqual({ checkpoint: 0, laps: 0, done: false });
    net.dispose();
  });
});
