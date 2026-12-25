/** Every road in the game: laid along the real one, joined to its neighbours, given a climb, bridges and tunnels. */
import { limitClimb } from '../../packages/world/src/trail.ts';
import { HEIGHT_SCALE, MOUNTAIN_SCALE, toGame } from './geo.ts';
import { blur, resample, type Ground, type Line } from './ground.ts';
import { RoadGraph, toRoute } from './osm.ts';
import { CELL, DEEP, DESIGNS, easeRoad, HIGH, landAt, planRoad, type Obstacles, type Pose } from './plan.ts';
import { ROUTES, type RoadClass, type RouteSpec } from './routes.ts';

/** Metres between stored road samples. */
export const ROAD_STEP = 4;
export const CLASSES: readonly RoadClass[] = ['expressway', 'fourlane', 'highway', 'hill', 'rough', 'track'];
export const Built = { Open: 0, Bridge: 1, Tunnel: 2 } as const;

export interface Join { readonly road: number; readonly sample: number }

export interface Road {
  readonly id: string;
  readonly name: string;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  /** Index into CLASSES. */
  readonly kind: Uint8Array;
  readonly built: Uint8Array;
  /** Real kilometres from the start of the route. */
  readonly real: Float64Array;
  start: Join | null;
  end: Join | null;
  /** Real line in game space, with real kilometres, for finding where other roads branch off. */
  readonly guide: Line;
  readonly guideReal: Float64Array;
}

interface Guide { line: Line; real: Float64Array; tunnel: boolean[]; kind: RoadClass[]; flat: boolean[] }

/** Whether the land around a point is level enough for a road to go straight across it. */
function level(ground: Ground, x: number, z: number): boolean {
  let [low, high] = [Infinity, -Infinity];
  for (const [r, turns] of [[60, 6], [150, 8]] as const) {
    for (let k = 0; k < turns; k++) {
      const a = (k / turns) * 2 * Math.PI;
      const h = ground.at(x + Math.sin(a) * r, z + Math.cos(a) * r);
      low = Math.min(low, h);
      high = Math.max(high, h);
    }
  }
  return high - low < 11;
}

function guideOf(graph: RoadGraph, spec: RouteSpec, ground: Ground): Guide {
  const route = toRoute(graph.route(spec.via.map(([, lat, lon]) => ({ lat, lon }))));
  const line = resample(route.points, CELL);
  const n = line.x.length;
  const real = new Float64Array(n);
  const tunnel: boolean[] = [];
  let k = 0;
  let along = 0;
  // Walk both lines together to carry real distances and tunnels over.
  const at = [0];
  for (let i = 1; i < route.points.length; i++) at.push(at[i - 1]! + Math.hypot(route.points[i]!.x - route.points[i - 1]!.x, route.points[i]!.z - route.points[i - 1]!.z));
  for (let i = 0; i < n; i++) {
    while (k < at.length - 2 && at[k + 1]! < along) k++;
    const f = Math.min(1, Math.max(0, (along - at[k]!) / Math.max(1e-6, at[k + 1]! - at[k]!)));
    real[i] = (route.real[k]! + (route.real[k + 1]! - route.real[k]!) * f) / 1000;
    tunnel.push(route.tunnel[k + 1] !== '');
    along += CELL;
  }
  const kind = new Array<RoadClass>(n);
  const stops = Object.entries(spec.classes).map(([name, cls]) => {
    const place = spec.via.find(([v]) => v === name)!;
    const p = toGame(place[1], place[2]);
    let best = 0;
    let least = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(line.x[i]! - p.x, line.z[i]! - p.z);
      if (d < least) { least = d; best = i; }
    }
    return { from: best, cls };
  }).sort((a, b) => a.from - b.from);
  for (let i = 0; i < n; i++) kind[i] = (stops.filter((s) => s.from <= i).pop() ?? stops[0]!).cls;
  // Flat country is where most of the land for a kilometre around is level.
  const plain = Float64Array.from(line.x, (x, i) => (level(ground, x, line.z[i]!) ? 1 : 0));
  return { line, real, tunnel, kind, flat: Array.from(blur(plain, 60, 1), (v) => v > 0.8) };
}

