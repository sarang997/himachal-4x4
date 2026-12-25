import { hash2 } from '../noise.ts';
import { drynessAt, REAL_HEIGHT } from './climate.ts';
import { Cover, type Land } from './land.ts';
import { Built, RoadKind, ROAD_STEP } from './pack.ts';
import type { LayUse, RoadLine } from './roads.ts';

/** Places beside the roads that are worth a look, each different from the houses around it. */
export type SiteKind = LayUse | 'highway-dhaba' | 'fuel' | 'toll' | 'kiln' | 'tank' | 'mast' | 'gate' | 'gurdwara' | 'monastery' | 'pagoda';

export interface Site {
  readonly kind: SiteKind;
  /** Its middle, on the ground. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Unit direction that its front faces. */
  readonly hx: number;
  readonly hz: number;
  /** Metres around it that houses and trees keep clear of. */
  readonly radius: number;
  /** Metres that its walls reach down a slope. */
  readonly foot: number;
  readonly seed: number;
  /** The road that it belongs to, or -1, and the sample beside it. */
  readonly road: number;
  readonly sample: number;
  readonly side: 1 | -1;
}

const CELL = 128;

/** Every site of the world, found by where it is. */
export class SiteBook {
  readonly all: readonly Site[];
  private readonly cells = new Map<number, Site[]>();

  constructor(land: Land) {
    this.all = findSites(land);
    for (const site of this.all) {
      const key = this.key(Math.floor(site.x / CELL), Math.floor(site.z / CELL));
      const list = this.cells.get(key);
      if (list) list.push(site);
      else this.cells.set(key, [site]);
    }
  }

  private key(i: number, j: number): number {
    return (j + 1024) * 2048 + i + 1024;
  }

  /** Sites whose middle lies in a rectangle. */
  within(x0: number, z0: number, x1: number, z1: number): Site[] {
    const out: Site[] = [];
    for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
        for (const s of this.cells.get(this.key(i, j)) ?? []) if (s.x >= x0 && s.x < x1 && s.z >= z0 && s.z < z1) out.push(s);
      }
    }
    return out;
  }

  /** Whether a place is taken by a site. */
  taken(x: number, z: number, room: number): boolean {
    for (let j = Math.floor((z - WIDEST - room) / CELL); j <= Math.floor((z + WIDEST + room) / CELL); j++) {
      for (let i = Math.floor((x - WIDEST - room) / CELL); i <= Math.floor((x + WIDEST + room) / CELL); i++) {
        for (const s of this.cells.get(this.key(i, j)) ?? []) if ((s.x - x) ** 2 + (s.z - z) ** 2 < (s.radius + room) ** 2) return true;
      }
    }
    return false;
  }
}

/** Metres around the largest site. */
const WIDEST = 34;
const books = new WeakMap<Land, SiteBook>();

export function sitesOf(land: Land): SiteBook {
  let book = books.get(land);
  if (!book) books.set(land, book = new SiteBook(land));
  return book;
}

/** A place beside a road, `aside` metres to its left. */
export function besideRoad(r: RoadLine, i: number, aside: number): { x: number; z: number } {
  return { x: r.x[i]! + r.hz[i]! * aside, z: r.z[i]! - r.hx[i]! * aside };
}

/** How far the ground under a building falls away from its middle. */
function footOf(land: Land, x: number, z: number, y: number, reach: number): number {
  let low = y;
  for (let k = 0; k < 8; k++) low = Math.min(low, land.smoothAt(x + Math.sin(k * 0.7854) * reach, z + Math.cos(k * 0.7854) * reach));
  return Math.min(14, y - low + 0.6);
}

