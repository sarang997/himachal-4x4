import { hash2, valueNoise } from '../noise.ts';
import { Cover, type Land } from './land.ts';
import { drynessAt, REAL_HEIGHT } from './climate.ts';
import { Built, RoadKind, ROAD_STEP } from './pack.ts';
import { lineOf, sampleOf } from './roads.ts';
import { sitesOf } from './sites.ts';

/** How a house is built. It follows from where it stands. */
export const HomeStyle = {
  /** Plastered concrete with a flat roof, in every colour. */
  Concrete: 0,
  /** Bare brick with a flat roof, in the villages of the plains. */
  Brick: 1,
  /** Concrete below and a bright tin roof above, all over the hills. */
  Tin: 2,
  /** Stone laced with beams, a timber upper floor and a slate roof, in the old villages of Kullu. */
  Timber: 3,
  /** Whitewashed mud brick with dark windows and firewood on the roof, in Spiti and Lahaul. */
  Mud: 4,
  /** Blocks of flats around the cities. */
  Tower: 5,
} as const;
export type HomeStyleId = (typeof HomeStyle)[keyof typeof HomeStyle];

export interface Home {
  /** Middle of the building, at the level of its ground floor. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Unit direction that its front faces. */
  readonly hx: number;
  readonly hz: number;
  readonly wide: number;
  readonly deep: number;
  /** Storeys from the ground floor up. */
  readonly floors: number;
  /** Metres that its walls reach below the ground floor, down a slope. */
  readonly foot: number;
  readonly style: HomeStyleId;
  /** Shops on the ground floor. */
  readonly shop: boolean;
  /** Whole number that everything else about it follows from. */
  readonly seed: number;
}

export const STOREY = 3.1;
/** Metres of road in front of each building of a row. */
const PLOT = 9.6;
/** Buildings behind the rows stand in a loose grid of this many metres. */
const YARD = 12.8;
/** Metres back from the road that a row and its yards take up. */
const ROW = 12;

/** Lowest and middle height of the natural ground under a building. */
function footing(land: Land, x: number, z: number, hx: number, hz: number, wide: number, deep: number): { low: number; high: number } {
  let [low, high] = [Infinity, -Infinity];
  for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    const [u, v] = [(a * wide) / 2, (b * deep) / 2];
    const h = land.smoothAt(x + hz * u + hx * v, z - hx * u + hz * v);
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  return { low, high };
}

function styleAt(x: number, z: number, real: number, seed: number): HomeStyleId {
  const r = hash2(seed, 1, 701);
  if (drynessAt(x, z) > 0.35) return r < 0.9 ? HomeStyle.Mud : HomeStyle.Tin;
  if (real < 480) return r < (valueNoise(x * 0.004, z * 0.004, 702) > 0.5 ? 0.5 : 0.12) ? HomeStyle.Brick : HomeStyle.Concrete;
  if (real < 1150) return r < 0.3 ? HomeStyle.Tin : HomeStyle.Concrete;
  // Old villages keep to stone and timber around Kullu and Manali, and up the side valleys.
  const old = z < -11000 && z > -22500 && x > -3500 && x < 6500 ? 0.42 : z < -5000 && x > 1500 && x < 6000 ? 0.4 : 0.1;
  return r < old ? HomeStyle.Timber : r < old + (1 - old) * 0.72 ? HomeStyle.Tin : HomeStyle.Concrete;
}

/** Whether a stretch of road runs through houses: on the satellite map, or around a place that people live in. */
const bustle = (land: Land, x: number, z: number): number => Math.max(land.settled(x, z) * 1.6 + 0.35, land.coverAt(x, z) === Cover.Built ? 0.75 : 0);

/**
 * The building beside a road at a numbered plot, or null where there is none. `side` is 1 for the left of someone going
 * toward higher samples and -1 for the right.
 */