const nearestOn = (line: Line, x: number, z: number): { index: number; distance: number } => {
  let index = 0;
  let least = Infinity;
  for (let i = 0; i < line.x.length; i++) {
    const d = (line.x[i]! - x) ** 2 + (line.z[i]! - z) ** 2;
    if (d < least) { least = d; index = i; }
  }
  return { index, distance: Math.sqrt(least) };
};

/** Finds where a new road leaves the roads that are already there, coming from either of its ends. */
function meeting(roads: readonly Road[], guide: Guide, fromEnd: boolean): { index: number; join: Join } | null {
  const n = guide.line.x.length;
  let found: { index: number; join: Join } | null = null;
  let since = 0;
  for (let k = 0; k < n; k++) {
    const i = fromEnd ? n - 1 - k : k;
    let hit: { road: number; at: number; gap: number } | null = null;
    roads.forEach((road, r) => {
      const { index, distance } = nearestOn(road.guide, guide.line.x[i]!, guide.line.z[i]!);
      if (distance < 14 && (!hit || distance < hit.gap)) hit = { road: r, at: road.guideReal[index]!, gap: distance };
    });
    const h = hit as { road: number; at: number; gap: number } | null;
    if (h) {
      const road = roads[h.road]!;
      let sample = 0;
      for (let s = 0; s < road.real.length; s++) if (Math.abs(road.real[s]! - h.at) < Math.abs(road.real[sample]! - h.at)) sample = s;
      found = { index: i, join: { road: h.road, sample } };
      since = 0;
    } else if ((since += CELL) > (found ? 140 : 60)) break;
  }
  if (found) return found;
  // Not on another road, but perhaps a few steps from one.
  const edge = fromEnd ? n - 1 : 0;
  let least = 110;
  roads.forEach((road, r) => {
    const { index, distance } = nearestOn(road, guide.line.x[edge]!, guide.line.z[edge]!);
    if (distance >= least) return;
    least = distance;
    found = { index: edge, join: { road: r, sample: index } };
  });
  return found;
}

/** The nearest place on a road, along it, that is clear of bridges and tunnels, so that another road can join. */
function clearJoin(join: Join, roads: readonly Road[]): Join {
  const { built } = roads[join.road]!;
  const open = (i: number): boolean => {
    for (let k = i - 7; k <= i + 7; k++) if (built[k]) return false;
    return i > 3 && i < built.length - 4;
  };
  for (let d = 0; d < 45; d++) {
    for (const sample of [join.sample + d, join.sample - d]) if (open(sample)) return { road: join.road, sample };
  }
  return join;
}

const headingOf = (x: ArrayLike<number>, z: ArrayLike<number>, i: number): number => {
  const [a, b] = [Math.max(0, i - 2), Math.min(x.length - 1, i + 2)];
  return Math.atan2(x[b]! - x[a]!, z[b]! - z[a]!);
};

