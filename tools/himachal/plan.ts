/**
 * Lays drivable roads along real ones. The real line shrinks by six, so its own bends would be far too tight and its
 * climbs too steep. This searches for the cheapest road that stays near the real one while keeping to a smallest bend,
 * a steepest climb and shallow cuttings. Where the land rises faster than the road may, hairpins come out by themselves.
 */
import { blur, resample, type Ground, type Line } from './ground.ts';
import type { RoadClass } from './routes.ts';

export interface Design {
  /** Half the width of everything that must be level: carriageway and shoulders. */
  readonly half: number;
  /** Steepest climb, as rise over run. */
  readonly climb: number;
  /** Bend radii that may be used, widest first. */
  readonly radii: readonly number[];
  /** Metres that the road may wander from the real line before it starts to cost much. */
  readonly stray: number;
  readonly step: number;
  /** Cost of a metre of tunnel and of viaduct, in metres of plain road. */
  readonly tunnel: number;
  readonly viaduct: number;
}

/** Cuttings deeper than this become tunnels, and embankments higher than this become viaducts. */
export const DEEP = 10;
export const HIGH = 8;

export const DESIGNS: Readonly<Record<RoadClass, Design>> = {
  expressway: { half: 17, climb: 0.035, radii: [900, 420, 240], stray: 90, step: 24, tunnel: 9, viaduct: 5 },
  fourlane: { half: 11.5, climb: 0.06, radii: [400, 170, 85, 52], stray: 90, step: 16, tunnel: 7, viaduct: 5.5 },
  highway: { half: 5.6, climb: 0.075, radii: [220, 95, 46, 26, 15], stray: 90, step: 12, tunnel: 26, viaduct: 11 },
  hill: { half: 4.4, climb: 0.1, radii: [160, 70, 34, 19, 11], stray: 110, step: 10, tunnel: 45, viaduct: 14 },
  rough: { half: 3.6, climb: 0.115, radii: [120, 55, 28, 16, 10.5], stray: 110, step: 10, tunnel: 70, viaduct: 26 },
  track: { half: 2.6, climb: 0.17, radii: [90, 40, 21, 13, 9], stray: 170, step: 10, tunnel: 90, viaduct: 60 },
};

export const CELL = 8;
const TURNS = 32;
/** Metres of guide planned at once, and how much of that is kept before looking ahead again. */
const AHEAD = 2600;
const KEEP = 1500;

/** What stands in the way, on an 8 m grid over the whole world. */
export class Obstacles {
  readonly x0: number;
  readonly z0: number;
  readonly width: number;
  readonly height: number;
  /** 1 in a river, 2 on its stony bed, 3 in a lake. */
  readonly water: Uint8Array;
  /** Water height near rivers and lakes. */
  readonly level: Float32Array;
  /** Number of the road that has claimed a cell, counted from 1. */
  readonly road: Uint8Array;

  constructor(ground: Ground) {
    const { grid } = ground;
    this.x0 = grid.x0;
    this.z0 = grid.z0;
    this.width = (grid.width - 1) * 2;
    this.height = (grid.height - 1) * 2;
    const n = this.width * this.height;
    this.water = new Uint8Array(n);
    this.level = new Float32Array(n).fill(-1e9);
    this.road = new Uint8Array(n);
  }

  cell(x: number, z: number): number {
    const i = Math.min(this.width - 1, Math.max(0, Math.floor((x - this.x0) / CELL)));
    const j = Math.min(this.height - 1, Math.max(0, Math.floor((z - this.z0) / CELL)));
    return j * this.width + i;
  }

  /** Calls back for each cell whose middle lies within `reach` of a point. */
  around(x: number, z: number, reach: number, visit: (cell: number, distance: number) => void): void {
    const [i0, i1] = [Math.floor((x - reach - this.x0) / CELL), Math.floor((x + reach - this.x0) / CELL)];
    const [j0, j1] = [Math.floor((z - reach - this.z0) / CELL), Math.floor((z + reach - this.z0) / CELL)];
    for (let j = Math.max(0, j0); j <= Math.min(this.height - 1, j1); j++) {
      for (let i = Math.max(0, i0); i <= Math.min(this.width - 1, i1); i++) {
        const d = Math.hypot(this.x0 + (i + 0.5) * CELL - x, this.z0 + (j + 0.5) * CELL - z);
        if (d <= reach) visit(j * this.width + i, d);
      }
    }
  }
}

