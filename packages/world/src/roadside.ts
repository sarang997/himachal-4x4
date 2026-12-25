import type { Highway } from './highway.ts';
import { hash2, lerp, smoothstep } from './noise.ts';
import { Surface, type SurfaceId } from './surfaces.ts';
import { distance, headingAt } from './trail.ts';
import type { BoxProp, Vec3 } from './types.ts';

/** Solid parts in the model's own axes: x to its left, y up, z out of its front. Middle, then half size. */
type Solid = readonly [cx: number, cy: number, cz: number, hx: number, hy: number, hz: number];

const post: readonly Solid[] = [[0, 1.1, -0.03, 0.05, 1.5, 0.05]];
const hoarding: readonly Solid[] = [[0, 1.2, -0.03, 1.1, 1.5, 0.06]];
const person: readonly Solid[] = [[0, 0.8, 0, 0.2, 0.8, 0.2]];
const stone: readonly Solid[] = [[0, 0.2, 0, 0.21, 0.5, 0.1]];

/** Everything that can stand beside the road. The models are built by tools/roadside. */
export const MODELS = {
  house_a: [[0, 2.6, 0, 3.6, 3.8, 2.8]],
  house_b: [[0, 1.3, 0.3, 3.3, 2.3, 2.9]],
  house_c: [[0, 2.9, 0.2, 3.4, 4, 3.2]],
  dhaba: [
    [0, -0.9, 0.2, 4.7, 1, 3.6], [0, 1.5, -2.9, 4.5, 1.5, 0.12], [4.4, 1.5, -1.4, 0.12, 1.5, 1.5], [-4.4, 1.5, -1.4, 0.12, 1.5, 1.5], [-2.6, 1.5, -1.6, 0.1, 1.5, 1.3],
    [-3.55, 0.55, 1.6, 0.85, 0.5, 0.42], [-1.75, 0.5, 1.5, 0.5, 0.42, 0.5], [0.6, 0.45, 1.1, 0.8, 0.4, 0.85], [3.1, 0.45, 1.1, 0.8, 0.4, 0.85], [4, 0.45, -0.8, 0.26, 0.4, 0.65],
    [-4.3, 1.4, 3.2, 0.08, 1.4, 0.08], [-1.45, 1.4, 3.2, 0.08, 1.4, 0.08], [1.45, 1.4, 3.2, 0.08, 1.4, 0.08], [4.3, 1.4, 3.2, 0.08, 1.4, 0.08], [-4.55, 0.5, 3.35, 0.27, 0.45, 0.27],
  ],
  tea: [[0, 0.9, 0, 1.6, 1.8, 1.15], [-0.2, 0.2, 1.95, 1, 0.3, 0.16]],
  temple: [[0, -0.6, 0, 3.2, 1.2, 3.2], [0, 1.9, 0, 2.5, 1.5, 2.5], [2.9, 3, 2.9, 0.06, 3.6, 0.06], [-2.9, 3, 2.9, 0.06, 3.6, 0.06]],
  shelter: [[0, -0.8, 0, 2.2, 0.9, 1.3], [0, 1.3, -0.85, 2, 1.3, 0.35], [1.92, 1.3, -0.35, 0.1, 1.3, 0.7], [-1.92, 1.3, -0.35, 0.1, 1.3, 0.7], [1.9, 1.3, 0.95, 0.08, 1.3, 0.08], [-1.9, 1.3, 0.95, 0.08, 1.3, 0.08]],
  sign_hairpinLeft: post, sign_hairpinRight: post, sign_steep: post, sign_rocks: post, sign_cattle: post, sign_horn: post,
  sign_chevronLeft: post, sign_chevronRight: post,
  slogan0: hoarding, slogan1: hoarding, slogan2: hoarding, slogan3: hoarding, sign_village: hoarding,
  sign_bridge: [[0.7, 0.8, -0.05, 0.05, 1.3, 0.05], [-0.7, 0.8, -0.05, 0.05, 1.3, 0.05]],
  mile0: stone, mile1: stone, mile2: stone,
  parapet: [[0, 0.22, 0, 0.65, 0.58, 0.18]],
  rail: [[0, 0.36, -0.03, 2, 0.42, 0.09]],
  pole: [[0, 3, 0, 0.12, 4, 0.12]],
  /** The bridge and the tunnel bring their own solids, in highway.ts. */
  bridge_bay: [],
  abutment: [[4.5, 0.4, -0.4, 0.36, 1.4, 0.36], [-4.5, 0.4, -0.4, 0.36, 1.4, 0.36]],
  gallery: [[8, 1.6, 0.25, 3, 4.8, 0.36], [-8, 1.6, 0.25, 3, 4.8, 0.36], [4.95, 2.4, 0.4, 0.4, 3.6, 0.6], [-4.95, 2.4, 0.4, 0.4, 3.6, 0.6]],
  flags: [],
  cow: [[0, 0.7, 0.1, 0.27, 0.75, 0.85]],
  cow_lying: [[0, 0.4, 0.1, 0.32, 0.42, 0.85]],
  person_a: person, person_b: person, person_sit: [[0, 0.6, 0.15, 0.22, 0.65, 0.3]],
  hay: [[0, 0.9, 0, 0.85, 1.1, 0.85]],
  wood: [[0, 0.55, 0, 1.3, 0.75, 0.33]],
  drywall: [[0, 0.1, 0, 1.6, 0.85, 0.26]],
  parked_lorry: [[0, 1.6, 0, 1.2, 1.4, 3.75]],
  parked_bus: [[0, 1.6, 0, 1.2, 1.3, 4.75]],
  parked_jeep: [[0, 1.05, 0, 0.88, 0.85, 2.1]],
  parked_pickup: [[0, 1.05, 0, 0.86, 0.8, 2.35]],
  parked_car: [[0, 0.8, 0, 0.78, 0.65, 1.78]],
  parked_bike: [[0, 0.5, 0, 0.2, 0.5, 1]],
} as const satisfies Record<string, readonly Solid[]>;
export type ModelName = keyof typeof MODELS;

