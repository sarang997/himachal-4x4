import { JourneyDrive } from '@switchback/netcode';
import { initPhysics, type GroupName, type Walker } from '@switchback/sim';
import { RoadKind, ROAD_STEP, type Land } from '@switchback/world';
import { beforeAll, describe, expect, it } from 'vitest';
import { readLand } from '../../tools/himachal/robot.ts';

let land: Land;
beforeAll(async () => {
  await initPhysics();
  land = readLand();
}, 60_000);

const NOTHING = { throttle: 0, brake: 1, steer: 0, handbrake: true, lowRange: false, recover: false };
/** A quiet stretch of the hill road above Manali. */
const HILL = { road: 1, sample: 700 };

function driveAt(road: number, sample: number, hour = 10, empty = true): JourneyDrive {
  const probe = new JourneyDrive(land, { x: land.roads[road]!.x[sample]!, z: land.roads[road]!.z[sample]!, yaw: 0 });
  const pad = probe.net.pad(road, sample, 1);
  probe.dispose();
  const drive = new JourneyDrive(land, pad, { hour });
  if (empty) for (const v of drive.flow.vehicles) v.here = false;
  return drive;
}

/** Metres by which someone stands inside the outline of the truck, or below zero outside it. */
function inside(drive: JourneyDrive, w: Walker): number {
  const [p, q] = [drive.truck.body.translation(), drive.truck.body.rotation()];
  const [fx, fz] = [2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)];
  const l = Math.hypot(fx, fz);
  const [dx, dz] = [w.at.x - p.x, w.at.z - p.z];
  return Math.min(2.05 - Math.abs(dx * fx + dz * fz) / l, 0.93 - Math.abs(dx * fz - dz * fx) / l);
}

describe('animals and people along the roads', () => {
  it('meets the same groups with the same seed, and others at another hour', () => {
    const names = (hour: number): string => {
      const drive = driveAt(HILL.road, HILL.sample, hour);
      const out = drive.wayfarers.companies.map((c) => `${c.name} ${c.road} ${c.s.toFixed(2)} ${c.members.length}`).join();
      drive.dispose();
      return out;
    };
    expect(names(10)).toBe(names(10));
    expect(names(10)).not.toBe(names(15));
  }, 60_000);

  it('parts a flock around the truck without anyone ending up under it', () => {
    const drive = driveAt(HILL.road, HILL.sample);
    const flock = drive.wayfarers.place('flock', HILL.road, HILL.sample * ROAD_STEP + 45)!;
    expect(flock.members.length).toBeGreaterThan(13);
    let worst = -Infinity;
    for (let t = 0; t < 60 * 14; t++) {
      const v = drive.truck.body.linvel();
      drive.step(() => ({ ...NOTHING, handbrake: false, brake: 0, throttle: Math.hypot(v.x, v.z) < 8 ? 0.7 : 0, steer: 0 }));
      if (t > 1) for (const w of flock.members) if (w.here) worst = Math.max(worst, inside(drive, w));
    }
    expect(worst).toBeLessThan(0);
    drive.dispose();
  }, 60_000);

  it('clears the road for a horn', () => {
    const drive = driveAt(HILL.road, HILL.sample);
    const s = HILL.sample * ROAD_STEP + 24;
    const flock = drive.wayfarers.place('flock', HILL.road, s)!;
    const line = land.roads[HILL.road]!;
    const lane = (w: Walker): boolean => w.aside > 0.3 && w.aside < 2.7;
    for (let t = 0; t < 60; t++) drive.step(() => NOTHING);
    expect(flock.members.filter(lane).length).toBeGreaterThan(2);
    for (let t = 0; t < 60 * 9; t++) drive.step(() => ({ ...NOTHING, horn: t < 90 }));
    expect(line.kind[HILL.sample]).toBeGreaterThanOrEqual(RoadKind.Hill);
    const side = flock.side;
    // Everyone is on the verge of one side, so at least the other lane is free.
    expect(flock.members.filter((w) => w.aside * side < 0.4).length).toBeLessThan(3);
    drive.dispose();
  }, 60_000);

  it('keeps everyone where they are when the window moves', () => {
    const drive = driveAt(HILL.road, HILL.sample);
    drive.wayfarers.place('cattle', HILL.road, HILL.sample * ROAD_STEP + 60);
    drive.step(() => NOTHING);
    const world = (): number[] => drive.wayfarers.walkers.filter((w) => w.here).flatMap((w) => [w.at.x + drive.roaming.origin.x, w.at.z + drive.roaming.origin.z]);
    const before = world();
    const { x } = drive.roaming.origin;
    drive.roaming.follow(80, 10);
    expect(drive.roaming.origin.x).not.toBe(x);
    world().forEach((v, i) => expect(v).toBeCloseTo(before[i]!, 3));
    drive.dispose();
  }, 60_000);

  it('leaves rocks on the road to whoever put them there', () => {
    const drive = driveAt(HILL.road, HILL.sample);
    const rock = { road: HILL.road, s: 0, aside: 0, speed: 0, halfLength: 1, halfWidth: 1, x: 0, y: 0, z: 0, vx: 0, vz: 0, user: null, fixed: true };
    drive.flow.obstacles.push(rock);
    drive.wayfarers.place('flock', HILL.road, HILL.sample * ROAD_STEP + 40);
    drive.step(() => NOTHING);
    drive.step(() => NOTHING);
    expect(drive.flow.obstacles).toEqual([rock]);
    expect(drive.flow.walkers.length).toBeGreaterThan(0);
    drive.dispose();
  }, 60_000);

  it.each<GroupName>(['flock', 'cattle', 'mules'])('has traffic stop short of a group: %s', (name) => {
    const drive = driveAt(HILL.road, HILL.sample, 11, false);
    const { flow, wayfarers } = drive;
    const group = wayfarers.place(name, HILL.road, HILL.sample * ROAD_STEP + 90, 1, 0)!;
    let touched = 0;
    for (let t = 0; t < 60 * 40; t++) {
      drive.step(() => NOTHING);
      for (const v of flow.vehicles) {
        if (!v.here || v.road !== HILL.road || v.mode !== 0) continue;
        for (const w of group.members) {
          if (Math.abs(w.s - v.along) < v.kind.length / 2 - 0.2 && Math.abs(w.aside - v.dir * v.out) < v.kind.width / 2 - 0.15) touched++;
        }
      }
    }
    expect(touched).toBe(0);
    drive.dispose();
  }, 60_000);
});
