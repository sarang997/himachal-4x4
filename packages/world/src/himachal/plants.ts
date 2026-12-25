import { hash2, smoothstep, valueNoise } from '../noise.ts';
import { Crop, fieldAt, type Field } from './fields.ts';
import type { Home } from './homes.ts';
import { Cover, FAR, type Land, type Survey } from './land.ts';
import { drynessAt, REAL_HEIGHT } from './climate.ts';
import { Built, RoadKind, ROAD_STEP } from './pack.ts';
import { lineOf, sampleOf } from './roads.ts';
import { signBook, type Sign } from './signs.ts';
import { sitesOf } from './sites.ts';

export const Plant = { Pine: 0, Cedar: 1, Fir: 2, Birch: 3, Broadleaf: 4, Eucalyptus: 5, Poplar: 6, Apple: 7, Rhododendron: 8, Willow: 9, Shrub: 10, Boulder: 11 } as const;
export type PlantId = (typeof Plant)[keyof typeof Plant];
export const PLANT_KINDS = 12;

/** Numbers that describe one plant or boulder: x, y, z, height, half its width, kind, turn in radians, and luck from 0 to 1. */
export const PLANT_STRIDE = 8;

/** Metres between the places where something may grow. Whole numbers of them fit on a tile. */
const GRID = 6.4;
/** Lowest and highest of each kind in metres, and half the width as a share of the height. */
export const PLANT_SIZE: readonly (readonly [number, number, number])[] = [
  [10, 16.5, 0.22], [11, 20, 0.2], [12, 20, 0.15], [4.5, 8, 0.27], [6.5, 12.5, 0.42], [12, 18.5, 0.19], [9.5, 15.5, 0.115], [2.9, 4.2, 0.52], [3.6, 6.5, 0.42], [4, 7, 0.45], [0.7, 1.7, 0.75], [0.3, 1.2, 1],
];

const field: Field = { crop: Crop.Wheat, tint: 0, edge: 0, row: 0 };

/** Trees that suit a place in the woods, by its real height above the sea. */
function woodland(real: number, lush: number, r: number): PlantId {
  if (real < 850) return r < 0.86 - smoothstep(550, 850, real) * 0.45 ? Plant.Broadleaf : real < 550 ? Plant.Eucalyptus : Plant.Pine;
  if (real < 1750) return r < 0.2 + lush * 0.3 ? Plant.Broadleaf : Plant.Pine;
  if (real < 2850) {
    if (r < 0.06 + lush * 0.09) return Plant.Rhododendron;
    if (r < 0.2 + lush * 0.12) return Plant.Broadleaf;
    return r < 0.3 && real < 2200 ? Plant.Pine : Plant.Cedar;
  }
  if (real < 3350) return r < 0.2 + smoothstep(3000, 3350, real) * 0.4 ? Plant.Birch : r < 0.3 ? Plant.Rhododendron : Plant.Fir;
  return r < 0.8 ? Plant.Birch : Plant.Shrub;
}

/**
 * Everything that grows on a square of the world, and the boulders that lie on it. `s` is a survey that starts at the
 * square's corner and covers all of it. The same place always holds the same plant, whoever asks, and a coarser survey
 * only makes it stand a little higher or lower.
 */
