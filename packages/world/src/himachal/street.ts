import { hash2 } from '../noise.ts';
import { MODELS, type ModelName, type Placement } from '../roadside.ts';
import { Surface } from '../surfaces.ts';
import type { BoxProp } from '../types.ts';
import { REAL_HEIGHT } from './climate.ts';
import type { Home } from './homes.ts';
import { Cover, type Land } from './land.ts';
import { Built, RoadKind } from './pack.ts';
import { lineOf, sampleOf } from './roads.ts';
import { besideRoad, sitesOf, type Site } from './sites.ts';
import { inTheWay } from './things.ts';

/** Something slender that stands beside the road. */
export interface Post {
  readonly kind: 'pole' | 'lamp' | 'metro';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Direction of the road beside it. */
  readonly hx: number;
  readonly hz: number;
  readonly tall: number;
  /** Steel poles stand in the hills and concrete ones on the plains. Lamps hang on the poles of towns. */
  readonly steel: boolean;
  readonly lit: boolean;
  /** Which way the road lies: 1 to the left of (hx, hz) and -1 to the right. */
  readonly toRoad: 1 | -1;
  /** The next pole that its wires run to. */
  readonly next: { readonly x: number; readonly y: number; readonly z: number; readonly hx: number; readonly hz: number; readonly tall: number } | null;
  readonly seed: number;
  readonly road: number;
  readonly sample: number;
}

/** Everything that people have put along the roads of a square of the world. */
export interface Street {
  readonly posts: Post[];
  readonly models: Placement[];
  readonly sites: Site[];
}

/** Samples between two poles, two lamps, and two piers of the metro. */
const POLES = 9;
const LAMPS = 9;
const PIERS = 7;
/** Samples of the trunk road that the metro runs above, and how high. */
export const METRO = { from: 70, to: 1010, height: 10.2, wide: 8.8 } as const;

const divided = (kind: number): boolean => kind <= RoadKind.FourLane;

/** The electricity pole at a sample of a road, if there is one. */
function poleAt(land: Land, road: number, i: number): Omit<Post, 'next'> | null {
  const r = land.roads[road]!;
  if (i < 6 || i > r.count - 7 || r.kind[i]! > RoadKind.Rough) return null;
  if (r.built[i - 1] !== Built.Open || r.built[i] !== Built.Open || r.built[i + 1] !== Built.Open) return null;
  const real = r.y[i]! * REAL_HEIGHT;
  const town = land.settled(r.x[i]!, r.z[i]!);
  if (real > 3150 && town < -0.6) return null;
  // Lines come and go away from the villages.
  if (town < -1 && hash2(Math.floor(i / 270), road, 871) < 0.34) return null;
  const side = hash2(Math.floor(i / 180), road, 872) < 0.5 ? 1 : -1;
  const lay = Math.max(0, r.lay[i]! * side);
  const aside = side * (r.level[i]! + lay + (divided(r.kind[i]!) ? 1.6 : -0.5));
  const { x, z } = besideRoad(r, i, aside);
  if (inTheWay(land, x, z, road, i, 2)) return null;
  const steel = real > 520;
  return { kind: 'pole', x, y: r.y[i]!, z, hx: r.hx[i]!, hz: r.hz[i]!, tall: steel ? 7.4 : 8.4, steel, lit: town > 0.35, toRoad: side === 1 ? -1 : 1, seed: Math.floor(hash2(i, road, 873) * 65536), road, sample: i };
}

const PLAIN = 0xffffff;
const WALLS = [0xefe3c8, 0xe3a79a, 0x9cc3d4, 0xa9c9a0, 0xf0cf7a, 0xffffff];
const PAINTS = [0xf2f2ee, 0xd8d8d4, 0x9a2f28, 0x2c4a78, 0x3c3f44, 0xb8b49a, 0x51684b, 0xc7a23a];
const pick = <T>(list: readonly T[], luck: number): T => list[Math.min(list.length - 1, Math.floor(luck * list.length))]!;

