import { highwaySolids, layHighway, type Highway } from './highway.ts';
import { layRoadside, levelled, roadsideSolids, terraces, type Placement, type Terrace } from './roadside.ts';
import { hash2, lerp, smoothstep, valueNoise } from './noise.ts';
import { Surface, type SurfaceId } from './surfaces.ts';
import { heightAt } from './terrain.ts';
import { distance, headingAt, layTrail, limitClimb, nearestSample, smooth, type Trail } from './trail.ts';
import type { BarrelProp, BoxProp, Checkpoint, GameMap, StaticProp } from './types.ts';

const SIZE = 1024;
const HALF = SIZE / 2;
const N = SIZE + 1;
const SEED = 2718;

/** Edge length of a terrain tile in metres. */
export const CHUNK_SIZE = 128;

/** Named places in the valley. North is +Z, uphill from camp to the lookout. */
export const VALLEY = {
  camp: { x: 60, z: -408, radius: 30 },
  lookout: { x: -112, z: 424, radius: 19 },
  /** Fire lookout. The last bend of the road circles it. */
  tower: { x: -127, z: 401, halfBase: 3.1 },
} as const;

/** Half the width of the main road, which leaves room to drive side by side. */
const ROAD = 3.7;
const SHORTCUT = 2.9;

const MAIN_ROUTE = [
  [60, -424], [60, -396], [52, -366], [24, -336], [-22, -318], [-58, -292], [-62, -258], [-34, -234], [-10, -214], [-2, -190],
  [2, -166], [4, -140], [12, -116], [48, -96], [106, -84], [160, -62], [214, -54], [262, -34], [296, -8], [300, 20], [276, 42],
  [226, 48], [168, 44], [112, 62], [52, 78], [-8, 74], [-68, 86], [-128, 108], [-182, 112], [-222, 128], [-238, 156], [-218, 180],
  [-168, 184], [-112, 196], [-54, 190], [4, 204], [66, 222], [128, 220], [186, 236], [236, 258], [252, 288], [226, 316],
  [176, 324], [122, 340], [66, 336], [10, 348], [-44, 342], [-98, 350], [-146, 362], [-176, 386], [-170, 416], [-136, 432], [-102, 428], [-86, 404],
] as const;

const SHORTCUT_ROUTE = [
  [8, -126], [-24, -108], [-72, -104], [-118, -86], [-170, -84], [-222, -66], [-266, -36], [-284, 2], [-262, 34], [-216, 40],
  [-176, 52], [-180, 78], [-216, 92], [-240, 112], [-240, 142],
] as const;

/** Creek course and water level at intervals of 64 m, flowing from +X to -X. */
const CREEK_Z = [-268, -262, -244, -230, -236, -222, -206, -196, -198, -190, -176, -182, -204, -214, -200, -206, -216] as const;
const CREEK_DEPTH = 0.95;
const FORD_DEPTH = 0.36;

export interface ValleyData {
  readonly heights: Float32Array;
  readonly surfaces: Uint8Array;
  /** Metres to the middle of the nearest road, up to `TRAIL_REACH`. */
  readonly trailDistance: Float32Array;
  readonly props: StaticProp[];
  readonly trails: Trail[];
  readonly highway: Highway;
  readonly roadside: readonly Placement[];
  readonly checkpoints: Checkpoint[];
  readonly barrels: BarrelProp[];
  /** Indexed by whole metres from the -X edge. */
  readonly creek: { readonly z: Float64Array; readonly level: Float64Array; readonly half: Float64Array };
}

export interface ValleyMap extends GameMap {
  readonly data: ValleyData;
}

export const TRAIL_REACH = 26;
/** Place of the highway in the list of roads to carve, after the two trails. */
const PAVED = 2;

const abs = Math.abs;
const index = (ix: number, iz: number): number => iz * N + ix;

function layCreek(): ValleyData['creek'] {
  const z = new Float64Array(N);
  const level = new Float64Array(N);
  const half = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / 64;
    const k = Math.min(CREEK_Z.length - 2, Math.floor(t));
    const f = t - k;
    z[i] = lerp(CREEK_Z[k]!, CREEK_Z[k + 1]!, f * f * (3 - 2 * f)) + (valueNoise(i / 19, 4, SEED + 50) - 0.5) * 7;
    level[i] = 10.2 + (i - HALF) * 0.0085;
    half[i] = 3.9 + valueNoise(i / 26, 9, SEED + 51) * 2.6;
  }
  smooth(z, 9, 2);
  return { z, level, half };
}

