import { afterEach, describe, expect, it } from 'vitest';
import { COUNTDOWN_TICKS, DriveHost, encodeInputs, SoloDrive, type InputFrame } from '@switchback/netcode';
import { followTrail, initPhysics, NEUTRAL_INPUT, RouteDriver, type Truck, type Waypoint } from '@switchback/sim';
import { nearestSample } from '@switchback/world';
import { main, map, report, shortcut, valley } from './helpers.ts';

let current: DriveHost | null = null;
afterEach(() => {
  current?.dispose();
  current = null;
});

async function camp(drivers: number, on = valley) {
  await initPhysics();
  const host = current = new DriveHost(on);
  const slots = Array.from({ length: drivers }, (_, i) => host.join(`Driver ${'ABCD'[i]!}`)!);
  const truck = (slot: number): Truck => host.world.trucks.get(String(slot))!;
  const run = (seconds: number, inputs: (slot: number) => Partial<InputFrame> = () => ({}), done: () => boolean = () => false): boolean => {
    for (let i = 0; i < seconds * 60; i++) {
      if (done()) return true;
      for (const slot of host.slots) host.receive(slot, encodeInputs(host.tick + 1, [{ ...NEUTRAL_INPUT, recover: false, ...inputs(slot) }]));
      host.step();
    }
    return done();
  };
  /** Everybody says that they are ready, then waits for the start. */
  const depart = (): void => {
    for (const slot of host.slots) host.expedition.setReady(slot, true);
    run((COUNTDOWN_TICKS + 2) / 60);
    expect(host.expedition.state.phase).toBe('running');
  };
  /** Sets a truck down at a checkpoint and lets the simulation notice. */
  const visit = (slot: number, index: number): void => {
    const { x, z, yaw } = on.checkpoints[index]!;
    truck(slot).placeAt({ x, z, yaw });
    run(2 / 60);
  };
  return { host, slots, truck, run, depart, visit, state: () => host.expedition.state };
}

describe('departure', () => {
  it('waits for everybody, then holds every truck at its pad until the same tick', async () => {
    const { host, run, truck, state } = await camp(3);
    run(3, () => ({ throttle: 1 }));
    host.expedition.setReady(0, true);
    host.expedition.setReady(1, true);
    run(0.5);
    expect(state()).toMatchObject({ phase: 'lobby', ready: [0, 1] });
    // Changing your mind counts, and so does losing your connection.
    host.expedition.setReady(1, false);
    host.setConnected(0, false);
    expect(state().ready).toEqual([]);
    host.setConnected(0, true);
    for (const slot of [0, 1, 2]) host.expedition.setReady(slot, true);
    run(1 / 60);
    expect(state()).toMatchObject({ phase: 'countdown', start: host.tick + COUNTDOWN_TICKS, ready: [] });
    expect(state().roster.map((d) => [d.slot, d.callsign])).toEqual([[0, 'Driver A'], [1, 'Driver B'], [2, 'Driver C']]);
    // Full throttle and a recovery during the countdown do nothing.
    run((COUNTDOWN_TICKS - 2) / 60, () => ({ throttle: 1, recover: true }));
    for (const slot of [0, 1, 2]) {
      const p = truck(slot).body.translation();
      const spawn = valley.spawns[slot]!;
      expect(Math.hypot(p.x - spawn.x, p.z - spawn.z)).toBeLessThan(0.15);
      expect(truck(slot).recoveries).toBe(0);
    }
    run(1.5, () => ({ throttle: 1 }));
    expect(state().phase).toBe('running');
    for (const slot of [0, 1, 2]) expect(truck(slot).forwardSpeed).toBeGreaterThan(2);
  });

  it('locks the roster, and seats a late joiner beside the others to help', async () => {
    const { host, run, truck, depart, visit, state } = await camp(2);
    depart();
    visit(0, 0);
    visit(1, 0);
    visit(1, 1);
    const late = host.join('Late')!;
    run(1);
    expect(state().roster.map((d) => d.slot)).toEqual([0, 1]);
    const p = truck(late).body.translation();
    const last = truck(0).body.translation();
    expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThan(30);
    expect(truck(late).wheels.every((w) => w.contact)).toBe(true);
    // Reaching the lookout does nothing for somebody outside the run, and nothing to it.
    for (let i = 1; i < valley.checkpoints.length; i++) visit(late, i);
    expect(state().phase).toBe('running');
    host.expedition.setReady(late, true);
    expect(state().ready).toEqual([]);
    // The next run includes them.
    for (const slot of [0, 1]) for (let i = truck(slot).progress.checkpoint; i < valley.checkpoints.length; i++) visit(slot, i);
    expect(state().result!.drivers.map((d) => d.slot)).toEqual([0, 1]);
    depart();
    expect(state().roster.map((d) => d.slot)).toEqual([0, 1, late]);
  });
});

