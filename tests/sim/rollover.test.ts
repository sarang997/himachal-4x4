import { beforeAll, describe, expect, it } from 'vitest';
import { JourneyDrive } from '@switchback/netcode';
import { GroundQuery, initPhysics, NEUTRAL_INPUT, TUNING, type GroundHit } from '@switchback/sim';
import { hash2, heightAt } from '@switchback/world';
import { land, roadNamed, run } from './journey.ts';
import { map, rig } from './helpers.ts';

beforeAll(initPhysics);

describe('a wheel that looks for the ground', () => {
  it('finds it where it is, or not at all, whichever way the truck lies', async () => {
    const { world, truck } = await rig();
    const query = new GroundQuery(map, world.physics);
    const hit: GroundHit = { distance: 0, nx: 0, ny: 1, nz: 0, collider: null };
    let found = 0;
    for (let i = 0; i < 40_000; i++) {
      const r = (k: number): number => hash2(i, k, 5);
      const [x, z] = [(r(1) - 0.5) * map.size * 0.9, (r(2) - 0.5) * map.size * 0.9];
      const [turn, tilt] = [r(3) * Math.PI * 2, r(4) * 1.36];
      const [dx, dy, dz] = [Math.sin(tilt) * Math.cos(turn), -Math.cos(tilt), Math.sin(tilt) * Math.sin(turn)];
      const y = heightAt(map, x, z) + r(5) * 2 - 0.4;
      query.cast(hit, x, y, z, dx, dy, dz, 1.2, false, truck.body);
      if (hit.distance === Infinity) continue;
      found++;
      expect(hit.distance).toBeGreaterThan(-0.61);
      expect(hit.distance).toBeLessThanOrEqual(1.2);
      // What it calls ground really is ground, give or take the crease between two slopes.
      expect(Math.abs(y + dy * hit.distance - heightAt(map, x + dx * hit.distance, z + dz * hit.distance))).toBeLessThan(0.35);
    }
    expect(found).toBeGreaterThan(10_000);
  });
});

describe('a truck that rolls over at speed', () => {
  // On mountain roads like these it used to be flung high into the air.
  it.each([
    ['shimla', 0.45], ['shimla', 0.72], ['rohtang', 0.3], ['shikari', 0.5], ['tosh', 0.5], ['triund', 0.5], ['kinnaur', 0.27],
  ] as const)('gains no energy on %s, %d of the way along', (id, share) => {
    const road = roadNamed(id);
    const line = land.roads[road]!;
    const at = Math.round(line.count * share);
    const drive = new JourneyDrive(land, { x: line.x[at]!, z: line.z[at]!, yaw: 0 }, { hour: 8 });
    Object.defineProperty(drive.flow, 'bustle', { get: () => 0, set: () => undefined });
    const { body } = drive.truck;
    const energy = (): number => {
      const [v, w, p] = [body.linvel(), body.angvel(), body.translation()];
      return TUNING.mass * ((v.x ** 2 + v.y ** 2 + v.z ** 2) / 2 + 9.81 * p.y) + 750 * (w.x ** 2 + w.y ** 2 + w.z ** 2);
    };
    for (const kmh of [55, 90]) {
      for (const side of [1, -1]) {
        drive.travel(drive.net.pad(road, at, 1));
        run(drive, 0.5);
        const [hx, hz] = [line.hx[at]!, line.hz[at]!];
        body.setLinvel({ x: (hx * kmh) / 3.6, y: 2.5, z: (hz * kmh) / 3.6 }, true);
        body.setAngvel({ x: hx * 4.4 * side, y: 0, z: hz * 4.4 * side }, true);
        let [last, gain, spin] = [energy(), 0, 0];
        run(drive, 8, { ...NEUTRAL_INPUT, brake: 1 }, () => {
          const [now, w] = [energy(), body.angvel()];
          gain = Math.max(gain, now - last);
          spin = Math.max(spin, Math.hypot(w.x, w.y, w.z));
          last = now;
        });
        expect(gain, `${kmh} km/h, side ${side}`).toBeLessThan(30_000);
        expect(spin, `${kmh} km/h, side ${side}`).toBeLessThan(18);
      }
    }
  });
});
