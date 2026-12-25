import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { armsAt, decodeWorld, Land, RoadKind, SAFETY, SignBook, signBook, signSolids, type Sign } from '@switchback/world';
import { describe, expect, it } from 'vitest';

const land = new Land(decodeWorld(gunzipSync(readFileSync(new URL('../../apps/client/public/worlds/himachal.world', import.meta.url)))));
const book = signBook(land);
const all: readonly Sign[] = land.roads.flatMap((_, road) => book.on(road));
const placeOf = (name: string): number => land.data.places.findIndex((p) => p.name === name);

/** Distance from a place to the nearest road at its own height, less half the width of its tarmac. */
function clearance(x: number, y: number, z: number): number {
  const near = new Map<number, { away: number; out: number }>();
  for (const piece of land.roadIndex.within(x - 24, z - 24, x + 24, z + 24, [])) {
    const road = Math.floor(piece / 1048576);
    const r = land.roads[road]!;
    const i = piece % 1048576;
    if (Math.abs(r.y[i]! - y) > 4) continue;
    const [dx, dz] = [r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
    const t = Math.min(1, Math.max(0, ((x - r.x[i]!) * dx + (z - r.z[i]!) * dz) / (dx * dx + dz * dz || 1)));
    const away = Math.hypot(x - r.x[i]! - dx * t, z - r.z[i]! - dz * t);
    // The strip in the middle of a divided road is no lane.
    if (away < (near.get(road)?.away ?? Infinity)) near.set(road, { away, out: away < r.median[i]! ? Infinity : away - r.paved[i]! });
  }
  return Math.min(...[...near.values()].map((n) => n.out));
}

describe('road signs', () => {
  it('stand all over the world, and are the same whoever asks first', () => {
    expect(all.length).toBeGreaterThan(4000);
    const [x0, z0] = [land.roads[2]!.x[60]! - 128, land.roads[2]!.z[60]! - 128];
    const other = new SignBook(land);
    other.on(5);
    expect(other.within(x0, z0, x0 + 256, z0 + 256).map((s) => `${s.key}@${s.x},${s.z}`)).toEqual(book.within(x0, z0, x0 + 256, z0 + 256).map((s) => `${s.key}@${s.x},${s.z}`));
  });

  it('give the distance that the road data gives', () => {
    const trunk = land.roads[0]!;
    let checked = 0;
    for (const s of all) {
      if (s.road !== 0) continue;
      for (const { text, km } of s.rows) {
        const p = land.data.places[placeOf(text)];
        if (km === undefined || !p || p.road !== 0) continue;
        checked++;
        expect(Math.abs(km - Math.abs(trunk.km[p.sample]! - trunk.km[s.sample]!)), `${text} at ${s.sample}`).toBeLessThanOrEqual(0.55);
        expect((p.sample - s.sample) * s.way, `${text} at ${s.sample} lies ahead`).toBeGreaterThan(0);
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('count down along every road', () => {
    for (const road of land.roads.keys()) {
      for (const way of [1, -1] as const) {
        const last = new Map<string, number>();
        for (const s of book.on(road).filter((q) => q.way === way).sort((a, b) => (a.sample - b.sample) * way)) {
          for (const { text, km, arrow } of s.rows) {
            // Places down a side road come nearer until its junction, and farther after it.
            if (km === undefined || s.look === 'tunnel' || arrow !== undefined) continue;
            const place = placeOf(text);
            if (land.data.places[place]?.road !== road) continue;
            expect(km, `${text} on road ${road} at ${s.sample}`).toBeLessThanOrEqual(last.get(text) ?? Infinity);
            last.set(text, km);
          }
        }
      }
    }
  });

  it('point the right way at every junction', () => {
    const { net } = book.guide;
    let boards = 0;
    net.stretches.forEach((s, n) => {
      for (const way of [1, -1] as const) {
        const r = land.roads[s.road]!;
        const end = way === 1 ? s.to : s.from;
        const arms = armsAt(land, net, n, way);
        if (arms.length < 2) continue;
        const back = Math.min(s.to, Math.max(s.from, end - way * 7));
        const [hx, hz] = [r.x[end]! - r.x[back]!, r.z[end]! - r.z[back]!];
        const turn = arms.map((arm) => {
          const q = land.roads[arm.road]!;
          const t = net.stretches[arm.stretch]!;
          const at = Math.min(t.to, Math.max(t.from, arm.sample + arm.way * 14));
          const [dx, dz] = [q.x[at]! - q.x[arm.sample]!, q.z[at]! - q.z[arm.sample]!];
          return Math.atan2(dx * hz - dz * hx, dx * hx + dz * hz);
        });
        arms.forEach((arm, k) => {
          arms.forEach((other, j) => { if (turn[k]! > turn[j]! + 1e-9) expect(arm.arrow, `road ${s.road} at ${end}: left of the other way`).toBeGreaterThan(other.arrow); });
          if (Math.abs(turn[k]!) > 0.8 && Math.abs(turn[k]!) < 2.9) expect(Math.sign(arm.arrow), `road ${s.road} at ${end}`).toBe(Math.sign(turn[k]!));
        });
        // What the boards say belongs to the way that the arrow shows.
        for (const board of book.on(s.road).filter((q) => q.way === way && q.look === 'route' && q.sample >= s.from && q.sample <= s.to && q.rows.some((row) => row.arrow !== undefined))) {
          boards++;
          for (const row of board.rows) {
            const arm = arms.find((a) => a.arrow === row.arrow)!;
            const place = placeOf(row.text);
            if (place < 0) continue;
            const km = book.guide.ahead(place, arm.road, arm.sample, arm.way, arm.stretch) + book.guide.between(s.road, board.sample, end);
            expect(Math.abs(row.km! - km), `${row.text} from road ${s.road} at ${board.sample}`).toBeLessThanOrEqual(0.81);
          }
        }
      }
    });
    expect(boards).toBeGreaterThan(80);
  });

  it('leave the lanes and the traffic alone', () => {
    const faults: string[] = [];
    for (const s of all) {
      if (s.up > 5) {
        // Lorries pass below the panels.
        if (s.up < 5.5) faults.push(`low panel ${s.road}#${s.sample}`);
        continue;
      }
      for (const at of [-0.5, 0, 0.5]) if (clearance(s.x + s.fz * s.wide * at, s.y, s.z - s.fx * s.wide * at) < 0.1) faults.push(`${s.look} ${s.road}#${s.sample}`);
    }
    for (const box of signSolids(all, 'x')) if (box.half.x < 1 && clearance(box.position.x, box.position.y - box.half.y + 1, box.position.z) < 0.1) faults.push(`post ${box.id}`);
    expect(faults).toEqual([]);
  });

  it('stand on the left of those whom they face', () => {
    for (const s of all) {
      const r = land.roads[s.road]!;
      const aside = (s.x - r.x[s.sample]!) * r.hz[s.sample]! - (s.z - r.z[s.sample]!) * r.hx[s.sample]!;
      expect(aside * s.way).toBeGreaterThan(0);
      expect((s.fx * r.hx[s.sample]! + s.fz * r.hz[s.sample]!) * s.way).toBeLessThan(-0.99);
      if (r.kind[s.sample]! >= RoadKind.Hill) expect(s.up).toBeLessThan(5);
    }
  });

  it('have enough kind words for a long way', () => {
    expect(new Set(SAFETY.map((pair) => pair.join(' '))).size).toBeGreaterThanOrEqual(24);
  });
});
