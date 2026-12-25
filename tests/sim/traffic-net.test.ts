import { expect, it } from 'vitest';
import { F, Mode, VEHICLE_STATE_SIZE } from '@switchback/sim';
import { decodeSnapshot, type OnlineDrive } from '@switchback/netcode';
import { headingAt } from '@switchback/world';
import { report, valley } from './helpers.ts';
import { Net, quantile } from './net-harness.ts';

const { road, lane } = valley.highway!;

/** Puts a server truck in a lane. The players' copies follow from the next snapshot. */
function putOnRoad(net: Net, slot: number, i: number, way: 1 | -1): void {
  const h = headingAt(road, i);
  net.truck(slot).placeAt({ x: road.x[i]! + h.z * lane * way, z: road.z[i]! - h.x * lane * way, yaw: Math.atan2(h.x * way, h.z * way) });
}

/** Remembers the server's traffic, so that each player can be compared with it at the tick on their screen. */
class Recorder {
  private readonly ticks = new Map<number, Float32Array>();
  readonly errors: number[] = [];

  note(net: Net): void {
    this.ticks.set(net.host.tick, net.host.world.traffic!.capture());
  }

  check(drive: OnlineDrive, within = Infinity): void {
    const truth = this.ticks.get(drive.tick - 60);
    const seen = this.seen.get(drive)?.get(drive.tick - 60);
    const p = drive.truck?.body.translation();
    if (!truth || !seen || !p) return;
    drive.sim.traffic!.vehicles.forEach((v, i) => {
      if (Math.hypot(v.position.x - p.x, v.position.z - p.z) > within) return;
      const k = i * VEHICLE_STATE_SIZE;
      if (truth[k] === Mode.Lane && seen[k] === Mode.Lane) this.errors.push(Math.abs(drive.sim.traffic!.wrap(truth[k + F.s]! - seen[k + F.s]! + road.length / 2) - road.length / 2));
    });
  }

  private readonly seen = new Map<OnlineDrive, Map<number, Float32Array>>();

  watch(drive: OnlineDrive): void {
    const mine = this.seen.get(drive) ?? new Map<number, Float32Array>();
    this.seen.set(drive, mine);
    mine.set(drive.tick, drive.sim.traffic!.capture());
  }
}

it('shows the same traffic to everybody, and costs little to send', async () => {
  const net = await Net.create(valley);
  const a = net.join(() => ({ throttle: 0.35 }));
  const b = net.join(() => ({ handbrake: true }));
  net.run(1);
  putOnRoad(net, 0, 560, 1);
  const seen = new Recorder();
  net.run(25, () => {
    seen.note(net);
    for (const p of [a, b]) {
      seen.watch(p.drive);
      seen.check(p.drive);
    }
  });
  const bytes = net.host.snapshot();
  report('traffic position error on screen, p95', quantile(seen.errors, 0.95), 'm');
  report('traffic position error on screen, worst', Math.max(...seen.errors), 'm');
  report('snapshot size with two trucks and all traffic', bytes.length, 'bytes');
  expect(quantile(seen.errors, 0.95)).toBeLessThan(0.1);
  expect(Math.max(...seen.errors)).toBeLessThan(1);
  expect(decodeSnapshot(bytes)!.traffic).toEqual(net.host.world.traffic!.capture());
  // Damaged messages are refused, not misread.
  for (const cut of [1, 7, 30]) expect(decodeSnapshot(bytes.slice(0, bytes.length - cut))).toBeNull();
  net.dispose();
});

it('agrees on a crash: both players see the car end up in the same place', async () => {
  const net = await Net.create(valley);
  let go = false;
  const a = net.join(() => (go ? { throttle: 1 } : { handbrake: true }));
  const b = net.join(() => ({ handbrake: true }));
  net.run(1);
  const traffic = net.host.world.traffic!;
  const car = traffic.vehicles.find((v) => v.name === 'car')!;
  // Everyone else is kept well away, so that only this crash is measured.
  const at = 650;
  const state = traffic.capture();
  traffic.vehicles.forEach((v, i) => {
    const k = i * VEHICLE_STATE_SIZE;
    state.fill(0, k, k + VEHICLE_STATE_SIZE);
    state[k + F.s] = v === car ? at : 1050 + i * 26;
  });
  traffic.restore(state);
  putOnRoad(net, 0, at - car.way * 32, car.way);
  putOnRoad(net, 1, at + car.way * 30, car.way);
  net.run(1.5, () => { if (car.mode === Mode.Lane) car.state[F.v] = 0; });
  go = true;
  const before = a.drive.stats.eventCorrections.length;
  let hit = false;
  net.run(6, () => {
    if (car.mode === Mode.Loose) hit = true;
    else if (!hit) car.state[F.v] = 0;
    if (hit) go = false;
  });
  expect(hit).toBe(true);
  const index = traffic.vehicles.indexOf(car);
  const truth = { ...car.position };
  for (const [name, p] of [['driver', a], ['onlooker', b]] as const) {
    const view = p.drive.traffic[index]!.position;
    const off = Math.hypot(view.x - truth.x, view.z - truth.z);
    report(`struck car on the ${name}'s screen, distance from the server's`, off, 'm');
    expect(off).toBeLessThan(0.25);
  }
  const corrections = a.drive.stats.eventCorrections.slice(before);
  report('correction of the truck that hit it, p95', quantile(corrections, 0.95), 'm');
  report('correction of the truck that hit it, worst', Math.max(...corrections), 'm');
  expect(quantile(corrections, 0.95)).toBeLessThan(0.3);
  net.dispose();
});