/** Value noise on a turned lattice, so that its grain does not line up with the map. */
const folds = (x: number, z: number, scale: number, seed: number): number => valueNoise((0.8 * x + 0.6 * z) / scale + 31.7, (0.8 * z - 0.6 * x) / scale + 11.3, seed);

/** The land before water and roads shape it. Defined beyond the map too, for the view from the ridge. */
export function wild(x: number, z: number): number {
  const warp = (valueNoise(x / 150, z / 150, SEED + 1) - 0.5) * 64;
  const t = Math.min(1, Math.max(0, (z + warp + 92) / 440));
  const slope = 0.68 * t + 0.32 * t * t * (3 - 2 * t);
  const onMountain = smoothstep(0, 0.16, t);
  let h = 13 + 142 * slope + x * 0.0085 * (1 - onMountain);

  // Shoulders, gullies and smaller folds, which grow with the mountain.
  const vigour = lerp(0.24, 1, onMountain);
  const bendX = x + (folds(x, z, 41, SEED + 30) - 0.5) * 34 + (folds(x, z, 13, SEED + 31) - 0.5) * 9;
  const bendZ = z + (folds(x, z, 41, SEED + 32) - 0.5) * 34 + (folds(x, z, 13, SEED + 33) - 0.5) * 9;
  h += (folds(bendX, bendZ, 104, SEED + 2) - 0.5) * 31 * vigour;
  h += (folds(bendX, bendZ, 43, SEED + 3) - 0.5) * 11 * vigour;
  h += (folds(x, z, 13, SEED + 4) - 0.5) * 2.2 * vigour;
  // Crags break through where the mountain is steepest.
  const crag = smoothstep(0.62, 0.71, folds(bendX, bendZ, 62, SEED + 5) * 0.86 + folds(x, z, 8, SEED + 6) * 0.14);
  h += crag * onMountain * (1 - smoothstep(0.82, 1, t)) * (6 + folds(x, z, 11, SEED + 34) * 5);

  // The saddle dips between two summits, and the ground falls away behind the ridge.
  const saddle = distance(x, z, 214, 312);
  h -= 13 * (1 - smoothstep(20, 110, saddle));
  h += 30 * (1 - smoothstep(20, 150, distance(x, z, 330, 400)));
  h += 20 * (1 - smoothstep(10, 95, distance(x, z, VALLEY.lookout.x, VALLEY.lookout.z)));
  h -= smoothstep(456, 620, z) * 58;

  // Valley walls keep everyone in without looking like a fence.
  const side = smoothstep(318, 540, abs(x) + (folds(x, z, 90, SEED + 7) - 0.5) * 120);
  h += side * (96 + folds(bendX, bendZ, 70, SEED + 8) * 60) * (1 - slope * 0.55);
  h += smoothstep(432, 560, -z + (folds(x, z, 60, SEED + 9) - 0.5) * 60) * (74 + folds(bendX, bendZ, 64, SEED + 10) * 40);
  // Higher country beyond the edge of the map.
  const beyond = smoothstep(560, 1500, distance(x, z, 0, 0) * 0.55 + Math.max(abs(x), abs(z)) * 0.45);
  h += beyond * (120 + folds(bendX, bendZ, 260, SEED + 11) * 330 + folds(bendX, bendZ, 95, SEED + 12) * 80);
  return h;
}

/** Length along the shortcut of each pocket of deep mud, as a share of the whole. */
const BOGS = [0.2, 0.45, 0.72] as const;
const BOG_HALF_LENGTH = 6.5;

