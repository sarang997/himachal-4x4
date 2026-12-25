import { beforeAll, describe, expect, it } from 'vitest';
import { JourneyDrive } from '@switchback/netcode';
import { initPhysics, Mode, WINDOW } from '@switchback/sim';
import { makeGroundTile, RoadNet, TILE, type GroundTile } from '@switchback/world';
import { report } from './helpers.ts';
import { land, PARKED, placeNamed, run } from './journey.ts';

const net = new RoadNet(land);
const from = (name: string, on = 0, way: 1 | -1 = 1): ReturnType<RoadNet['pad']> => {
  const { road, sample } = placeNamed(name);
  return net.pad(road, sample + on, way);
};
const GO = { ...PARKED, handbrake: false, throttle: 0.55 };

beforeAll(initPhysics);

/** Moves the window by one tile, toward the side that the truck is on. */
function nudge(drive: JourneyDrive): void {
  const { roaming } = drive;
  const p = drive.truck.body.translation();
  const by = { x: p.x > 0 ? TILE : -TILE, z: p.z > 0 ? TILE : -TILE };
  roaming.jump(roaming.origin.x + by.x, roaming.origin.z + by.z);
}

const where = (drive: JourneyDrive): { x: number; y: number; z: number } => {
  const p = drive.truck.body.translation();
  return { ...drive.roaming.toWorld(p), y: p.y };
};

describe('the window that physics sees', () => {
  it('can be moved under a truck at speed without the driver feeling anything', () => {
    for (const [name, on] of [['Kullu', -60], ['Marhi', 40]] as const) {
      const [still, moved] = [0, 1].map(() => new JourneyDrive(land, from(name, on), { hour: 11 })) as [JourneyDrive, JourneyDrive];
      run(still, 4, GO);
      run(moved, 4, GO);
      expect(where(moved)).toEqual(where(still));
      const { moves } = moved.roaming;
      nudge(moved);
      expect(moved.roaming.moves).toBe(moves + 1);
      let [apart, faster, higher, sprung, touching] = [0, 0, 0, 0, 0];
      for (let i = 0; i < 90; i++) {
        run(still, 1 / 60, GO);
        run(moved, 1 / 60, GO);
        const [a, b] = [where(still), where(moved)];
        apart = Math.max(apart, Math.hypot(a.x - b.x, a.z - b.z));
        higher = Math.max(higher, Math.abs(a.y - b.y));
        faster = Math.max(faster, Math.abs(still.truck.forwardSpeed - moved.truck.forwardSpeed));
        still.truck.wheels.forEach((w, k) => {
          const v = moved.truck.wheels[k]!;
          sprung = Math.max(sprung, Math.abs(w.suspensionLength - v.suspensionLength));
          if (w.contact !== v.contact || w.surface !== v.surface) touching++;
        });
      }
      report(`${name}: furthest apart 1.5 s after a move`, apart * 1000, 'mm');
      report(`${name}: largest difference in height`, higher * 1000, 'mm');
      report(`${name}: largest difference in speed`, faster * 1000, 'mm/s');
      report(`${name}: largest difference in a spring`, sprung * 1000, 'mm');
      // It climbs the hairpins at Marhi at 4.5 m/s with this much throttle.
      expect(still.truck.forwardSpeed).toBeGreaterThan(3);
      expect(apart).toBeLessThan(0.005);
      expect(higher).toBeLessThan(0.005);
      expect(faster).toBeLessThan(0.01);
      expect(sprung).toBeLessThan(0.005);
      expect(touching).toBeLessThan(8);
      still.dispose();
      moved.dispose();
    }
  });

  it('takes the truck, its history and everybody else along, and says how far', () => {
    const drive = new JourneyDrive(land, from('Kullu', -60), { hour: 11 });
    run(drive, 3, GO);
    drive.takeShift();
    drive.advance(0, () => ({ ...GO, recover: false }));
    const { roaming, flow } = drive;
    const pose = drive.actors.get(0)!.pose;
    const at = (p: { x: number; z: number }): { x: number; z: number } => roaming.toWorld(p);
    const before = { truck: where(drive), drawn: at(pose.position), wheel: at(drive.truck.wheels[0]!.point), safe: at(drive.truck.safePose), others: flow.vehicles.map((v) => (v.here ? at(v.position) : null)), views: drive.traffic.map((v) => at(v.position)) };
    const origin = { ...roaming.origin };
    nudge(drive);
    drive.advance(0, () => ({ ...GO, recover: false }));
    const same = (a: { x: number; z: number }, b: { x: number; z: number }, what: string): void => expect(Math.hypot(a.x - b.x, a.z - b.z), what).toBeLessThan(0.002);
    same(where(drive), before.truck, 'truck');
    same(at(drive.actors.get(0)!.pose.position), before.drawn, 'truck as it is drawn');
    same(at(drive.truck.wheels[0]!.point), before.wheel, 'foot of a wheel');
    same(at(drive.truck.safePose), before.safe, 'place to recover to');
    let others = 0;
    flow.vehicles.forEach((v, i) => {
      if (!v.here) return;
      others++;
      same(at(v.position), before.others[i]!, v.name);
      same(at(drive.traffic[i]!.position), before.views[i]!, `${v.name} as it is drawn`);
      if (v.mode === Mode.Lane && v.body.isEnabled()) same(at(v.body.translation()), at(v.position), `body of a ${v.name}`);
    });
    expect(others).toBeGreaterThan(5);
    // The client moves its camera, prints, dust and sounds by this much.
    expect(drive.takeShift()).toEqual({ x: origin.x - roaming.origin.x, z: origin.z - roaming.origin.z });
    expect(drive.takeShift()).toBeNull();
    drive.dispose();
  });

  it('leaves no solid thing behind after a long way, and none is missing', () => {
    const drive = new JourneyDrive(land, from('Kullu', -60), { hour: 11 });
    const { roaming, sim } = drive;
    const count = (): number => { let n = 0; sim.physics.forEachCollider(() => n++); return n; };
    const [start, home] = [count(), { ...roaming.origin }];
    for (let k = 1; k <= 6; k++) roaming.jump(home.x + k * TILE * 2, home.z - k * TILE);
    // The whole window is there, and nothing further out than the ring of tiles around it that is built in advance.
    const reach = WINDOW / 2 + TILE;
    const out = (t: GroundTile): number => Math.max(Math.abs((t.tx + 0.5) * TILE - roaming.origin.x), Math.abs((t.tz + 0.5) * TILE - roaming.origin.z));
    expect(roaming.tiles.filter((t) => out(t) < WINDOW / 2)).toHaveLength((WINDOW / TILE) ** 2);
    expect(roaming.tiles.filter((t) => out(t) > reach)).toHaveLength(0);
    roaming.jump(home.x, home.z);
    expect(count()).toBe(start);
    drive.dispose();
  });
});

