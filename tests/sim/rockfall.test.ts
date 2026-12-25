import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { JourneyDrive } from '@switchback/netcode';
import { initPhysics, Mode, WINDOW, type Rock } from '@switchback/sim';
import { Built, decodeWorld, Land, RoadKind, ROAD_STEP, TILE } from '@switchback/world';
import { beforeAll, describe, expect, it } from 'vitest';

let land: Land;
beforeAll(async () => {
  await initPhysics();
  land = new Land(decodeWorld(gunzipSync(readFileSync(new URL('../../apps/client/public/worlds/himachal.world', import.meta.url)))));
});

const STILL = { throttle: 0, brake: 0, steer: 0, handbrake: true, lowRange: false, recover: false };
const road = (id: string): number => land.data.roads.findIndex((r) => r.id === id);

/** A drive that stands on a road, with its traffic taken away unless it is wanted. */
function stand(id: string, sample: number, traffic = false): JourneyDrive {
  const line = land.roads[road(id)]!;
  const drive = new JourneyDrive(land, { x: line.x[sample]!, z: line.z[sample]!, yaw: 0 }, { hour: 11, seed: 7 });
  drive.travel(drive.net.pad(road(id), sample, 1));
  if (!traffic) quiet(drive);
  run(drive, 0.5);
  return drive;
}

function quiet(drive: JourneyDrive): void {
  drive.flow.bustle = 0;
  for (const v of drive.flow.vehicles) v.here = false;
}

function run(drive: JourneyDrive, seconds: number, each?: () => void): void {
  for (let t = 0; t < seconds * 60; t++) {
    drive.step(() => STILL);
    each?.();
  }
}

function fall(drive: JourneyDrive, id: string, sample: number): boolean {
  const line = land.roads[road(id)]!;
  return drive.rockfall.begin(drive.truck.body.translation(), { x: line.hx[sample]! * 5, z: line.hz[sample]! * 5 });
}

/** Metres across the road that no rock worth stopping for reaches into, where it is narrowest. */
function gap(drive: JourneyDrive): number {
  const { slide, rocks } = drive.rockfall;
  const paved = land.roads[slide!.road]!.paved[slide!.sample]!;
  const lying = rocks.filter((r: Rock) => r.here && r.size > 0.17 && r.out - r.size < paved && r.out + r.size > -paved);
  const edges = lying.filter((r) => r.out < 0.4).map((r) => r.out + r.size);
  const far = lying.filter((r) => r.out >= 0.4).map((r) => r.out - r.size);
  return Math.min(paved + 0.6, ...far) - Math.max(-paved, ...edges);
}

describe('rockfall', () => {
  it('comes to rest, and leaves a gap that a truck fits through', () => {
    let onRoad = 0;
    for (const [id, sample] of [['kinnaur', 6000], ['shimla', 9337]] as const) {
      const drive = stand(id, sample);
      expect(fall(drive, id, sample)).toBe(true);
      run(drive, 21, () => { if (drive.sim.tick % 60 === 0) quiet(drive); });
      const { rocks, slide } = drive.rockfall;
      const here = rocks.filter((r) => r.here);
      expect(here.length).toBeGreaterThan(5);
      expect(here.filter((r) => !r.asleep && Math.hypot(r.v.x, r.v.y, r.v.z) > 0.3)).toHaveLength(0);
      expect(gap(drive)).toBeGreaterThan(2.5);
      onRoad += here.filter((r) => Math.abs(r.out) < land.roads[slide!.road]!.paved[slide!.sample]!).length;
      drive.rockfall.clear();
      expect(drive.flow.obstacles).toHaveLength(0);
      expect(rocks.some((r) => r.here || r.body.isEnabled())).toBe(false);
      drive.dispose();
    }
    expect(onRoad).toBeGreaterThan(3);
  }, 120_000);

  it('lets traffic past within a minute', () => {
    const drive = stand('kinnaur', 6000, true);
    expect(fall(drive, 'kinnaur', 6000)).toBe(true);
    const s = drive.rockfall.slide!.sample * ROAD_STEP;
    // One comes from each side.
    const users = ([[1, -52], [-1, 60]] as const).map(([dir, d], k) => {
      const v = drive.flow.vehicles.filter((u) => u.name === 'jeep')[k]!;
      Object.assign(v, { road: road('kinnaur'), dir, along: s + d, out: 1.5, lane: 0, here: true, broken: false, passing: false, turn: null, halt: null, chosen: null, polite: 0, haste: 1 });
      v.stretch = (drive.flow as unknown as { crossings: { stretchAt(road: number, s: number): number } }).crossings.stretchAt(v.road, v.along);
      v.enter(Mode.Lane);
      return v;
    });
    const past = [Infinity, Infinity];
    let t = 0;
    run(drive, 62, () => {
      t++;
      for (const v of drive.flow.vehicles) if (!users.includes(v)) v.here = false;
      users.forEach((v, k) => { if (v.dir * (v.along - s) > 14 && past[k] === Infinity) past[k] = t / 60; });
    });
    expect(Math.max(...past)).toBeLessThan(60);
    expect(Math.min(...past)).toBeGreaterThan(4);
    drive.dispose();
  }, 120_000);

  it('stays where it is in the world when the window moves', () => {
    const drive = stand('kinnaur', 6000);
    expect(fall(drive, 'kinnaur', 6000)).toBe(true);
    run(drive, 18);
    const where = (): [number, number, number][] => drive.rockfall.rocks.filter((r) => r.here).map((r) => {
      const p = r.body.translation();
      const w = drive.roaming.toWorld(p);
      return [w.x, p.y, w.z];
    });
    const before = where();
    const { origin } = drive.roaming;
    const l = drive.truck.body.translation();
    const from = { x: origin.x, z: origin.z };
    drive.roaming.jump(origin.x + Math.sign(l.x || 1) * TILE, origin.z);
    expect(Math.abs(origin.x - from.x)).toBe(TILE);
    run(drive, 2);
    where().forEach((p, k) => expect(Math.hypot(p[0] - before[k]![0], p[1] - before[k]![1], p[2] - before[k]![2])).toBeLessThan(0.12));
    drive.dispose();
  }, 120_000);

  it('never starts in towns, in tunnels, on bridges or on the plains', () => {
    const drive = stand('trunk', 12200);
    // `steepness` is what decides.
    const rise = (r: number, i: number): number => (drive.rockfall as unknown as { steepness(road: number, line: unknown, i: number): number }).steepness(r, land.roads[r]!, i);
    let found = 0;
    land.roads.forEach((line, r) => {
      for (let i = 20; i < line.count - 20; i += 23) {
        // The window has to be there for the rest of the answer.
        const { origin } = drive.roaming;
        origin.x = Math.round(line.x[i]! / TILE) * TILE;
        origin.z = Math.round(line.z[i]! / TILE) * TILE;
        if (rise(r, i) <= 0) continue;
        found++;
        expect(line.built[i]).toBe(Built.Open);
        expect(line.built[i + 8]).toBe(Built.Open);
        expect(land.settled(line.x[i]!, line.z[i]!)).toBeLessThan(0);
        expect(line.kind[i]!).toBeGreaterThanOrEqual(RoadKind.Highway);
        expect(line.kind[i]!).toBeLessThanOrEqual(RoadKind.Rough);
      }
    });
    expect(found).toBeGreaterThan(100);
    expect(WINDOW).toBe(384);
  }, 120_000);
});
