import { performance } from 'node:perf_hooks';
import { initPhysics, RouteDriver, SimWorld, thereAndBack } from '@switchback/sim';
import { getMap, headingAt } from '@switchback/world';
import { percentile } from '../apps/server/src/tick-loop.ts';

/** Steps four trucks as fast as possible, two on each route through the valley, and reports the cost of each step. */
export async function benchSimulation(ticks = 60 * 120, warmupTicks = 600) {
  await initPhysics();
  const map = getMap('valley')!;
  const world = new SimWorld(map);
  const drivers = map.spawns.map((_, i) => {
    const trail = map.trails[i % 2]!;
    const from = 14 + i * 5;
    const h = headingAt(trail, from);
    const offset = i < 2 ? -1.6 : 1.6;
    const truck = world.addTruck(`t${i}`, { x: trail.x[from]! + h.z * offset, z: trail.z[from]! - h.x * offset, yaw: Math.atan2(h.x, h.z) });
    return { truck, driver: new RouteDriver(thereAndBack(trail, { from, aside: -offset }), true) };
  });
  const samples = new Float64Array(ticks);
  const inputs = new Map();
  for (let t = -warmupTicks; t < ticks; t++) {
    for (const { truck, driver } of drivers) inputs.set(truck.id, driver.drive(truck));
    const start = performance.now();
    world.step(inputs);
    if (t >= 0) samples[t] = performance.now() - start;
  }
  samples.sort();
  const result = {
    trucks: drivers.length,
    ticks,
    stepMs: { p50: percentile(samples, 0.5), p95: percentile(samples, 0.95), p99: percentile(samples, 0.99), max: samples[ticks - 1] },
    recoveries: drivers.reduce((n, d) => n + d.truck.recoveries, 0),
    lapsCompleted: drivers.map((d) => d.driver.laps),
  };
  world.dispose();
  return result;
}
