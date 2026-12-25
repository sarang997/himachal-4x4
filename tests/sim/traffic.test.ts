import { beforeAll, describe, expect, it } from 'vitest';
import { F, highwayLap, initPhysics, Mode, NEUTRAL_INPUT, rotate, RouteDriver, SimWorld, STEP_SECONDS, yawOf, type ControlInput, type Vehicle } from '@switchback/sim';
import { getMap, headingAt, heightAt, type SpawnPad } from '@switchback/world';
import { report } from './helpers.ts';

const map = getMap('valley')!;
const highway = map.highway!;
const { road, lane, portals } = highway;

beforeAll(initPhysics);

/** Pad in a lane. `way` 1 faces higher samples. */
function lanePad(i: number, way: 1 | -1, aside = way * lane): SpawnPad {
  const h = headingAt(road, i);
  return { x: road.x[i]! + h.z * aside, z: road.z[i]! - h.x * aside, yaw: Math.atan2(h.x * way, h.z * way) };
}

/** Gap between two boxes seen from above, or a negative depth where they overlap. */
function clearance(a: Vehicle, b: Vehicle): number {
  const axes = [a, b].flatMap((v) => [rotate(v.rotation, { x: 0, y: 0, z: 1 }), rotate(v.rotation, { x: 1, y: 0, z: 0 })]);
  const reach = (v: Vehicle, n: { x: number; z: number }): number => {
    const f = rotate(v.rotation, { x: 0, y: 0, z: 1 });
    const r = rotate(v.rotation, { x: 1, y: 0, z: 0 });
    return Math.abs(f.x * n.x + f.z * n.z) * (v.kind.length / 2) + Math.abs(r.x * n.x + r.z * n.z) * (v.kind.width / 2);
  };
  return Math.max(...axes.map((n) => Math.abs((a.position.x - b.position.x) * n.x + (a.position.z - b.position.z) * n.z) - reach(a, n) - reach(b, n)));
}

const run = (world: SimWorld, seconds: number, input: ControlInput = { ...NEUTRAL_INPUT, handbrake: true }, each?: (tick: number) => void): void => {
  for (let i = 0; i < seconds * 60; i++) {
    world.step(new Map([['a', input]]));
    each?.(i);
  }
};

/** Leaves one vehicle on the road, `behind` metres before a sample, and hides the rest in the tunnel. */
function only(world: SimWorld, name: string, i: number, behind: number, speed: number): Vehicle {
  const traffic = world.traffic!;
  const chosen = traffic.vehicles.find((v) => v.name === name)!;
  for (const v of [...traffic.vehicles]) if (v !== chosen) traffic.vehicles.splice(traffic.vehicles.indexOf(v), 1);
  const state = new Float32Array(chosen.state.length);
  state.set([0, i - chosen.way * behind, speed]);
  traffic.restoreOne(chosen, state);
  return chosen;
}