/** Lays one route, given the roads that are already there. `obstacles` must know about those roads. */
export function layRoute(id: string, ground: Ground, obstacles: Obstacles, roads: readonly Road[], say: (line: string) => void): Road {
  const graph = new RoadGraph(['main-roads-plains', 'main-roads-mountains', 'small-roads-mountains']);
  const smooth = ground.smoothed(3);
  const spec = ROUTES.find((r) => r.id === id)!;
  const began = performance.now();
  const guide = guideOf(graph, spec, smooth);
  const clear = (m: { index: number; join: Join } | null): { index: number; join: Join } | null => m && { index: m.index, join: clearJoin(m.join, roads) };
  const first = clear(meeting(roads, guide, false));
  const last = clear(meeting(roads, guide, true));
  const [from, to] = [first?.index ?? 0, last && last.index > (first?.index ?? 0) + 40 ? last.index : guide.line.x.length - 1];
  const end = last && to === last.index ? last.join : null;

  const xs: number[] = [];
  const zs: number[] = [];
  const ys: number[] = [];
  const marks: number[] = [];
  const deep: boolean[] = [];
  const add = (x: number, z: number, y: number, mark: number, inside = false): void => {
    if (xs.length && Math.hypot(xs[xs.length - 1]! - x, zs[zs.length - 1]! - z) < 0.5) return;
    xs.push(x);
    zs.push(z);
    ys.push(y);
    marks.push(mark);
    deep.push(inside);
  };
  let starts: Pose[];
  if (first) {
    const parent = roads[first.join.road]!;
    const { sample } = first.join;
    const along = headingOf(parent.x, parent.z, sample);
    // Leave square to the main road, on whichever side the search prefers.
    starts = [];
    for (const side of [1, -1]) for (const turn of [55, 75, 90, 105, 125]) starts.push({ x: parent.x[sample]!, z: parent.z[sample]!, y: parent.y[sample]!, a: along + (side * turn * Math.PI) / 180 });
  } else {
    const { x, z } = guide.line;
    starts = [{ x: x[from]!, z: z[from]!, y: landAt(smooth, obstacles, x[from]!, z[from]!), a: headingOf(x, z, from + 3) }];
  }
  // Pieces with one way of building each: flat, planned, or a long tunnel from the map.
  const styleOf = (i: number): string => (guide.flat[i] ? 'flat' : guide.tunnel[i] ? 'tunnel' : `plan:${guide.kind[i]}`);
  const pieces: { style: string; from: number; to: number }[] = [];
  for (let i = from; i <= to; i++) {
    const style = styleOf(i);
    const open = pieces[pieces.length - 1];
    if (open && open.style === style) open.to = i;
    else pieces.push({ style, from: i, to: i });
  }
  // Short tunnels are left to the search, which finds them again where the land asks for one.
  const merged: typeof pieces = [];
  for (const p of pieces) {
    const style = p.style === 'tunnel' && (p.to - p.from) * CELL < 90 ? `plan:${guide.kind[p.from]}` : p.style;
    const before = merged[merged.length - 1];
    if (before && before.style === style) before.to = p.to;
    else merged.push({ ...p, style });
  }
  for (const [k, piece] of merged.entries()) {
    const final = k === merged.length - 1;
    const isEnd = final && end !== null;
    const goalAt = isEnd ? { x: roads[end.road]!.x[end.sample]!, z: roads[end.road]!.z[end.sample]! } : { x: guide.line.x[piece.to]!, z: guide.line.z[piece.to]! };
    if (piece.style === 'flat') {
      const points = [];
      if (xs.length) points.push({ x: xs[xs.length - 1]!, z: zs[zs.length - 1]! });
      for (let i = piece.from; i <= piece.to; i++) points.push({ x: guide.line.x[i]!, z: guide.line.z[i]! });
      const eased = easeRoad(points, DESIGNS[guide.kind[piece.from]!].radii[2]!);
      const n = eased.x.length;
      for (let i = 0; i < n; i++) add(eased.x[i]!, eased.z[i]!, landAt(smooth, obstacles, eased.x[i]!, eased.z[i]!), piece.from + Math.round((i / (n - 1)) * (piece.to - piece.from)));
    } else if (piece.style === 'tunnel') {
      // A long tunnel runs straight from one mouth to the other.
      const [a, b] = [{ x: xs[xs.length - 1]!, z: zs[zs.length - 1]!, y: ys[ys.length - 1]! }, goalAt];
      const next = merged[k + 1];
      const yEnd = next ? landAt(smooth, obstacles, b.x, b.z) : a.y;
      const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / CELL);
      for (let i = 1; i <= n; i++) add(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n, a.y + ((yEnd - a.y) * i) / n, piece.from + Math.round((i / n) * (piece.to - piece.from)), true);
    } else {
      const design = DESIGNS[piece.style.slice(5) as RoadClass];
      const next = merged[k + 1];
      const line = { x: guide.line.x.slice(piece.from, piece.to + 1), z: guide.line.z.slice(piece.from, piece.to + 1) };
      if (line.x.length < 3) continue;
      // Meet the next piece in the direction it sets off.
      const arrive = next?.style === 'tunnel' ? Math.atan2(guide.line.x[next.to]! - goalAt.x, guide.line.z[next.to]! - goalAt.z) : undefined;
      const begin = xs.length > 3 ? [{ x: xs[xs.length - 1]!, z: zs[zs.length - 1]!, y: ys[ys.length - 1]!, a: headingOf(xs, zs, xs.length - 1) }] : starts;
      const touches = [first?.join.road, end?.road].filter((r) => r !== undefined).map((r) => r + 1);
      const plan = planRoad({ design, ground: smooth, obstacles, guide: line, start: begin, touches, before: { x: xs, z: zs, y: ys }, goal: { ...goalAt, a: arrive, y: isEnd ? roads[end.road]!.y[end.sample] : undefined, walled: next?.style === 'tunnel' } });
      plan.x.forEach((x, i) => add(x, plan.z[i]!, plan.y[i]!, piece.from + plan.guide[i]!));
    }
  }
  if (end) add(roads[end.road]!.x[end.sample]!, roads[end.road]!.z[end.sample]!, roads[end.road]!.y[end.sample]!, to);
  const raw = { xs, zs, ys, marks, deep };
  const road = finish(spec, guide, raw, smooth, obstacles, first && trim(raw, first.join, roads[first.join.road]!, false), end && trim(raw, end, roads[end.road]!, true), roads);
  say(`${spec.id.padEnd(9)} ${((road.x.length * ROAD_STEP) / 1000).toFixed(1)} km for ${(road.real[road.real.length - 1]! - road.real[0]!).toFixed(0)} real km, ${describe(road)}, ${((performance.now() - began) / 1000).toFixed(1)} s`);
  return road;
}