export function generateValley(): ValleyData {
  const heights = new Float32Array(N * N);
  for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) heights[index(ix, iz)] = wild(ix - HALF, iz - HALF);
  const grid = { size: SIZE, cellSize: 1, cells: SIZE, heights };

  const main = layTrail('switchbacks', MAIN_ROUTE, ROAD);
  const shortcut = layTrail('shortcut', SHORTCUT_ROUTE, SHORTCUT);
  const trails = [main, shortcut];
  const creek = layCreek();
  const creekAt = (x: number): number => Math.min(SIZE, Math.max(0, Math.round(x + HALF)));

  // Roads follow the land, evened out so that no pitch is abrupt.
  const { camp, lookout } = VALLEY;
  const campHeight = heightAt(grid, camp.x, camp.z);
  for (const trail of trails) {
    for (let i = 0; i < trail.count; i++) trail.y[i] = heightAt(grid, trail.x[i]!, trail.z[i]!);
    smooth(trail.y, 24);
  }
  limitClimb(main.y, () => 0.145);
  smooth(main.y, 6, 2);
  const summit = main.y[main.count - 30]!;
  let ford = 0;
  let nearest = Infinity;
  for (let i = 0; i < main.count; i++) {
    const gap = abs(main.z[i]! - creek.z[creekAt(main.x[i]!)]!);
    if (gap < nearest) {
      nearest = gap;
      ford = i;
    }
  }
  const fordLevel = creek.level[creekAt(main.x[ford]!)]! - FORD_DEPTH;
  for (let i = 0; i < main.count; i++) {
    main.y[i] = lerp(campHeight, main.y[i]!, smoothstep(30, 85, i));
    main.y[i] = lerp(fordLevel, main.y[i]!, smoothstep(5, 34, abs(i - ford)));
    main.y[i] = lerp(main.y[i]!, summit, smoothstep(main.count - 72, main.count - 46, i));
    // Passing bays every couple of hundred metres.
    const bay = abs((i % 230) - 115);
    main.half[i] = ROAD + 2 * (1 - smoothstep(9, 19, bay)) * smoothstep(60, 90, i) * (1 - smoothstep(18, 40, 40 - Math.min(40, abs(i - ford))));
  }
  const joins = [nearestSample(main, shortcut.x[0]!, shortcut.z[0]!), nearestSample(main, shortcut.x[shortcut.count - 1]!, shortcut.z[shortcut.count - 1]!)] as const;
  shortcut.y[0] = main.y[joins[0]]!;
  shortcut.y[shortcut.count - 1] = main.y[joins[1]]!;
  const bogs = BOGS.map((f) => Math.round(f * shortcut.count));
  // Mud collects where the ground is level, with steeper pitches between.
  const fromBogs = (i: number): number => Math.min(...bogs.map((b) => abs(i - b)));
  limitClimb(shortcut.y, (i) => lerp(0.02, 0.2, smoothstep(8, 20, fromBogs(i))));
  smooth(shortcut.y, 4, 2);
  for (let i = 0; i < shortcut.count; i++) {
    // Firm ground beside each bog, wide enough to stand and tow from.
    shortcut.half[i] = SHORTCUT + 1.9 * (1 - smoothstep(5, 13, abs(fromBogs(i) - 17)));
  }

  const highway = layHighway(main, (x) => creek.level[creekAt(x)]!);

  // The creek cuts its bed, with banks that widen where the land is high.
  for (let ix = 0; ix < N; ix++) {
    const level = creek.level[ix]!;
    const before = creek.z[Math.max(0, ix - 3)]!;
    const after = creek.z[Math.min(SIZE, ix + 3)]!;
    const tilt = 6 / Math.sqrt(36 + (after - before) * (after - before));
    for (let iz = 0; iz < N; iz++) {
      const d = abs(iz - HALF - creek.z[ix]!) * tilt;
      const i = index(ix, iz);
      // Nothing lies below the creek, or it would be under water.
      const land = Math.max(heights[i]!, level + 0.7);
      const half = creek.half[ix]!;
      const bank = 8 + Math.max(0, land - level - 2.5) * 1.25;
      const bed = level - CREEK_DEPTH * (1 - 0.45 * smoothstep(0, half, d)) + (valueNoise((ix - HALF) / 3, (iz - HALF) / 3, SEED + 52) - 0.5) * 0.36;
      heights[i] = lerp(bed, land, smoothstep(half * 0.8, half + bank, d));
    }
  }

  // Level ground for camp.
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const d = distance(ix - HALF, iz - HALF, camp.x, camp.z);
      if (d < 74) heights[index(ix, iz)] = lerp(campHeight, heights[index(ix, iz)]!, smoothstep(camp.radius, 74, d));
      const e = distance(ix - HALF, iz - HALF, lookout.x, lookout.z);
      if (e < 46) heights[index(ix, iz)] = lerp(summit, heights[index(ix, iz)]!, smoothstep(lookout.radius, 46, e));
    }
  }

  // Level ground for the village.
  const yards = terraces(highway);
  for (const yard of yards) {
    const wide = yard.radius + 8;
    for (let iz = Math.max(0, Math.floor(yard.z + HALF - wide)); iz <= Math.min(SIZE, yard.z + HALF + wide); iz++) {
      for (let ix = Math.max(0, Math.floor(yard.x + HALF - wide)); ix <= Math.min(SIZE, yard.x + HALF + wide); ix++) {
        heights[index(ix, iz)] = levelled(yard, ix - HALF, iz - HALF, heights[index(ix, iz)]!);
      }
    }
  }

  // Cut and fill. Every road sample within reach has a say in the height, and the closest dominate,
  // so that the ground stays continuous between two legs of a hairpin and where roads join.
  const trailDistance = new Float32Array(N * N).fill(TRAIL_REACH);
  const weight = new Float32Array(N * N);
  const height = new Float32Array(N * N);
  const reach = new Float32Array(N * N).fill(1e9);
  const surfaces = new Uint8Array(N * N).fill(Surface.Grass);
  const owner = new Int32Array(N * N).fill(-1);
  [...trails, highway.road].forEach((trail, t) => {
    const paved = t === PAVED;
    for (let i = 0; i < trail.count; i++) {
      // The land is left alone inside the tunnels and under the bridge.
      if (paved && (i < highway.portals[0] || i > highway.portals[1] || (i > highway.bridge[0] && i < highway.bridge[1]))) continue;
      const [x, z] = [trail.x[i]!, trail.z[i]!];
      const [x0, x1] = [Math.max(0, Math.ceil(x + HALF - TRAIL_REACH)), Math.min(SIZE, Math.floor(x + HALF + TRAIL_REACH))];
      const [z0, z1] = [Math.max(0, Math.ceil(z + HALF - TRAIL_REACH)), Math.min(SIZE, Math.floor(z + HALF + TRAIL_REACH))];
      for (let iz = z0; iz <= z1; iz++) {
        for (let ix = x0; ix <= x1; ix++) {
          const dx = ix - HALF - x;
          const dz = iz - HALF - z;
          const dd = dx * dx + dz * dz;
          if (dd >= TRAIL_REACH * TRAIL_REACH) continue;
          const k = index(ix, iz);
          const inverse = 1 / (dd + 1.5);
          const w = inverse * inverse * inverse;
          weight[k]! += w;
          height[k]! += w * trail.y[i]!;
          const d = Math.sqrt(dd);
          if (d - trail.half[i]! < reach[k]!) {
            reach[k] = d - trail.half[i]!;
            owner[k] = t * 100_000 + i;
          }
          if (d < trailDistance[k]!) trailDistance[k] = d;
        }
      }
    }
  });
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const k = index(ix, iz);
      if (weight[k] === 0) continue;
      const [x, z] = [ix - HALF, iz - HALF];
      const road = height[k]! / weight[k]!;
      const land = heights[k]!;
      const type = Math.floor(owner[k]! / 100_000);
      // A mountain road is blasted from the rock, so its sides are steeper than a track's.
      const shoulder = Math.min(TRAIL_REACH - 6, type === PAVED ? 2.4 + abs(land - road) * 0.8 : 3.5 + abs(land - road) * 1.7);
      const muddy = type === 1;
      const rough = (valueNoise(x / 2.7, z / 2.7, SEED + 20) - 0.5) * (muddy ? 0.2 : 0.09) + (valueNoise(x / 9, z / 9, SEED + 21) - 0.5) * 0.16;
      const inCamp = 1 - smoothstep(camp.radius - 4, camp.radius + 8, distance(x, z, camp.x, camp.z));
      const even = type === PAVED ? smoothstep(-0.4, 1.6, reach[k]!) : 1 - inCamp;
      heights[k] = lerp(road + rough * even, land, smoothstep(type === PAVED ? 0.9 : 0.4, shoulder, reach[k]!));
    }
  }

  // The banks fall away under the bridge, clear of its beams.
  const [near, far] = highway.bridge.map((i) => Math.round(highway.road.z[i]!)) as [number, number];
  const [middle, deck] = [Math.round(highway.road.x[highway.bridge[0]]!), highway.road.y[highway.bridge[0]]!];
  for (let z = near + 1; z < far; z++) {
    for (let x = middle - 6; x <= middle + 6; x++) heights[index(x + HALF, z + HALF)] = Math.min(heights[index(x + HALF, z + HALF)]!, deck - 1.4);
  }

  // Surfaces, from the ground up.
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const k = index(ix, iz);
      const [x, z] = [ix - HALF, iz - HALF];
      const run = heights[index(Math.min(SIZE, ix + 1), iz)]! - heights[index(Math.max(0, ix - 1), iz)]!;
      const rise = heights[index(ix, Math.min(SIZE, iz + 1))]! - heights[index(ix, Math.max(0, iz - 1))]!;
      const steep = Math.sqrt(run * run + rise * rise) / 2;
      let surface: SurfaceId = steep > 0.78 + (valueNoise(x / 5, z / 5, SEED + 22) - 0.5) * 0.3 ? Surface.Rock : Surface.Grass;
      const wet = abs(z - creek.z[ix]!) - creek.half[ix]!;
      if (wet < 2.2 + valueNoise(x / 4, z / 4, SEED + 23) * 2.4 && heights[k]! < creek.level[ix]! + 0.9) surface = Surface.Gravel;
      if (distance(x, z, camp.x, camp.z) < camp.radius - 6 + valueNoise(x / 6, z / 6, SEED + 24) * 6) surface = Surface.Gravel;
      if (distance(x, z, lookout.x, lookout.z) < lookout.radius - 3 + valueNoise(x / 5, z / 5, SEED + 25) * 5) surface = Surface.Gravel;
      const ragged = (valueNoise(x / 2.2, z / 2.2, SEED + 26) - 0.5) * 1.1;
      if (x > 60 && yards.some((yard) => distance(x, z, yard.x, yard.z) < yard.radius - 0.6 + ragged)) surface = Surface.Gravel;
      const type = Math.floor(owner[k]! / 100_000);
      if (type === PAVED && reach[k]! < 1.5 + ragged) surface = reach[k]! < 0 ? Surface.Tarmac : Surface.Gravel;
      else if (reach[k]! + ragged < 0) {
        surface = Surface.Gravel;
        if (type === 1) {
          const i = owner[k]! - 100_000;
          const fromEnd = Math.min(i, shortcut.count - 1 - i);
          const fromBog = fromBogs(i);
          const firm = abs(fromBog - 17) < 6.5 || fromEnd < 22;
          surface = fromBog < BOG_HALF_LENGTH ? Surface.Bog : firm ? Surface.Gravel : Surface.Mud;
        }
      }
      surfaces[k] = surface;
    }
  }

  const roadside = layRoadside(highway, (x, z) => heightAt(grid, x, z));
  const map = { ...grid, trailDistance, surfaces, creek, yards, roadside };
  const [saddle, elbow] = [nearestSample(main, 238, 300), nearestSample(main, -196, 183)];
  const gate = (name: string, i: number, radius: number): Checkpoint => {
    const h = headingAt(main, i);
    return { name, x: main.x[i]!, z: main.z[i]!, radius, yaw: Math.atan2(h.x, h.z) };
  };
  return {
    heights, surfaces, trailDistance, trails, highway, roadside, creek,
    props: [...plantForest(map), ...scatterRocks(map), ...buildLandmarks(map), ...highwaySolids(highway), ...roadsideSolids(roadside)],
    checkpoints: [gate('Creek', ford + 34, 5.6), gate('Elbow', elbow, 5.6), gate('Saddle', saddle, 5.6), gate('Lookout', main.count - 36, 6)],
    barrels: [[-15, 9], [-15.7, 9.1], [-15.35, 9.75]].map(([dx, dz], i) => ({
      id: `drum-${i}`, position: { x: camp.x + dx!, y: campHeight + 0.445, z: camp.z + dz! }, mass: 24, radius: 0.29, halfHeight: 0.44,
    })),
  };
}