/** Finds everything along the roads whose foot stands in a square of the world. `homes` are the buildings in and around it. */
export function streetOn(land: Land, x0: number, z0: number, side: number, homes: readonly Home[]): Street {
  const out: Street = { posts: [], models: [], sites: sitesOf(land).within(x0, z0, x0 + side, z0 + side) };
  const inside = (x: number, z: number): boolean => x >= x0 && x < x0 + side && z >= z0 && z < z0 + side;
  const put = (model: ModelName, x: number, y: number, z: number, fx: number, fz: number, tint = PLAIN): void => {
    if (inside(x, z)) out.models.push({ model, x, y, z, fx, fz, tint });
  };
  const book = sitesOf(land);
  const reach = 30;
  for (const piece of [...land.roadIndex.within(x0 - reach, z0 - reach, x0 + side + reach, z0 + side + reach, PIECES)]) {
    const l = lineOf(piece);
    const i = sampleOf(piece);
    const r = land.roads[l]!;
    const kind = r.kind[i]!;
    const [hx, hz] = [r.hx[i]!, r.hz[i]!];
    const near = Math.abs(r.x[i]! - x0 - side / 2) < side / 2 + reach && Math.abs(r.z[i]! - z0 - side / 2) < side / 2 + reach;
    if (!near) continue;

    if (i % POLES === 4) {
      const pole = poleAt(land, l, i);
      if (pole && inside(pole.x, pole.z) && !book.taken(pole.x, pole.z, -1.5)) {
        const next = poleAt(land, l, i + POLES);
        out.posts.push({ ...pole, next: next && !book.taken(next.x, next.z, -1.5) ? next : null });
      }
    }
    if (l === 0 && i >= METRO.from && i <= METRO.to && i % PIERS === 0 && inside(r.x[i]!, r.z[i]!)) {
      const k = i + PIERS;
      const next = k <= METRO.to ? { x: r.x[k]!, y: r.y[k]!, z: r.z[k]!, hx: r.hx[k]!, hz: r.hz[k]!, tall: METRO.height } : null;
      out.posts.push({ kind: 'metro', x: r.x[i]!, y: r.y[i]!, z: r.z[i]!, hx, hz, tall: METRO.height, steel: false, lit: false, toRoad: 1, next, seed: i, road: l, sample: i });
    }
    if (r.built[i] !== Built.Open || i < 12 || i > r.count - 13) continue;
    if (divided(kind) && i % LAMPS === 0 && !(l === 0 && i >= METRO.from - 4 && i <= METRO.to + 4) && inside(r.x[i]!, r.z[i]!) && (land.settled(r.x[i]!, r.z[i]!) > 0.18 || land.coverAt(r.x[i]!, r.z[i]!) === Cover.Built)) {
      out.posts.push({ kind: 'lamp', x: r.x[i]!, y: r.y[i]! + 0.2, z: r.z[i]!, hx, hz, tall: 9, steel: true, lit: true, toRoad: 1, next: null, seed: i, road: l, sample: i });
    }

    // Boards with words and pictures of bends are in signs.ts.
    if (!divided(kind) && kind <= RoadKind.Rough) {
      if (i % 3 === 0 && Math.abs(r.bend[i]!) > 0.042 && r.drift[i]! < 0.8) {
        const left = r.bend[i]! > 0;
        const way = i % 2 ? 1 : -1;
        // The outside of a left bend is on the right.
        const aside = (left ? -1 : 1) * (r.paved[i]! + 0.72);
        const { x, z } = besideRoad(r, i, aside);
        const inward = left ? 1 : -1;
        const [fx, fz] = [-hx * way * 0.72 + hz * inward * 0.69, -hz * way * 0.72 - hx * inward * 0.69];
        if (!inTheWay(land, x, z, l, i, 1.5)) put(left === (way === 1) ? 'sign_chevronLeft' : 'sign_chevronRight', x, r.y[i]!, z, fx, fz);
      }
    }

    const town = land.settled(r.x[i]!, r.z[i]!);
    const real = r.y[i]! * REAL_HEIGHT;
    for (const s of [1, -1] as const) {
      const c = hash2(i, l * 2 + (s === 1 ? 1 : 0), 881);
      const fall = Math.abs(s === 1 ? r.fallLeft[i]! : r.fallRight[i]!);
      if (kind === RoadKind.Track || r.drift[i]! > 0.4) continue;
      if (town > -1 && real < 3300 && c < 0.011) {
        // Cattle rest at the edge of the road. Those that walk on it are not part of the scenery.
        const stray = hash2(i, l, 882);
        const { x, z } = besideRoad(r, i, s * Math.min(r.level[i]! - 0.7, r.paved[i]! + 1.55));
        const turn = stray * 40;
        if (!inTheWay(land, x, z, l, i, 1.6)) put(stray < 0.45 ? 'cow_lying' : 'cow', x, r.y[i]! - 0.02, z, Math.sin(turn), Math.cos(turn));
      } else if (town > 0.1 && c > 0.955) {
        const { x, z } = besideRoad(r, i, s * (r.paved[i]! + 1.05 + hash2(i, l, 883) * 0.8));
        const turn = hash2(i, l, 884) * 40;
        if (!inTheWay(land, x, z, l, i, 1)) put(c > 0.978 ? 'person_a' : 'person_b', x, r.y[i]!, z, Math.sin(turn), Math.cos(turn), pick(PAINTS, hash2(i, l, 885)));
      } else if (town > 0.12 && kind === RoadKind.Highway && i % POLES !== 4 && i % POLES !== 3 && i % POLES !== 5 && c > 0.4 && c < 0.47 && fall < 3) {
        const { x, z } = besideRoad(r, i, s * (r.paved[i]! + 1.1));
        put(pick(['parked_car', 'parked_jeep', 'parked_bike', 'parked_bike', 'parked_pickup'] as const, hash2(i, l, 886)), x, r.y[i]!, z, hx * s, hz * s, pick(PAINTS, hash2(i, l, 887)));
      }
    }
  }

  // Shopkeepers and their customers.
  for (const h of homes) {
    if (!h.shop) continue;
    const luck = hash2(h.seed, 3, 891);
    if (luck > 0.62) continue;
    const u = (hash2(h.seed, 4, 891) - 0.5) * h.wide * 0.7;
    const [x, z] = [h.x + h.hx * (h.deep / 2 + 0.75) + h.hz * u, h.z + h.hz * (h.deep / 2 + 0.75) - h.hx * u];
    const turn = (hash2(h.seed, 5, 891) - 0.5) * 2.4 + (luck < 0.2 ? Math.PI : 0);
    put(luck < 0.31 ? 'person_a' : 'person_b', x, h.y - 0.12, z, h.hx * Math.cos(turn) + h.hz * Math.sin(turn), h.hz * Math.cos(turn) - h.hx * Math.sin(turn), pick(PAINTS, hash2(h.seed, 6, 891)));
  }

  // What stands at the stopping places. Models may lie outside the square that their site is in.
  for (const site of book.within(x0 - reach, z0 - reach, x0 + side + reach, z0 + side + reach)) furnish(land, site, put);
  return out;
}

