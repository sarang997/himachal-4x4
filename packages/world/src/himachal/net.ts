import type { SpawnPad } from '../types.ts';
import type { Land } from './land.ts';
import { Built, ROAD_STEP } from './pack.ts';
import { lineOf, ROAD_SHAPES, sampleOf, type RoadLine } from './roads.ts';

/** A stretch of road between two junctions or ends. */
export interface Stretch {
  readonly road: number;
  readonly from: number;
  readonly to: number;
  /** Nodes at its lower and higher sample. */
  readonly a: number;
  readonly b: number;
}

/** Part of a journey: one road from one sample to another, in either direction. */
export interface Leg { readonly road: number; readonly from: number; readonly to: number }

export interface OnRoad {
  readonly road: number;
  /** Metres along it. */
  readonly s: number;
  /** Metres left of its middle, for someone going toward higher samples. */
  readonly aside: number;
  readonly distance: number;
}

export interface Spot { x: number; y: number; z: number; hx: number; hz: number; bank: number }

/** Finds ways along the roads, and places on them. */
export class RoadNet {
  readonly land: Land;
  readonly stretches: readonly Stretch[];
  /** Stretches that meet at each junction. */
  readonly nodes: readonly (readonly number[])[];
  private readonly pieces: number[] = [];

  constructor(land: Land) {
    this.land = land;
    const marks: { sample: number; node: number }[][] = land.roads.map(() => []);
    let count = 0;
    land.roads.forEach((r, road) => {
      for (const [sample, join] of [[0, r.start], [r.count - 1, r.end]] as const) {
        const known = join && marks[join[0]]!.find((m) => Math.abs(m.sample - join[1]) < 3);
        const node = known ? known.node : count++;
        marks[road]!.push({ sample, node });
        if (join && !known) marks[join[0]]!.push({ sample: join[1], node });
      }
    });
    // A road that is joined by a later one gets its marks after its own ends were numbered, so the order is settled last.
    const stretches: Stretch[] = [];
    const nodes: number[][] = Array.from({ length: count }, () => []);
    marks.forEach((list, road) => {
      list.sort((p, q) => p.sample - q.sample);
      for (let i = 0; i + 1 < list.length; i++) {
        const [p, q] = [list[i]!, list[i + 1]!];
        if (q.sample - p.sample < 3) continue;
        nodes[p.node]!.push(stretches.length);
        nodes[q.node]!.push(stretches.length);
        stretches.push({ road, from: p.sample, to: q.sample, a: p.node, b: q.node });
      }
    });
    this.stretches = stretches;
    this.nodes = nodes;
  }

  /** The road closest to a place, if one is within `reach` metres. Give a height to ignore bridges above and tunnels below. */
  nearest(x: number, z: number, reach: number, y: number | null = null): OnRoad | null {
    let best: OnRoad | null = null;
    let least = reach;
    for (const piece of this.land.roadIndex.within(x - reach, z - reach, x + reach, z + reach, this.pieces)) {
      const road = lineOf(piece);
      const i = sampleOf(piece);
      const r = this.land.roads[road]!;
      const [ax, az] = [r.x[i]!, r.z[i]!];
      const [dx, dz] = [r.x[i + 1]! - ax, r.z[i + 1]! - az];
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
      const [ex, ez] = [x - ax - dx * t, z - az - dz * t];
      const d = Math.sqrt(ex * ex + ez * ez);
      if (d >= least || (y !== null && Math.abs(r.y[i]! - y) > 5)) continue;
      least = d;
      const l = Math.sqrt(l2);
      best = { road, s: (i + t) * ROAD_STEP, aside: (ex * dz - ez * dx) / l, distance: d };
    }
    return best;
  }

  /** Position and direction at `s` metres along a road, `aside` metres left of its middle. */
  spot(road: number, s: number, aside: number, out: Spot): Spot {
    const r = this.land.roads[road]!;
    const at = Math.min(r.count - 1.0001, Math.max(0, s / ROAD_STEP));
    const i = Math.floor(at);
    const f = at - i;
    const mix = (v: ArrayLike<number>): number => v[i]! + (v[i + 1]! - v[i]!) * f;
    const [hx, hz] = [mix(r.hx), mix(r.hz)];
    const l = Math.sqrt(hx * hx + hz * hz) || 1;
    out.hx = hx / l;
    out.hz = hz / l;
    const bulge = ((r.bend[i]! + r.bend[i + 1]!) / 4) * ROAD_STEP * ROAD_STEP * f * (1 - f);
    const left = aside - bulge;
    out.x = mix(r.x) + out.hz * left;
    out.z = mix(r.z) - out.hx * left;
    out.bank = mix(r.bank);
    out.y = mix(r.y) + aside * out.bank;
    return out;
  }

