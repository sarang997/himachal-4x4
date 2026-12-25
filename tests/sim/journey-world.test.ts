import { describe, expect, it } from 'vitest';
import { Built, decodeWorld, encodeWorld, Land, ROAD_SHAPES, ROAD_STEP, RoadNet } from '@switchback/world';
import { report } from './helpers.ts';
import { bytes, land, packed, placeNamed } from './journey.ts';

const { data, roads } = land;
/** Bytes that the world may take on its way to a player. */
const BUDGET = 3.8e6;

describe('the world file', () => {
  it('is small enough to fetch, and says what it is', () => {
    report('world file, compressed', packed.length / 1e6, 'MB');
    report('world file, unpacked', bytes.length / 1e6, 'MB');
    expect(packed.length).toBeLessThan(BUDGET);
    expect(data.version).toBeGreaterThan(0);
    expect(new Set(data.roads.map((r) => r.id)).size).toBe(data.roads.length);
    expect(new Set(data.places.map((p) => p.name)).size).toBe(data.places.length);
  });

  it('is read back exactly as it was written', () => {
    const again = encodeWorld(decodeWorld(bytes));
    expect(again.length).toBe(bytes.length);
    expect(Buffer.compare(again, bytes)).toBe(0);
  });

  it('refuses a file of another kind', () => {
    const other = bytes.slice(0, 4096);
    other[0]! ^= 255;
    expect(() => new Land(decodeWorld(other))).toThrow();
  });
});

describe('the roads', () => {
  it('have evenly spaced samples inside the map, and slopes that a truck can climb', () => {
    let [steepest, where] = [0, ''];
    roads.forEach((r, road) => {
      for (let i = 1; i < r.count; i++) {
        const long = Math.hypot(r.x[i]! - r.x[i - 1]!, r.z[i]! - r.z[i - 1]!);
        if (Math.abs(long - ROAD_STEP) > 0.5) expect(long, `${r.id}#${i}`).toBeCloseTo(ROAD_STEP, 0);
        const slope = Math.abs(r.y[i]! - r.y[i - 1]!) / long;
        if (slope > steepest) [steepest, where] = [slope, `${data.roads[road]!.id}#${i}`];
      }
      expect(r.x.every((x) => x > land.bounds.x0 && x < land.bounds.x1), r.id).toBe(true);
      expect(r.z.every((z) => z > land.bounds.z0 && z < land.bounds.z1), r.id).toBe(true);
      expect(r.kind.every((k) => k in ROAD_SHAPES), r.id).toBe(true);
    });
    report(`steepest 4 m of road, ${where}`, steepest * 100, '%');
    expect(steepest).toBeLessThan(0.45);
  });

  it('count real kilometres that only go up, and Manali is about 550 of them from Delhi', () => {
    for (const r of roads) {
      expect(r.km[0], r.id).toBeGreaterThanOrEqual(0);
      let back = 0;
      for (let i = 1; i < r.count; i++) if (r.km[i]! < r.km[i - 1]!) back++;
      expect(back, `samples of ${r.id} that go back`).toBe(0);
      expect(r.km[r.count - 1]!, r.id).toBeGreaterThan(r.km[0]!);
    }
    const km = (name: string): number => { const { road, sample } = placeNamed(name); return roads[road]!.km[sample]!; };
    expect(placeNamed('Delhi').road).toBe(placeNamed('Manali').road);
    report('Delhi to Manali', km('Manali') - km('Delhi'), 'km');
    expect(km('Manali') - km('Delhi')).toBeGreaterThan(500);
    expect(km('Manali') - km('Delhi')).toBeLessThan(600);
  });

  it('start and end at each other without a gap or a step', () => {
    let [widest, highest] = [0, 0];
    roads.forEach((r) => {
      for (const [i, join] of [[0, r.start], [r.count - 1, r.end]] as const) {
        if (!join) continue;
        const [other, sample] = join;
        const o = roads[other]!;
        expect(sample, r.id).toBeGreaterThanOrEqual(0);
        expect(sample, r.id).toBeLessThan(o.count);
        // A side road ends at the edge of a wide one or at its middle, and never beyond it.
        const gap = Math.hypot(r.x[i]! - o.x[sample]!, r.z[i]! - o.z[sample]!);
        widest = Math.max(widest, gap);
        highest = Math.max(highest, Math.abs(r.y[i]! - o.y[sample]!));
        expect(gap, `${r.id} to ${o.id}`).toBeLessThan(o.paved[sample]! + ROAD_STEP);
        expect(Math.abs(r.y[i]! - o.y[sample]!), `${r.id} to ${o.id}`).toBeLessThan(0.6);
      }
    });
    report('widest gap at a junction', widest, 'm');
    report('highest step at a junction', highest, 'm');
  });

  it('lead from Delhi to every place there is', () => {
    const net = new RoadNet(land);
    const delhi = placeNamed('Delhi');
    for (const p of data.places) expect(net.route(delhi, p), p.name).not.toBeNull();
  });
});

describe('the places', () => {
  it('lie beside the road that they belong to', () => {
    let [furthest, name] = [0, ''];
    for (const p of data.places) {
      const r = roads[p.road]!;
      expect(r, p.name).toBeDefined();
      expect(p.sample, p.name).toBeGreaterThanOrEqual(0);
      expect(p.sample, p.name).toBeLessThan(r.count);
      const d = Math.hypot(r.x[p.sample]! - p.x, r.z[p.sample]! - p.z);
      if (d > furthest) [furthest, name] = [d, p.name];
      // Nothing on this road or another passes much closer than the sample it was given.
      let least = Infinity;
      for (let i = 0; i < r.count; i++) least = Math.min(least, Math.hypot(r.x[i]! - p.x, r.z[i]! - p.z));
      expect(d - least, `${p.name} has a closer sample`).toBeLessThan(ROAD_STEP * 2);
      expect(r.built[p.sample], `${p.name} is inside a hill`).not.toBe(Built.Tunnel);
    }
    report(`furthest place from its road, ${name}`, furthest, 'm');
    expect(furthest).toBeLessThan(700);
  });
});