describe('progress', () => {
  it('only counts checkpoints in order', async () => {
    const { depart, visit, state } = await camp(1);
    depart();
    visit(0, 3);
    visit(0, 1);
    expect(state().roster[0]!.checkpoint).toBe(0);
    for (const i of [0, 2, 1, 3]) visit(0, i);
    expect(state().roster[0]).toMatchObject({ checkpoint: 2, finish: null });
    visit(0, 2);
    visit(0, 3);
    expect(state()).toMatchObject({ phase: 'lobby', roster: [], result: { drivers: [{ checkpoint: 4 }] } });
  });

  it('finishes when the last driver arrives, and goes on without anyone who has gone', async () => {
    const { host, run, truck, depart, visit, state } = await camp(3);
    depart();
    for (let i = 0; i < 4; i++) visit(0, i);
    const first = state().roster[0]!.finish!;
    expect(first).toBeGreaterThan(0);
    truck(1).recover();
    run(2);
    expect(state().phase).toBe('running');
    // A dropped driver is still in the run until the seat is given up.
    host.setConnected(2, false);
    for (let i = 0; i < 4; i++) visit(1, i);
    expect(state().phase).toBe('running');
    host.leave(2);
    run(1 / 60);
    const { result, phase } = state();
    expect(phase).toBe('lobby');
    expect(result!.drivers.map((d) => d.callsign)).toEqual(['Driver A', 'Driver B']);
    expect(result!.recoveries).toBe(1);
    expect(result!.ticks).toBe(result!.drivers[1]!.finish);
    expect(result!.ticks).toBeGreaterThan(first);
  });

  it('is cancelled once nobody is left in it', async () => {
    const { host, run, depart, state } = await camp(2);
    depart();
    const helper = host.join('Helper')!;
    host.expedition.withdraw(0);
    expect(state().roster).toHaveLength(1);
    host.leave(1);
    run(0.1);
    expect(state()).toMatchObject({ phase: 'lobby', roster: [], result: null });
    expect(host.slots).toEqual([0, helper].sort());
  });

  it('starts the next run with nothing left over from the last', async () => {
    const { host, run, truck, depart, visit, state } = await camp(2);
    depart();
    truck(0).recover();
    host.world.barrels[0]!.setTranslation({ x: 0, y: 200, z: 0 }, true);
    for (const slot of [0, 1]) for (let i = 0; i < 4; i++) visit(slot, i);
    expect(state().result!.recoveries).toBe(1);
    depart();
    expect(state()).toMatchObject({ phase: 'running', result: null });
    for (const slot of [0, 1]) {
      expect(state().roster[slot]).toMatchObject({ checkpoint: 0, recoveries: 0, finish: null });
      expect(truck(slot).progress).toEqual({ checkpoint: 0, laps: 0, done: false });
      const p = truck(slot).body.translation();
      expect(Math.hypot(p.x - valley.spawns[slot]!.x, p.z - valley.spawns[slot]!.z)).toBeLessThan(0.2);
      expect(truck(slot).safePose).toEqual({ x: Math.fround(valley.spawns[slot]!.x), z: Math.fround(valley.spawns[slot]!.z), yaw: Math.fround(valley.spawns[slot]!.yaw) });
    }
    const drum = host.world.barrels[0]!.translation();
    expect(Math.hypot(drum.x - valley.barrels[0]!.position.x, drum.z - valley.barrels[0]!.position.z)).toBeLessThan(0.5);
    run(0.5);
  });

  it('works alone, on a circuit too', async () => {
    await initPhysics();
    for (const on of [valley, map]) {
      const solo = new SoloDrive(on);
      const step = (n: number): void => { for (let i = 0; i < n; i++) solo.step(() => ({ ...NEUTRAL_INPUT, throttle: 1, recover: false })); };
      step(30);
      solo.act({ kind: 'ready', ready: true });
      step(COUNTDOWN_TICKS - 5);
      expect(solo.expedition.phase).toBe('countdown');
      expect(Math.abs(solo.truck.forwardSpeed)).toBeLessThan(0.1);
      step(10);
      for (const { x, z, yaw } of on.checkpoints) {
        solo.truck.placeAt({ x, z, yaw });
        step(2);
      }
      expect(solo.expedition).toMatchObject({ phase: 'lobby', result: { recoveries: 0, drivers: [{ slot: 0 }] } });
      solo.dispose();
    }
  });
});