interface Raw { xs: number[]; zs: number[]; ys: number[]; marks: number[]; deep: boolean[] }

/** A new road ends where it first meets the road it joins, even if it was on its way to a point beyond. */
function trim(raw: Raw, join: Join, parent: Road, fromEnd: boolean): Join {
  const { xs, zs, ys, marks, deep } = raw;
  const n = xs.length;
  const at = (k: number): number => (fromEnd ? n - 1 - k : k);
  let cut: { k: number; x: number; z: number; sample: number } | null = null;
  let along = 0;
  for (let k = 0; k + 1 < n && along < 160; k++) {
    const [ax, az, bx, bz] = [xs[at(k)]!, zs[at(k)]!, xs[at(k + 1)]!, zs[at(k + 1)]!];
    along += Math.hypot(bx - ax, bz - az);
    for (let s = Math.max(0, join.sample - 60); s < Math.min(parent.x.length - 1, join.sample + 60); s++) {
      const [cx, cz, dx, dz] = [parent.x[s]!, parent.z[s]!, parent.x[s + 1]!, parent.z[s + 1]!];
      const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
      const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
      // The very first piece starts on the parent, which is no crossing.
      if (t < 0 || t > 1 || u < 0 || u > 1 || (k === 0 && t < 0.05)) continue;
      cut = { k, x: ax + (bx - ax) * t, z: az + (bz - az) * t, sample: s + Math.round(u) };
    }
  }
  if (!cut) return join;
  const { k, x, z, sample } = cut;
  const i = at(k);
  xs[i] = x;
  zs[i] = z;
  ys[i] = parent.y[sample]!;
  for (const list of [xs, zs, ys, marks, deep] as unknown[][]) {
    if (fromEnd) list.length = i + 1;
    else list.splice(0, i);
  }
  return { road: join.road, sample };
}