describe('the highway', () => {
  it('is smooth to drive and climbs no more than a mountain road does', () => {
    let steepest = 0;
    for (let i = 10; i < road.count; i++) steepest = Math.max(steepest, Math.abs(road.y[i]! - road.y[i - 10]!) / 10);
    report('highway length', road.length, 'm');
    report('steepest 10 m of highway', steepest * 100, '%');
    expect(steepest).toBeLessThan(0.11);
  });

  it('carries a truck through the tunnel at full speed, both ways', () => {
    for (const [i, way] of [[portals[0] + 26, -1], [portals[1] - 26, 1]] as const) {
      const world = new SimWorld(map);
      world.traffic!.vehicles.length = 0;
      const truck = world.addTruck('a', lanePad(i, way));
      const { placements } = truck;
      let before = 0;
      let after = 0;
      let x = 0;
      let height = 0;
      run(world, 5.5, { ...NEUTRAL_INPUT, throttle: 0.7 }, () => {
        if (truck.placements === placements) before = truck.forwardSpeed;
        else if (!after) {
          after = truck.forwardSpeed;
          x = truck.body.translation().x;
          height = truck.body.translation().y - road.y[way === 1 ? portals[0] + 5 : portals[1] - 5]!;
        }
      });
      expect(truck.placements).toBe(placements + 1);
      expect(after).toBeGreaterThan(5);
      expect(Math.abs(after - before)).toBeLessThan(0.5);
      expect(way === 1 ? x < -390 : x > 415).toBe(true);
      expect(height).toBeGreaterThan(0.2);
      expect(height).toBeLessThan(0.9);
      expect(truck.forwardSpeed).toBeGreaterThan(5);
      world.dispose();
    }
  });

  it('can be driven right round in either direction, over the bridge and through the tunnel', () => {
    for (const way of [1, -1] as const) {
      const world = new SimWorld(map);
      world.traffic!.vehicles.length = 0;
      const truck = world.addTruck('a', lanePad(way === 1 ? portals[0] + 24 : portals[1] - 24, way));
      const driver = new RouteDriver(highwayLap(highway, way, 13), true);
      let ticks = 0;
      let widest = 0;
      let onBridge = false;
      while (driver.laps < 1 && ticks < 60 * 260) {
        world.step(new Map([['a', driver.drive(truck)]]));
        ticks++;
        const p = truck.body.translation();
        let nearest = Infinity;
        for (let i = Math.max(0, portals[0]); i < portals[1]; i += 2) nearest = Math.min(nearest, Math.hypot(road.x[i]! - p.x, road.z[i]! - p.z));
        if (nearest < 30) widest = Math.max(widest, nearest);
        const above = p.y - heightAt(map, p.x, p.z);
        if (above > 2.5 && !onBridge) onBridge = true;
        expect(truck.uprightness).toBeGreaterThan(0.85);
      }
      report(`lap of the highway, ${way === 1 ? 'up' : 'down'}`, ticks / 60, 's');
      report('furthest from the middle', widest, 'm');
      expect(driver.laps).toBe(1);
      expect(onBridge).toBe(true);
      // The truck is 1.9 m wide and the tarmac ends at 3.6 m.
      expect(widest).toBeLessThan(3.6);
      expect(truck.recoveries).toBe(0);
      world.dispose();
    }
  });

  it('puts a truck that recovers on the bridge back on the road before it', () => {
    const world = new SimWorld(map);
    world.traffic!.vehicles.length = 0;
    const truck = world.addTruck('a', lanePad(highway.bridge[0] - 60, 1));
    const driver = new RouteDriver(highwayLap(highway, 1, 9).filter((p) => p.z > road.z[highway.bridge[0] - 56]!));
    const middle = (road.z[highway.bridge[0]]! + road.z[highway.bridge[1]]!) / 2;
    for (let i = 0; i < 60 * 30 && truck.body.translation().z < middle; i++) world.step(new Map([['a', driver.drive(truck)]]));
    expect(truck.body.translation().z).toBeGreaterThan(middle);
    truck.recover();
    run(world, 2);
    const p = truck.body.translation();
    expect(p.z).toBeLessThan(road.z[highway.bridge[0]]! + 1);
    expect(Math.abs(p.y - road.y[highway.bridge[0]]!)).toBeLessThan(1.6);
    expect(truck.uprightness).toBeGreaterThan(0.97);
    world.dispose();
  });
});