/** Models that belong to a site. `u` runs to its left and `v` out of its front. */
function furnish(land: Land, site: Site, put: (model: ModelName, x: number, y: number, z: number, fx: number, fz: number, tint?: number) => void): void {
  const { x, y, z, hx, hz, seed } = site;
  const luck = (n: number): number => hash2(seed, n, 895);
  const level = site.kind === 'highway-dhaba' ? null : y;
  const at = (model: ModelName, u: number, v: number, turn: number, tint = PLAIN, up = 0): void => {
    const [px, pz] = [x + hz * u + hx * v, z - hx * u + hz * v];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    put(model, px, (level ?? land.smoothAt(px, pz)) + up, pz, hx * c + hz * s, hz * c - hx * s, tint);
  };
  const parked = (n: number, u: number, v: number, big: boolean): void => {
    const turn = (luck(n) < 0.5 ? Math.PI / 2 : -Math.PI / 2) + (luck(n + 1) - 0.5) * 0.25;
    at(big ? pick(['parked_lorry', 'parked_lorry', 'parked_bus'] as const, luck(n + 2)) : pick(['parked_car', 'parked_jeep', 'parked_pickup', 'parked_bike'] as const, luck(n + 2)), u, v, turn, pick(PAINTS, luck(n + 3)));
  };
  const crowd = (n: number, u: number, v: number): void => {
    at(luck(n) < 0.5 ? 'person_a' : 'person_b', u, v, luck(n + 1) * 6.28, pick(PAINTS, luck(n + 2)));
  };
  switch (site.kind) {
    case 'highway-dhaba':
      at('dhaba', -4, -4.5, 0, pick(WALLS, luck(1)), 0.12);
      if (luck(2) < 0.75) at('dhaba', 6.6, -5, 0, pick(WALLS, luck(3)), 0.12);
      for (let k = 0; k < 4; k++) if (luck(10 + k) < 0.72) parked(20 + k * 5, -13.5 + k * 9.2, 8.4, k < 2 || luck(14 + k) < 0.4);
      for (let k = 0; k < 4; k++) crowd(50 + k * 4, -8 + luck(70 + k) * 17, 1.4 + luck(80 + k) * 3);
      break;
    case 'dhaba':
      at('dhaba', 0, -2.3, 0, pick(WALLS, luck(1)), 0.1);
      if (luck(2) < 0.7) parked(20, -10.5, 1.5, luck(3) < 0.35);
      if (luck(4) < 0.6) parked(30, 10.5, 2, false);
      crowd(40, 3, 3.6);
      crowd(44, -2, 4.4);
      break;
    case 'stall':
      at('tea', luck(1) * 4 - 2, -1, 0);
      if (luck(2) < 0.65) parked(20, luck(3) < 0.5 ? 7.4 : -7.4, 0.3, false);
      crowd(30, 2.6, 1.3);
      if (luck(5) < 0.55) at('person_sit', -2.4, 1.2, 0.4, pick(PAINTS, luck(6)));
      if (luck(7) < 0.35) at('wood', 5.4, -1.6, 0);
      break;
    case 'shrine':
      at('temple', 0, -1.2, 0, PLAIN, 0.35);
      crowd(30, 1.8, 3.3);
      break;
    case 'shelter':
      at('shelter', 0, -0.4, 0, pick(WALLS, luck(1)), 0.05);
      if (luck(2) < 0.7) at('person_sit', 0.5, -0.45, 0, pick(PAINTS, luck(3)), 0.08);
      if (luck(4) < 0.6) crowd(30, -2.6, 1);
      break;
    case 'view':
      if (luck(1) < 0.7) parked(20, luck(2) * 8 - 4, 0.4, false);
      if (luck(3) < 0.35) parked(30, 9, 0.3, false);
      if (luck(4) < 0.6) crowd(40, -5, 0.6);
      break;
    case 'yard':
      for (let k = 0; k < 3; k++) at(luck(10 + k) < 0.55 ? 'wood' : 'hay', -5 + k * 4.4, -1.3 + luck(20 + k), luck(30 + k) * 0.5);
      if (luck(4) < 0.45) parked(40, 8.2, 0.6, true);
      break;
    case 'chorten':
      for (const u of [-6, 6]) at('flags', u, -0.4, 0, PLAIN, 3.1);
      if (luck(5) < 0.4) parked(20, -10, 1.4, false);
      break;
    case 'pagoda':
      crowd(30, 3, 9);
      crowd(34, -2, 8.4);
      break;
    default:
  }
}