describe('a tile of ground', () => {
  const corners = ['Karnal', 'Shimla', 'Aut', 'Rohtang La'].map((name) => {
    const { x, z } = placeNamed(name);
    return [Math.floor(x / TILE), Math.floor(z / TILE)] as const;
  });
  const alike = (a: GroundTile, b: GroundTile): void => {
    expect(b.heights).toEqual(a.heights);
    expect(b.surfaces).toEqual(a.surfaces);
    expect(b.water).toEqual(a.water);
    expect(b.things).toEqual(a.things);
  };

  it('is always the same, whatever was made before it', () => {
    const first = corners.map(([tx, tz]) => makeGroundTile(land, tx, tz, []));
    [...corners.keys()].reverse().forEach((i) => alike(first[i]!, makeGroundTile(land, ...corners[i]!, [])));
  });

  it('meets its neighbours without a step', () => {
    for (const [tx, tz] of corners) {
      const [a, right, below] = [makeGroundTile(land, tx, tz, []), makeGroundTile(land, tx + 1, tz, []), makeGroundTile(land, tx, tz + 1, [])];
      for (let k = 0; k <= TILE; k++) {
        expect(right.heights[k * (TILE + 1)]).toBe(a.heights[k * (TILE + 1) + TILE]);
        expect(below.heights[k]).toBe(a.heights[TILE * (TILE + 1) + k]);
      }
    }
  });
});