type Ground = Pick<GameMap, 'size' | 'cellSize' | 'cells' | 'heights'> & Pick<ValleyData, 'trailDistance' | 'surfaces' | 'creek'> & { yards: readonly Terrace[]; roadside: readonly Placement[] };
const cellOf = (x: number, z: number): number => index(Math.round(x + HALF), Math.round(z + HALF));

/** True where something would stand on a terrace, or within `margin` metres of it. */
const crowded = (yards: readonly Terrace[], x: number, z: number, margin: number): boolean => yards.some((yard) => distance(x, z, yard.x, yard.z) < yard.radius + margin);

/** Room that a tree must leave around things beside the road. Kerb stones and rails need none. */
const elbowRoom = (roadside: readonly Placement[], x: number, z: number): boolean => roadside.every((p) => {
  if (p.model === 'parapet' || p.model === 'rail') return true;
  const clear = p.model === 'pole' ? 1.6 : p.model === 'bridge_bay' ? 6.5 : p.model === 'gallery' || p.model === 'abutment' ? 9 : 3.6;
  return abs(p.x - x) > clear || abs(p.z - z) > clear;
});

const FOREST_STEP = 4.4;

/** Pines crowd the lower slopes, thin out toward the ridge and keep off roads, rock and water. */
function plantForest(map: Ground): StaticProp[] {
  const trees: StaticProp[] = [];
  const reach = Math.floor((HALF - 6) / FOREST_STEP);
  const { camp, lookout, tower } = VALLEY;
  const sight = distance(camp.x, camp.z, tower.x, tower.z);
  for (let gz = -reach; gz <= reach; gz++) {
    for (let gx = -reach; gx <= reach; gx++) {
      const x = (gx + (hash2(gx, gz, SEED + 60) - 0.5) * 0.85) * FOREST_STEP;
      const z = (gz + (hash2(gx, gz, SEED + 61) - 0.5) * 0.85) * FOREST_STEP;
      const k = cellOf(x, z);
      const surface = map.surfaces[k];
      if (surface !== Surface.Grass || map.trailDistance[k]! < 7.4 || crowded(map.yards, x, z, 4) || (map.trailDistance[k]! < TRAIL_REACH && !elbowRoom(map.roadside, x, z))) continue;
      const y = heightAt(map, x, z);
      const creekGap = abs(z - map.creek.z[Math.round(x + HALF)]!);
      const stand = valueNoise(x / 34, z / 34, SEED + 62) * 0.65 + valueNoise(x / 12, z / 12, SEED + 63) * 0.35;
      let density = smoothstep(0.34, 0.6, stand) * 0.72;
      density *= 1 - smoothstep(122, 156, y) * 0.86;
      density *= smoothstep(9, 24, creekGap);
      density *= smoothstep(camp.radius + 3, camp.radius + 22, distance(x, z, camp.x, camp.z));
      density *= smoothstep(lookout.radius + 12, lookout.radius + 60, distance(x, z, lookout.x, lookout.z));
      // From camp the tower stays in sight, and from the lookout so does the valley.
      const [ax, az] = [x - camp.x, z - camp.z];
      const along = (ax * (tower.x - camp.x) + az * (tower.z - camp.z)) / sight;
      const aside = abs(ax * (tower.z - camp.z) - az * (tower.x - camp.x)) / sight;
      if (along > 0 && along < 105) density *= smoothstep(12, 26, aside);
      if (z < lookout.z && lookout.z - z < 60) density *= smoothstep(20, 60, abs(x - lookout.x) - (lookout.z - z) * 0.6);
      // Thinner beside the road, so that the drop and the view show between the trunks.
      density *= 0.45 + 0.55 * smoothstep(9, 22, map.trailDistance[k]!);
      if (hash2(gx, gz, SEED + 64) > density) continue;
      const spruce = valueNoise(x / 48, z / 48, SEED + 65) + (hash2(gx, gz, SEED + 66) - 0.5) * 0.5 > 0.55;
      const age = hash2(gx, gz, SEED + 67);
      const tall = lerp(1, 0.62, smoothstep(90, 160, y));
      trees.push({
        kind: 'tree', id: `pine-${gx}-${gz}`, surface: Surface.Timber, species: spruce ? 1 : 0,
        radius: 0.15 + age * 0.17, height: (spruce ? 8 + age * 10 : 9 + age * 9) * tall, yaw: hash2(gx, gz, SEED + 68) * 6.283185307179586,
        position: { x, y, z },
      });
    }
  }
  return trees;
}