export interface Pose { x: number; z: number; y: number; /** Direction as an angle whose sine is +X and cosine +Z. */ a: number }

export interface Plan {
  x: number[];
  z: number[];
  y: number[];
  /** Guide sample that each point is nearest to. */
  guide: number[];
  /** Largest gap between road and land that the search accepted. */
  worst: number;
}

interface Options {
  design: Design;
  ground: Ground;
  obstacles: Obstacles;
  /** Real line in game space, 8 m apart. */
  guide: Line;
  start: Pose | readonly Pose[];
  /** Road numbers that may be touched near the start and the end. */
  touches: readonly number[];
  /** Road that has been laid up to the start. */
  before?: { readonly x: readonly number[]; readonly z: readonly number[]; readonly y: readonly number[] };
  goal: {
    x: number; z: number; /** Direction to arrive in, if it matters. */ a?: number | undefined; /** Height of the road that is met there. */ y?: number | undefined;
    /** True where the road goes on into a tunnel, so that it may end in a cutting. */ walled?: boolean;
  };
}

class Heap {
  private items = new Int32Array(1 << 20);
  private keys = new Float32Array(1 << 20);
  size = 0;
  clear(): void { this.size = 0; }
  push(item: number, key: number): void {
    if (this.size === this.items.length) {
      const [items, keys] = [new Int32Array(this.size * 2), new Float32Array(this.size * 2)];
      items.set(this.items);
      keys.set(this.keys);
      this.items = items;
      this.keys = keys;
    }
    let i = this.size++;
    const { items, keys } = this;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      items[i] = items[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    items[i] = item;
    keys[i] = key;
  }
  pop(): number {
    const { items, keys } = this;
    const top = items[0]!;
    const n = --this.size;
    const item = items[n]!;
    const key = keys[n]!;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= n) break;
      if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
      if (keys[c]! >= key) break;
      items[i] = items[c]!;
      keys[i] = keys[c]!;
      i = c;
    }
    items[i] = item;
    keys[i] = key;
    return top;
  }
}

const heap = new Heap();
let states = 0;
let cost = new Float32Array(0);
let px = new Float32Array(0);
let pz = new Float32Array(0);
let py = new Float32Array(0);
let pa = new Float32Array(0);
let bend = new Int8Array(0);
let parent = new Int32Array(0);

function room(n: number): void {
  if (n > states) {
    states = n;
    cost = new Float32Array(n);
    px = new Float32Array(n);
    pz = new Float32Array(n);
    py = new Float32Array(n);
    pa = new Float32Array(n);
    bend = new Int8Array(n);
    parent = new Int32Array(n);
  }
  cost.fill(Infinity, 0, n);
}

const wrap = (a: number): number => a - Math.floor(a / (2 * Math.PI)) * 2 * Math.PI;
const turnOf = (a: number): number => Math.floor((wrap(a) / (2 * Math.PI)) * TURNS + 0.5) % TURNS;

/** The road behind the start of a search, newest first, so that a new stretch cannot run into the one before it. */
const behind = { x: [] as number[], z: [] as number[], y: [] as number[], back: [] as number[] };
/** Metres of road behind a point that it is checked against. */
const MEMORY = 9000;

function remember(x: readonly number[], z: readonly number[], y: readonly number[]): void {
  for (const list of [behind.x, behind.z, behind.y, behind.back]) list.length = 0;
  let back = 0;
  for (let i = x.length - 2; i >= 0 && back < MEMORY; i--) {
    back += Math.hypot(x[i + 1]! - x[i]!, z[i + 1]! - z[i]!);
    behind.x.push(x[i]!);
    behind.z.push(z[i]!);
    behind.y.push(y[i]!);
    behind.back.push(back);
  }
}

