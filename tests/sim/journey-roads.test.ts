import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { JourneyDrive } from '@switchback/netcode';
import { initPhysics, RoadRobot } from '@switchback/sim';
import { Built, decodeWorld, Land, LineIndex, lineOf, makeGroundTile, ROAD_STEP, RoadKind, sampleOf, TILE, type GroundTile, type RoadLine } from '@switchback/world';

const land = new Land(decodeWorld(gunzipSync(readFileSync(new URL('../../apps/client/public/worlds/himachal.world', import.meta.url)))));
const roadOf = (id: string): number => land.roads.findIndex((r) => r.id === id);
const at = (r: RoadLine, i: number): string => `${r.id}#${i} (${r.x[i]!.toFixed(0)}, ${r.z[i]!.toFixed(0)})`;

describe('journey roads', () => {
  it('never cross themselves on one level', () => {
    const index = new LineIndex(land.roads, 32);
    const found: string[] = [];
    const list: number[] = [];
    land.roads.forEach((r, road) => {
      for (let i = 0; i + 1 < r.count; i++) {
        for (const piece of index.within(r.x[i]! - 8, r.z[i]! - 8, r.x[i]! + 8, r.z[i]! + 8, list)) {
          const j = sampleOf(piece);
          if (lineOf(piece) !== road || j < i + 3) continue;
          const [ax, az, bx, bz] = [r.x[i]!, r.z[i]!, r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
          const [cx, cz, dx, dz] = [r.x[j]!, r.z[j]!, r.x[j + 1]! - r.x[j]!, r.z[j + 1]! - r.z[j]!];
          const den = bx * dz - bz * dx;
          if (Math.abs(den) < 1e-9) continue;
          const [t, u] = [((cx - ax) * dz - (cz - az) * dx) / den, ((cx - ax) * bz - (cz - az) * bx) / den];
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && Math.abs(r.y[i]! - r.y[j]!) < 5) found.push(`${at(r, i)} and #${j}`);
        }
      }
    });
    expect(found).toEqual([]);
  });

  it('meet the roads they join in place and height', () => {
    const found: string[] = [];
    for (const r of land.roads) {
      for (const [i, join] of [[0, r.start], [r.count - 1, r.end]] as const) {
        if (!join) continue;
        const parent = land.roads[join[0]]!;
        const apart = Math.hypot(parent.x[join[1]]! - r.x[i]!, parent.z[join[1]]! - r.z[i]!);
        const step = Math.abs(parent.y[join[1]]! - r.y[i]!);
        if (apart > 4 || step > 0.3) found.push(`${at(r, i)} is ${apart.toFixed(1)} m from ${parent.id}#${join[1]} and ${step.toFixed(2)} m off its height`);
      }
    }
    expect(found).toEqual([]);
  });

  it('are nowhere too steep, and have samples at even distances', () => {
    const found: string[] = [];
    for (const r of land.roads) {
      for (let i = 0; i + 1 < r.count; i++) {
        const run = Math.hypot(r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!);
        const most = r.kind[i]! >= RoadKind.Rough ? 0.35 : 0.25;
        if (Math.abs(r.y[i + 1]! - r.y[i]!) / run > most) found.push(`${at(r, i)} climbs too steeply`);
        if (Math.abs(run - ROAD_STEP) > 0.6) found.push(`${at(r, i)} has a step of ${run.toFixed(2)} m`);
      }
    }
    expect(found).toEqual([]);
  });

  it('lie on ground without steps where they meet and at the ends of their bridges', () => {
    const tiles = new Map<string, GroundTile>();
    const heightAt = (x: number, z: number): number => {
      const [tx, tz] = [Math.floor(x / TILE), Math.floor(z / TILE)];
      const key = `${tx},${tz}`;
      let tile = tiles.get(key);
      if (!tile) {
        if (tiles.size > 40) tiles.clear();
        tiles.set(key, tile = makeGroundTile(land, tx, tz, []));
      }
      return tile.heights[(Math.round(z) - tz * TILE) * (TILE + 1) + Math.round(x) - tx * TILE]!;
    };
    const found: string[] = [];
    land.roads.forEach((r, road) => {
      const wanted = new Set<number>();
      const near = (i: number, reach: number): void => { for (let k = i - reach; k <= i + reach; k++) if (k > 0 && k < r.count - 1) wanted.add(k); };
      for (let i = 1; i < r.count; i++) if ((r.built[i] === Built.Bridge) !== (r.built[i - 1] === Built.Bridge)) near(i, 2);
      for (const o of land.roads) for (const join of [o.start, o.end]) if (join?.[0] === road) near(join[1], 5);
      for (const i of wanted) {
        // The hill over a tunnel is closed until somebody drives up to it.
        if (r.built[i] === Built.Tunnel || r.built[i - 1] === Built.Tunnel || r.built[i + 1] === Built.Tunnel) continue;
        for (let across = -(r.paved[i]! - 0.5); across <= r.paved[i]! - 0.5; across += 1) {
          if (r.median[i]! > 0 && Math.abs(across) < r.median[i]! + 0.8) continue;
          const [x, z] = [r.x[i]! + r.hz[i]! * across, r.z[i]! - r.hx[i]! * across];
          // The corner of the grid beside this place may lie further up or down the road.
          const [cx, cz] = [Math.round(x), Math.round(z)];
          const on = (cx - r.x[i]!) * r.hx[i]! + (cz - r.z[i]!) * r.hz[i]!;
          const climb = (r.y[i + 1]! - r.y[i - 1]!) / (2 * ROAD_STEP);
          const off = heightAt(x, z) - r.y[i]! - on * climb - across * r.bank[i]!;
          if (off > 0.3) found.push(`${at(r, i)} has ground ${off.toFixed(2)} m above it, ${across.toFixed(1)} m left of the middle`);
        }
      }
    });
    expect(found).toEqual([]);
  });

  describe('for a robot that drives them', () => {
    beforeAll(initPhysics);
    // Where a side road leaves the trunk, over the bridge that once stopped trucks dead, a pass road, a trail and hairpins in the hills.
    it.each([
      ['shimla', 6, 90], ['shimla', 9474, 9440], ['rohtang', 1990, 1930], ['serolsar', 4, 60], ['kangra', 4440, 4490],
    ] as const)('carries it along %s from %i to %i without a jolt', (id, from, to) => {
      const road = roadOf(id);
      const line = land.roads[road]!;
      const drive = new JourneyDrive(land, { x: line.x[from]!, z: line.z[from]!, yaw: 0 });
      // Nobody else is about, so that only the road can be to blame.
      Object.defineProperty(drive.flow, 'bustle', { get: () => 0, set: () => undefined });
      drive.travel(drive.net.pad(road, from, to > from ? 1 : -1));
      const robot = new RoadRobot(drive.net, drive.roaming, [{ road, from, to }]);
      let [worst, astray, before] = [0, 0, 0];
      for (let tick = 0; tick < 60 * 90 && !robot.finished; tick++) {
        drive.step((truck) => ({ ...robot.drive(truck), recover: false }));
        const speed = drive.truck.forwardSpeed;
        if (tick > 60) {
          worst = Math.max(worst, Math.abs(speed - before));
          astray = Math.max(astray, robot.astray);
        }
        before = speed;
        expect(drive.truck.uprightness).toBeGreaterThan(0.7);
      }
      expect(robot.finished).toBe(true);
      expect(robot.stuck).toBe(0);
      expect(astray).toBeLessThan(3);
      // A tyre can take about a sixth of a metre a second away in one tick. A wall takes far more.
      expect(worst).toBeLessThan(1);
      drive.dispose();
    });
  });
});