/** Boulders along the creek, the road edges and the crags. */
function scatterRocks(map: Ground): StaticProp[] {
  const rocks: StaticProp[] = [];
  const step = 7;
  const reach = Math.floor((HALF - 6) / step);
  for (let gz = -reach; gz <= reach; gz++) {
    for (let gx = -reach; gx <= reach; gx++) {
      const x = (gx + (hash2(gx, gz, SEED + 80) - 0.5) * 0.9) * step;
      const z = (gz + (hash2(gx, gz, SEED + 81) - 0.5) * 0.9) * step;
      const k = cellOf(x, z);
      const road = map.trailDistance[k]!;
      const size = 0.35 + hash2(gx, gz, SEED + 82) * hash2(gx, gz, SEED + 83) * 1.5;
      if (road < 6.4 + size || crowded(map.yards, x, z, size + 1) || distance(x, z, VALLEY.camp.x, VALLEY.camp.z) < 24 || distance(x, z, VALLEY.lookout.x, VALLEY.lookout.z) < 16) continue;
      const creekGap = abs(z - map.creek.z[Math.round(x + HALF)]!);
      const chance = creekGap < 9 ? 0.5 : map.surfaces[k] === Surface.Rock ? 0.34 : road < 14 ? 0.13 : 0.035;
      if (hash2(gx, gz, SEED + 84) > chance) continue;
      // Boulders roll off anything this steep.
      const [across, down] = [heightAt(map, x + 1.5, z) - heightAt(map, x - 1.5, z), heightAt(map, x, z + 1.5) - heightAt(map, x, z - 1.5)];
      if (across * across + down * down > 5.8 || !elbowRoom(map.roadside, x, z)) continue;
      rocks.push({
        kind: 'rock', id: `rock-${gx}-${gz}`, surface: Surface.Rock, radius: size, yaw: hash2(gx, gz, SEED + 85) * 6.283185307179586,
        position: { x, y: heightAt(map, x, z) + size * 0.12, z },
      });
    }
  }
  return rocks;
}

