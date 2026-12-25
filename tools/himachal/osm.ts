/** Reads roads, rivers and places from the cached OpenStreetMap extracts, and finds the way along real roads. */
import { readFileSync } from 'node:fs';
import { CACHE } from './fetch.ts';
import { realDistance, toGame, type Point } from './geo.ts';

export interface LatLon { lat: number; lon: number }
export interface Way { id: number; tags: Record<string, string>; geometry: LatLon[] }
export interface Place extends LatLon { name: string; kind: string; population: number }

export const load = <T>(name: string): T[] => (JSON.parse(readFileSync(new URL(`osm/${name}.json`, CACHE), 'utf8')) as { elements: T[] }).elements;
export const nameOf = (tags: Record<string, string>): string => (tags['name:en'] ?? tags.name ?? '').trim();

interface Edge { to: number; metres: number; cost: number; way: Way }

/** Heap of node numbers ordered by a cost held outside. */
class Queue {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];
  get size(): number { return this.items.length; }
  push(item: number, cost: number): void {
    let i = this.items.length;
    this.items.push(item);
    this.costs.push(cost);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.costs[p]! <= cost) break;
      this.items[i] = this.items[p]!;
      this.costs[i] = this.costs[p]!;
      i = p;
    }
    this.items[i] = item;
    this.costs[i] = cost;
  }
  pop(): number {
    const top = this.items[0]!;
    const item = this.items.pop()!;
    const cost = this.costs.pop()!;
    const n = this.items.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && this.costs[c + 1]! < this.costs[c]!) c++;
        if (this.costs[c]! >= cost) break;
        this.items[i] = this.items[c]!;
        this.costs[i] = this.costs[c]!;
        i = c;
      }
      this.items[i] = item;
      this.costs[i] = cost;
    }
    return top;
  }
}

/** One stretch of a real road between two of its points. */
export interface Leg { from: LatLon; to: LatLon; way: Way }

export class RoadGraph {
  private readonly nodes: LatLon[] = [];
  private readonly index = new Map<string, number>();
  private readonly edges: Edge[][] = [];

  constructor(files: readonly string[]) {
    const seen = new Set<number>();
    for (const file of files) {
      for (const way of load<Way>(file)) {
        if (seen.has(way.id) || !way.geometry) continue;
        seen.add(way.id);
        // Prefer the road that through traffic takes.
        const { highway } = way.tags;
        const dear = highway === 'trunk' || highway === 'motorway' ? 1 : highway === 'primary' ? 1.15 : highway === 'secondary' ? 1.35 : 1.6;
        for (let i = 0; i + 1 < way.geometry.length; i++) {
          const [a, b] = [this.node(way.geometry[i]!), this.node(way.geometry[i + 1]!)];
          const metres = realDistance(way.geometry[i]!, way.geometry[i + 1]!);
          this.edges[a]!.push({ to: b, metres, cost: metres * dear, way });
          this.edges[b]!.push({ to: a, metres, cost: metres * dear, way });
        }
      }
    }
    this.bridgeGaps();
  }

  private node(p: LatLon): number {
    const key = `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
    let i = this.index.get(key);
    if (i === undefined) {
      i = this.nodes.length;
      this.nodes.push(p);
      this.edges.push([]);
      this.index.set(key, i);
    }
    return i;
  }

  /** Joins loose ends to whatever is within a few hundred metres, because short links are drawn as smaller roads that were not fetched. */
  private bridgeGaps(): void {
    const cell = 0.004;
    const buckets = new Map<string, number[]>();
    const key = (lat: number, lon: number): string => `${Math.floor(lat / cell)},${Math.floor(lon / cell)}`;
    this.nodes.forEach((p, i) => {
      const k = key(p.lat, p.lon);
      const list = buckets.get(k);
      if (list) list.push(i);
      else buckets.set(k, [i]);
    });
    this.nodes.forEach((p, i) => {
      if (this.edges[i]!.length !== 1) return;
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          for (const j of buckets.get(key(p.lat + a * cell, p.lon + b * cell)) ?? []) {
            const metres = realDistance(p, this.nodes[j]!);
            if (j === i || metres > 350) continue;
            const { way } = this.edges[i]![0]!;
            this.edges[i]!.push({ to: j, metres, cost: metres * 6 + 100, way });
            this.edges[j]!.push({ to: i, metres, cost: metres * 6 + 100, way });
          }
        }
      }
    });
  }

  private nearest(p: LatLon): number {
    let best = 0;
    let least = Infinity;
    this.nodes.forEach((n, i) => {
      if (this.edges[i]!.length === 0) return;
      const d = realDistance(p, n);
      if (d < least) { least = d; best = i; }
    });
    return best;
  }

  /** The real road through a list of places. */
  route(stops: readonly LatLon[]): Leg[] {
    const legs: Leg[] = [];
    const ends = stops.map((s) => this.nearest(s));
    for (let k = 0; k + 1 < ends.length; k++) {
      const [from, to] = [ends[k]!, ends[k + 1]!];
      const cost = new Float64Array(this.nodes.length).fill(Infinity);
      const back = new Int32Array(this.nodes.length).fill(-1);
      const via: (Way | undefined)[] = [];
      const queue = new Queue();
      cost[from] = 0;
      queue.push(from, 0);
      while (queue.size > 0) {
        const i = queue.pop();
        if (i === to) break;
        for (const e of this.edges[i]!) {
          const c = cost[i]! + e.cost;
          if (c >= cost[e.to]!) continue;
          cost[e.to] = c;
          back[e.to] = i;
          via[e.to] = e.way;
          queue.push(e.to, c + realDistance(this.nodes[e.to]!, this.nodes[to]!) * 0.999);
        }
      }
      if (back[to]! < 0 && from !== to) throw new Error(`No road from stop ${k} (${stops[k]!.lat}, ${stops[k]!.lon}) to stop ${k + 1} (${stops[k + 1]!.lat}, ${stops[k + 1]!.lon})`);
      const part: Leg[] = [];
      for (let i = to; i !== from; i = back[i]!) part.push({ from: this.nodes[back[i]!]!, to: this.nodes[i]!, way: via[i]! });
      legs.push(...part.reverse());
    }
    return legs;
  }
}

export interface RealRoute {
  /** Points along the real road, in game space. */
  readonly points: Point[];
  /** Real metres travelled at each point. */
  readonly real: number[];
  /** Name of the tunnel at each point, or an empty string in the open. */
  readonly tunnel: string[];
  readonly ref: string[];
}

export function toRoute(legs: readonly Leg[]): RealRoute {
  const out: RealRoute = { points: [], real: [], tunnel: [], ref: [] };
  let travelled = 0;
  const add = (p: LatLon, way: Way): void => {
    out.points.push(toGame(p.lat, p.lon));
    out.real.push(travelled);
    out.tunnel.push(way.tags.tunnel === 'yes' ? nameOf({ name: way.tags['tunnel:name'] ?? '', ...way.tags }) || 'Tunnel' : '');
    out.ref.push(way.tags.ref ?? '');
  };
  legs.forEach((leg, i) => {
    if (i === 0) add(leg.from, leg.way);
    travelled += realDistance(leg.from, leg.to);
    add(leg.to, leg.way);
  });
  return out;
}

export const places = (): Place[] => load<{ lat: number; lon: number; tags: Record<string, string> }>('places')
  .map((e) => ({ lat: e.lat, lon: e.lon, name: nameOf(e.tags), kind: e.tags.place!, population: Number(e.tags.population ?? 0) }));
