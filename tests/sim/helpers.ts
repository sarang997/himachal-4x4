import { getMap, headingAt, Surface, type GameMap, type SpawnPad, type Trail, type ValleyMap } from '@switchback/world';
import { initPhysics, NEUTRAL_INPUT, rotate, SimWorld, TUNING, WHEEL_STRIDE, X, type ControlInput, type Truck } from '@switchback/sim';

export const map = getMap('proving-ground')!;
export const valley = getMap('valley') as ValleyMap;
export const [main, shortcut] = valley.trails as [Trail, Trail];

/** A spot on a trail, facing up it. */
export const pad = (trail: Trail, i: number, back = false): SpawnPad => {
  const h = headingAt(trail, i);
  return { x: trail.x[i]!, z: trail.z[i]!, yaw: Math.atan2(h.x, h.z) + (back ? Math.PI : 0) };
};

/** Stretches of deep mud on the shortcut, by trail sample. */
export const bogs = (() => {
  const found: { from: number; to: number }[] = [];
  for (let i = 0; i < shortcut.count; i++) {
    if (valley.surfaceAt(shortcut.x[i]!, shortcut.z[i]!) !== Surface.Bog) continue;
    const last = found[found.length - 1];
    if (last && i - last.to < 4) last.to = i;
    else found.push({ from: i, to: i });
  }
  return found;
})();

export interface Rig {
  world: SimWorld;
  truck: Truck;
  run: (seconds: number, input?: Partial<ControlInput>, each?: () => void) => void;
  until: (done: () => boolean, maxSeconds: number, input?: Partial<ControlInput>) => boolean;
}

/** One truck, settled at `spawn`. */
export async function rig(spawn: SpawnPad = map.spawns[1]!, settleSeconds = 1.5, on: GameMap = map): Promise<Rig> {
  await initPhysics();
  const world = new SimWorld(on);
  const truck = world.addTruck('t', spawn);
  const step = (input: Partial<ControlInput>): void => world.step(new Map([['t', { ...NEUTRAL_INPUT, ...input }]]));
  const run: Rig['run'] = (seconds, input = {}, each) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      step(input);
      each?.();
    }
  };
  const until: Rig['until'] = (done, maxSeconds, input = {}) => {
    for (let i = 0; i < maxSeconds * 60; i++) {
      if (done()) return true;
      step(input);
    }
    return done();
  };
  run(settleSeconds);
  return { world, truck, run, until };
}

/** Sets a truck rolling at `speed` m/s with its wheels already turning. */
export function launch(truck: Truck, speed: number): void {
  const state = truck.captureState();
  const f = rotate({ x: state[3]!, y: state[4]!, z: state[5]!, w: state[6]! }, { x: 0, y: 0, z: 1 });
  state[7] = f.x * speed;
  state[8] = f.y * speed;
  state[9] = f.z * speed;
  for (let i = 0; i < 4; i++) state[X.wheels + i * WHEEL_STRIDE + 2] = speed / TUNING.tyreRadius;
  truck.restoreState(state);
}

/** Prints a measured value so that test logs double as a handling record. */
export function report(label: string, value: number, unit: string): void {
  console.log(`[measured] ${label}: ${value.toFixed(3)} ${unit}`);
}

/** Small seeded generator, so that simulated network jitter repeats exactly. */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