/** Solid parts of the camp and the tower. The client draws the matching models. */
function buildLandmarks(map: Ground): StaticProp[] {
  const { camp, tower } = VALLEY;
  const props: BoxProp[] = [];
  const box = (id: string, x: number, z: number, hx: number, hy: number, hz: number): void => {
    props.push({ kind: 'box', id, surface: Surface.Timber, pitch: 0, half: { x: hx, y: hy, z: hz }, position: { x, y: heightAt(map, x, z) + hy, z } });
  };
  for (const [i, dx, dz] of [[0, -1, -1], [1, 1, -1], [2, -1, 1], [3, 1, 1]] as const) box(`tower-leg-${i}`, tower.x + dx * tower.halfBase, tower.z + dz * tower.halfBase, 0.24, 4, 0.24);
  box('tent-0', camp.x + 19, camp.z + 6, 1.5, 0.8, 2);
  box('tent-1', camp.x + 17, camp.z - 7, 1.5, 0.8, 2);
  box('tent-2', camp.x - 20, camp.z - 4, 1.5, 0.8, 2);
  box('table', camp.x - 14, camp.z + 2, 0.9, 0.38, 0.75);
  return props;
}

/** Adds lookups to generated data. Pass data from a worker to avoid generating it twice. */
export function createValley(data: ValleyData = generateValley()): ValleyMap {
  const { heights, surfaces, creek } = data;
  const grid = { size: SIZE, cellSize: 1, cells: SIZE, heights };
  const waterLevelAt = (x: number, z: number): number => {
    const i = Math.min(SIZE, Math.max(0, Math.round(x + HALF)));
    return abs(z - creek.z[i]!) < creek.half[i]! + 6 ? creek.level[i]! : -Infinity;
  };
  const { camp } = VALLEY;
  return {
    id: 'valley', version: 2, seed: SEED, ...grid, data,
    props: data.props, barrels: data.barrels, checkpoints: data.checkpoints, trails: data.trails, highway: data.highway, roadside: data.roadside,
    spawns: [-7.5, -2.5, 2.5, 7.5].map((dx) => ({ x: camp.x + dx, z: camp.z - 4, yaw: 0 })),
    surfaceAt: (x, z) => {
      const water = waterLevelAt(x, z);
      if (water > -Infinity && heightAt(grid, x, z) < water) return Surface.Water;
      const ix = Math.min(SIZE, Math.max(0, Math.round(x + HALF)));
      const iz = Math.min(SIZE, Math.max(0, Math.round(z + HALF)));
      return surfaces[index(ix, iz)] as SurfaceId;
    },
    waterLevelAt,
  };
}
