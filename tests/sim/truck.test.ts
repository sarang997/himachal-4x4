import { describe, expect, it } from 'vitest';
import { FIGURE_EIGHT, NEUTRAL_INPUT, PROVING_LAP, RouteDriver, scriptedInput, STATIC_LENGTH, TUNING, yawOf } from '@switchback/sim';
import { heightAt, PROVING_GROUND, Surface, type GameMap, type SurfaceId } from '@switchback/world';
import { launch, map, report, rig } from './helpers.ts';

const pos = (t: { body: { translation(): { x: number; y: number; z: number } } }) => ({ ...t.body.translation() });
const WEIGHT = TUNING.mass * 9.81;

describe('suspension', () => {
  it('carries exactly its own weight at the designed ride height', async () => {
    const { truck } = await rig(undefined, 3);
    expect(truck.wheels.reduce((n, w) => n + w.load, 0) / WEIGHT).toBeCloseTo(1, 2);
    expect(Math.abs(pos(truck).y - TUNING.tyreRadius)).toBeLessThan(0.03);
    for (const w of truck.wheels) expect(Math.abs(w.suspensionLength - STATIC_LENGTH)).toBeLessThan(0.02);
  });

  it('absorbs a one metre drop without bouncing clear again', async () => {
    const { truck, run } = await rig();
    const p = pos(truck);
    truck.body.setTranslation({ x: p.x, y: p.y + 1, z: p.z }, true);
    let landed = false;
    let airborneAfterLanding = 0;
    let ticks = 0;
    let settledAt = 0;
    let lastY = pos(truck).y;
    run(4, {}, () => {
      ticks++;
      landed ||= truck.wheels.every((w) => w.load > 0);
      if (landed && !truck.wheels.some((w) => w.contact)) airborneAfterLanding++;
      const y = pos(truck).y;
      if (Math.abs(y - lastY) * 60 > 0.05) settledAt = ticks / 60;
      lastY = y;
    });
    report('drop test settle time', settledAt, 's');
    expect(airborneAfterLanding).toBeLessThan(12);
    expect(settledAt).toBeLessThan(2.2);
    expect(truck.uprightness).toBeGreaterThan(0.999);
  });

  it('moves each wheel independently over staggered bumps', async () => {
    const b = PROVING_GROUND.bumps;
    const { truck, world } = await rig({ x: b.x, z: b.startZ - 6, yaw: 0 });
    let split = 0;
    const driver = new RouteDriver([{ x: b.x, z: b.startZ + 24, speed: 2.5 }]);
    for (let i = 0; i < 60 * 14 && !driver.finished; i++) {
      world.step(new Map([['t', driver.drive(truck)]]));
      const [fl, fr, rl, rr] = truck.wheels.map((w) => w.suspensionLength) as [number, number, number, number];
      split = Math.max(split, Math.abs(fl - fr), Math.abs(rl - rr));
    }
    expect(driver.finished).toBe(true);
    report('left/right travel difference on bumps', split, 'm');
    expect(split).toBeGreaterThan(0.1);
  });

  it('dives under braking, squats under power and rolls out of a corner', async () => {
    const { truck, run, world } = await rig({ x: 0, z: -110, yaw: 0 });
    const [f0, , r0] = truck.wheels.map((w) => w.suspensionLength) as [number, number, number];
    run(0.7, { throttle: 1, lowRange: true });
    expect(truck.wheels[2]!.suspensionLength).toBeLessThan(r0 - 0.01);
    launch(truck, 14);
    run(0.6, { brake: 1 });
    expect(truck.wheels[0]!.suspensionLength).toBeLessThan(f0 - 0.015);
    const turning = await rig({ x: 0, z: -110, yaw: 0 });
    launch(turning.truck, 9);
    turning.run(1, { steer: 1, throttle: 0.4 });
    // Turning left loads the right-hand side.
    expect(turning.truck.wheels[1]!.load).toBeGreaterThan(turning.truck.wheels[0]!.load * 1.3);
    world.dispose();
  });
});

