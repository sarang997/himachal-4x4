import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { JourneyDrive } from '@switchback/netcode';
import { initPhysics, TUNING } from '@switchback/sim';
import { Built, makeGroundTile, REAL_HEIGHT, ROAD_STEP, RoadNet, TILE, type BoxProp, type OpenTunnels, type SpawnPad } from '@switchback/world';
import { startingPlace, whereFrom } from '../../apps/client/src/journey/start.ts';
import { GRID, makeTile, sizeOf } from '../../apps/client/src/journey/tile-maker.ts';
import { HOURS, STARTS } from '../../apps/client/src/ui/journey-card.ts';
import { TripLine } from '../../apps/client/src/ui/trip-line.ts';
import { report } from '../sim/helpers.ts';
import { bytes, land, placeNamed, run } from '../sim/journey.ts';

const net = new RoadNet(land);
const towns = STARTS.flatMap(([, names]) => names);
/** Half the width of the truck, and all of its length. */
const HALF_WIDE = 0.95;
const LONG = 4.1;

beforeAll(initPhysics);

describe('the start card', () => {
  it('only offers places that are on the map, each of them once', () => {
    // Unknown names lead to Delhi without a word, so a slip would never show.
    for (const name of towns) expect(whereFrom(land, name).name).toBe(name);
    expect(new Set(towns).size).toBe(towns.length);
    expect(whereFrom(land, 'manali').name).toBe('Manali');
    expect(whereFrom(land, 'Atlantis').name).toBe('Delhi');
    expect(whereFrom(land, null).name).toBe('Delhi');
  });

  it('offers hours of the day, in order', () => {
    const hours = HOURS.map(([hour]) => hour);
    expect(hours).toEqual([...hours].sort((a, b) => a - b));
    expect(hours.every((h) => h >= 0 && h < 24)).toBe(true);
  });
});

describe('a starting place', () => {
  /** Solid boxes that reach into a truck's way: as wide as it is, and its length of free road before and behind. */
  function inTheWay(boxes: Iterable<BoxProp>, pad: SpawnPad, y: number): BoxProp[] {
    const [fx, fz] = [Math.sin(pad.yaw), Math.cos(pad.yaw)];
    return [...boxes].filter((b) => {
      if (b.position.y - b.half.y > y + 2 || b.position.y + b.half.y < y + 0.25) return false;
      const [dx, dz] = [b.position.x - pad.x, b.position.z - pad.z];
      const h = b.facing ?? { x: 0, z: 1 };
      const reach = (nx: number, nz: number): number => Math.abs(h.x * nx + h.z * nz) * b.half.z + Math.abs(h.z * nx - h.x * nz) * b.half.x;
      return Math.abs(dx * fx + dz * fz) < LONG * 1.5 + reach(fx, fz) && Math.abs(dx * fz - dz * fx) < HALF_WIDE + reach(fz, -fx);
    });
  }

  it.each(towns.map((name) => [name]))('in %s is level, paved and clear, and faces along the road', { timeout: 60_000 }, (name) => {
    const pad = startingPlace(land, name);
    const on = net.nearest(pad.x, pad.z, 20)!;
    expect(on, 'a road').not.toBeNull();
    const line = land.roads[on.road]!;
    const i = Math.round(on.s / ROAD_STEP);
    expect(on.distance + HALF_WIDE, 'metres from the middle to the outer wheels').toBeLessThan(line.paved[i]! + 0.3);
    expect(line.built[i]).toBe(Built.Open);
    const along = Math.sin(pad.yaw) * line.hx[i]! + Math.cos(pad.yaw) * line.hz[i]!;
    expect(Math.abs(along)).toBeGreaterThan(0.99);
    // Everyone keeps left.
    expect(on.aside * Math.sign(along)).toBeGreaterThan(0);
    // Whoever sets off has room to get going before the road ends.
    expect((along > 0 ? line.count - 1 - i : i) * ROAD_STEP, 'metres of this road ahead').toBeGreaterThan(100);

    const drive = new JourneyDrive(land, pad, { hour: 11 });
    const { truck, roaming } = drive;
    const at = truck.body.translation();
    const boxes = roaming.tiles.flatMap((t) => t.things.boxes);
    expect(inTheWay(boxes, pad, at.y - TUNING.tyreRadius).map((b) => b.id)).toEqual([]);
    expect(truck.uprightness, 'level when it is put down').toBeGreaterThan(Math.cos((9 * Math.PI) / 180));
    run(drive, 1.5);
    const after = truck.body.translation();
    expect(Math.hypot(after.x - at.x, after.z - at.z), 'metres that it slid or was pushed').toBeLessThan(0.3);
    expect(truck.uprightness).toBeGreaterThan(Math.cos((9 * Math.PI) / 180));
    expect(truck.wheels.every((w) => w.contact)).toBe(true);
    drive.dispose();
  });
});

