import { hash2, lerp, smoothstep, valueNoise } from './noise.ts';
import { Surface, type SurfaceId } from './surfaces.ts';
import { heightAt } from './terrain.ts';
import type { BarrelProp, GameMap, StaticProp } from './types.ts';

const DEG = Math.PI / 180;
const SIZE = 320;
const CELL = 1;
const SEED = 4104;
const HILL_TOP = 8;
const HILL_CREST_Z = 72;
const CREEK_WATER = -0.42;
const CREEK_DEPTH = 0.95;

/** Named places on the proving ground, shared by tests, scripted drives and the README. */
export const PROVING_GROUND = {
  climb20: { x: -12, startZ: HILL_CREST_Z - HILL_TOP / Math.tan(20 * DEG), topZ: HILL_CREST_Z },
  climb30: { x: 12, startZ: HILL_CREST_Z - HILL_TOP / Math.tan(30 * DEG), topZ: HILL_CREST_Z },
  mud: { minX: 52, maxX: 70, minZ: -70, maxZ: 60 },
  bumps: { x: 32, startZ: -18, count: 10, spacing: 1.9 },
  ramp: { x: -28, z: 0 },
  creekX: -78,
} as const;

function creekCentre(z: number): number {
  return PROVING_GROUND.creekX + 5 * Math.sin(z / 30);
}

function creekDip(x: number, z: number): number {
  const across = 1 - smoothstep(3, 9, Math.abs(x - creekCentre(z)));
  const along = 1 - smoothstep(100, 118, Math.abs(z));
  return across * along;
}

function rawHeight(x: number, z: number): number {
  // Twin climbs: 20 degrees on the driver's right (-X), 30 degrees on the left (+X).
  const lane = smoothstep(-3, 3, x);
  const run = lerp(HILL_TOP / Math.tan(20 * DEG), HILL_TOP / Math.tan(30 * DEG), lane);
  const front = Math.min(1, Math.max(0, (z - (HILL_CREST_Z - run)) / run));
  const back = 1 - smoothstep(88, 122, z);
  const flank = 1 - smoothstep(24, 48, Math.abs(x));
  const hill = HILL_TOP * front * back * flank;

  // A rim encloses the ground so that nobody drives off the edge of the world.
  const edge = Math.max(Math.abs(x), Math.abs(z));
  const rolling = valueNoise(x / 22, z / 22, SEED) * 5 + valueNoise(x / 7, z / 7, SEED + 1) * 0.9;
  const rim = smoothstep(122, 158, edge) * (13 + rolling);

  // Gentle texture away from the level pad and the measured lanes.
  const rough = smoothstep(84, 100, Math.abs(x)) * (valueNoise(x / 6, z / 6, SEED + 2) - 0.5) * 0.7;
  return hill + rim + rough * (1 - creekDip(x, z)) - CREEK_DEPTH * creekDip(x, z);
}

function inMud(x: number, z: number): boolean {
  const m = PROVING_GROUND.mud;
  return x > m.minX && x < m.maxX && z > m.minZ && z < m.maxZ;
}