/** Lays a dirt track along a rough line to somewhere off the highways. */
export function layTrail(spec: { id: string; name: string; kind: RoadClass }, line: Line, near: Join, ground: Ground, obstacles: Obstacles, roads: readonly Road[], say: (line: string) => void): Road {
  const began = performance.now();
  const smooth = ground.smoothed(3);
  const n = line.x.length;
  const join = clearJoin(near, roads);
  const parent = roads[join.road]!;
  const along = headingOf(parent.x, parent.z, join.sample);
  const starts: Pose[] = [];
  for (const side of [1, -1]) for (const turn of [50, 70, 90, 110, 130]) starts.push({ x: parent.x[join.sample]!, z: parent.z[join.sample]!, y: parent.y[join.sample]!, a: along + (side * turn * Math.PI) / 180 });
  const plan = planRoad({ design: DESIGNS[spec.kind], ground: smooth, obstacles, guide: line, start: starts, touches: [join.road + 1], goal: { x: line.x[n - 1]!, z: line.z[n - 1]! } });
  // Real distance is not known for a track of our own making, so it is taken from the scale of the map.
  const guide: Guide = { line, real: Float64Array.from(line.x, (_, i) => (i * CELL * MOUNTAIN_SCALE) / 1000), tunnel: [], kind: new Array<RoadClass>(n).fill(spec.kind), flat: [] };
  const raw = { xs: plan.x, zs: plan.z, ys: plan.y, marks: plan.guide, deep: plan.x.map(() => false) };
  const road = finish({ id: spec.id, name: spec.name, via: [], classes: {} }, guide, raw, smooth, obstacles, trim(raw, join, parent, false), null, roads);
  say(`${spec.id.padEnd(10)} ${((road.x.length * ROAD_STEP) / 1000).toFixed(1)} km from ${parent.id}, climbs ${((road.y[road.y.length - 1]! - road.y[0]!) * HEIGHT_SCALE).toFixed(0)} real m, ${describe(road)}, ${((performance.now() - began) / 1000).toFixed(1)} s`);
  return road;
}

/** Keeps later roads off the ground that a road has taken. */
export function claim(road: Road, number: number, obstacles: Obstacles): void {
  for (let i = 0; i < road.x.length; i += 2) {
    const { half } = DESIGNS[CLASSES[road.kind[i]!]!];
    obstacles.around(road.x[i]!, road.z[i]!, half + 9, (c) => { obstacles.road[c] ||= number; });
  }
}

function describe(road: Road): string {
  const count = (kind: number): string => {
    let [runs, metres] = [0, 0];
    road.built.forEach((b, i) => {
      if (b !== kind) return;
      metres += ROAD_STEP;
      if (road.built[i - 1] !== kind) runs++;
    });
    return `${runs} (${metres} m)`;
  };
  return `bridges ${count(Built.Bridge)}, tunnels ${count(Built.Tunnel)}`;
}