/** One model standing somewhere. (fx, fz) is the unit direction that its front faces. */
export interface Placement {
  readonly model: ModelName;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly fx: number;
  readonly fz: number;
  /** Paint, as a hex colour. */
  readonly tint: number;
}

/** Level ground for a building. */
export interface Terrace {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly radius: number;
}

const CREAM = 0xefe3c8;
const PINK = 0xe3a79a;
const BLUE = 0x9cc3d4;
const GREEN = 0xa9c9a0;
const YELLOW = 0xf0cf7a;
const PLAIN = 0xffffff;

/** model, road sample, side (1 is left of someone driving toward higher samples), metres from the middle of the road, paint, radius of its terrace, height above the road. */
type Site = readonly [model: ModelName, at: number, side: 1 | -1, off: number, tint: number, radius: number, lift: number];

/** The hamlet by the camp turning, then the village around the last hairpin. */
const SITES: readonly Site[] = [
  ['dhaba', 562, -1, 15, CREAM, 8.5, 0],
  ['tea', 588, 1, 8.6, PLAIN, 4.5, 0],
  ['shelter', 531, -1, 8.2, YELLOW, 4.5, 0],
  ['house_b', 588, -1, 13.5, BLUE, 6, 0.1],
  ['house_a', 611, -1, 15.5, PLAIN, 7, 0.2],
  ['house_c', 617, 1, 13, PINK, 6.5, 0],
  ['house_b', 640, 1, 13.5, GREEN, 6, 0],
  ['house_a', 662, 1, 16, PLAIN, 7, 0],
  ['house_c', 641, -1, 14.5, CREAM, 6.5, 0.1],
  ['tea', 1226, 1, 9.4, PLAIN, 4.5, -0.1],
  ['house_a', 1456, -1, 15, PLAIN, 7, 0.1],
  ['house_b', 1428, -1, 12, PINK, 6, 0],
  ['house_c', 1486, -1, 13, BLUE, 6.5, 0],
  ['temple', 1546, 1, 16, PLAIN, 7, 2.2],
  ['house_a', 1601, 1, 15.5, PLAIN, 7, 0],
  ['tea', 1581, 1, 8.6, PLAIN, 4.5, 0],
];