export function plantsOn(land: Land, s: Survey, x0: number, z0: number, side: number, homes: readonly Home[], out: number[]): void {
  const count = Math.round(side / GRID);
  const [i0, j0] = [Math.round(x0 / GRID), Math.round(z0 / GRID)];
  const last = s.side - 1;
  const sites = sitesOf(land).within(x0 - 36, z0 - 36, x0 + side + 36, z0 + side + 36);
  const signs = signBook(land).within(x0 - VIEW, z0 - VIEW, x0 + side + VIEW, z0 + side + VIEW);
  const bores: { x: number; y: number; z: number; reach: number }[] = [];
  for (const piece of land.roadIndex.within(x0 - 14, z0 - 14, x0 + side + 14, z0 + side + 14, PIECES)) {
    const r = land.roads[lineOf(piece)]!;
    const i = sampleOf(piece);
    if (r.built[i] === Built.Tunnel || r.built[i + 1] === Built.Tunnel) bores.push({ x: r.x[i]!, y: r.y[i]!, z: r.z[i]!, reach: r.paved[i]! + 4 });
  }
  const sampleAt = (x: number, z: number): number => Math.min(last, Math.max(0, Math.round((z - s.z0) / s.step))) * s.side + Math.min(last, Math.max(0, Math.round((x - s.x0) / s.step)));
  for (let b = 0; b < count; b++) {
    for (let a = 0; a < count; a++) {
      const [i, j] = [i0 + a, j0 + b];
      const luck = hash2(i, j, 721);
      let x = (i + 0.12 + hash2(i, j, 722) * 0.76) * GRID;
      let z = (j + 0.12 + hash2(i, j, 723) * 0.76) * GRID;
      let k = sampleAt(x, z);
      const slope = s.slope[k]!;
      let y = s.height[k]!;
      const real = y * REAL_HEIGHT;
      const gap = s.gap[k]!;
      const [shore, bank] = [s.shore[k]!, s.bank[k]!];
      const dry = drynessAt(x, z);
      const grove = valueNoise(x * 0.018, z * 0.018, 724);
      const r = hash2(i, j, 725);
      let kind: PlantId | -1 = -1;
      let scale = 1;

      if (gap < 1.6 || (gap < FAR && gap < 2.6 && s.road[k]! >= 0 && land.roads[s.road[k]!]!.kind[Math.round(s.along[k]! / ROAD_STEP)]! <= RoadKind.Highway)) continue;
      if (bank < 0.4) {
        // River beds are full of boulders, and some stand in the current.
        const share = shore > 0 ? 0.42 : shore > -2.5 ? 0.24 : 0.07;
        if (luck > share) continue;
        kind = Plant.Boulder;
        scale = 0.55 + (r > 0.86 ? 1.5 : r * 0.9);
      } else if (s.water[k]! > y - 0.05) continue;
      else {
        const cover = land.useAt(x, z, y, slope);
        const lush = Math.min(1, Math.max(0, 0.5 + (valueNoise(x * 0.0061, z * 0.0061, 501) - 0.5) * 1.3 - dry * 0.6));
        const verge = gap < 13 && s.road[k]! >= 0;
        if (verge && real < 480 && cover !== Cover.Built && hash2(Math.floor(s.along[k]! / 260), s.road[k]! * 2 + (s.aside[k]! > 0 ? 1 : 0), 726) < 0.62) {
          // Rows planted along the highways of the plains, long ago.
          if (gap > 3.5 && luck < 0.55) kind = hash2(Math.floor(s.along[k]! / 520), s.road[k]!, 727) < 0.55 ? Plant.Eucalyptus : Plant.Broadleaf;
          else if (luck > 0.9) kind = Plant.Shrub;
        } else if (cover === Cover.Trees) {
          if (slope < 1.25 && luck < 0.55 + grove * 0.6) kind = woodland(real, lush, r);
        } else if (cover === Cover.Orchard) {
          // Rows on their terraces, with a gap here and there.
          if (luck < 0.86) {
            kind = Plant.Apple;
            x = (i + 0.5 + (hash2(i, j, 728) - 0.5) * 0.1) * GRID;
            z = (j + 0.5 + (hash2(i, j, 729) - 0.5) * 0.1) * GRID;
            k = sampleAt(x, z);
            y = s.height[k]!;
            if (s.gap[k]! < 2.2) continue;
          } else if (luck > 0.97) kind = Plant.Poplar;
        } else if (cover === Cover.Built) {
          if (luck < (real < 480 ? 0.17 : 0.13)) kind = dry > 0.35 ? (r < 0.6 ? Plant.Poplar : Plant.Willow) : real < 1500 ? Plant.Broadleaf : r < 0.55 ? Plant.Cedar : r < 0.8 ? Plant.Apple : Plant.Broadleaf;
        } else if (cover === Cover.Crops) {
          if (real < 480) {
            fieldAt(x, z, field);
            if (field.edge < 2.4 && luck < 0.13) kind = r < 0.6 ? Plant.Broadleaf : Plant.Eucalyptus;
            // Some farms grow poplars for matchwood, in straight blocks.
            else if (field.crop === Crop.Fallow && luck < 0.8) kind = Plant.Poplar;
            else if (luck > 0.996) kind = Plant.Broadleaf;
          } else if (dry > 0.35) { if (luck < 0.1) kind = r < 0.7 ? Plant.Poplar : Plant.Willow; }
          else if (luck < 0.075) kind = real < 1500 ? Plant.Broadleaf : r < 0.5 ? Plant.Apple : Plant.Cedar;
        } else if (cover === Cover.Shrub) {
          if (luck < 0.5) kind = Plant.Shrub;
          else if (luck > 0.95) kind = woodland(real, lush, r);
        } else if (cover === Cover.Grass) {
          if (dry > 0.35) { if (luck < 0.03 + grove * 0.05) kind = shore < 24 && real < 3700 ? Plant.Willow : Plant.Shrub; }
          else if (real < 3650 && luck < 0.02 + smoothstep(0.55, 0.85, grove) * 0.12) kind = woodland(real, lush, r);
          else if (luck < 0.2 && real < 4000) kind = Plant.Shrub;
          else if (luck > 0.988) kind = Plant.Boulder;
        } else if (cover === Cover.Bare || cover === Cover.Snow || cover === Cover.Moss) {
          if (luck < 0.07 + slope * 0.06 && slope < 0.95) {
            kind = Plant.Boulder;
            scale = 0.7 + (r > 0.92 ? 1.6 : r * 0.7);
          } else if (dry > 0.2 && luck > 0.965 && real < 4300) kind = Plant.Shrub;
        }
        // Bushes and ferns take hold on the banks beside hill roads.
        if (kind < 0 && gap > 2.4 && gap < 15 && real > 520 && real < 3700 && hash2(i, j, 734) < 0.5 * (1 - dry * 1.6) + lush * 0.12) kind = Plant.Shrub;
        // Water keeps the feet of the valleys green.
        if (kind < 0 && shore < 15 && bank > 0.5 && real > 900 && real < 3600 && luck < 0.12) kind = real < 1500 && dry < 0.3 ? Plant.Broadleaf : Plant.Willow;
      }
      if (kind < 0) continue;
      const boulder = kind === Plant.Boulder;
      if (!boulder && slope > 1.35) continue;
      // Nothing may hang through the roof of a tunnel near its mouth, where the ground is thin.
      if (bores.some((b) => (x - b.x) ** 2 + (z - b.z) ** 2 < b.reach * b.reach && y < b.y + 11)) continue;
      const [least, most, spread] = PLANT_SIZE[kind]!;
      const height = (least + (most - least) * hash2(i, j, 730)) * scale * (boulder ? 1 : 1 - smoothstep(2900, 3700, real) * 0.35);
      const half = height * spread * (0.86 + hash2(i, j, 731) * 0.3);
      if (sites.some((q) => (x - q.x) ** 2 + (z - q.z) ** 2 < q.radius * q.radius)) continue;
      // Lay-bys are kept clear, and so is the snow beside the ploughed road.
      if (gap < 16 && s.road[k]! >= 0) {
        const r = land.roads[s.road[k]!]!;
        const a = Math.min(r.count - 1, Math.round(s.along[k]! / ROAD_STEP));
        if (r.drift[a]! > 0.4 && gap < 7) continue;
        if (r.lay[a]! * s.aside[k]! > 0 && gap < r.level[a]! - r.paved[a]! + Math.abs(r.lay[a]!) + half * 0.5) continue;
      }
      if (signs.some((q) => hides(q, x, z, height, half))) continue;
      if (homes.some((h) => {
        const [dx, dz] = [x - h.x, z - h.z];
        return Math.abs(dx * h.hz - dz * h.hx) < h.wide / 2 + 0.9 && Math.abs(dx * h.hx + dz * h.hz) < h.deep / 2 + 1.6;
      })) continue;
      out.push(x, boulder ? y - height * 0.18 : y - 0.15, z, height, half, kind, hash2(i, j, 732) * 6.283, hash2(i, j, 733));
    }
  }
}

/** Metres before a road sign that are kept free, so that it can be read. */
const VIEW = 44;

/** Whether a plant would stand between a sign and those who come along the road toward it. */
function hides(sign: Sign, x: number, z: number, height: number, half: number): boolean {
  const [dx, dz] = [x - sign.x, z - sign.z];
  const before = dx * sign.fx + dz * sign.fz;
  if (before < -half || before > (sign.up > 0 ? VIEW : 14) || height < sign.up * 0.8) return false;
  const right = dx * sign.fz - dz * sign.fx;
  return right > before * 0.06 - sign.wide / 2 - half * 0.9 && right < sign.wide / 2 + 7;
}

/** Metres of trunk that a truck can hit, or 0 for plants that give way. */
export function trunkOf(kind: number, height: number): number {
  if (kind === Plant.Shrub || kind === Plant.Boulder) return 0;
  return kind === Plant.Apple || kind === Plant.Willow ? 0.1 : kind === Plant.Broadleaf ? 0.03 * height : 0.017 * height;
}

const PIECES: number[] = [];
