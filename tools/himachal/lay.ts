/** Lays every road, several at a time. Run `node tools/himachal/lay.ts`, or name one route to lay just that. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CACHE } from './fetch.ts';
import { claim, layRoute, layTrail, type Road } from './network.ts';
import { guideTrail, TRAILS } from './trails.ts';
import { obstaclesOf, openWorld } from './world.ts';

/** Routes that can be laid at the same time, each group after the one before. */
const STAGES = [['trunk'], ['rohtang', 'shimla', 'parvati', 'kangra'], ['atal', 'kinnaur', 'naggar', 'kibber'], ['koksar', 'sangla', 'kalpa']] as const;
export const ORDER: readonly string[] = STAGES.flat();

const HERE = new URL('./', import.meta.url);
/** Changes whenever the way roads are laid does. */
const stamp = createHash('sha1').update(['geo', 'ground', 'lakes', 'network', 'osm', 'plan', 'raster', 'rivers', 'routes', 'world'].map((f) => readFileSync(new URL(`${f}.ts`, HERE), 'utf8')).join()).digest('hex').slice(0, 10);
const dir = new URL('roads/', CACHE);
const fileOf = (id: string): URL => new URL(`${id}-${stamp}.json`, dir);

const pack = (road: Road): string => JSON.stringify(road, (_, v: unknown) => (ArrayBuffer.isView(v) ? Array.from(v as unknown as number[], (n) => Math.round(n * 1000) / 1000) : v));
function unpack(text: string): Road {
  const r = JSON.parse(text) as Record<string, unknown> & { guide: { x: number[]; z: number[] } };
  for (const key of ['x', 'z', 'y', 'real', 'guideReal']) r[key] = Float64Array.from(r[key] as number[]);
  for (const key of ['kind', 'built']) r[key] = Uint8Array.from(r[key] as number[]);
  return { ...r, guide: { x: Float64Array.from(r.guide.x), z: Float64Array.from(r.guide.z) } } as unknown as Road;
}

/** Trails depend on the roads and on how they themselves are found. */
const trailStamp = createHash('sha1').update(stamp + readFileSync(new URL('trails.ts', HERE), 'utf8')).digest('hex').slice(0, 10);
const trailFile = (id: string): URL => new URL(`trail-${id}-${trailStamp}.json`, dir);

/** Roads and then trails laid so far, in a fixed order so that joins keep pointing at the right one. */
export function readRoads(trails = true): Road[] {
  const roads = ORDER.map((id) => fileOf(id));
  return [...roads, ...(trails ? TRAILS.map((t) => trailFile(t.id)) : [])].filter((f) => existsSync(f)).map((f) => unpack(readFileSync(f, 'utf8')));
}

const run = (args: readonly string[]): Promise<void> => new Promise((done, fail) => {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args], { stdio: 'inherit' });
  child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${args.join(' ')} could not be laid`))));
});

async function layAll(): Promise<void> {
  mkdirSync(dir, { recursive: true });
  openWorld();
  for (const stage of STAGES) {
    await Promise.all(stage.filter((id) => !existsSync(fileOf(id))).map((id) => run([id])));
  }
  const left = TRAILS.filter((t) => !existsSync(trailFile(t.id))).map((t) => t.id);
  await Promise.all([0, 1, 2, 3].map((k) => left.filter((_, i) => i % 4 === k)).filter((ids) => ids.length > 0).map((ids) => run(['trails', ...ids])));
}

/** Trails do not see each other, so that laying them in any order gives the same result. */
function laySome(ids: readonly string[]): void {
  const world = openWorld();
  const obstacles = obstaclesOf(world);
  const roads = readRoads(false);
  roads.forEach((road, i) => claim(road, i + 1, obstacles));
  const planning = world.ground.smoothed(2);
  for (const spec of TRAILS.filter((t) => ids.includes(t.id))) {
    try {
      const { line, join } = guideTrail(spec, planning, obstacles, roads);
      writeFileSync(trailFile(spec.id), pack(layTrail(spec, line, join, world.ground, obstacles, roads, (text) => console.log(text))));
    } catch (error) {
      console.log(`${spec.id.padEnd(10)} left out: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll(' ', '%20')}`) {
  const id = process.argv[2];
  if (!id) await layAll();
  else if (id === 'trails') laySome(process.argv.slice(3));
  else {
    const world = openWorld();
    const obstacles = obstaclesOf(world);
    const stage = STAGES.findIndex((s) => (s as readonly string[]).includes(id));
    // Only roads from earlier stages count, so that the result does not depend on timing.
    const before = STAGES.slice(0, stage).flat().map((r) => unpack(readFileSync(fileOf(r), 'utf8')));
    before.forEach((road, i) => claim(road, i + 1, obstacles));
    const road = layRoute(id, world.ground, obstacles, before, (line) => console.log(line));
    writeFileSync(fileOf(id), pack(road));
  }
}