/** Whether a point comes too close to an earlier part of the road that leads to `k`. Legs at different heights need room for a wall. */
function crosses(k: number, x: number, z: number, y: number, step: number, half: number, tightest: number): boolean {
  // Any road is close to its own last few metres.
  const own = tightest * Math.PI + 14;
  let [j, back] = [k, step];
  while (back < MEMORY) {
    j = parent[j]!;
    back += step;
    if (j < 0) break;
    if (back < own) continue;
    const d = Math.hypot(px[j]! - x, pz[j]! - z);
    if (d < half * 2 + 3 + Math.abs(py[j]! - y) / 2.3) return true;
    // Nothing nearer can follow until this gap has been covered.
    for (let far = Math.floor((d - 60) / step); far > 0 && j >= 0; far--) {
      j = parent[j]!;
      back += step;
    }
    if (j < 0) break;
  }
  if (j >= 0) return false;
  let clear = 0;
  for (let i = 0; i < behind.x.length && back + behind.back[i]! < MEMORY; i++) {
    if (behind.back[i]! < clear || back + behind.back[i]! < own) continue;
    const d = Math.hypot(behind.x[i]! - x, behind.z[i]! - z);
    if (d < half * 2 + 3 + Math.abs(behind.y[i]! - y) / 2.3) return true;
    if (d > 60) clear = behind.back[i]! + d - 60;
  }
  return false;
}

