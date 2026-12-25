import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, NEUTRAL_INPUT, SimWorld, VEHICLES } from '@switchback/sim';
import { distance, headingAt, heightAt, MODELS, nearestSample, TARMAC, type Placement } from '@switchback/world';
import { report, valley } from './helpers.ts';

const { road, lane, crossing, bridge, portals } = valley.highway!;
const placements = valley.roadside!;

/** Corners of a placement's solids, seen from above. */
const corners = (p: Placement): { x: number; z: number; y: number }[] => MODELS[p.model].flatMap(([cx, cy, cz, hx, hy, hz]) => [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => {
  const [lx, lz] = [cx + a! * hx, cz + b! * hz];
  return { x: p.x + p.fz * lx + p.fx * lz, z: p.z - p.fx * lx + p.fz * lz, y: p.y + cy + hy };
}));

beforeAll(initPhysics);

describe('the roadside', () => {
  it('leaves the whole road clear, and the trail too', () => {
    let closest = Infinity;
    let who = '';
    for (const p of placements) {
      expect(Math.abs(p.fx * p.fx + p.fz * p.fz - 1), p.model).toBeLessThan(1e-9);
      if (p.model === 'gallery' || p.model === 'abutment') continue;
      for (const c of corners(p)) {
        const i = nearestSample(road, c.x, c.z);
        const gap = distance(road.x[i]!, road.z[i]!, c.x, c.z) - TARMAC;
        if (gap < closest) {
          closest = gap;
          who = `${p.model} at ${i}`;
        }
        for (const trail of valley.trails) {
          const k = nearestSample(trail, c.x, c.z);
          expect(distance(trail.x[k]!, trail.z[k]!, c.x, c.z), `${p.model} beside ${trail.name}`).toBeGreaterThan(trail.half[k]! + 0.5);
        }
      }
    }
    const count = new Map<string, number>();
    for (const p of placements) count.set(p.model, (count.get(p.model) ?? 0) + 1);
    console.log([...count].map(([m, n]) => `${m} ${n}`).join(', '));
    report('things beside the road', placements.length, '');
    report(`closest to the tarmac (${who})`, closest, 'm');
    expect(closest).toBeGreaterThan(0.3);
  });

  it('keeps buildings apart, out of the trees and on the ground', () => {
    const big = placements.filter((p) => /house|dhaba|temple|shelter|tea/.test(p.model));
    expect(big.length).toBeGreaterThan(12);
    const box = (p: Placement): number => Math.max(...corners(p).map((c) => distance(c.x, c.z, p.x, p.z)));
    let worst = 0;
    for (const [n, p] of big.entries()) {
      for (const q of big.slice(n + 1)) expect(distance(p.x, p.z, q.x, q.z), `${p.model} and ${q.model}`).toBeGreaterThan((box(p) + box(q)) * 0.85);
      for (const c of corners(p)) worst = Math.max(worst, p.y - heightAt(valley, c.x, c.z));
      for (const t of valley.props) if (t.kind === 'tree') expect(distance(t.position.x, t.position.z, p.x, p.z), p.model).toBeGreaterThan(4);
    }
    report('furthest a floor stands above the ground', worst, 'm');
    // Foundations reach 2.1 m down.
    expect(worst).toBeLessThan(2.1);
  });

  it('is solid: a truck driven at the dhaba stops, and a parapet holds one on the road', () => {
    for (const [name, throttle] of [['dhaba', 0.6], ['parapet', 0.5]] as const) {
      const target = placements.find((p) => p.model === name && nearestSample(road, p.x, p.z) > 500)!;
      const world = new SimWorld(valley);
      world.traffic!.vehicles.length = 0;
      const start = name === 'dhaba' ? 11 : 6;
      const truck = world.addTruck('t', { x: target.x + target.fx * start, z: target.z + target.fz * start, yaw: Math.atan2(-target.fx, -target.fz) });
      let through = -Infinity;
      for (let i = 0; i < 300; i++) {
        world.step(new Map([['t', { ...NEUTRAL_INPUT, throttle }]]));
        const p = truck.body.translation();
        through = Math.max(through, (target.x - p.x) * target.fx + (target.z - p.z) * target.fz);
      }
      report(`${name}: how far past it a truck got`, through, 'm');
      expect(through).toBeLessThan(name === 'dhaba' ? 3 : 0.5);
      world.dispose();
    }
  });

  it('never touches passing traffic', () => {
    const widest = Math.max(...Object.values(VEHICLES).map((v) => v.width / 2)) + lane + 0.3;
    for (const p of placements) {
      if (p.model === 'bridge_bay' || p.model === 'flags') continue;
      for (const c of corners(p)) {
        const i = nearestSample(road, c.x, c.z);
        if (i < portals[0] || i > portals[1]) continue;
        const h = headingAt(road, i);
        expect(Math.abs((c.x - road.x[i]!) * h.z - (c.z - road.z[i]!) * h.x), `${p.model} at ${i}`).toBeGreaterThan(widest);
      }
    }
    expect(crossing).toBeLessThan(bridge[0]);
  });
});
