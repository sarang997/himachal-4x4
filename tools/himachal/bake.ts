/** Writes the Himachal world file that the game loads. Run `node tools/himachal/lay.ts` first, then this. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { BLOCK, BLOCK_SIZE, COARSE, encodeWorld, decodeWorld, type LakeData, type RoadData, type WorldData } from '../../packages/world/src/himachal/pack.ts';
import { cubic } from '../../packages/world/src/himachal/cubic.ts';
import { closeGaps, settleJoins } from './joins.ts';
import { readRoads } from './lay.ts';
import { GRID } from './raster.ts';
import { choosePlaces } from './towns.ts';
import { openWorld } from './world.ts';

/** Version of the world's content. Raise it whenever the ground or the roads change for players. */
const VERSION = 1;
/** Fine heights are kept this far from every road. */
const REACH = 900;

export function bake(): WorldData {
  const world = openWorld();
  const { grid, ground, land, lakes, lakeMask, rivers } = world;
  const roads = readRoads();
  closeGaps(roads, (line) => console.log(line));
  settleJoins(roads, (line) => console.log(line));
  const ratio = COARSE / GRID;
  const [width, height] = [(grid.width - 1) / ratio + 1, (grid.height - 1) / ratio + 1];

  // Coarse heights are averages, so that ridges between samples do not alias.
  const heights = new Float32Array(width * height);
  const cover = new Uint8Array(width * height);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let [sum, weight] = [0, 0];
      const votes = new Map<number, number>();
      for (let b = -3; b <= 3; b++) {
        for (let a = -3; a <= 3; a++) {
          const [p, q] = [i * ratio + a, j * ratio + b];
          if (p < 0 || q < 0 || p >= grid.width || q >= grid.height) continue;
          const w = (4 - Math.abs(a)) * (4 - Math.abs(b));
          const k = q * grid.width + p;
          sum += ground.heights[k]! * w;
          weight += w;
          votes.set(land[k]!, (votes.get(land[k]!) ?? 0) + w);
        }
      }
      heights[j * width + i] = Math.round((sum / weight) * 40) / 40;
      cover[j * width + i] = [...votes].sort((x, y) => y[1] - x[1])[0]![0];
    }
  }

  const blocksAcross = Math.ceil(((width - 1) * COARSE) / BLOCK_SIZE);
  const blocksDown = Math.ceil(((height - 1) * COARSE) / BLOCK_SIZE);
  const wanted = new Set<number>();
  for (const road of roads) {
    for (let i = 0; i < road.x.length; i += 8) {
      const [x, z] = [road.x[i]! - grid.x0, road.z[i]! - grid.z0];
      for (let b = Math.floor((z - REACH) / BLOCK_SIZE); b <= Math.floor((z + REACH) / BLOCK_SIZE); b++) {
        for (let a = Math.floor((x - REACH) / BLOCK_SIZE); a <= Math.floor((x + REACH) / BLOCK_SIZE); a++) {
          if (a < 0 || b < 0 || a >= blocksAcross || b >= blocksDown) continue;
          const [px, pz] = [Math.min(Math.max(x, a * BLOCK_SIZE), (a + 1) * BLOCK_SIZE), Math.min(Math.max(z, b * BLOCK_SIZE), (b + 1) * BLOCK_SIZE)];
          if (Math.hypot(px - x, pz - z) < REACH) wanted.add(b * blocksAcross + a);
        }
      }
    }
  }
  // Fine detail fades to nothing beside blocks that have none.
  const has = (a: number, b: number): boolean => a < 0 || b < 0 || a >= blocksAcross || b >= blocksDown || wanted.has(b * blocksAcross + a);
  const blocks = new Map<number, { heights: Float32Array; land: Uint8Array }>();
  const fade = 14;
  for (const number of [...wanted].sort((p, q) => p - q)) {
    const [a, b] = [number % blocksAcross, Math.floor(number / blocksAcross)];
    const open = { l: !has(a - 1, b), r: !has(a + 1, b), t: !has(a, b - 1), d: !has(a, b + 1), lt: !has(a - 1, b - 1), rt: !has(a + 1, b - 1), ld: !has(a - 1, b + 1), rd: !has(a + 1, b + 1) };
    const fine = new Float32Array(BLOCK * BLOCK);
    const kinds = new Uint8Array(BLOCK * BLOCK);
    for (let j = 0; j < BLOCK; j++) {
      for (let i = 0; i < BLOCK; i++) {
        const [p, q] = [Math.min(grid.width - 1, a * BLOCK + i), Math.min(grid.height - 1, b * BLOCK + j)];
        const [l, r, t, d] = [i, BLOCK - i, j, BLOCK - j];
        let gap = fade;
        if (open.l) gap = Math.min(gap, l);
        if (open.r) gap = Math.min(gap, r);
        if (open.t) gap = Math.min(gap, t);
        if (open.d) gap = Math.min(gap, d);
        if (open.lt) gap = Math.min(gap, Math.hypot(l, t));
        if (open.rt) gap = Math.min(gap, Math.hypot(r, t));
        if (open.ld) gap = Math.min(gap, Math.hypot(l, d));
        if (open.rd) gap = Math.min(gap, Math.hypot(r, d));
        const f = gap / fade;
        const k = q * grid.width + p;
        fine[j * BLOCK + i] = (ground.heights[k]! - cubic(heights, width, height, p / ratio, q / ratio)) * f * f * (3 - 2 * f);
        kinds[j * BLOCK + i] = land[k]!;
      }
    }
    blocks.set(number, { heights: fine, land: kinds });
  }

  const rows: number[][] = lakes.map(() => []);
  for (let j = 0; j < grid.height; j++) {
    for (let i = 0; i < grid.width;) {
      const lake = lakeMask[j * grid.width + i]!;
      let e = i;
      while (e < grid.width && lakeMask[j * grid.width + e] === lake) e++;
      if (lake) rows[lake - 1]!.push(j, i, e - 1);
      i = e;
    }
  }
  const stored: LakeData[] = lakes.map((l, i) => ({ level: l.level, rows: Int32Array.from(rows[i]!) }));
  const lines: RoadData[] = roads.map((r) => ({
    id: r.id, name: r.name, x: r.x, z: r.z, y: r.y, kind: r.kind, built: r.built, km: Float32Array.from(r.real),
    start: r.start ? [r.start.road, r.start.sample] : null, end: r.end ? [r.end.road, r.end.sample] : null,
  }));
  return {
    version: VERSION, x0: grid.x0, z0: grid.z0, width, height, heights, land: cover, blocks, blocksAcross, roads: lines,
    rivers: rivers.map((r) => ({ name: r.name, x: r.x, z: r.z, level: r.level, half: Float32Array.from(r.half), bed: Float32Array.from(r.bed) })),
    lakes: stored, places: choosePlaces(roads),
  };
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll(' ', '%20')}`) {
  const world = bake();
  const bytes = encodeWorld(world);
  const packed = gzipSync(bytes, { level: 9 });
  const out = new URL('../../apps/client/public/worlds/', import.meta.url);
  mkdirSync(out, { recursive: true });
  writeFileSync(new URL('himachal.world', out), packed);
  const back = decodeWorld(bytes);
  let worst = 0;
  for (let k = 0; k < back.heights.length; k++) worst = Math.max(worst, Math.abs(back.heights[k]! - world.heights[k]!));
  for (const [n, b] of back.blocks) for (let k = 0; k < b.heights.length; k++) worst = Math.max(worst, Math.abs(b.heights[k]! - world.blocks.get(n)!.heights[k]!));
  const kinds = new Map<string, number>();
  for (const p of world.places) kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + 1);
  console.log(`${world.width} × ${world.height} coarse, ${world.blocks.size} fine blocks, ${world.roads.length} roads, ${world.rivers.length} rivers, ${world.lakes.length} lakes, places ${JSON.stringify(Object.fromEntries(kinds))}`);
  console.log(`${(bytes.length / 1e6).toFixed(1)} MB, ${(packed.length / 1e6).toFixed(2)} MB compressed, worst height error ${worst.toFixed(3)} m`);
  console.log(world.places.map((p) => `${p.name} (${p.kind[0]})`).join(', '));
}