export function rowHome(land: Land, road: number, plot: number, side: 1 | -1): Home | null {
  const r = land.roads[road]!;
  const seed = road * 40000 + plot * 2 + (side === 1 ? 1 : 0);
  const i = Math.round(((plot + 0.5) * PLOT) / ROAD_STEP);
  if (i < 3 || i > r.count - 4) return null;
  for (let k = i - 3; k <= i + 3; k++) if (r.built[k] !== Built.Open) return null;
  const kind = r.kind[i]!;
  if (kind >= RoadKind.Track || r.drift[i]! > 0.4) return null;
  // Lay-bys stay open.
  for (let k = i - 2; k <= i + 2; k++) if (r.lay[k]! * side > 0) return null;
  const [hx, hz] = [r.hx[i]!, r.hz[i]!];
  const out = r.level[i]! + 5;
  const busy = bustle(land, r.x[i]! + hz * side * out, r.z[i]! - hx * side * out);
  if (busy <= 0 || hash2(seed, 0, 703) > busy * (kind <= RoadKind.FourLane ? 0.75 : 0.92)) return null;
  // Tight bends leave no room for a straight front.
  if (Math.abs(r.bend[i]!) > 0.03) return null;
  const real = r.y[i]! * REAL_HEIGHT;
  const wide = 6.6 + hash2(seed, 2, 703) * 2.7;
  const deep = 6.4 + hash2(seed, 3, 703) * 3.6;
  // Wide roads have a service lane beside them.
  const front = r.level[i]! + (kind === RoadKind.Expressway ? 6.5 : kind === RoadKind.FourLane ? 3.5 : -0.15) + hash2(seed, 4, 703) * 0.5;
  const aside = side * (front + deep / 2);
  const [x, z] = [r.x[i]! + hz * aside, r.z[i]! - hx * aside];
  const fall = side === 1 ? r.fallLeft[i]! : r.fallRight[i]!;
  if (fall > 11 || fall < -6.5) return null;
  // Room for the mouths of other roads, and for the river.
  for (const u of [-0.5, 0, 0.5]) if (crowded(land, x + hx * u * wide, z + hz * u * wide, road, i, deep / 2 + 1)) return null;
  if (land.riverGap(x, z, 12) < deep / 2 + 1 || sitesOf(land).taken(x, z, 3)) return null;
  const [fx, fz] = [-hz * side, hx * side];
  const { low } = footing(land, x, z, fx, fz, wide, deep);
  const y = r.y[i]! + 0.12;
  const style = styleAt(x, z, real, seed);
  const tall = hash2(seed, 5, 703);
  const floors = style === HomeStyle.Mud ? (tall < 0.45 ? 1 : 2) : style === HomeStyle.Timber ? 2 + (tall > 0.8 ? 1 : 0) : 1 + Math.floor(tall * (busy > 0.9 ? 3.4 : 2.6));
  return { x, y, z, hx: fx, hz: fz, wide, deep, floors, foot: Math.max(0.6, y - low + 0.5), style, shop: hash2(seed, 6, 703) < 0.35 + busy * 0.45 && style !== HomeStyle.Timber, seed };
}

