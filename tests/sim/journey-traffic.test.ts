import { beforeAll, describe, expect, it } from 'vitest';
import { JourneyDrive } from '@switchback/netcode';
import { initPhysics, Mode, RoadRobot, type RoadUser } from '@switchback/sim';
import { ROAD_STEP, RoadNet, type SpawnPad } from '@switchback/world';
import { report } from './helpers.ts';
import { land, PARKED, placeNamed, run } from './journey.ts';

const net = new RoadNet(land);

beforeAll(initPhysics);

/** Metres left of the middle of its road, for someone facing the way it drives. */
function left(v: RoadUser): number {
  const r = land.roads[v.road]!;
  const i = Math.min(r.count - 1, Math.max(0, Math.round(v.along / ROAD_STEP)));
  return ((v.self.x - r.x[i]!) * r.hz[i]! - (v.self.z - r.z[i]!) * r.hx[i]!) * v.dir;
}

/** Whether two vehicles in their lanes stand in each other. A little is allowed for bends, where boxes are not quite straight. */
function touching(a: RoadUser, b: RoadUser): boolean {
  const [dx, dz] = [b.self.x - a.self.x, b.self.z - a.self.z];
  if (Math.abs(dx) > 14 || Math.abs(dz) > 14 || Math.abs(a.self.y - b.self.y) > 3) return false;
  const facing = (v: RoadUser): { x: number; z: number } => {
    const q = v.rotation;
    return { x: 2 * (q.x * q.z + q.w * q.y), z: 1 - 2 * (q.x * q.x + q.y * q.y) };
  };
  const [f, g] = [facing(a), facing(b)];
  for (const n of [f, g, { x: f.z, z: -f.x }, { x: g.z, z: -g.x }]) {
    const reach = (h: { x: number; z: number }, v: RoadUser): number => Math.abs(h.x * n.x + h.z * n.z) * (v.kind.length / 2 - 0.15) + Math.abs(h.z * n.x - h.x * n.z) * (v.kind.width / 2 - 0.08);
    if (Math.abs(dx * n.x + dz * n.z) > reach(f, a) + reach(g, b)) return false;
  }
  return true;
}

