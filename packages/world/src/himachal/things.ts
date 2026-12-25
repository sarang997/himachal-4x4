import { hash2 } from '../noise.ts';
import { Surface, type SurfaceId } from '../surfaces.ts';
import type { BoxProp } from '../types.ts';
import { homesOn, plotAt, rowHome, STOREY, type Home } from './homes.ts';
import type { Land, OpenTunnels, Survey } from './land.ts';
import { Built, RoadKind, ROAD_STEP } from './pack.ts';
import { plantsOn } from './plants.ts';
import { lineOf, sampleOf, type RoadLine } from './roads.ts';
import { signBook, signSolids } from './signs.ts';
import { streetOn, streetSolids, type Street } from './street.ts';

/** Metres along one side of a tile. Ground and everything standing on it is made tile by tile. */
export const TILE = 64;

/** Things that are built rather than grown. Each is drawn as one shape, and most can be driven into. */
export type ItemKind = 'deck' | 'deck-rail' | 'pier' | 'lining' | 'portal' | 'barrier' | 'parapet';

export interface Item {
  readonly kind: ItemKind;
  /** Middle of its foot, in world coordinates. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Unit direction that its +Z points along. */
  readonly hx: number;
  readonly hz: number;
  /** Rise per metre along that direction. */
  readonly climb: number;
  /** Full size across, upward and along. */
  readonly wide: number;
  readonly tall: number;
  readonly long: number;
  /** 0 to 1, different for each. */
  readonly tint: number;
  /** The piece of road that it belongs to: which road, and the sample that the piece starts from. */
  readonly road: number;
  readonly sample: number;
}

/** Whatever stands on one tile, in world coordinates. */
export interface TileThings {
  /** Trees, bushes and boulders, PLANT_STRIDE numbers each. */
  readonly plants: Float32Array<ArrayBuffer>;
  readonly homes: readonly Home[];
  readonly items: readonly Item[];
  readonly street: Street;
  /** Fixed boxes that stand in for the items and buildings in physics. */
  readonly boxes: readonly BoxProp[];
}

export const DECK_DEPTH = 0.75;
/** Metres that the ends of a bridge reach onto the banks. */
export const LANDING = 1.6;
/** Room inside a tunnel, from the road to the roof. */
export const TUNNEL_HEIGHT = 6.2;

/** Solid boxes for an item, as [across, up, along, half across, half up, half along] from its foot. */
function solidsOf(item: Item): readonly (readonly [number, number, number, number, number, number, SurfaceId])[] {
  const [w, h, l] = [item.wide / 2, item.tall / 2, item.long / 2];
  switch (item.kind) {
    case 'deck': return [[0, -h, 0, w, h, l, Surface.Tarmac]];
    case 'lining': return [[w + 0.25, h, 0, 0.25, h, l, Surface.Rock], [-w - 0.25, h, 0, 0.25, h, l, Surface.Rock], [0, item.tall + 0.25, 0, w, 0.25, l, Surface.Rock]];
    case 'portal': return [];
    default: return [[0, h, 0, w, h, l, Surface.Rock]];
  }
}

function boxesOf(item: Item, name: string): BoxProp[] {
  const slant = Math.sqrt(1 + item.climb * item.climb);
  return solidsOf(item).map(([across, up, along, x, y, z, surface], i) => ({
    kind: 'box', id: `${name}.${i}`, surface, half: { x, y, z }, pitch: -Math.atan(item.climb), facing: { x: item.hx, z: item.hz },
    position: { x: item.x + item.hz * across + (item.hx * along) / slant, y: item.y + up + along * item.climb, z: item.z - item.hx * across + (item.hz * along) / slant },
  }));
}