/** Gravel lay-bys where people stop and cattle rest: road sample, metres to the left, radius. */
const LAYBYS: readonly (readonly [at: number, aside: number, radius: number])[] = [
  [652, -7.4, 4], [703, 7.6, 5], [1222, 7.6, 3.6], [1231, 7.2, 3.6], [1470, -7.4, 4.4], [1443, -7.8, 5], [1612, 7.4, 4.2], [1522, 7.6, 4], [1590, 7.4, 3.4],
];

type Ground = (x: number, z: number) => number;

function spot({ road }: Highway, at: number, aside: number): { x: number; z: number; hx: number; hz: number } {
  const h = headingAt(road, at);
  return { x: road.x[at]! + h.z * aside, z: road.z[at]! - h.x * aside, hx: h.x, hz: h.z };
}

/** Ground to be levelled before the road is cut. */
export function terraces(highway: Highway): Terrace[] {
  const level = (at: number, aside: number, radius: number, lift: number): Terrace => {
    const { x, z } = spot(highway, at, aside);
    return { x, z, radius, y: highway.road.y[at]! + lift };
  };
  return [...LAYBYS.map(([at, aside, radius]) => level(at, aside, radius, 0)), ...SITES.map(([, at, side, off, , radius, lift]) => level(at, side * off, radius, lift))];
}

/** Raises or cuts the land to a terrace. */
export function levelled(terrace: Terrace, x: number, z: number, land: number): number {
  const d = distance(x, z, terrace.x, terrace.z);
  const wide = terrace.radius + 7;
  return d >= wide ? land : lerp(terrace.y, land, smoothstep(terrace.radius, wide, d));
}