function findSites(land: Land): Site[] {
  const out: Site[] = [];
  const free = (x: number, z: number, radius: number): boolean => out.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > (s.radius + radius) ** 2);
  const add = (kind: SiteKind, x: number, z: number, hx: number, hz: number, radius: number, more: Partial<Site> = {}): void => {
    const y = more.y ?? land.smoothAt(x, z);
    out.push({ kind, x, y, z, hx, hz, radius, foot: footOf(land, x, z, y, radius * 0.8), seed: Math.floor(hash2(Math.round(x), Math.round(z), 821) * 1e6), road: -1, sample: 0, side: 1, ...more });
  };

  landmarks(land, add, free);

  // The highways of the plains have toll plazas, filling stations and big restaurants for lorry drivers.
  land.roads.forEach((r, road) => {
    for (const { from, to, mid, side, wide, use, seed } of r.lays) {
      const aside = side * (r.level[mid]! + wide * (use === 'view' ? 0.4 : 0.52));
      const { x, z } = besideRoad(r, mid, aside);
      if (crossed(land, x, z, road, mid)) continue;
      add(use, x, z, -r.hz[mid]! * side, r.hx[mid]! * side, (to - from) * ROAD_STEP * 0.42, { y: r.y[mid]!, foot: 1.5, seed, road, sample: mid, side });
    }
    const wideAt = (i: number): boolean => r.kind[i]! <= RoadKind.FourLane && r.built[i] === Built.Open;
    const beside = (kind: SiteKind, slot: number, wanted: number, setBack: number, radius: number, salt: number): void => {
      for (let s = 0; s * slot < r.count; s++) {
        for (let k = 0; k < 6; k++) {
          const i = s * slot + Math.floor(hash2(road * 64 + s, k, salt) * slot);
          if (i < 60 || i > r.count - 60 || !wideAt(i) || !wideAt(i - 14) || !wideAt(i + 14) || Math.abs(r.bend[i]!) > 0.002) continue;
          const side = hash2(road * 64 + s, k + 40, salt) < 0.5 ? 1 : -1;
          const { x, z } = besideRoad(r, i, side * (r.level[i]! + setBack));
          if (land.settled(x, z) > wanted || Math.abs(land.smoothAt(x, z) - r.y[i]!) > 1.4) continue;
          if (land.riverGap(x, z, radius) < radius || land.lakeAt(x, z) > -1e6 || !free(x, z, radius) || crossed(land, x, z, road, i, radius)) continue;
          add(kind, x, z, -r.hz[i]! * side, r.hx[i]! * side, radius, { road, sample: i, side });
          break;
        }
      }
    };
    if (road === 0) {
      for (const km of [38, 118, 262]) {
        let i = r.km.findIndex((v) => v >= km);
        while (i > 0 && i < r.count - 200 && (!wideAt(i) || Math.abs(r.bend[i]!) > 0.001 || land.settled(r.x[i]!, r.z[i]!) > 0.1 || crossed(land, r.x[i]!, r.z[i]!, road, i, 30))) i += 5;
        add('toll', r.x[i]!, r.z[i]!, r.hx[i]!, r.hz[i]!, 30, { y: r.y[i]!, foot: 1, road, sample: i });
      }
    }
    beside('fuel', 900, 0.5, 13, 16, 841);
    beside('highway-dhaba', 330, 0.35, 15, 21, 842);
  });

  // Brick kilns smoke among the fields of Punjab and Haryana.
  const { x0, z0, x1, z1 } = land.bounds;
  const cell = 1300;
  for (let j = 0; j * cell < z1 - z0; j++) {
    for (let i = 0; i * cell < x1 - x0; i++) {
      if (hash2(i, j, 851) > 0.7) continue;
      const [x, z] = [x0 + (i + hash2(i, j, 852)) * cell, z0 + (j + hash2(i, j, 853)) * cell];
      if (land.smoothAt(x, z) * REAL_HEIGHT > 380 || land.coverAt(x, z) !== Cover.Crops || land.settled(x, z) > -0.2) continue;
      const gap = land.roadGap(x, z, 760);
      if (gap >= 760 || gap < 55 || !free(x, z, 30)) continue;
      const turn = hash2(i, j, 854) * 6.283;
      add('kiln', x, z, Math.sin(turn), Math.cos(turn), 30);
    }
  }
  return out;
}