describe('joining a running world', () => {
  it('gives a truck added on the ground finite motion from its first tick', async () => {
    const { world } = await rig();
    const late = world.addTruck('late', map.spawns[3]!);
    world.step(new Map());
    expect(late.body.isEnabled()).toBe(true);
    expect(Number.isFinite(late.body.linvel().y)).toBe(true);
    for (let i = 0; i < 120; i++) world.step(new Map([['late', { ...NEUTRAL_INPUT, throttle: 1 }]]));
    expect(late.forwardSpeed).toBeGreaterThan(3);
  });
});

describe('driving', () => {
  it('stays put when parked on level ground', async () => {
    const { truck, run } = await rig();
    const start = pos(truck);
    run(10);
    const drift = Math.hypot(pos(truck).x - start.x, pos(truck).z - start.z);
    report('parked drift over 10 s', drift, 'm');
    expect(drift).toBeLessThan(0.01);
  });

  it('completes a figure eight without rolling over', async () => {
    const { truck, world } = await rig({ x: 0, z: -40, yaw: 0 });
    const driver = new RouteDriver(FIGURE_EIGHT);
    let ticks = 0;
    let minUp = 1;
    while (!driver.finished && ticks < 60 * 60) {
      world.step(new Map([['t', driver.drive(truck)]]));
      minUp = Math.min(minUp, truck.uprightness);
      ticks++;
    }
    report('figure eight time', ticks / 60, 's');
    expect(driver.finished).toBe(true);
    expect(minUp).toBeGreaterThan(0.95);
  });

  it('accelerates like a diesel 4x4, through its gears', async () => {
    const { truck, until } = await rig({ x: 0, z: -118, yaw: 0 });
    let t = 0;
    let top = 1;
    const count = (kmh: number) => () => { t++; top = Math.max(top, truck.gearIndex); return truck.forwardSpeed * 3.6 > kmh; };
    expect(until(count(50), 10, { throttle: 1 })).toBe(true);
    report('0 to 50 km/h', t / 60, 's');
    expect(t / 60).toBeGreaterThan(2.8);
    expect(until(count(80), 15, { throttle: 1 })).toBe(true);
    report('0 to 80 km/h', t / 60, 's');
    expect(t / 60).toBeGreaterThan(6);
    expect(t / 60).toBeLessThan(11);
    expect(top).toBeGreaterThanOrEqual(3);
  });

  it('stops and then reverses on the same pedal', async () => {
    const { truck, run, until } = await rig();
    run(3, { throttle: 1 });
    expect(truck.forwardSpeed).toBeGreaterThan(6);
    expect(until(() => truck.forwardSpeed < 0.3, 5, { brake: 1 })).toBe(true);
    run(2.5, { brake: 1 });
    expect(truck.currentGear).toBe(-1);
    expect(truck.forwardSpeed).toBeLessThan(-1.5);
    run(4, { throttle: 1 });
    expect(truck.forwardSpeed).toBeGreaterThan(1.5);
  });

  it('turns toward the requested side within a realistic circle', async () => {
    const { truck, run } = await rig({ x: 0, z: 0, yaw: 0 });
    const xs: number[] = [];
    for (let i = 0; i < 14 * 60; i++) {
      run(1 / 60, { steer: 1, throttle: truck.forwardSpeed < 2 ? 0.3 : 0 });
      if (i > 240) xs.push(pos(truck).x);
    }
    expect(Math.max(...xs)).toBeGreaterThan(4);
    const centreline = Math.max(...xs) - Math.min(...xs);
    report('turning circle, centre of truck', centreline, 'm');
    expect(centreline).toBeGreaterThan(7);
    expect(centreline).toBeLessThan(11);
  });

  it.each([20, 30])('climbs a dry %i degree slope in low range from a standing start', async (degrees) => {
    const c = degrees === 20 ? PROVING_GROUND.climb20 : PROVING_GROUND.climb30;
    const { truck, until } = await rig({ x: c.x, z: c.startZ + 4, yaw: 0 }, 0);
    let t = 0;
    const done = until(() => { t++; return pos(truck).z > c.topZ + 2; }, 30, { throttle: 1, lowRange: true });
    report(`${degrees} degree climb from standstill`, t / 60, 's');
    expect(done).toBe(true);
  });

  it('rolls back on a slope unless the handbrake is on', async () => {
    const c = PROVING_GROUND.climb20;
    const free = await rig({ x: c.x, z: c.startZ + 12, yaw: 0 }, 0);
    const z = pos(free.truck).z;
    free.run(3);
    expect(pos(free.truck).z).toBeLessThan(z - 2);
    const held = await rig({ x: c.x, z: c.startZ + 12, yaw: 0 }, 0);
    held.run(1.5, { handbrake: true, brake: 1 });
    const hz = pos(held.truck).z;
    held.run(5, { handbrake: true });
    report('handbrake creep on 20 degrees over 5 s', Math.abs(pos(held.truck).z - hz), 'm');
    expect(Math.abs(pos(held.truck).z - hz)).toBeLessThan(0.02);
  });

  it('descends under engine braking in low range far slower than in high', async () => {
    const roll = async (lowRange: boolean): Promise<number> => {
      const c = PROVING_GROUND.climb20;
      const { truck, run } = await rig({ x: c.x, z: c.topZ - 1, yaw: Math.PI }, 0.2);
      run(0.6, { throttle: 0.4, lowRange });
      run(2.6, { lowRange });
      return truck.forwardSpeed * 3.6;
    };
    const [low, high] = [await roll(true), await roll(false)];
    report('descent speed, low range', low, 'km/h');
    report('descent speed, high range', high, 'km/h');
    expect(low).toBeLessThan(high * 0.75);
  });

  it('rolls to a stop off the throttle in either range', async () => {
    for (const lowRange of [false, true]) {
      const { truck, world, run } = await rig({ x: -2.5, z: -100, yaw: 0 });
      run(2, { throttle: 1, lowRange });
      expect(truck.forwardSpeed).toBeGreaterThan(2);
      run(25, { lowRange });
      expect(Math.abs(truck.forwardSpeed)).toBeLessThan(0.05);
      world.dispose();
    }
  });

  it('refuses to change range at speed and obeys once slow', async () => {
    const { truck, run } = await rig({ x: 0, z: -110, yaw: 0 });
    launch(truck, 14);
    run(0.2, { lowRange: true });
    expect(truck.isLowRange).toBe(false);
    run(2.5, { lowRange: true, brake: 1 });
    expect(truck.isLowRange).toBe(true);
  });

  it('needs longer to stop on mud than on gravel from the same speed', async () => {
    const stop = async (x: number, surface: number): Promise<number> => {
      const { truck, until } = await rig({ x, z: -40, yaw: 0 }, 1);
      launch(truck, 10);
      const from = pos(truck).z;
      expect(until(() => truck.forwardSpeed < 0.3, 15, { brake: 1 })).toBe(true);
      expect(truck.wheels[0]!.surface).toBe(surface);
      return pos(truck).z - from;
    };
    const dry = await stop(0, Surface.Gravel);
    const mud = await stop(61, Surface.Mud);
    report('36 km/h stop on gravel', dry, 'm');
    report('36 km/h stop on mud', mud, 'm');
    // Ideal stop on gravel is v^2 / 2 mu g = 6.5 m.
    expect(dry).toBeGreaterThan(6.2);
    expect(dry).toBeLessThan(9);
    expect(mud).toBeGreaterThan(dry * 1.4);
  });

  it('stops shorter and rolls further on tarmac than on gravel', async () => {
    const on = async (surface: SurfaceId): Promise<{ stop: number; roll: number }> => {
      const ground: GameMap = { ...map, surfaceAt: () => surface };
      const braked = await rig({ x: 0, z: -40, yaw: 0 }, 1, ground);
      launch(braked.truck, 14);
      const from = pos(braked.truck).z;
      expect(braked.until(() => braked.truck.forwardSpeed < 0.3, 15, { brake: 1 })).toBe(true);
      const free = await rig({ x: 0, z: -40, yaw: 0 }, 1, ground);
      launch(free.truck, 8);
      free.run(2, {});
      return { stop: pos(braked.truck).z - from, roll: free.truck.forwardSpeed };
    };
    const gravel = await on(Surface.Gravel);
    const tarmac = await on(Surface.Tarmac);
    report('50 km/h stop on gravel', gravel.stop, 'm');
    report('50 km/h stop on tarmac', tarmac.stop, 'm');
    // Ideal stop on tarmac is v^2 / 2 mu g = 10 m.
    expect(tarmac.stop).toBeGreaterThan(9.6);
    expect(tarmac.stop).toBeLessThan(gravel.stop * 0.9);
    expect(tarmac.roll).toBeGreaterThan(gravel.roll);
  });

  it('spins its wheels in mud when given too much throttle', async () => {
    const { truck, run } = await rig({ x: 61, z: -40, yaw: 0 });
    let slip = 0;
    run(1.5, { throttle: 1, lowRange: true }, () => { slip = Math.max(slip, truck.wheels[2]!.slip); });
    expect(slip).toBeGreaterThan(1.2);
  });

  it('swings the tail on a handbrake turn but keeps the truck upright', async () => {
    const { truck, run } = await rig({ x: 0, z: -110, yaw: 0 });
    launch(truck, 13);
    run(0.2, { throttle: 0.3 });
    const before = yawOf(truck.body.rotation());
    let up = 1;
    run(1.5, { steer: 1, handbrake: true }, () => { up = Math.min(up, truck.uprightness); });
    const turned = yawOf(truck.body.rotation()) - before;
    report('handbrake turn yaw in 1.5 s', (turned * 180) / Math.PI, 'deg');
    expect(turned).toBeGreaterThan(0.6);
    expect(up).toBeGreaterThan(0.9);
  });

  it('stays controllable through a fast lane change', async () => {
    const { truck, run } = await rig({ x: 0, z: -115, yaw: 0 });
    launch(truck, 17);
    let up = 1;
    const watch = (): void => { up = Math.min(up, truck.uprightness); };
    run(0.7, { throttle: 0.3, steer: 1 }, watch);
    run(1.1, { throttle: 0.3, steer: -1 }, watch);
    run(2, { throttle: 0.3 }, watch);
    report('largest roll in a 60 km/h lane change', (Math.acos(up) * 180) / Math.PI, 'deg');
    expect(up).toBeGreaterThan(0.95);
    // Hands off, the truck straightens out instead of spinning.
    expect(Math.abs(truck.body.angvel().y)).toBeLessThan(0.15);
  });

  it('is slowed by the creek', async () => {
    const x = PROVING_GROUND.creekX;
    const { truck, run } = await rig({ x: x + 5 * Math.sin(-0.5), z: -15, yaw: 0 }, 1);
    let wet = false;
    run(4, { throttle: 1 }, () => { wet ||= truck.wheels.some((w) => w.surface === Surface.Water); });
    const pad = await rig();
    pad.run(4, { throttle: 1 });
    report('speed after 4 s in creek', truck.forwardSpeed * 3.6, 'km/h');
    report('speed after 4 s on gravel', pad.truck.forwardSpeed * 3.6, 'km/h');
    expect(wet).toBe(true);
    expect(truck.forwardSpeed).toBeLessThan(pad.truck.forwardSpeed * 0.7);
  });

  it('completes a full lap of bumps, climb and creek, passing every checkpoint', async () => {
    const { truck, world } = await rig({ x: 0, z: -40, yaw: 0 });
    const driver = new RouteDriver([...PROVING_LAP, { x: 0, z: -32, speed: 8 }]);
    let ticks = 0;
    let deepest = 0;
    while (!driver.finished && ticks < 60 * 200) {
      world.step(new Map([['t', driver.drive(truck)]]));
      const p = truck.body.translation();
      deepest = Math.min(deepest, p.y - heightAt(map, p.x, p.z));
      ticks++;
    }
    report('proving lap time', ticks / 60, 's');
    expect(driver.finished, `stuck before waypoint ${driver.index}`).toBe(true);
    expect(deepest).toBeGreaterThan(-0.1);
    expect(truck.recoveries).toBe(0);
    expect(truck.progress.laps).toBe(1);
  });
});