/** Stands everything along the finished road. */
export function layRoadside(highway: Highway, ground: Ground): Placement[] {
  const { road, portals, bridge, crossing } = highway;
  const out: Placement[] = [];
  const put = (model: ModelName, x: number, y: number, z: number, fx: number, fz: number, tint = PLAIN): void => {
    out.push({ model, x, y, z, fx, fz, tint });
  };
  /** Stands something beside the road. `turn` 0 faces the road, 1 faces drivers coming from lower samples and -1 those from higher ones. */
  const beside = (model: ModelName, at: number, aside: number, turn: 0 | 1 | -1, tint = PLAIN, y?: number): void => {
    const { x, z, hx, hz } = spot(highway, at, aside);
    const s = aside > 0 ? -1 : 1;
    const [fx, fz] = turn === 0 ? [hz * s, -hx * s] : [-hx * turn, -hz * turn];
    put(model, x, y ?? ground(x, z), z, fx, fz, tint);
  };
  for (const [model, at, side, off, tint, , lift] of SITES) beside(model, at, side * off, 0, tint, road.y[at]! + lift);

  // Around the buildings: (model, sample, metres to the left, which way it faces, paint).
  const yard: readonly (readonly [ModelName, number, number, 0 | 1 | -1, number?])[] = [
    ['parked_lorry', 546, -8.4, -1, 0xd9722e], ['parked_jeep', 575, -8.6, 1, 0xf2f2ee], ['parked_bike', 569, -9.6, 0, 0x7a1f1f], ['parked_car', 603, 6.4, 1, 0x3d6e96], ['parked_pickup', 652, -6.6, -1, 0x9b3b2d],
    ['person_sit', 588, 6.7, 0], ['person_b', 584, 6.6, 1], ['person_a', 592, -8.6, 0], ['person_b', 565, -11.2, 0], ['person_a', 531, -7.4, 0], ['person_a', 634, 8.6, -1],
    ['cow', 700, 6.6, 1], ['cow_lying', 706, 6.2, 0], ['cow', 520, -7.2, -1], ['cow_lying', 653, 8.2, -1],
    ['wood', 600, -11.4, 0], ['wood', 627, 9.8, 0], ['hay', 603, -18, 0], ['hay', 651, 18.6, 0], ['hay', 629, -21, 0], ['drywall', 623, -9.4, 0], ['drywall', 626, -9.4, 0], ['drywall', 672, 9.2, 0], ['drywall', 675, 9.2, 0], ['drywall', 678, 9.2, 0],
    ['person_sit', 1226, 7.5, 0], ['parked_bike', 1231, 6.4, -1, 0x2f4f7f], ['person_b', 1221, 6.8, 1],
    ['parked_jeep', 1470, -6.5, -1, 0xf2f2ee], ['cow', 1441, -7, 1], ['person_a', 1446, -6.8, 0], ['hay', 1433, -14.8, 0], ['wood', 1463, -9.8, 0],
    ['person_a', 1541, 8.2, 0], ['person_sit', 1581, 6.7, 0], ['person_b', 1590, 7, 0], ['parked_car', 1612, 6.2, 1, 0xc9c4b4], ['cow_lying', 1523, 6.8, -1],
  ];
  for (const [model, at, aside, turn, tint] of yard) beside(model, at, aside, turn, tint);

  // Bends: how far the heading swings over 40 m, as the sine of the angle over each half.
  const swing = (i: number): number => {
    const [a, b] = [headingAt(road, Math.max(1, i - 12)), headingAt(road, Math.min(road.count - 2, i + 12))];
    return b.x * a.z - b.z * a.x;
  };
  const hairpins: { at: number; left: boolean }[] = [];
  for (let i = portals[0] + 40; i < portals[1] - 40; i++) {
    const turn = swing(i);
    const size = turn < 0 ? -turn : turn;
    const last = hairpins[hairpins.length - 1];
    if (size < 0.92 || (last && i - last.at < 60)) continue;
    // The middle of the bend lies a little further on.
    hairpins.push({ at: i + 9, left: turn > 0 });
  }
  for (const { at, left } of hairpins) {
    for (const way of [1, -1] as const) {
      const turnsLeft = left === (way === 1);
      beside(turnsLeft ? 'sign_hairpinLeft' : 'sign_hairpinRight', at - way * 52, way * 5.4, way);
      beside('sign_horn', at - way * 32, way * 5.3, way);
      for (const k of [4, 8.6, 13.2]) beside(turnsLeft ? 'sign_chevronLeft' : 'sign_chevronRight', Math.round(at - way * (15 - k)), (left ? -1 : 1) * 5.9, way);
    }
  }
  const boards: readonly (readonly [ModelName, number, 1 | -1, number])[] = [
    ['sign_village', 458, 1, 6.6], ['sign_village', 742, -1, 6.6], ['sign_village', 1408, 1, 6.2],
    ['slogan0', 250, 1, 6.4], ['slogan1', 912, 1, 6.2], ['slogan2', 1150, -1, 6.2], ['slogan3', 1330, 1, 6.2], ['slogan2', 330, -1, 6.4], ['slogan0', 1010, -1, 6.2],
    ['sign_bridge', 818, 1, 5.6], ['sign_bridge', 906, -1, 5.6], ['sign_rocks', 948, 1, 5.3], ['sign_rocks', 1372, -1, 5.3], ['sign_cattle', 428, 1, 5.4], ['sign_cattle', 760, -1, 5.4], ['sign_steep', 902, 1, 5.3], ['sign_steep', 1636, -1, 5.3],
    ['mile2', 150, 1, 5], ['mile1', 700, -1, 5], ['mile0', 1000, 1, 5], ['mile0', 1200, -1, 5], ['mile2', 1500, 1, 5], ['mile1', 400, 1, 5],
  ];
  for (const [model, at, way, off] of boards) beside(model, at, way * off, way);

  // Parapet stones and steel rails wherever the ground falls away beside the road.
  const near = (x: number, z: number, reach: number): boolean => out.some((p) => p.model !== 'parapet' && p.model !== 'rail' && distance(p.x, p.z, x, z) < reach);
  for (const side of [1, -1] as const) {
    let next = 0;
    for (let i = portals[0] + 26; i < portals[1] - 26; i++) {
      if (i < next || (i > bridge[0] - 6 && i < bridge[1] + 6) || Math.abs(i - crossing) < 22) continue;
      const edge = spot(highway, i, side * 4.75);
      const beyond = spot(highway, i, side * 9);
      if (ground(beyond.x, beyond.z) > road.y[i]! - 2.1 || near(edge.x, edge.z, 2.2)) continue;
      const block = Math.floor(i / 34);
      // Now and then a stretch has been knocked away.
      if (hash2(block, side, 71) < 0.12) continue;
      const steel = hash2(block, side, 72) < 0.42 && Math.abs(swing(i)) < 0.2;
      const s = -side;
      put(steel ? 'rail' : 'parapet', edge.x, ground(edge.x, edge.z), edge.z, edge.hz * s, -edge.hx * s);
      next = i + (steel ? 4 : 2);
    }
  }

  // Bridge: sixteen bays, the abutments and prayer flags along the rails.
  const deck = road.y[bridge[0]]!;
  const [from, to] = [road.z[bridge[0]]! - 1, road.z[bridge[1]]! + 1];
  const [x, bay] = [road.x[bridge[0]]!, 3.5];
  const bays = Math.floor((to - from) / bay);
  const start = (from + to) / 2 - (bays * bay) / 2;
  for (let k = 0; k < bays; k++) put('bridge_bay', x, deck, start + (k + 0.5) * bay, 0, 1);
  put('abutment', x, deck, from, 0, 1);
  put('abutment', x, deck, to, 0, -1);
  for (let k = 0; k < 9; k++) for (const side of [1, -1]) put('flags', x + side * 4.2, deck + 1.95, from + 3.6 + k * 6, side, 0);
  const temple = out.find((p) => p.model === 'temple')!;
  for (const [dx, dz, fx, fz] of [[0, 2.9, 0, 1], [0, -2.9, 0, 1], [2.9, 0, 1, 0], [-2.9, 0, 1, 0]] as const) {
    // Turned with the temple.
    const [px, pz] = [temple.fz * dx + temple.fx * dz, temple.fz * dz - temple.fx * dx];
    const [qx, qz] = [temple.fz * fx + temple.fx * fz, temple.fz * fz - temple.fx * fx];
    put('flags', temple.x + px, temple.y + 4.5, temple.z + pz, qx, qz);
  }

  // The tunnel mouths.
  portals.forEach((i, end) => {
    const out1 = end === 0 ? 1 : -1;
    const mouth = i + out1 * 22;
    put('gallery', road.x[i]! + out1 * 22, Math.min(road.y[i]!, road.y[mouth]!), road.z[i]!, out1, 0);
  });

  // Power line on the uphill side, stepping over whatever is in the way.
  let since = 0;
  for (let i = portals[0] + 34; i < portals[1] - 24; i++) {
    since++;
    if (since < 36 || (i > bridge[0] - 4 && i < bridge[1] + 4) || Math.abs(i - crossing) < 12) continue;
    const l = spot(highway, i, 7.6);
    const r = spot(highway, i, -7.6);
    const side = ground(l.x, l.z) > ground(r.x, r.z) + 0.6 ? 1 : -1;
    const p = side > 0 ? l : r;
    if (near(p.x, p.z, 5.2) || SITES.some(([model, at, s, off]) => {
      const b = spot(highway, at, s * off);
      return distance(b.x, b.z, p.x, p.z) < (model === 'tea' || model === 'shelter' ? 4 : 7);
    })) continue;
    put('pole', p.x, ground(p.x, p.z), p.z, p.hx, p.hz);
    since = 0;
  }
  return out;
}

/** Colliders for everything beside the road. */
export function roadsideSolids(placements: readonly Placement[]): BoxProp[] {
  return placements.flatMap((p, n) => (MODELS[p.model] as readonly Solid[]).map(([cx, cy, cz, hx, hy, hz], k): BoxProp => {
    const surface: SurfaceId = Surface.Rock;
    const position: Vec3 = { x: p.x + p.fz * cx + p.fx * cz, y: p.y + cy, z: p.z - p.fx * cx + p.fz * cz };
    return { kind: 'box', id: `${p.model}-${n}-${k}`, surface, pitch: 0, facing: { x: p.fx, z: p.fz }, half: { x: hx, y: hy, z: hz }, position };
  }));
}