/** One look ahead: from a pose to the guide point `to`. Returns null when nothing gets there. */
function search(options: Options, starts: readonly Pose[], from: number, to: number, last: boolean, wide: number): Plan | null {
  const { design, ground, obstacles, guide, goal, touches } = options;
  const { step, climb, radii } = design;
  // Land around this part of the guide.
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = from; i <= to; i++) {
    x0 = Math.min(x0, guide.x[i]!);
    z0 = Math.min(z0, guide.z[i]!);
    x1 = Math.max(x1, guide.x[i]!);
    z1 = Math.max(z1, guide.z[i]!);
  }
  for (const s of starts) {
    x0 = Math.min(x0, s.x);
    z0 = Math.min(z0, s.z);
    x1 = Math.max(x1, s.x);
    z1 = Math.max(z1, s.z);
  }
  x0 = Math.floor((x0 - wide) / CELL) * CELL;
  z0 = Math.floor((z0 - wide) / CELL) * CELL;
  const w = Math.ceil((x1 + wide - x0) / CELL) + 1;
  const h = Math.ceil((z1 + wide - z0) / CELL) + 1;
  // Nearest guide point to every cell, spread outward from the guide.
  const near = new Int32Array(w * h).fill(-1);
  const queue: number[] = [];
  for (let i = from; i <= to; i++) {
    const c = Math.floor((guide.z[i]! - z0) / CELL) * w + Math.floor((guide.x[i]! - x0) / CELL);
    if (near[c] === -1) { near[c] = i; queue.push(c); }
  }
  const gap = (c: number, i: number): number => Math.hypot(x0 + ((c % w) + 0.5) * CELL - guide.x[i]!, z0 + (Math.floor(c / w) + 0.5) * CELL - guide.z[i]!);
  for (let k = 0; k < queue.length; k++) {
    const c = queue[k]!;
    const i = c % w;
    for (const d of [i > 0 ? -1 : 0, i < w - 1 ? 1 : 0, c >= w ? -w : 0, c < w * (h - 1) ? w : 0]) {
      if (d === 0) continue;
      const n = near[c]!;
      const next = c + d;
      const g = gap(next, n);
      if (g > wide || (near[next] !== -1 && gap(next, near[next]!) <= g + 1e-6)) continue;
      near[next] = n;
      queue.push(next);
    }
  }
  room(w * h * TURNS);
  heap.clear();
  const [tx, tz] = last ? [goal.x, goal.z] : [guide.x[to]!, guide.z[to]!];
  const estimate = (x: number, z: number): number => Math.max(0, Math.hypot(tx - x, tz - z) - (last ? 0 : 60)) * 1.02;
  const stateOf = (x: number, z: number, a: number): number => {
    const [i, j] = [Math.floor((x - x0) / CELL), Math.floor((z - z0) / CELL)];
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : (j * w + i) * TURNS + turnOf(a);
  };
  const origin = starts[0]!;
  for (const s of starts) {
    const k = stateOf(s.x, s.z, s.a);
    if (k < 0) continue;
    cost[k] = 0;
    px[k] = s.x;
    pz[k] = s.z;
    py[k] = s.y;
    pa[k] = s.a;
    bend[k] = 0;
    parent[k] = -1;
    heap.push(k, estimate(s.x, s.z));
  }
  const bends: number[] = [0];
  for (const r of radii) bends.push(1 / r, -1 / r);
  const tightest = radii[radii.length - 1]!;
  const done = new Uint8Array(w * h * TURNS);
  let found = -1;
  while (heap.size > 0) {
    const k = heap.pop();
    if (done[k]) continue;
    done[k] = 1;
    const [x, z, y, a] = [px[k]!, pz[k]!, py[k]!, pa[k]!];
    const cellHere = Math.floor(k / TURNS);
    if (last ? Math.hypot(goal.x - x, goal.z - z) < 9 && (goal.a === undefined || Math.cos(a - goal.a) > 0.94) && (goal.walled || Math.abs((goal.y ?? landAt(ground, obstacles, x, z)) - y) < 4) : Math.hypot(tx - x, tz - z) < 42 || (near[cellHere]! >= to - 1 && gap(cellHere, near[cellHere]!) < 160)) {
      found = k;
      break;
    }
    for (let b = 0; b < bends.length; b++) {
      const curve = bends[b]!;
      const next = a + curve * step;
      const middle = a + curve * step * 0.5;
      const nx = x + Math.sin(middle) * step;
      const nz = z + Math.cos(middle) * step;
      const s = stateOf(nx, nz, next);
      if (s < 0 || done[s]) continue;
      const cell = Math.floor(s / TURNS);
      const n = near[cell]!;
      if (n < 0) continue;
      const o = obstacles.cell(nx, nz);
      const water = obstacles.water[o]!;
      const land = landAt(ground, obstacles, nx, nz);
      const rise = climb * step * (1 - 0.35 * Math.min(1, tightest * Math.abs(curve)));
      let ny = Math.min(y + rise, Math.max(y - rise, land));
      const tight = Math.abs(curve) * tightest;
      let c = 1;
      if (land - ny > DEEP || ny - land > HIGH) {
        // Tunnels and viaducts run level and nearly straight.
        if (ny - land > 34 || Math.abs(curve) * radii[1]! > 1.01) continue;
        ny = y;
        c += land > ny ? design.tunnel : design.viaduct;
      } else c += ((ny - land) / 4) ** 2;
      c += 0.6 * ((ny - y) / (climb * step)) ** 2;
      c += tight * tight * 0.6 + Math.abs(curve) * 6;
      // Swinging from one bend straight into the other is uncomfortable.
      const change = Math.abs(bends[bend[k]!]! - curve) * tightest;
      c += change * change * 0.28;
      const astray = gap(cell, n) / design.stray;
      c += astray * astray * 0.55;
      // Ground that falls away to the side means high walls.
      const [sx, sz] = [Math.cos(middle) * 9, -Math.sin(middle) * 9];
      const across = Math.abs(ground.at(nx + sx, nz + sz) - ground.at(nx - sx, nz - sz)) / 18;
      c += across * across * 0.9 * (design.half / 4.4);
      if (water === 1) c += 5;
      else if (water === 3) c += 7;
      else if (water === 2) c += 1.6;
      if (water === 1 && obstacles.water[obstacles.cell(x, z)] !== 1) c += 40 / step;
      const owner = obstacles.road[o]!;
      if (owner && !(touches.includes(owner) && (Math.hypot(nx - origin.x, nz - origin.z) < 70 || (last && Math.hypot(nx - goal.x, nz - goal.z) < 70)))) c += 14;
      const total = cost[k]! + c * step;
      if (total >= cost[s]!) continue;
      if (crosses(k, nx, nz, ny, step, design.half, tightest)) continue;
      cost[s] = total;
      px[s] = nx;
      pz[s] = nz;
      py[s] = ny;
      pa[s] = next;
      bend[s] = b;
      parent[s] = k;
      heap.push(s, total + estimate(nx, nz));
    }
  }
  if (found < 0) return null;
  const plan: Plan = { x: [], z: [], y: [], guide: [], worst: 0 };
  for (let k = found; k >= 0; k = parent[k]!) {
    plan.x.push(px[k]!);
    plan.z.push(pz[k]!);
    plan.y.push(py[k]!);
    plan.guide.push(near[Math.floor(k / TURNS)]!);
    // Halfway points keep the curve true between the corners of the search.
    const p = parent[k]!;
    if (p >= 0) {
      const curve = bends[bend[k]!]!;
      const middle = pa[p]! + curve * step * 0.25;
      plan.x.push(px[p]! + Math.sin(middle) * step * 0.5);
      plan.z.push(pz[p]! + Math.cos(middle) * step * 0.5);
      plan.y.push((py[k]! + py[p]!) / 2);
      plan.guide.push(near[Math.floor(k / TURNS)]!);
    }
  }
  for (const list of [plan.x, plan.z, plan.y, plan.guide]) list.reverse();
  return plan;
}