describe('the whole expedition', () => {
  it('can be driven by both routes, finished together and driven again', async () => {
    const { host, run, truck, depart, state } = await camp(2);
    const fork = nearestSample(main, shortcut.x[0]!, shortcut.z[0]!);
    const junction = nearestSample(main, shortcut.x[shortcut.count - 1]!, shortcut.z[shortcut.count - 1]!);
    const end = main.count - 32;
    const gravel = (offset: number): Waypoint[] => followTrail(main, 11, { from: 24, to: end, offset });
    // Turning off and back on takes a slower approach, as it does for a person.
    const mud = (offset: number): Waypoint[] => [
      ...followTrail(main, 11, { from: 24, to: fork - 32, offset }), ...followTrail(main, 6, { from: fork - 26, to: fork - 6, offset }),
      ...followTrail(shortcut, 6, { from: 4, to: 28 }), ...followTrail(shortcut, 12, { from: 34, to: shortcut.count - 28 }), ...followTrail(shortcut, 7, { from: shortcut.count - 22, to: shortcut.count - 4 }),
      ...followTrail(main, 11, { from: junction + 8, to: end, offset }),
    ];
    const times: number[] = [];
    for (const swap of [false, true]) {
      depart();
      const drivers = [new RouteDriver(swap ? mud(-1.6) : gravel(-1.6)), new RouteDriver(swap ? gravel(1.6) : mud(1.6))];
      // The one who turns off first leaves first, so that they do not cross at the fork.
      const follower = swap ? 1 : 0;
      const go = state().start + 5 * 60;
      const done = run(420, (slot) => (slot === follower && host.tick < go ? { handbrake: true } : drivers[slot]!.drive(truck(slot))), () => state().result !== null);
      expect(done, `finished with ${JSON.stringify(state().roster)}`).toBe(true);
      const { result } = state();
      const [gravelTime, mudTime] = [result!.drivers[swap ? 1 : 0]!.finish! / 60, result!.drivers[swap ? 0 : 1]!.finish! / 60];
      report('gravel route at up to 40 km/h', gravelTime, 's');
      report('shortcut at up to 43 km/h', mudTime, 's');
      expect(result!.recoveries).toBe(0);
      expect(mudTime).toBeLessThan(gravelTime);
      times.push(result!.ticks / 60);
      expect(result!.drivers.map((d) => d.checkpoint)).toEqual([4, 4]);
    }
    expect(Math.abs(times[0]! - times[1]!)).toBeLessThan(20);
  });
});