/** Boxes that stand in for posts, sites and models in physics. */
export function streetSolids({ posts, models, sites }: Street, name: string): BoxProp[] {
  const out: BoxProp[] = [];
  const box = (id: string, x: number, y: number, z: number, hx: number, hz: number, half: readonly [number, number, number]): void => {
    out.push({ kind: 'box', id: `${name},${id}`, surface: Surface.Rock, half: { x: half[0], y: half[1], z: half[2] }, pitch: 0, facing: { x: hx, z: hz }, position: { x, y, z } });
  };
  posts.forEach((p, n) => {
    const wide = p.kind === 'metro' ? 1 : 0.13;
    box(`p${n}`, p.x, p.y + 2, p.z, p.hx, p.hz, [wide, 3, wide]);
  });
  models.forEach((m, n) => {
    MODELS[m.model].forEach(([cx, cy, cz, sx, sy, sz], k) => box(`m${n}.${k}`, m.x + m.fz * cx + m.fx * cz, m.y + cy, m.z - m.fx * cx + m.fz * cz, m.fx, m.fz, [sx, sy, sz]));
  });
  sites.forEach((s, n) => {
    (SOLIDS[s.kind] ?? []).forEach(([cx, cy, cz, sx, sy, sz], k) => box(`s${n}.${k}`, s.x + s.hz * cx + s.hx * cz, s.y + cy, s.z - s.hx * cx + s.hz * cz, s.hx, s.hz, [sx, sy, sz]));
  });
  return out;
}

/** Solid parts of the sites that are drawn here rather than made of models: middle, then half size. */
const SOLIDS: Partial<Readonly<Record<Site['kind'], readonly (readonly [number, number, number, number, number, number])[]>>> = {
  gate: [[-9.4, 9, 0, 4.4, 10, 5.2], [9.4, 9, 0, 4.4, 10, 5.2]],
  tank: [[0, 5, 0, 2.6, 6, 2.6]],
  mast: [[0, 4, 0, 1, 5, 1]],
  kiln: [[0, 4, 0, 2, 6, 2], [0, 0.6, 0, 7.5, 1.8, 17]],
  fuel: [[-5.4, 1.4, 0.4, 0.4, 2.4, 0.4], [5.4, 1.4, 0.4, 0.4, 2.4, 0.4], [-3, 0.6, 0.4, 0.5, 1.2, 1.4], [3, 0.6, 0.4, 0.5, 1.2, 1.4], [0, 1.4, -8.5, 5, 2.4, 2.2]],
  gurdwara: [[0, 3, 0, 11, 5, 11]],
  monastery: [[0, 3, -1, 11, 8, 7]],
  pagoda: [[0, 2, 0, 5, 4, 5]],
  chorten: [[0, 1, -1.4, 1.5, 2, 1.5]],
  toll: [[0, 1.5, 0, 1.1, 2.5, 3], [16.6, 1.5, 0, 0.7, 2.5, 2.4], [-16.6, 1.5, 0, 0.7, 2.5, 2.4]],
};

const PIECES: number[] = [];