function finish(
  spec: RouteSpec, guide: Guide, raw: Raw, smooth: Ground, obstacles: Obstacles,
  start: Join | null, end: Join | null, roads: readonly Road[],
): Road {
  const fine = resample(raw.xs.map((x, i) => ({ x, z: raw.zs[i]! })), 2);
  // Rounds the joints between arcs without moving the road.
  const line = resample(toPoints(blur(fine.x, 2, 2), blur(fine.z, 2, 2)), ROAD_STEP);
  const n = line.x.length;
  // Carry heights and guide marks over by walking along both.
  const along = [0];
  for (let i = 1; i < raw.xs.length; i++) along.push(along[i - 1]! + Math.hypot(raw.xs[i]! - raw.xs[i - 1]!, raw.zs[i]! - raw.zs[i - 1]!));
  const total = along[along.length - 1]!;
  const kind = new Uint8Array(n);
  const real = new Float64Array(n);
  const planned = new Float64Array(n);
  const land = new Float64Array(n);
  const inside = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / (n - 1)) * total;
    while (k < along.length - 2 && along[k + 1]! < s) k++;
    const f = Math.min(1, Math.max(0, (s - along[k]!) / Math.max(1e-6, along[k + 1]! - along[k]!)));
    const mark = raw.marks[k]! + (raw.marks[k + 1]! - raw.marks[k]!) * f;
    kind[i] = CLASSES.indexOf(guide.kind[Math.round(mark)]!);
    real[i] = guide.real[Math.round(mark)]!;
    planned[i] = raw.ys[k]! + (raw.ys[k + 1]! - raw.ys[k]!) * f;
    inside[i] = raw.deep[k] || raw.deep[k + 1] ? 1 : 0;
    land[i] = landAt(smooth, obstacles, line.x[i]!, line.z[i]!);
  }
  // The search may hop between neighbouring legs of the real road, so distance is evened out.
  for (let i = 1; i < n; i++) real[i] = Math.max(real[i]!, real[i - 1]!);
  const realSmooth = blur(real, 24);
  const climb = (i: number): number => DESIGNS[CLASSES[kind[i]!]!].climb * ROAD_STEP;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = inside[i] || land[i]! - planned[i]! > DEEP || planned[i]! - land[i]! > HIGH ? planned[i]! : land[i]!;
  // Level with the road it joins until clear of it.
  const pin = (join: Join | null, atEnd: boolean): number => {
    if (!join) return 0;
    const parent = roads[join.road]!;
    const reach = Math.ceil((DESIGNS[CLASSES[parent.kind[join.sample]!]!].half + 5) / ROAD_STEP);
    for (let q = 0; q <= reach; q++) y[atEnd ? n - 1 - q : q] = parent.y[join.sample]!;
    return reach;
  };
  const [a, b] = [pin(start, false), pin(end, true)];
  const middle = y.subarray(a, n - b);
  limitClimb(middle, (i) => climb(a + i));
  const reach = CLASSES[kind[n >> 1]!] === 'expressway' ? 12 : 5;
  const eased = blur(Float64Array.from(y), reach, 2);
  for (let i = a; i < n - b; i++) {
    const w = Math.min(1, Math.min(i - a, n - b - 1 - i) / 8);
    y[i] = y[i]! * (1 - w) + eased[i]! * w;
  }

  const built = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const water = obstacles.water[obstacles.cell(line.x[i]!, line.z[i]!)]!;
    const bare = smooth.at(line.x[i]!, line.z[i]!);
    if (land[i]! - y[i]! > DEEP - 0.5 || (inside[i] && land[i]! - y[i]! > 6.5)) built[i] = Built.Tunnel;
    else if (water === 1 || water === 3 || y[i]! - bare > HIGH - 0.5) built[i] = Built.Bridge;
  }
  tidy(built, Built.Tunnel, 5, 7);
  tidy(built, Built.Bridge, 1, 6);
  // Bridges reach the bank before they end.
  const grown = Uint8Array.from(built);
  for (let i = 0; i < n; i++) if (built[i] === Built.Bridge) for (let d = -2; d <= 2; d++) if (i + d > a + 2 && i + d < n - b - 2 && built[i + d] === Built.Open) grown[i + d] = Built.Bridge;
  return { id: spec.id, name: spec.name, x: line.x, z: line.z, y, kind, built: grown, real: realSmooth, start, end, guide: guide.line, guideReal: guide.real };
}

const toPoints = (x: Float64Array, z: Float64Array): { x: number; z: number }[] => Array.from(x, (v, i) => ({ x: v, z: z[i]! }));

/** Closes gaps of up to `gap` samples between stretches of one kind, then drops stretches shorter than `least`. */
function tidy(built: Uint8Array, kind: number, least: number, gap: number): void {
  const n = built.length;
  let last = -1e9;
  for (let i = 0; i < n; i++) {
    if (built[i] !== kind) continue;
    if (i - last <= gap) for (let k = last + 1; k < i; k++) built[k] = kind;
    last = i;
  }
  for (let i = 0; i < n;) {
    if (built[i] !== kind) { i++; continue; }
    let j = i;
    while (j < n && built[j] === kind) j++;
    if (j - i < least) built.fill(Built.Open, i, j);
    i = j;
  }
}
