/** Real ground, rivers and lakes in game space, ready for roads to be laid on. Slow parts are kept in the cache. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { CACHE } from './fetch.ts';
import { toGame } from './geo.ts';
import { Ground } from './ground.ts';
import { sinkLakes, type Lake } from './lakes.ts';
import { Obstacles } from './plan.ts';
import { GRID, RealHeights, RealLand, gameHeights, gameLand, type Grid } from './raster.ts';
import { layRivers, type River } from './rivers.ts';

export interface World {
  readonly grid: Grid;
  readonly ground: Ground;
  readonly land: Uint8Array;
  readonly lakes: Lake[];
  readonly lakeMask: Uint16Array;
  readonly rivers: River[];
}

export function worldGrid(): Grid {
  const [a, c] = [toGame(32.85, 76.1), toGame(28.45, 78.85)];
  const [x0, z0] = [Math.floor(a.x / 64) * 64, Math.floor(a.z / 64) * 64];
  return { x0, z0, width: Math.ceil((c.x - x0) / 64) * 4 + 1, height: Math.ceil((c.z - z0) / 64) * 4 + 1 };
}

export function openWorld(): World {
  const grid = worldGrid();
  const dir = new URL('game/', CACHE);
  mkdirSync(dir, { recursive: true });
  const key = `${grid.x0}_${grid.z0}_${grid.width}_${grid.height}`;
  const [h, l] = [new URL(`heights_${key}.f32`, dir), new URL(`land_${key}.u8`, dir)];
  if (!existsSync(h)) writeFileSync(h, Buffer.from(gameHeights(new RealHeights(), grid).buffer));
  if (!existsSync(l)) writeFileSync(l, gameLand(new RealLand(), grid));
  const raw = readFileSync(h);
  const ground = new Ground(grid, new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)));
  const land = new Uint8Array(readFileSync(l));
  const { lakes, mask } = sinkLakes(ground, land);
  return { grid, ground, land, lakes, lakeMask: mask, rivers: layRivers(ground) };
}

export function obstaclesOf({ grid, ground, lakes, lakeMask, rivers }: World): Obstacles {
  const o = new Obstacles(ground);
  for (let k = 0; k < lakeMask.length; k++) {
    if (!lakeMask[k]) continue;
    const { level } = lakes[lakeMask[k]! - 1]!;
    o.around(grid.x0 + (k % grid.width) * GRID, grid.z0 + Math.floor(k / grid.width) * GRID, 12, (c) => { o.water[c] = 3; o.level[c] = level; });
  }
  for (const r of rivers) {
    for (let i = 0; i < r.x.length; i++) {
      o.around(r.x[i]!, r.z[i]!, r.bed[i]! + 7, (c, d) => {
        const kind = d < r.half[i]! + 3 ? 1 : 2;
        if (o.water[c] !== 0 && !(kind === 1 && o.water[c] === 2)) return;
        o.water[c] = kind;
        o.level[c] = r.level[i]!;
      });
    }
  }
  return o;
}
