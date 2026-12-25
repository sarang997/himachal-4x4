import { lerp, smoothstep } from './noise.ts';
import { Surface, type SurfaceId } from './surfaces.ts';
import { distance, layTrail, nearestSample, smooth, type Trail } from './trail.ts';
import type { BoxProp } from './types.ts';

/** The tarmac road through the valley. Traffic keeps left, as it does in Himachal. */
export interface Highway {
  readonly road: Trail;
  /** Metres from the middle of the road to the middle of a lane. */
  readonly lane: number;
  /** Samples between which the road is in the open. Beyond them it runs through the tunnel that joins its two ends. */
  readonly portals: readonly [number, number];
  /** Samples at either end of the bridge deck. */
  readonly bridge: readonly [number, number];
  /** Sample where the trail from camp crosses. */
  readonly crossing: number;
}

/** Half the width of the tarmac. */
export const TARMAC = 3.6;
const LANE = 1.8;
/** Length of road hidden inside each tunnel mouth. */
export const TUNNEL = 46;

/** The bridge lies exactly along +Z, so its deck needs no turning. */
const BRIDGE = { x: 332, from: -240, to: -186 } as const;

const ROUTE = [
  // Both tunnel mouths face exactly along X, so passing from one to the other is a plain shift.
  [-452, -345], [-420, -345], [-388, -345], [-356, -345], [-292, -337], [-222, -344], [-146, -354], [-66, -349], [4, -352], [44, -350], [104, -345],
  [172, -340], [236, -330], [290, -308], [322, -278], [332, -250], [332, -232], [332, -212], [332, -192], [334, -168], [343, -120], [352, -66], [357, -26],
  // First hairpin, by the river terraces.
  [358, -2], [361, 8], [370, 13.5], [379.5, 9], [383, -2], [385, -30], [386, -62], [386, -94],
  // Second, above the bridge.
  [386.5, -114], [390, -124], [399, -128.5], [408.5, -124], [412, -114], [414, -90], [416, -48], [413, -6], [402, 38], [383, 82], [360, 108],
  // Third, at the village.
  [345, 121], [338, 135], [343, 149], [357, 156], [374, 153], [394, 145], [412, 142], [434, 142], [456, 142], [480, 142],
] as const;

const CREEK_CLEARANCE = 4.4;

/** Lays the road. Heights follow set levels, not the land, because a mountain road is cut to an even climb. */
export function layHighway(trail: Trail, creekLevel: (x: number) => number): Highway {
  const road = layTrail('highway', ROUTE, TARMAC);
  const last = road.count - 1;
  let crossing = 0;
  let gap = Infinity;
  let meets = 0;
  for (let i = 0; i < road.count; i++) {
    if (road.z[i]! > -300) continue;
    const k = nearestSample(trail, road.x[i]!, road.z[i]!);
    const d = distance(trail.x[k]!, trail.z[k]!, road.x[i]!, road.z[i]!);
    if (d < gap) {
      gap = d;
      crossing = i;
      meets = k;
    }
  }
  const bridge = [nearestSample(road, BRIDGE.x, BRIDGE.from), nearestSample(road, BRIDGE.x, BRIDGE.to)] as const;
  const deck = creekLevel(BRIDGE.x) + CREEK_CLEARANCE;
  const level = trail.y[meets]!;
  const levels = [[0, level + 5], [TUNNEL + 20, level + 4], [crossing - 60, level], [crossing + 60, level], [bridge[0] - 14, deck], [bridge[1] + 14, deck], [last - TUNNEL - 40, 84], [last, 86]] as const;
  for (let k = 0; k + 1 < levels.length; k++) {
    const [[a, ya], [b, yb]] = [levels[k]!, levels[k + 1]!];
    for (let i = a; i <= b; i++) road.y[i] = lerp(ya, yb, (i - a) / (b - a));
  }
  smooth(road.y, 14, 3);
  // Smoothing must not lift or bend the deck, or the ground where the trail crosses.
  for (let i = 0; i < road.count; i++) {
    const fromDeck = Math.max(0, bridge[0] - i, i - bridge[1]);
    road.y[i] = lerp(deck, road.y[i]!, smoothstep(2, 24, fromDeck));
    road.y[i] = lerp(level, road.y[i]!, smoothstep(6, 40, Math.abs(i - crossing)));
  }
  return { road, lane: LANE, portals: [TUNNEL, last - TUNNEL], bridge, crossing };
}

/** Inside dimensions of the concrete gallery at each tunnel mouth. */
export const GALLERY = { half: 4.6, height: 5.6, length: 22, wall: 0.4 } as const;
export const DECK = { half: 3.95, thickness: 0.6, rail: 1.3 } as const;

/** Solid parts of the road that the ground cannot provide. All of them line up with the axes. */
export function highwaySolids({ road, portals, bridge }: Highway): BoxProp[] {
  const solids: BoxProp[] = [];
  const box = (id: string, x: number, y: number, z: number, hx: number, hy: number, hz: number, surface: SurfaceId): void => {
    solids.push({ kind: 'box', id, surface, pitch: 0, half: { x: hx, y: hy, z: hz }, position: { x, y, z } });
  };
  const deck = road.y[bridge[0]]!;
  const [from, to] = [road.z[bridge[0]]! - 1, road.z[bridge[1]]! + 1];
  const middle = (from + to) / 2;
  const reach = (to - from) / 2;
  box('bridge-deck', BRIDGE.x, deck - DECK.thickness / 2, middle, DECK.half, DECK.thickness / 2, reach, Surface.Tarmac);
  for (const side of [1, -1]) box(`bridge-rail${side}`, BRIDGE.x + side * (DECK.half + 0.12), deck + DECK.rail / 2, middle, 0.12, DECK.rail / 2, reach, Surface.Rock);
  portals.forEach((i, end) => {
    const outward = end === 0 ? 1 : -1;
    const x = road.x[i]! + (outward * GALLERY.length) / 2;
    const floor = Math.min(road.y[i]!, road.y[i + outward * GALLERY.length]!);
    for (const side of [1, -1]) {
      box(`gallery-${end}${side}`, x, floor + GALLERY.height / 2, road.z[i]! + side * (GALLERY.half + GALLERY.wall / 2), GALLERY.length / 2, GALLERY.height / 2, GALLERY.wall / 2, Surface.Rock);
    }
    box(`gallery-roof-${end}`, x, floor + GALLERY.height + 0.35, road.z[i]!, GALLERY.length / 2, 0.35, GALLERY.half + GALLERY.wall, Surface.Rock);
  });
  return solids;
}

export interface TunnelShift { readonly x: number; readonly y: number; readonly z: number }

/** How far a truck at this place, moving this way along X, is carried by the tunnel. Null everywhere else. */
export function throughTunnel({ road, portals }: Highway, x: number, z: number, vx: number): TunnelShift | null {
  // Deep enough inside that a camera behind the truck comes out inside the other mouth too.
  const [a, b] = [portals[0] + 11, portals[1] - 11];
  const west = vx < 0 && x < road.x[a]! && x > road.x[a]! - 6 && Math.abs(z - road.z[a]!) < GALLERY.half;
  const east = vx > 0 && x > road.x[b]! && x < road.x[b]! + 6 && Math.abs(z - road.z[b]!) < GALLERY.half;
  if (!west && !east) return null;
  const s = west ? 1 : -1;
  return { x: s * (road.x[b]! - road.x[a]!), y: s * (road.y[b]! - road.y[a]!), z: s * (road.z[b]! - road.z[a]!) };
}