/** Whether another road runs through a place beside a road. */
function crossed(land: Land, x: number, z: number, road: number, sample: number, room = 12): boolean {
  return land.roads.some((r, l) => {
    if (l === road) {
      const from = Math.max(0, sample - 90);
      for (let i = from; i < Math.min(r.count, sample + 90); i += 2) if (Math.abs(i - sample) > 26 && (r.x[i]! - x) ** 2 + (r.z[i]! - z) ** 2 < (r.level[i]! + room) ** 2) return true;
      return false;
    }
    if (!r.start && !r.end) return false;
    for (const join of [r.start, r.end]) if (join && join[0] === road && Math.abs(join[1] - sample) < 40) return true;
    return false;
  });
}

/** Towers over the towns, and the few buildings that everybody knows. */
function landmarks(land: Land, add: (kind: SiteKind, x: number, z: number, hx: number, hz: number, radius: number, more?: Partial<Site>) => void, free: (x: number, z: number, radius: number) => boolean): void {
  const trunk = land.roads[0]!;
  const at = besideRoad(trunk, 42, 74);
  add('gate', at.x, at.z, -trunk.hz[42]!, trunk.hx[42]!, 34);
  land.data.places.forEach((p, n) => {
    const seek = (salt: number, near: number, far: number, room: number, steep: number): { x: number; z: number } | null => {
      let best: { x: number; z: number } | null = null;
      let least = Infinity;
      for (let k = 0; k < 14; k++) {
        const turn = hash2(n, k, salt) * 6.283;
        const d = near + (far - near) * hash2(n, k, salt + 1);
        const [x, z] = [p.x + Math.sin(turn) * d, p.z + Math.cos(turn) * d];
        const slope = Math.hypot(land.smoothAt(x + 7, z) - land.smoothAt(x - 7, z), land.smoothAt(x, z + 7) - land.smoothAt(x, z - 7)) / 14;
        if (slope > steep || !free(x, z, 12) || land.roadGap(x, z, room + 2) < room || land.riverGap(x, z, 14) < 12 || land.lakeAt(x, z) > -1e6) continue;
        const cost = d + slope * 160;
        if (cost < least) [least, best] = [cost, { x, z }];
      }
      return best;
    };
    const road = land.roads[p.road]!;
    const [rx, rz] = [road.x[p.sample]!, road.z[p.sample]!];
    const facing = (x: number, z: number): [number, number] => {
      const d = Math.hypot(rx - x, rz - z) || 1;
      return [(rx - x) / d, (rz - z) / d];
    };
    if (p.name === 'Kiratpur Sahib') {
      const spot = seek(861, 36, 90, 26, 0.25);
      if (spot) add('gurdwara', spot.x, spot.z, ...facing(spot.x, spot.z), 26);
    }
    if (p.name === 'Manali') {
      const spot = seek(862, 60, 190, 15, 0.45);
      if (spot) add('pagoda', spot.x, spot.z, ...facing(spot.x, spot.z), 14);
    }
    if (drynessAt(p.x, p.z) > 0.3 && (/Key|Dhankar|Tabo|Kaza|Kibber|Keylong|Kunzum/.test(p.name))) {
      const spot = seek(863, /Key|Dhankar/.test(p.name) ? 30 : 60, 170, 18, 0.7);
      if (spot) add('monastery', spot.x, spot.z, ...facing(spot.x, spot.z), 24);
    }
    if (p.kind === 'sight' || p.kind === 'pass') return;
    const real = land.smoothAt(p.x, p.z) * REAL_HEIGHT;
    if (real < 1000) {
      const spot = seek(864, 30, p.kind === 'village' ? 90 : 170, 10, 0.2);
      if (spot) add('tank', spot.x, spot.z, ...facing(spot.x, spot.z), 7);
    }
    const spot = seek(866, 40, p.kind === 'village' ? 110 : 220, 9, 0.6);
    if (spot) add('mast', spot.x, spot.z, ...facing(spot.x, spot.z), 4);
  });
}