  /** A place to stand in the left lane, facing toward higher samples or lower ones. */
  pad(road: number, sample: number, way: 1 | -1): SpawnPad {
    const r = this.land.roads[road]!;
    let i = Math.min(r.count - 4, Math.max(3, sample));
    // Tunnels and bridges are no place to start.
    for (let d = 0; d < 400 && r.built[i] !== Built.Open; d++) i = Math.min(r.count - 4, Math.max(3, sample + (d % 2 ? d : -d)));
    const { lanes } = ROAD_SHAPES[r.kind[i]!]!;
    const p = this.spot(road, i * ROAD_STEP, way * lanes[lanes.length - 1]!, { x: 0, y: 0, z: 0, hx: 0, hz: 1, bank: 0 });
    return { x: p.x, z: p.z, yaw: Math.atan2(p.hx * way, p.hz * way) };
  }

  /** The shortest way along the roads, or null when there is none. */
  route(from: { road: number; sample: number }, to: { road: number; sample: number }): Leg[] | null {
    const inside = (p: { road: number; sample: number }): number => this.stretches.findIndex((s) => s.road === p.road && s.from <= p.sample && s.to >= p.sample);
    const [first, last] = [inside(from), inside(to)];
    if (first < 0 || last < 0) return null;
    if (first === last) return [{ road: from.road, from: from.sample, to: to.sample }];
    const cost = new Float64Array(this.nodes.length).fill(Infinity);
    const via = new Int32Array(this.nodes.length).fill(-1);
    const done = new Uint8Array(this.nodes.length);
    const s0 = this.stretches[first]!;
    cost[s0.a] = from.sample - s0.from;
    cost[s0.b] = Math.min(cost[s0.b]!, s0.to - from.sample);
    via[s0.a] = via[s0.b] = first;
    const goal = this.stretches[last]!;
    for (;;) {
      let n = -1;
      for (let i = 0; i < cost.length; i++) if (!done[i] && cost[i]! < Infinity && (n < 0 || cost[i]! < cost[n]!)) n = i;
      if (n < 0) return null;
      done[n] = 1;
      if (done[goal.a] && done[goal.b]) break;
      for (const k of this.nodes[n]!) {
        const s = this.stretches[k]!;
        const other = s.a === n ? s.b : s.a;
        const c = cost[n]! + s.to - s.from;
        if (c >= cost[other]!) continue;
        cost[other] = c;
        via[other] = k;
      }
    }
    const viaA = cost[goal.a]! + to.sample - goal.from;
    const viaB = cost[goal.b]! + goal.to - to.sample;
    let node = viaA < viaB ? goal.a : goal.b;
    const legs: Leg[] = [{ road: to.road, from: viaA < viaB ? goal.from : goal.to, to: to.sample }];
    while (via[node] !== first) {
      const s = this.stretches[via[node]!]!;
      const entered = s.a === node ? s.b : s.a;
      legs.push({ road: s.road, from: s.a === node ? s.to : s.from, to: s.a === node ? s.from : s.to });
      node = entered;
    }
    legs.push({ road: from.road, from: from.sample, to: s0.a === node ? s0.from : s0.to });
    legs.reverse();
    // Neighbouring stretches of one road become a single leg.
    const merged: Leg[] = [];
    for (const leg of legs) {
      const before = merged[merged.length - 1];
      if (leg.from === leg.to) continue;
      if (before && before.road === leg.road && before.to === leg.from && Math.sign(before.to - before.from) === Math.sign(leg.to - leg.from)) merged[merged.length - 1] = { ...before, to: leg.to };
      else merged.push(leg);
    }
    return merged;
  }
}

/** Tunnels of the whole world, as stretches of road that run inside a hill. */
export function tunnelsOf(roads: readonly RoadLine[]): { road: number; from: number; to: number }[] {
  const out: { road: number; from: number; to: number }[] = [];
  roads.forEach((r, road) => {
    for (let i = 0; i < r.count;) {
      if (r.built[i] !== Built.Tunnel) { i++; continue; }
      let j = i;
      while (j < r.count && r.built[j] === Built.Tunnel) j++;
      out.push({ road, from: i, to: j - 1 });
      i = j;
    }
  });
  return out;
}