/** Whether another road runs through here, or an earlier or later part of the same one. */
function crowded(land: Land, x: number, z: number, road: number, sample: number, room: number): boolean {
  for (const piece of land.roadIndex.within(x - 34, z - 34, x + 34, z + 34, NEARBY)) {
    const l = lineOf(piece);
    const i = sampleOf(piece);
    if (l === road && Math.abs(i - sample) < 9) continue;
    const r = land.roads[l]!;
    const [dx, dz] = [r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
    const t = Math.min(1, Math.max(0, ((x - r.x[i]!) * dx + (z - r.z[i]!) * dz) / (dx * dx + dz * dz || 1)));
    const [ex, ez] = [x - r.x[i]! - dx * t, z - r.z[i]! - dz * t];
    const reach = r.level[i]! + room;
    if (ex * ex + ez * ez < reach * reach) return true;
  }
  return false;
}

/** The plot that a road sample belongs to. */
export const plotAt = (sample: number): number => Math.floor((sample * ROAD_STEP) / PLOT);

/** One building away from the roads, or null. `i` and `j` count yards from the corner of the world. */
function yardHome(land: Land, i: number, j: number): Home | null {
  const seed = 1000000000 + ((i + 8192) % 16384) * 16384 + ((j + 8192) % 16384);
  const x = (i + 0.5 + (hash2(i, j, 711) - 0.5) * 0.22) * YARD;
  const z = (j + 0.5 + (hash2(i, j, 712) - 0.5) * 0.22) * YARD;
  const town = land.settled(x, z);
  const cover = land.coverAt(x, z);
  const luck = hash2(i, j, 713);
  const built = cover === Cover.Built ? 0.8 : town > 0 ? 0.32 + town * 0.62 : 0;
  // Farmhouses stand among their fields.
  const farm = built > 0 ? 0 : town > -1 && cover !== Cover.Water ? 0.05 * (1.4 + town) : cover === Cover.Crops ? 0.0035 : 0;
  if (luck > Math.max(built, farm)) return null;
  const flat = 6;
  const gx = (land.smoothAt(x + flat, z) - land.smoothAt(x - flat, z)) / (2 * flat);
  const gz = (land.smoothAt(x, z + flat) - land.smoothAt(x, z - flat)) / (2 * flat);
  const slope = Math.sqrt(gx * gx + gz * gz);
  if (slope > 0.75) return null;
  if (land.lakeAt(x, z) > -1e6 || land.riverGap(x, z, 14) < 7.5) return null;
  const y0 = land.smoothAt(x, z);
  const real = y0 * REAL_HEIGHT;
  const style0 = styleAt(x, z, real, seed);
  // Whole blocks of the cities are flats.
  const block = hash2(Math.floor(i / 8), Math.floor(j / 8), 714);
  const tower = built > 0.7 && real < 420 && block < 0.13 && slope < 0.05;
  if (tower && ((i & 1) || (j & 1))) return null;
  const wide = tower ? 15 + hash2(i, j, 715) * 5 : 6 + hash2(i, j, 715) * 3.4;
  const deep = tower ? 13 + hash2(i, j, 716) * 4 : 6 + hash2(i, j, 716) * 3.4;
  const away = land.roadGap(x, z, 40);
  if (away < (built > 0 ? ROW : 3) + deep / 2 || sitesOf(land).taken(x, z, deep / 2 + 1)) return null;
  // Houses look down the hill. On the plains they line up along lanes.
  let [hx, hz] = [0, 0];
  if (slope > 0.09) [hx, hz] = [-gx / slope, -gz / slope];
  else {
    const turn = hash2(Math.floor(i / 6), Math.floor(j / 6), 717) * 0.9;
    const [c, s] = [1 / Math.sqrt(1 + turn * turn), turn / Math.sqrt(1 + turn * turn)];
    [hx, hz] = ([[c, s], [-s, c], [-c, -s], [s, -c]] as const)[Math.floor(hash2(i, j, 718) * 4)]!;
  }
  const { low, high } = footing(land, x, z, hx, hz, wide, deep);
  const y = y0 + Math.min(1.1, (high - y0) * 0.45) + 0.2;
  const tall = hash2(i, j, 719);
  const floors = tower ? 8 + Math.floor(tall * 7) : style0 === HomeStyle.Mud ? 1 + (tall > 0.4 ? 1 : 0) : style0 === HomeStyle.Timber ? 2 + (tall > 0.7 ? 1 : 0) : 1 + Math.floor(tall * (built > 0.6 ? 3.3 : 2));
  return { x, y, z, hx, hz, wide, deep, floors, foot: Math.max(0.6, y - low + 0.5), style: tower ? HomeStyle.Tower : style0, shop: false, seed };
}

/** Every building whose middle lies in a square of the world. Squares are whole tiles, 64 m a side. */
export function homesOn(land: Land, x0: number, z0: number, side: number, out: Home[]): Home[] {
  const inside = (h: Home): boolean => h.x >= x0 && h.x < x0 + side && h.z >= z0 && h.z < z0 + side;
  // A building stands up to 30 m from its road.
  const pieces = [...land.roadIndex.within(x0 - 32, z0 - 32, x0 + side + 32, z0 + side + 32, PIECES)];
  let last = -1;
  for (const piece of pieces) {
    const road = lineOf(piece);
    const plot = plotAt(sampleOf(piece));
    const key = road * 1048576 + plot;
    if (key === last) continue;
    last = key;
    for (const way of [1, -1] as const) {
      const home = rowHome(land, road, plot, way);
      if (home && inside(home)) out.push(home);
    }
  }
  const slack = 0.2;
  for (let j = Math.floor(z0 / YARD - slack); j <= Math.floor((z0 + side) / YARD + slack); j++) {
    for (let i = Math.floor(x0 / YARD - slack); i <= Math.floor((x0 + side) / YARD + slack); i++) {
      const home = yardHome(land, i, j);
      if (home && inside(home)) out.push(home);
    }
  }
  return out;
}

const PIECES: number[] = [];
const NEARBY: number[] = [];