describe('the line at the top of the screen', () => {
  it('names the town that the truck is in, its real height, the hour and how warm it is', () => {
    const { road, sample } = placeNamed('Manali');
    const drive = new JourneyDrive(land, net.pad(road, sample, -1), { hour: 8.5 });
    const text = new TripLine(drive).read(0);
    const [place, height, hour, warmth] = text.split('   ') as [string, string, string, string];
    expect(place).toBe('Manali');
    expect(Math.abs(Number(height.replace(/[ ,m]/g, '')) - land.roads[road]!.y[sample]! * REAL_HEIGHT)).toBeLessThan(60);
    expect(height).toMatch(/^\d,\d{3} m$/);
    expect(hour).toBe('8:30');
    expect(warmth).toMatch(/^-?\d+ °C$/);
    drive.dispose();
  });

  it('counts down real kilometres to the next town, whichever way the truck faces', () => {
    const { road, sample } = placeNamed('Kullu');
    const { km } = land.roads[road]!;
    const at = sample - 160;
    for (const way of [1, -1] as const) {
      const drive = new JourneyDrive(land, net.pad(road, at, way), { hour: 8 });
      const [place] = new TripLine(drive).read(0).split('   ') as [string];
      const [, name, far] = place.match(/^(.+) (\d+) km$/)! as unknown as [string, string, string];
      const next = land.data.places.filter((p) => p.road === road && (p.sample - at) * way > 0).sort((a, b) => (a.sample - b.sample) * way)[0]!;
      expect(name).toBe(next.name);
      expect(Number(far)).toBe(Math.max(1, Math.round(Math.abs(km[next.sample]! - km[at]!))));
      drive.dispose();
    }
  });
});

describe('the ground', () => {
  // A plain, a town on a slope, a gorge, hairpins and a high pass.
  const spots = ['Karnal', 'Shimla', 'Aut', 'Marhi', 'Kunzum La'].map((name) => {
    const { x, z } = placeNamed(name);
    return [name, Math.floor(x / sizeOf(1)), Math.floor(z / sizeOf(1))] as const;
  });

  it('is drawn exactly where wheels stand on it', () => {
    let worst = 0;
    for (const [, tx, tz] of spots) {
      const drawn = makeTile(land, 0, tx, tz);
      const n = GRID + 1;
      for (let q = 0; q < 4; q++) {
        const [a, b] = [q & 1, q >> 1];
        const { heights } = makeGroundTile(land, tx * 2 + a, tz * 2 + b, []);
        for (let j = 0; j <= TILE; j++) for (let i = 0; i <= TILE; i++) {
          worst = Math.max(worst, Math.abs(heights[j * (TILE + 1) + i]! - drawn.heights[((b * TILE + j) * n + a * TILE + i) * 2]!));
        }
      }
    }
    report('largest gap between the ground that is seen and felt', worst * 1000, 'mm');
    expect(worst).toBeLessThan(0.002);
  });

  describe('made by a worker', () => {
    type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage(message: unknown, transfer: ArrayBuffer[]): void };
    const replies: Record<string, unknown>[] = [];
    const scope: Scope = { onmessage: null, postMessage: (message, transfer) => replies.push(structuredClone(message, { transfer }) as Record<string, unknown>) };

    beforeAll(async () => {
      vi.stubGlobal('self', scope);
      await import('../../apps/client/src/journey/tile-worker.ts');
      scope.onmessage!({ data: bytes.slice().buffer });
    });
    afterAll(() => vi.unstubAllGlobals());

    it('is the same as when physics makes it, and survives being sent', () => {
      expect(replies.shift()).toMatchObject({ ready: true });
      const tunnel = land.roads.findIndex((r) => r.id === 'trunk');
      const from = land.roads[tunnel]!.built.indexOf(Built.Tunnel);
      let to = from;
      while (land.roads[tunnel]!.built[to + 1] === Built.Tunnel) to++;
      const mouth = [Math.floor(land.roads[tunnel]!.x[from]! / TILE), Math.floor(land.roads[tunnel]!.z[from]! / TILE)] as const;
      const jobs: [number, number, OpenTunnels][] = [...spots.map(([, tx, tz]): [number, number, OpenTunnels] => [tx * 2, tz * 2, []]), [...mouth, []], [...mouth, [{ road: tunnel, from, to }]]];
      jobs.forEach(([tx, tz, open], id) => {
        scope.onmessage!({ data: { kind: 'solid', id, tx, tz, open } });
        const { solid } = replies.shift() as { solid: Record<string, unknown> };
        const { heights, surfaces, water, things } = makeGroundTile(land, tx, tz, open);
        expect(solid).toMatchObject({ heights, surfaces, water });
        expect(solid.things).toEqual(things);
      });
      // An open tunnel changes the ground above its mouth.
      const [shut, open] = jobs.slice(-2).map(([tx, tz, o]) => makeGroundTile(land, tx, tz, o).heights) as [Float32Array, Float32Array];
      expect(open).not.toEqual(shut);
    });
  });
});