/** Heights of the land as a road builder sees it: over water it is the lowest a bridge may be. */
export function landAt(ground: Ground, obstacles: Obstacles, x: number, z: number): number {
  const o = obstacles.cell(x, z);
  const water = obstacles.water[o]!;
  const land = ground.at(x, z);
  return water ? Math.max(land, obstacles.level[o]! + (water === 2 ? 2.6 : 4.6)) : land;
}

/** Follows a guide from end to end, looking a few kilometres ahead at a time. */
export function planRoad(options: Options): Plan {
  const { guide } = options;
  const end = guide.x.length - 1;
  const whole: Plan = { x: [], z: [], y: [], guide: [], worst: 0 };
  let starts = Array.isArray(options.start) ? options.start as readonly Pose[] : [options.start as Pose];
  let from = 0;
  while (true) {
    const to = Math.min(end, from + Math.round(AHEAD / CELL));
    const last = to === end;
    let part: Plan | null = null;
    const before = options.before;
    remember([...(before?.x ?? []), ...whole.x], [...(before?.z ?? []), ...whole.z], [...(before?.y ?? []), ...whole.y]);
    for (const wide of [380, 700, 1200]) {
      part = search(options, starts, from, to, last, wide);
      if (part) break;
    }
    if (!part) throw new Error(`No way from (${starts[0]!.x.toFixed(0)}, ${starts[0]!.z.toFixed(0)}) to (${guide.x[to]!.toFixed(0)}, ${guide.z[to]!.toFixed(0)})`);
    let keep = part.x.length;
    if (!last) {
      const enough = from + Math.round(KEEP / CELL);
      const first = part.guide.findIndex((g) => g >= enough);
      // Stop to look ahead only where the road lies in the open, or the next search could start walled in.
      const calm = (i: number): boolean => Math.abs(landAt(options.ground, options.obstacles, part.x[i]!, part.z[i]!) - part.y[i]!) < 2.5;
      let at = Math.max(8, first);
      while (at < part.x.length && !calm(at)) at++;
      if (at >= part.x.length) for (at = Math.max(8, first); at > 8 && !calm(at); at--);
      keep = Math.min(part.x.length, at + 1);
    }
    for (let i = whole.x.length ? 1 : 0; i < keep; i++) {
      whole.x.push(part.x[i]!);
      whole.z.push(part.z[i]!);
      whole.y.push(part.y[i]!);
      whole.guide.push(part.guide[i]!);
    }
    if (last) return whole;
    const n = whole.x.length;
    const a = Math.atan2(whole.x[n - 1]! - whole.x[n - 3]!, whole.z[n - 1]! - whole.z[n - 3]!);
    starts = [{ x: whole.x[n - 1]!, z: whole.z[n - 1]!, y: whole.y[n - 1]!, a }];
    from = Math.max(from + 1, whole.guide[n - 1]!);
  }
}

/** A flat-land road: the real line with its corners eased until every bend is wide enough. */
export function easeRoad(points: readonly { x: number; z: number }[], radius: number): Line {
  let line = resample(points, CELL);
  for (let reach = 3; reach < 90; reach = Math.ceil(reach * 1.25)) {
    const eased = { x: blur(line.x, reach), z: blur(line.z, reach) };
    line = eased;
    if (tightestBend(eased) >= radius) break;
  }
  return resample(Array.from(line.x, (x, i) => ({ x, z: line.z[i]! })), CELL);
}

export function tightestBend({ x, z }: Line, reach = 3): number {
  let least = Infinity;
  for (let i = reach; i + reach < x.length; i++) {
    const [ax, az, bx, bz] = [x[i]! - x[i - reach]!, z[i]! - z[i - reach]!, x[i + reach]! - x[i]!, z[i + reach]! - z[i]!];
    const turn = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
    if (turn > 1e-6) least = Math.min(least, (Math.hypot(ax, az) + Math.hypot(bx, bz)) / 2 / turn);
  }
  return least;
}