/** Whether a place lies on a road other than the piece it belongs to, or right beside it. */
export function inTheWay(land: Land, x: number, z: number, line: number, sample: number, room: number): boolean {
  for (const piece of land.roadIndex.within(x - 24, z - 24, x + 24, z + 24, NEARBY)) {
    const l = lineOf(piece);
    const i = sampleOf(piece);
    if (l === line && Math.abs(i - sample) < 12) continue;
    const r = land.roads[l]!;
    const [dx, dz] = [r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
    const t = Math.min(1, Math.max(0, ((x - r.x[i]!) * dx + (z - r.z[i]!) * dz) / (dx * dx + dz * dz || 1)));
    const [ex, ez] = [x - r.x[i]! - dx * t, z - r.z[i]! - dz * t];
    const reach = r.paved[i]! + room;
    if (ex * ex + ez * ez < reach * reach && Math.abs(r.y[i]! - land.roads[line]!.y[sample]!) < 4) return true;
  }
  return false;
}

/** Bridges, tunnels and whatever keeps traffic from falling off the hill, along the pieces of road on one tile. */
export function roadworks(land: Land, tx: number, tz: number, out: Item[]): void {
  const [x0, z0] = [tx * TILE, tz * TILE];
  const pieces = land.roadIndex.within(x0 + 0.01, z0 + 0.01, x0 + TILE - 0.01, z0 + TILE - 0.01, PIECES);
  for (const piece of pieces) {
    const l = lineOf(piece);
    const r = land.roads[l]!;
    const i = sampleOf(piece);
    const [ax, az, bx, bz] = [r.x[i]!, r.z[i]!, r.x[i + 1]!, r.z[i + 1]!];
    const [dx, dz] = [bx - ax, bz - az];
    const run = Math.sqrt(dx * dx + dz * dz) || 1;
    const [hx, hz] = [dx / run, dz / run];
    const climb = (r.y[i + 1]! - r.y[i]!) / run;
    const [mx, my, mz] = [(ax + bx) / 2, (r.y[i]! + r.y[i + 1]!) / 2, (az + bz) / 2];
    const kind = r.kind[i]!;
    const paved = (r.paved[i]! + r.paved[i + 1]!) / 2;
    const tint = hash2(i, l, 501);
    const item = (what: ItemKind, aside: number, up: number, wide: number, tall: number, long: number): void => {
      out.push({ kind: what, x: mx + hz * aside, y: my + up, z: mz - hx * aside, hx, hz, climb, wide, tall, long, tint, road: l, sample: i });
    };
    const both = (what: number): boolean => r.built[i] === what && r.built[i + 1] === what;
    if (both(Built.Bridge)) {
      // Bends open gaps between straight pieces on the outside, so each reaches a little into the next.
      const lap = Math.abs(r.bend[i]!) * paved * ROAD_STEP + 0.06;
      // The ends rest on the banks, so that no gap opens where the ground falls away.
      const [back, on] = [r.built[i - 1] === Built.Bridge ? 0 : LANDING, r.built[i + 2] === Built.Bridge ? 0 : LANDING];
      const shift = (on - back) / 2;
      out.push({ kind: 'deck', x: mx + hx * shift, y: my + climb * shift, z: mz + hz * shift, hx, hz, climb, wide: paved * 2 + 1.3, tall: DECK_DEPTH, long: run + lap + back + on, tint, road: l, sample: i });
      for (const side of [1, -1]) {
        if (!inTheWay(land, mx + hz * side * (paved + 0.5), mz - hx * side * (paved + 0.5), l, i, 2.4)) item('deck-rail', side * (paved + 0.5), 0, 0.22, 1.05, run + lap * 0.5);
      }
      if (i % 5 === 0) {
        const below = land.smoothAt(mx, mz);
        if (my - below > 5) item('pier', 0, below - my - 2, Math.min(9, paved * 1.1), my - below + 2 - DECK_DEPTH, 1.5);
      }
      continue;
    }
    if (r.built[i] === Built.Tunnel || r.built[i + 1] === Built.Tunnel) {
      const lap = Math.abs(r.bend[i]!) * paved * ROAD_STEP + 0.06;
      item('lining', 0, 0, (paved + 0.75) * 2, TUNNEL_HEIGHT, run + lap);
      if (r.built[i] !== r.built[i + 1]) {
        // Portals look outward.
        const out_ = r.built[i] === Built.Tunnel ? 1 : -1;
        out.push({ kind: 'portal', x: mx + hx * out_ * 2, y: my + climb * out_ * 2, z: mz + hz * out_ * 2, hx: hx * out_, hz: hz * out_, climb: 0, wide: (paved + 0.75) * 2, tall: TUNNEL_HEIGHT, long: 1, tint, road: l, sample: i });
      }
      continue;
    }
    if (kind >= RoadKind.Rough || !both(Built.Open)) continue;
    for (const side of [1, -1] as const) {
      const fall = side === 1 ? r.fallLeft[i]! : r.fallRight[i]!;
      const lay = Math.max(0, ((r.lay[i]! + r.lay[i + 1]!) / 2) * side);
      // Walls of snow do the same job, and lay-bys are kept open except at the edge of a drop.
      if (fall < 2.6 || r.drift[i]! > 0.6 || (lay > 0 && fall < 4)) continue;
      const aside = side * (paved + lay + (kind === RoadKind.Hill ? 1.15 : 0.95));
      const [px, pz] = [mx + hz * aside, mz - hx * aside];
      // Nothing may stand across the mouth of another road.
      if (inTheWay(land, px, pz, l, i, 2.4)) continue;
      // Houses at the edge of the road need no barrier in front of their doors.
      if (rowHome(land, l, plotAt(i), side) || rowHome(land, l, plotAt(i + 1), side)) continue;
      // Hill roads have parapets on the worst stretches, with gaps to push rubble through.
      if (kind === RoadKind.Hill) {
        if (hash2(Math.floor(i / 9), l * 2 + side, 502) < 0.22 && fall < 9) continue;
        item('parapet', aside, -0.15, 0.42, 0.78, run * 0.74);
      } else {
        if (hash2(Math.floor(i / 16), l * 2 + side, 503) < 0.12 && fall < 6) continue;
        item('barrier', aside, 0, 0.3, 0.8, run + 0.05);
      }
    }
  }
}

/** The walls of a building, down to the ground that they stand on. */
function wallsOf(h: Home, name: string): BoxProp {
  const top = h.floors * STOREY + 0.6;
  return { kind: 'box', id: name, surface: Surface.Rock, pitch: 0, half: { x: h.wide / 2, y: (top + h.foot) / 2, z: h.deep / 2 }, facing: { x: h.hx, z: h.hz }, position: { x: h.x, y: h.y + (top - h.foot) / 2, z: h.z } };
}

/** Metres that a building may reach from its middle. */
const REACH = 16;

/** Everything on the tile whose corner is at (tx, tz) tiles. `ground` is its survey at one metre. */
export function thingsOn(land: Land, tx: number, tz: number, ground: Survey, open: OpenTunnels): TileThings {
  const [x0, z0] = [tx * TILE, tz * TILE];
  const items: Item[] = [];
  roadworks(land, tx, tz, items);
  // Trees keep clear of the houses next door too.
  const around = homesOn(land, x0 - REACH, z0 - REACH, TILE + REACH * 2, []);
  const homes = around.filter((h) => h.x >= x0 && h.x < x0 + TILE && h.z >= z0 && h.z < z0 + TILE);
  const plants: number[] = [];
  plantsOn(land, ground, x0, z0, TILE, around, plants);
  const boxes = items.filter((i) => i.kind !== 'lining' || open.length > 0).flatMap((item, n) => boxesOf(item, `${tx},${tz},${n}`));
  homes.forEach((h, n) => boxes.push(wallsOf(h, `${tx},${tz},h${n}`)));
  // Customers may stand across the edge from their shop.
  const street = streetOn(land, x0, z0, TILE, around);
  boxes.push(...streetSolids(street, `${tx},${tz}`), ...signSolids(signBook(land).within(x0, z0, x0 + TILE, z0 + TILE), `${tx},${tz}`));
  return { plants: Float32Array.from(plants), homes, items, street, boxes };
}

const PIECES: number[] = [];
const NEARBY: number[] = [];
export type { RoadLine };