describe('contact with other things', () => {
  it('conserves momentum when one truck rams another', async () => {
    const { world, truck } = await rig({ x: 0, z: -40, yaw: 0 });
    const other = world.addTruck('other', { x: 0.4, z: -30, yaw: 0 });
    for (let i = 0; i < 60; i++) world.step(new Map());
    launch(truck, 8);
    const momentum = (): number => truck.body.linvel().z + other.body.linvel().z;
    let hitAt = -1;
    let before = 0;
    for (let i = 0; i < 90; i++) {
      const p = momentum();
      world.step(new Map());
      if (other.body.linvel().z > 0.5) {
        hitAt = i;
        before = p;
        break;
      }
    }
    expect(hitAt).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) world.step(new Map());
    expect(momentum()).toBeGreaterThan(before * 0.9);
    expect(momentum()).toBeLessThan(before * 1.03);
    expect(other.body.linvel().z).toBeGreaterThan(2);
    expect(truck.body.linvel().z).toBeLessThan(6);
    expect(Math.min(truck.uprightness, other.uprightness)).toBeGreaterThan(0.9);
  });

  it('scatters light barrels and is slowed by a full one', async () => {
    const through = async (index: number): Promise<{ lost: number; moved: number }> => {
      const b = map.barrels[index]!.position;
      const { world, truck, run } = await rig({ x: b.x, z: b.z - 9, yaw: 0 }, 0.5);
      launch(truck, 8);
      const start = { ...world.barrels[index]!.translation() };
      run(1.3);
      const end = world.barrels[index]!.translation();
      return { lost: 8 - truck.forwardSpeed, moved: Math.hypot(end.x - start.x, end.z - start.z) };
    };
    const [empty, full] = [await through(6), await through(7)];
    report('speed lost to an empty barrel', empty.lost * 3.6, 'km/h');
    report('speed lost to a full barrel', full.lost * 3.6, 'km/h');
    expect(empty.moved).toBeGreaterThan(2);
    expect(full.lost).toBeGreaterThan(empty.lost);
  });

  it('is stopped by a tree', async () => {
    const tree = map.props.find((p) => p.kind === 'tree' && Math.abs(p.position.x) < 60 && p.position.z > 118 && p.position.z < 126)!;
    const { truck, run } = await rig({ x: tree.position.x, z: tree.position.z - 9, yaw: 0 }, 0.5);
    launch(truck, 8);
    run(2);
    expect(pos(truck).z).toBeLessThan(tree.position.z - 1.5);
    expect(Math.abs(truck.forwardSpeed)).toBeLessThan(3);
  });
});