describe('traffic', () => {
  it('flows for five minutes without touching, stalling or cornering too fast', () => {
    const world = new SimWorld(map);
    const { vehicles } = world.traffic!;
    const driven = vehicles.map(() => 0);
    let closest = Infinity;
    let who = '';
    const sideways: Record<string, number> = {};
    let hardest = 0;
    const yaws = vehicles.map((v) => yawOf(v.rotation));
    const speeds = vehicles.map((v) => v.speed);
    const began = performance.now();
    let measuring = 0;
    run(world, 300, NEUTRAL_INPUT, (tick) => {
      const now = performance.now();
      vehicles.forEach((v, i) => {
        driven[i]! += v.speed * STEP_SECONDS;
        hardest = Math.max(hardest, (speeds[i]! - v.speed) / STEP_SECONDS);
        speeds[i] = v.speed;
      });
      if (tick % 10 === 0) {
        vehicles.forEach((v, i) => {
          const yaw = yawOf(v.rotation);
          const turn = Math.atan2(Math.sin(yaw - yaws[i]!), Math.cos(yaw - yaws[i]!));
          if (v.s > 20 && v.s < road.length - 20) sideways[v.name] = Math.max(sideways[v.name] ?? 0, (Math.abs(turn) * v.speed) / (10 * STEP_SECONDS));
          yaws[i] = yaw;
          for (const o of vehicles.slice(i + 1)) {
            const gap = clearance(v, o);
            if (gap < closest) {
              closest = gap;
              who = `${v.name} ${v.s.toFixed(0)} and ${o.name} ${o.s.toFixed(0)}`;
            }
          }
        });
      }
      measuring += performance.now() - now;
    });
    report('vehicles on the highway', vehicles.length, '');
    report('average traffic speed', (driven.reduce((a, b) => a + b) / vehicles.length / 300) * 3.6, 'km/h');
    report(`closest any two came (${who})`, closest, 'm');
    for (const [name, a] of Object.entries(sideways)) report(`hardest cornering, ${name}`, a, 'm/s²');
    report('hardest braking in free traffic', hardest, 'm/s²');
    report('one tick with traffic and nobody near', (performance.now() - began - measuring) / 18000, 'ms');
    expect(Math.min(...driven)).toBeGreaterThan(1400);
    expect(closest).toBeGreaterThan(0.1);
    for (const v of vehicles) expect(sideways[v.name], v.name).toBeLessThan(v.kind.lean * 1.5);
    expect(hardest).toBeLessThan(4);
    world.dispose();
  });

  it('stops behind a truck parked in its lane, then goes around it', () => {
    for (const name of ['bus', 'car', 'lorry', 'jeep', 'pickup', 'bike']) {
      const world = new SimWorld(map);
      const at = 650;
      const probe = world.traffic!.vehicles.find((v) => v.name === name)!;
      const truck = world.addTruck('a', lanePad(at, probe.way));
      const v = only(world, name, at, 70, 9);
      let gap = Infinity;
      let stoppedAt = 0;
      let passedAt = 0;
      run(world, 40, { ...NEUTRAL_INPUT, handbrake: true }, (tick) => {
        const ahead = (at - v.s) * v.way;
        if (ahead > 0 && Math.abs(v.state[F.aside]!) < 0.4) gap = Math.min(gap, ahead - v.kind.length / 2 - 2.05);
        if (!stoppedAt && v.speed < 0.1) stoppedAt = tick / 60;
        if (!passedAt && ahead < -10) passedAt = tick / 60;
      });
      report(`${name}: seconds from stopping to being past`, passedAt - stoppedAt, 's');
      report(`${name}: gap left to a parked truck`, gap, 'm');
      expect(v.mode).toBe(Mode.Lane);
      expect(gap).toBeGreaterThan(1);
      expect(passedAt).toBeGreaterThan(0);
      expect(Math.abs(v.state[F.aside]!)).toBeLessThan(0.05);
      const moved = Math.hypot(truck.body.translation().x - lanePad(at, probe.way).x, truck.body.translation().z - lanePad(at, probe.way).z);
      expect(moved).toBeLessThan(0.3);
      world.dispose();
    }
  });

  it('trades momentum in a crash: a car is thrown, a bus hardly moves, and both carry on afterwards', () => {
    const results: Record<string, { lost: number; gained: number }> = {};
    for (const name of ['car', 'bus']) {
      const world = new SimWorld(map);
      const probe = world.traffic!.vehicles.find((v) => v.name === name)!;
      const at = 650;
      const v = only(world, name, at, 0, 0);
      const truck = world.addTruck('a', lanePad(at - probe.way * 40, probe.way));
      const input = { ...NEUTRAL_INPUT, throttle: 1 };
      let speed = 0;
      let after = 0;
      let gained = 0;
      let hit = -1;
      run(world, 8, input, (tick) => {
        if (hit < 0) {
          // Holds it still until it is struck.
          if (v.mode === Mode.Lane) { v.state[F.v] = 0; speed = truck.forwardSpeed; } else hit = tick;
        } else if (tick === hit + 12) {
          after = truck.forwardSpeed;
          gained = Math.hypot(v.state[F.pose + 7]!, v.state[F.pose + 9]!);
        }
      });
      expect(hit).toBeGreaterThan(0);
      results[name] = { lost: speed - after, gained };
      report(`${name}: truck speed before the crash`, speed * 3.6, 'km/h');
      report(`${name}: speed the truck lost`, (speed - after) * 3.6, 'km/h');
      report(`${name}: speed the ${name} gained`, gained * 3.6, 'km/h');
      // Clear off, and it sorts itself out.
      truck.placeAt(map.spawns[0]!);
      run(world, 40);
      expect(v.mode).toBe(Mode.Lane);
      expect(v.speed).toBeGreaterThan(3);
      world.dispose();
    }
    expect(results.car!.gained).toBeGreaterThan(results.bus!.gained * 2);
    expect(results.bus!.lost).toBeGreaterThan(results.car!.lost);
  });

  it('replays identically from a captured state, collision included', () => {
    const world = new SimWorld(map);
    const probe = world.traffic!.vehicles.find((v) => v.name === 'car')!;
    const v = only(world, 'car', 650, 0, 0);
    const truck = world.addTruck('a', lanePad(650 - probe.way * 25, probe.way));
    const input = { ...NEUTRAL_INPUT, throttle: 1 };
    const hold = (): void => { if (v.mode === Mode.Lane) v.state[F.v] = 0; };
    for (let i = 0; i < 600 && Math.hypot(truck.body.translation().x - v.position.x, truck.body.translation().z - v.position.z) > 6; i++) run(world, 1 / 60, input, hold);
    const [saved, savedTruck] = [world.traffic!.capture(), truck.captureState()];
    run(world, 1.5, input);
    const [first, firstTruck] = [world.traffic!.capture(), truck.captureState()];
    expect(v.mode).toBe(Mode.Loose);
    world.traffic!.restore(saved);
    truck.restoreState(savedTruck);
    run(world, 1.5, input);
    const second = world.traffic!.capture();
    const p = truck.captureState();
    report('replay error of a struck car', Math.hypot(first[F.pose]! - second[F.pose]!, first[F.pose + 2]! - second[F.pose + 2]!), 'm');
    report('replay error of the truck that hit it', Math.hypot(firstTruck[0]! - p[0]!, firstTruck[2]! - p[2]!), 'm');
    expect(Math.hypot(first[F.pose]! - second[F.pose]!, first[F.pose + 2]! - second[F.pose + 2]!)).toBeLessThan(0.05);
    world.dispose();
  });
});