describe('traffic on the journey', () => {
  it.each([['the plains', 'Karnal', 'Ambala'], ['the first hills', 'Shimla', 'Narkanda'], ['the Kullu valley', 'Bhuntar', 'Manali']])('flows through %s without overlaps or jams, on the left', { timeout: 180_000 }, (_, start, goal) => {
    const legs = net.route(placeNamed(start), placeNamed(goal))!;
    const drive = new JourneyDrive(land, net.pad(legs[0]!.road, legs[0]!.from, Math.sign(legs[0]!.to - legs[0]!.from) as 1 | -1), { hour: 11 });
    const robot = new RoadRobot(drive.net, drive.roaming, legs);
    const { flow } = drive;
    robot.traffic = flow;
    const still = new Map<RoadUser, number>();
    const jammed = new Set<string>();
    const overlapping = new Set<string>();
    let [wrong, right, here, looks] = [0, 0, 0, 0];
    for (let t = 0; t < 60 * 120 && !robot.finished; t++) {
      drive.step((truck) => ({ ...robot.drive(truck), recover: false }));
      if (t % 6 !== 0) continue;
      const on = flow.vehicles.filter((v) => v.here && v.mode === Mode.Lane);
      looks++;
      here += on.length;
      for (const v of on) {
        const waits = v.speed < 0.3 && !v.broken && !v.halt;
        const since = waits ? (still.get(v) ?? 0) + 0.1 : 0;
        still.set(v, since);
        if (since > 40) jammed.add(`${v.name} on ${land.data.roads[v.road]!.id}#${Math.round(v.along / ROAD_STEP)}`);
        if (v.turn || v.passing || v.speed < 1) continue;
        if (left(v) > 0) right++;
        else wrong++;
      }
      for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) {
        if (touching(on[i]!, on[j]!)) overlapping.add(`${on[i]!.name} and ${on[j]!.name} on ${land.data.roads[on[i]!.road]!.id}#${Math.round(on[i]!.along / ROAD_STEP)} after ${Math.round(t / 60)} s`);
      }
    }
    report(`${start}: vehicles around the truck`, here / looks, '');
    report(`${start}: driven`, robot.travelled / 1000, 'km');
    report(`${start}: on the wrong side while not passing anyone`, (wrong / (wrong + right)) * 100, '%');
    expect([...overlapping]).toEqual([]);
    expect([...jammed]).toEqual([]);
    expect(here / looks).toBeGreaterThan(12);
    // Someone who has just gone past swings back over the middle.
    expect(wrong / (wrong + right)).toBeLessThan(0.04);
    expect(robot.travelled).toBeGreaterThan(400);
    drive.dispose();
  });

  it('stops behind a truck that is parked in the lane, and then goes round it', { timeout: 120_000 }, () => {
    const { road, sample } = placeNamed('Kullu');
    // A straight piece of highway with a good view, a little way out of town.
    const line = land.roads[road]!;
    const bent = (i: number): number => { let sum = 0; for (let k = -30; k <= 30; k++) sum += Math.abs(line.bend[i + k]!) * ROAD_STEP; return sum; };
    let at = sample - 200;
    for (let i = sample - 700; i < sample - 60; i++) if (bent(i) < bent(at)) at = i;
    const drive = new JourneyDrive(land, net.pad(road, at, 1), { hour: 11 });
    const { flow } = drive;
    const own = at * ROAD_STEP;
    const waiting = new Set<number>();
    const past = new Set<number>();
    const behind = new Set<number>();
    let knocked = 0;
    let closest = Infinity;
    run(drive, 100, PARKED, () => {
      for (const v of flow.vehicles) {
        if (!v.here || v.road !== road || v.dir !== 1) { behind.delete(v.index); continue; }
        const gap = own - v.along - v.kind.length / 2 - 2.05;
        if (v.mode === Mode.Loose) knocked++;
        else if (gap > 0 && gap < 60) behind.add(v.index);
        if (gap > 0 && gap < 14 && v.speed < 0.5) { waiting.add(v.index); closest = Math.min(closest, gap); }
        if (v.along > own + 12 && behind.delete(v.index)) past.add(v.index);
      }
    });
    report('vehicles that waited behind the parked truck', waiting.size, '');
    report('vehicles that went round it', past.size, '');
    if (waiting.size > 0) report('nearest that one of them stopped', closest, 'm');
    expect(knocked).toBe(0);
    expect(past.size).toBeGreaterThan(1);
    expect(waiting.size).toBeGreaterThan(0);
    expect(closest).toBeGreaterThan(0.8);
    // The parked truck was not pushed along either.
    const p = drive.roaming.toWorld(drive.truck.body.translation());
    expect(Math.hypot(p.x - line.x[at]!, p.z - line.z[at]!)).toBeLessThan(6);
    drive.dispose();
  });

  it('makes room for a horn', { timeout: 120_000 }, () => {
    const legs = net.route(placeNamed('Karnal'), placeNamed('Ambala'))!;
    const drive = new JourneyDrive(land, net.pad(legs[0]!.road, legs[0]!.from, 1), { hour: 11 });
    const robot = new RoadRobot(drive.net, drive.roaming, legs);
    robot.traffic = drive.flow;
    let [quiet, sounded] = [0, 0];
    for (const horn of [false, true]) {
      for (let t = 0; t < 60 * 40; t++) {
        const polite = drive.flow.vehicles.filter((v) => v.polite > 0).length;
        drive.step((truck) => ({ ...robot.drive(truck), recover: false, horn }));
        const more = drive.flow.vehicles.filter((v) => v.polite > 0).length - polite;
        if (more > 0 && horn) sounded += more;
        else if (more > 0) quiet += more;
      }
    }
    report('vehicles that made room in 40 s of sounding the horn', sounded, '');
    expect(sounded).toBeGreaterThan(0);
    expect(sounded).toBeGreaterThan(quiet);
    drive.dispose();
  });

  it('turns off at junctions', { timeout: 120_000 }, () => {
    const { road, sample } = placeNamed('Bhuntar');
    const drive = new JourneyDrive(land, verge(road, sample + 12), { hour: 11 });
    const roadOf = new Map<number, number>();
    let turned = 0;
    let furthest = 0;
    const last = new Map<number, { x: number; z: number }>();
    run(drive, 150, PARKED, () => {
      for (const v of drive.flow.vehicles) {
        if (!v.here || v.mode !== Mode.Lane) { roadOf.delete(v.index); last.delete(v.index); continue; }
        const before = roadOf.get(v.index);
        if (before !== undefined && before !== v.road) turned++;
        roadOf.set(v.index, v.road);
        // Nobody jumps on the way round a corner. Someone who is much further away was taken off the road and put on it again.
        const p = last.get(v.index);
        const moved = p ? Math.hypot(v.self.x - p.x, v.self.z - p.z) : 0;
        if (moved < 60) furthest = Math.max(furthest, moved - v.speed / 60);
        last.set(v.index, { x: v.self.x, z: v.self.z });
      }
    });
    report('vehicles that turned off in 150 s', turned, '');
    report('largest jump in one tick', furthest, 'm');
    expect(turned).toBeGreaterThan(1);
    expect(furthest).toBeLessThan(0.6);
    drive.dispose();
  });

  it('thins out at night, most of all on the high passes', () => {
    const count = (name: string, hour: number): number => {
      const { road, sample } = placeNamed(name);
      const drive = new JourneyDrive(land, verge(road, sample), { hour });
      let sum = 0;
      run(drive, 20, PARKED, () => (sum += drive.flow.active));
      drive.dispose();
      return sum / 1200;
    };
    const [day, night] = [count('Karnal', 13), count('Karnal', 2)];
    const [passDay, passNight] = [count('Marhi', 13), count('Marhi', 2)];
    report('Karnal at 13:00', day, 'vehicles');
    report('Karnal at 2:00', night, 'vehicles');
    report('Marhi at 13:00', passDay, 'vehicles');
    report('Marhi at 2:00', passNight, 'vehicles');
    expect(night).toBeLessThan(day * 0.55);
    expect(passDay).toBeGreaterThan(1);
    expect(passNight).toBeLessThan(passDay * 0.4);
  });
});

/** A place to stand and watch from, clear of the lanes. */
function verge(road: number, sample: number): SpawnPad {
  const r = land.roads[road]!;
  const out = r.level[sample]! + 2.5;
  return { x: r.x[sample]! + r.hz[sample]! * out, z: r.z[sample]! - r.hx[sample]! * out, yaw: Math.atan2(r.hx[sample]!, r.hz[sample]!) };
}
