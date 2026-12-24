import { describe, expect, it } from 'vitest';
import { parseHealthReport } from '@switchback/protocol';
import { initPhysics, SimWorld } from '@switchback/sim';
import { createProvingGround, hash2, heightAt } from '@switchback/world';
import { map } from './helpers.ts';

describe('proving ground', () => {
  it('generates identical terrain and props from the same seed', () => {
    const again = createProvingGround();
    expect(again.heights).toEqual(map.heights);
    expect(again.props).toEqual(map.props);
  });

  it('matches the physics heightfield at vertices and inside both triangles of a cell', async () => {
    await initPhysics();
    const bare = new SimWorld({ ...map, props: [] });
    let worst = 0;
    for (let i = 0; i < 3000; i++) {
      const x = (hash2(i, 1, 9) - 0.5) * (map.size - 8);
      const z = (hash2(i, 2, 9) - 0.5) * (map.size - 8);
      const y = 60 - bare.castStatic({ x, y: 60, z }, { x: 0, y: -1, z: 0 }, 200);
      worst = Math.max(worst, Math.abs(y - heightAt(map, x, z)));
    }
    bare.dispose();
    expect(worst).toBeLessThan(0.002);
  });

  it('keeps the spawn pads level and clear', () => {
    for (const s of map.spawns) {
      for (const [dx, dz] of [[0, 0], [2, 3], [-2, -3]] as const) expect(heightAt(map, s.x + dx, s.z + dz)).toBe(0);
    }
  });
});

describe('health report validation', () => {
  const good = {
    status: 'ok', protocol: 1, mapId: 'm', mapVersion: 1, tick: 5, uptimeSeconds: 1,
    backlogTicks: 0, droppedTicks: 0, stepMs: { p50: 1, p95: 2, p99: 3 }, rooms: 1, drivers: 2, skippedSnapshots: 0,
  };
  it('accepts a complete report and rejects malformed ones', () => {
    expect(parseHealthReport(good)).toEqual(good);
    for (const bad of [null, 'ok', {}, { ...good, tick: -1 }, { ...good, tick: NaN }, { ...good, stepMs: null }, { ...good, rooms: undefined }, { ...good, status: 'great' }]) {
      expect(parseHealthReport(bad)).toBeNull();
    }
  });
});