describe('recovery and state', () => {
  it('recovers from a rollover to an upright safe pose', async () => {
    const { truck, run } = await rig();
    run(4, { throttle: 0.6 });
    run(3, { brake: 0.2 });
    const p = pos(truck);
    truck.body.setTranslation({ x: p.x, y: p.y + 1.6, z: p.z }, true);
    truck.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
    run(2);
    expect(truck.uprightness).toBeLessThan(0);
    truck.recover();
    run(2);
    expect(truck.uprightness).toBeGreaterThan(0.99);
    expect(truck.recoveries).toBe(1);
    expect(Math.hypot(truck.body.linvel().x, truck.body.linvel().z)).toBeLessThan(0.05);
    // The checkpoint has moved on from the original spawn.
    expect(pos(truck).z).toBeGreaterThan(-45 + 5);
  });

  it('never records a checkpoint in water, mud or on a prop', async () => {
    const { truck, run } = await rig({ x: 61, z: -40, yaw: 0 });
    const before = truck.safePose;
    run(6, { throttle: 0.7 });
    expect(truck.safePose).toEqual(before);
  });

  it('replays exactly from a captured state', async () => {
    const { world, truck } = await rig();
    const drive = (from: number, to: number): void => {
      for (let t = from; t < to; t++) world.step(new Map([['t', scriptedInput(t)]]));
    };
    drive(0, 300);
    const saved = truck.captureState();
    drive(300, 360);
    const first = pos(truck);
    truck.restoreState(saved);
    drive(300, 360);
    const again = pos(truck);
    const error = Math.hypot(first.x - again.x, first.y - again.y, first.z - again.z);
    report('replay error after 60 ticks', error, 'm');
    expect(error).toBeLessThan(0.001);
  });

  it('ignores malformed inputs', async () => {
    const { world, truck } = await rig();
    for (let i = 0; i < 60; i++) {
      world.step(new Map([['t', { ...NEUTRAL_INPUT, throttle: NaN, steer: Infinity, brake: -5 }]]));
    }
    expect(Number.isFinite(pos(truck).y)).toBe(true);
    expect(Math.abs(truck.forwardSpeed)).toBeLessThan(0.1);
  });
});