function buildProps(map: Pick<GameMap, 'size' | 'cellSize' | 'cells' | 'heights'>): StaticProp[] {
  const props: StaticProp[] = [];

  // Offset bumps: left and right logs are staggered so that the axles cross up.
  const b = PROVING_GROUND.bumps;
  for (let i = 0; i < b.count; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    props.push({
      kind: 'log', id: `bump-${i}`, surface: Surface.Timber, radius: 0.42, halfLength: 0.72,
      position: { x: b.x + side * 0.8, y: -0.2, z: b.startZ + i * b.spacing },
    });
  }

  // A pitched deck whose top face starts just below grade.
  const ramp = (id: string, x: number, z: number, halfWidth: number, length: number, degrees: number): void => {
    const pitch = -degrees * DEG;
    const halfThickness = 0.15;
    const top = { y: -0.03 + (Math.sin(degrees * DEG) * length) / 2, z: z + (Math.cos(degrees * DEG) * length) / 2 };
    props.push({
      kind: 'box', id, surface: Surface.Timber, pitch,
      half: { x: halfWidth, y: halfThickness, z: length / 2 },
      position: {
        x,
        y: top.y - Math.cos(degrees * DEG) * halfThickness,
        z: top.z + Math.sin(degrees * DEG) * halfThickness,
      },
    });
  };
  ramp('jump-ramp', PROVING_GROUND.ramp.x, PROVING_GROUND.ramp.z, 2.2, 6, 11);
  // One-sided ramp for flexing the suspension.
  ramp('flex-ramp', PROVING_GROUND.ramp.x - 9, PROVING_GROUND.ramp.z, 0.7, 5, 15);

  // Pines on the rim and the flanks. Rejection sampling on a jittered lattice keeps lanes clear.
  for (let gx = -30; gx <= 30; gx++) {
    for (let gz = -30; gz <= 30; gz++) {
      const x = gx * 5.2 + (hash2(gx, gz, SEED + 10) - 0.5) * 4;
      const z = gz * 5.2 + (hash2(gx, gz, SEED + 11) - 0.5) * 4;
      const edge = Math.max(Math.abs(x), Math.abs(z));
      if (edge > 156) continue;
      const cluster = valueNoise(x / 18, z / 18, SEED + 12);
      const density = edge > 118 ? 0.72 : Math.abs(x) > 92 ? 0.3 : 0;
      if (hash2(gx, gz, SEED + 13) > density * (cluster > 0.42 ? 1 : 0.25)) continue;
      if (creekDip(x, z) > 0.02) continue;
      props.push({
        kind: 'tree', id: `pine-${gx}-${gz}`, surface: Surface.Timber,
        radius: 0.16 + hash2(gx, gz, SEED + 14) * 0.1,
        height: 6.5 + hash2(gx, gz, SEED + 15) * 6,
        yaw: hash2(gx, gz, SEED + 16) * Math.PI * 2,
        position: { x, y: heightAt(map, x, z), z },
      });
    }
  }
  return props;
}

/** Oil drums beside the pad: a pyramid to drive through and a loose row. */
function buildBarrels(): BarrelProp[] {
  const drum = { radius: 0.29, halfHeight: 0.44 };
  const at = (x: number, y: number, z: number, mass: number, i: number): BarrelProp => ({ id: `barrel-${i}`, position: { x, y, z }, mass, ...drum });
  return [
    at(-15.3, 0.445, 14, 24, 0), at(-14.65, 0.445, 14, 24, 1), at(-14, 0.445, 14, 24, 2),
    at(-14.97, 1.33, 14, 24, 3), at(-14.32, 1.33, 14, 24, 4), at(-14.65, 2.215, 14, 24, 5),
    at(16, 0.445, -12, 24, 6), at(16, 0.445, -9, 170, 7),
  ];
}

export function createProvingGround(): GameMap {
  const cells = SIZE / CELL;
  const heights = new Float32Array((cells + 1) * (cells + 1));
  for (let iz = 0; iz <= cells; iz++) {
    for (let ix = 0; ix <= cells; ix++) {
      heights[iz * (cells + 1) + ix] = rawHeight(ix * CELL - SIZE / 2, iz * CELL - SIZE / 2);
    }
  }
  const grid = { size: SIZE, cellSize: CELL, cells, heights };

  const waterLevelAt = (x: number, z: number): number =>
    Math.abs(z) < 122 && Math.abs(x - creekCentre(z)) < 11 ? CREEK_WATER : -Infinity;

  const surfaceAt = (x: number, z: number): SurfaceId => {
    if (inMud(x, z)) return Surface.Mud;
    if (heightAt(grid, x, z) < waterLevelAt(x, z)) return Surface.Water;
    if (Math.max(Math.abs(x), Math.abs(z)) > 118 || Math.abs(x) > 88) return Surface.Grass;
    if (Math.abs(x) > 23 && z > 44) return Surface.Grass;
    return Surface.Gravel;
  };

  return {
    id: 'proving-ground', version: 3, seed: SEED, ...grid,
    props: buildProps(grid),
    barrels: buildBarrels(),
    circuit: true,
    checkpoints: [
      { x: 32, z: 8, radius: 7, yaw: 0 }, { x: -12, z: 80, radius: 7, yaw: 0 },
      { x: -92, z: -6, radius: 8, yaw: Math.PI }, { x: 0, z: -30, radius: 8, yaw: 0 },
    ],
    // Four pads, five metres apart, ready for multiplayer in M2.
    spawns: [-7.5, -2.5, 2.5, 7.5].map((x) => ({ x, z: -45, yaw: 0 })),
    trails: [],
    surfaceAt, waterLevelAt,
  };
}
