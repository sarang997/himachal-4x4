import { followTrail, PROVING_LAP, RouteDriver, thereAndBack, type Waypoint } from '@switchback/sim';
import { headingAt, nearestSample } from '@switchback/world';
import type { Game } from './game.ts';
import type { RendererHandle } from './render/renderer.ts';

export interface BenchResult {
  backend: string;
  resolution: [number, number];
  warmupSeconds: number;
  measuredSeconds: number;
  frames: number;
  fpsMedian: number;
  intervalMs: { p50: number; p95: number; p99: number; max: number };
  /** Main-thread time per frame, including command submission. This is not GPU time. */
  cpuFrameMs: { p50: number; p95: number; p99: number };
  stallsOver50ms: number;
  ticks: number;
  droppedSeconds: number;
  laps: number;
  waypoint: number;
  resources: { geometries: number; textures: number };
  visibleThroughout: boolean;
}

/** For scripts that drive a real page. */
export const tools = { followTrail, nearestSample, headingAt, RouteDriver };

declare global {
  interface Window { __bench?: Promise<BenchResult>; __tour?: Promise<TourLap[]>; __game?: Game; __tools?: typeof tools; }
}

export interface TourLap {
  frames: number;
  seconds: number;
  /** Frames in which the ground under the truck was not at full detail. */
  coarseFrames: number;
  /** Fewest terrain tiles on screen or ready at any moment. 64 is the whole map. */
  fewestTiles: number;
  recoveries: number;
  stallsOver50ms: number;
  intervalMs: { p50: number; p95: number; max: number };
  /** Counted at the end of the lap, back where the last one ended. */
  resources: { geometries: number; attributes: number; textures: number; gpuMegabytes: number; heapMegabytes: number; tiles: number };
}

/** Drives the whole route up and down several times faster than life, watching for holes and leaks. */
export function startTour(game: Game, gfx: RendererHandle): void {
  const query = new URLSearchParams(location.search);
  const laps = Number(query.get('tour'));
  const pace = Number(query.get('pace') ?? 12);
  document.querySelector('.card')?.classList.add('gone');
  const driver = new RouteDriver(thereAndBack(game.map.trails[0]!), true);
  game.autopilot = (truck) => driver.drive(truck);
  window.__tour = new Promise((resolve) => {
    const done: TourLap[] = [];
    let intervals: number[] = [];
    let began = performance.now();
    let coarse = 0;
    let fewest = 64;
    let lap = 0;
    game.onFrame = (interval) => {
      intervals.push(interval);
      game.fastForward(pace - 1, false);
      const terrain = game.terrain;
      if (terrain) {
        if (terrain.underfoot !== 0) coarse++;
        fewest = Math.min(fewest, terrain.shown[0] + terrain.shown[1] + terrain.shown[2]);
      }
      if (driver.laps === lap) return;
      lap = driver.laps;
      const sorted = [...intervals].sort((a, b) => a - b);
      const at = (q: number): number => sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)] ?? 0;
      const { memory } = gfx.renderer.info;
      const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
      done.push({
        frames: sorted.length, seconds: (performance.now() - began) / 1000, coarseFrames: coarse, fewestTiles: fewest, recoveries: game.drive.truck?.recoveries ?? 0,
        stallsOver50ms: sorted.filter((v) => v > 50).length, intervalMs: { p50: at(0.5), p95: at(0.95), max: at(1) },
        resources: {
          geometries: memory.geometries, attributes: memory.attributes, textures: memory.textures, gpuMegabytes: memory.total / 2 ** 20, heapMegabytes: heap / 2 ** 20, tiles: terrain?.loaded ?? 0,
        },
      });
      console.info('Lap', JSON.stringify(done.at(-1)));
      intervals = [];
      began = performance.now();
      coarse = 0;
      if (done.length < laps) return;
      game.onFrame = null;
      resolve(done);
    };
  });
}

/** The proving lap, or part of a valley trail: `route` picks which, `from` and `to` are metres along it, and `speed` is in m/s. */
function chooseRoute(game: Game, query: URLSearchParams): readonly Waypoint[] {
  const trail = game.map.trails[query.get('route') === 'shortcut' ? 1 : 0];
  if (!trail) return PROVING_LAP;
  const from = Number(query.get('from') ?? 20);
  const to = Number(query.get('to') ?? trail.count - 1);
  const h = headingAt(trail, from);
  game.drive.truck?.placeAt({ x: trail.x[from]!, z: trail.z[from]!, yaw: Math.atan2(h.x, h.z) + (to < from ? Math.PI : 0) });
  return followTrail(trail, Number(query.get('speed') ?? 14), { from, to });
}

/** Drives a route and records every frame. Compiled only into dev and bench builds. */
export function startBench(game: Game, gfx: RendererHandle): void {
  const query = new URLSearchParams(location.search);
  const warmup = Number(query.get('warmup') ?? 5);
  const seconds = Number(query.get('seconds') ?? 30);
  document.querySelector('.card')?.classList.add('gone');
  const driver = new RouteDriver(chooseRoute(game, query), true);
  game.autopilot = (truck) => driver.drive(truck);
  game.fastForward(Number(query.get('skip') ?? 0));
  window.__bench = new Promise((resolve) => {
    const intervals: number[] = [];
    const cpu: number[] = [];
    const began = performance.now();
    let startTick = 0;
    let startDropped = 0;
    let visible = !document.hidden;
    document.addEventListener('visibilitychange', () => { visible = false; });
    game.onFrame = (interval, cpuMs) => {
      const elapsed = (performance.now() - began) / 1000;
      if (elapsed < warmup) {
        startTick = game.drive.clock.tick;
        startDropped = game.drive.clock.droppedSeconds;
        return;
      }
      intervals.push(interval);
      cpu.push(cpuMs);
      if (elapsed < warmup + seconds) return;
      game.onFrame = null;
      const a = [...intervals].sort((x, y) => x - y);
      const c = [...cpu].sort((x, y) => x - y);
      const at = (s: number[], q: number): number => s[Math.max(0, Math.ceil(s.length * q) - 1)] ?? 0;
      const { memory } = gfx.renderer.info;
      resolve({
        backend: gfx.backend,
        resolution: [gfx.renderer.domElement.width, gfx.renderer.domElement.height],
        warmupSeconds: warmup,
        measuredSeconds: seconds,
        frames: a.length,
        fpsMedian: 1000 / at(a, 0.5),
        intervalMs: { p50: at(a, 0.5), p95: at(a, 0.95), p99: at(a, 0.99), max: at(a, 1) },
        cpuFrameMs: { p50: at(c, 0.5), p95: at(c, 0.95), p99: at(c, 0.99) },
        stallsOver50ms: a.filter((v) => v > 50).length,
        ticks: game.drive.clock.tick - startTick,
        droppedSeconds: game.drive.clock.droppedSeconds - startDropped,
        laps: driver.laps,
        waypoint: driver.index,
        resources: { geometries: memory.geometries, textures: memory.textures },
        visibleThroughout: visible,
      });
    };
  });
}
