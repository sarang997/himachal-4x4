import { describe, expect, it } from 'vitest';
import { followTrail, initPhysics, RouteDriver, SimWorld, X, type GroundHit } from '@switchback/sim';
import { CHUNK_SIZE, generateValley, hash2, heightAt, nearestSample, SURFACES, Surface, VALLEY } from '@switchback/world';
import { bogs, launch, main, pad, report, rig, shortcut, valley } from './helpers.ts';


describe('valley map', () => {
  it('generates the same valley every time', () => {
    const again = generateValley();
    expect(again.heights).toEqual(valley.heights);
    expect(again.props).toEqual(valley.props);
    expect(again.surfaces).toEqual(valley.data.surfaces);
  });

  it('collides exactly where the shared height function says, at tile seams, trail junctions and inside triangles', async () => {
    await initPhysics();
    const bare = new SimWorld({ ...valley, props: [], checkpoints: [] });
    const points: [number, number][] = [];
    const inside = valley.size - 8;
    for (let i = 0; i < 4000; i++) points.push([(hash2(i, 1, 9) - 0.5) * inside, (hash2(i, 2, 9) - 0.5) * inside]);
    for (let seam = -384; seam <= 384; seam += CHUNK_SIZE) {
      for (let i = 0; i < 400; i++) {
        const along = (hash2(i, seam, 11) - 0.5) * inside;
        const off = (hash2(i, seam, 12) - 0.5) * 0.4;
        points.push([seam + off, along], [along, seam + off]);
      }
    }
    for (const end of [0, shortcut.count - 1]) {
      for (let i = 0; i < 1500; i++) points.push([shortcut.x[end]! + (hash2(i, end, 13) - 0.5) * 30, shortcut.z[end]! + (hash2(i, end, 14) - 0.5) * 30]);
    }
    const body = bare.addTruck('t', valley.spawns[0]!).body;
    const under: GroundHit = { distance: 0, nx: 0, ny: 0, nz: 0, collider: null };
    let [chassis, wheels, missed] = [0, 0, 0];
    for (const [x, z] of points) {
      const h = heightAt(valley, x, z);
      bare.ground.cast(under, x, h + 0.6, z, 0, -1, 0, 2, false, body);
      wheels = Math.max(wheels, Math.abs(under.distance - 0.6));
      // Rapier's own rays can slip between triangles when they run exactly along a grid line, so those are nudged.
      const cast = (nudge: number): number => bare.castStatic({ x: x + nudge, y: h + 40, z: z + nudge }, { x: 0, y: -1, z: 0 }, 900);
      let fall = cast(0);
      if (fall > 800) {
        missed++;
        fall = cast(1e-4);
      }
      chassis = Math.max(chassis, Math.abs(fall - 40));
    }
    bare.dispose();
    report(`largest height difference under wheels, over ${points.length} points`, wheels * 1000, 'mm');
    report(`largest height difference for bodies (${missed} rays nudged)`, chassis * 1000, 'mm');
    expect(wheels).toBeLessThan(1e-4);
    expect(chassis).toBeLessThan(0.003);
    expect(missed).toBeLessThan(points.length / 1000);
  });

  it('keeps roads clear, gently graded and wide enough to pass on', () => {
    for (const trail of [main, shortcut]) {
      let nearest = Infinity;
      for (const p of valley.props) {
        if (p.kind !== 'tree' && p.kind !== 'rock') continue;
        const i = nearestSample(trail, p.position.x, p.position.z);
        nearest = Math.min(nearest, Math.hypot(trail.x[i]! - p.position.x, trail.z[i]! - p.position.z) - p.radius - (p.kind === 'rock' ? trail.half[i]! - 3.7 : 0));
      }
      let steepest = 0;
      for (let i = 10; i < trail.count; i++) {
        const [a, b] = [heightAt(valley, trail.x[i - 10]!, trail.z[i - 10]!), heightAt(valley, trail.x[i]!, trail.z[i]!)];
        steepest = Math.max(steepest, Math.abs(b - a) / 10);
      }
      report(`${trail.name}: ${trail.length} m, nearest obstacle to the middle`, nearest, 'm');
      report(`${trail.name}: steepest 10 m`, steepest * 100, '%');
      expect(nearest).toBeGreaterThan(5);
      expect(steepest).toBeLessThan(0.24);
    }
    // Two trucks are 1.9 m wide each. Every 230 m there is a bay with room to spare.
    expect(Math.min(...main.half) * 2).toBeGreaterThan(7);
    let bays = 0;
    for (let i = 1; i < main.count; i++) if (main.half[i]! > 5.2 && main.half[i - 1]! <= 5.2) bays++;
    expect(bays).toBeGreaterThanOrEqual(8);
  });

  it('gives level, clear starting pads', () => {
    for (const s of valley.spawns) {
      const h = heightAt(valley, s.x, s.z);
      for (const [dx, dz] of [[2, 3], [-2, -3], [0, 8]] as const) expect(Math.abs(heightAt(valley, s.x + dx, s.z + dz) - h)).toBeLessThan(0.05);
      for (const p of valley.props) expect(Math.hypot(p.position.x - s.x, p.position.z - s.z)).toBeGreaterThan(5);
    }
  });

  it('shows the tower from camp over the hills and the trees', () => {
    const { camp, tower } = VALLEY;
    const [y0, y1] = [heightAt(valley, camp.x, camp.z) + 2.5, heightAt(valley, tower.x, tower.z) + 26];
    const length = Math.hypot(tower.x - camp.x, tower.z - camp.z);
    const [dx, dz] = [(tower.x - camp.x) / length, (tower.z - camp.z) / length];
    let clear = Infinity;
    for (let d = 5; d < length - 6; d++) clear = Math.min(clear, y0 + ((y1 - y0) * d) / length - heightAt(valley, camp.x + dx * d, camp.z + dz * d));
    for (const p of valley.props) {
      if (p.kind !== 'tree') continue;
      const d = (p.position.x - camp.x) * dx + (p.position.z - camp.z) * dz;
      const aside = Math.abs((p.position.x - camp.x) * dz - (p.position.z - camp.z) * dx);
      if (d < 5 || d > length - 6 || aside > p.height * 0.2) continue;
      clear = Math.min(clear, y0 + ((y1 - y0) * d) / length - p.position.y - p.height);
    }
    report('clearance of the view from camp to the cabin', clear, 'm');
    expect(clear).toBeGreaterThan(0.5);
  });

  it('joins both routes again before the next checkpoint', () => {
    const at = (name: string): number => {
      const c = valley.checkpoints.find((k) => k.name === name)!;
      return nearestSample(main, c.x, c.z);
    };
    const [leaves, joins] = [nearestSample(main, shortcut.x[0]!, shortcut.z[0]!), nearestSample(main, shortcut.x[shortcut.count - 1]!, shortcut.z[shortcut.count - 1]!)];
    expect(at('Creek')).toBeLessThan(leaves);
    expect(joins).toBeLessThan(at('Elbow'));
    report('gravel between the fork and the junction', joins - leaves, 'm');
    report('shortcut', shortcut.length, 'm');
  });
});

describe('driving the valley', () => {
  it('climbs the switchbacks through every gate, and comes down again', async () => {
    const { world, truck } = await rig(valley.spawns[1], 1, valley);
    const drive = (route: ReturnType<typeof followTrail>): number => {
      const driver = new RouteDriver(route);
      let ticks = 0;
      let still = 0;
      while (!driver.finished) {
        world.step(new Map([['t', driver.drive(truck)]]));
        still = Math.abs(truck.forwardSpeed) < 0.2 ? still + 1 : 0;
        expect(++ticks).toBeLessThan(60 * 420);
        expect(still).toBeLessThan(300);
        expect(truck.uprightness).toBeGreaterThan(0.75);
      }
      return ticks / 60;
    };
    report('camp to lookout at up to 40 km/h', drive(followTrail(main, 11, { from: 20 })), 's');
    expect(truck.progress.laps * valley.checkpoints.length + truck.progress.checkpoint).toBe(valley.checkpoints.length);
    expect(truck.recoveries).toBe(0);
    truck.placeAt(pad(main, main.count - 30, true));
    report('lookout to camp', drive(followTrail(main, 9, { from: main.count - 40, to: 40 })), 's');
    world.dispose();
  });

  it('crosses every boundary between tiles in both directions without a jolt', async () => {
    // Only the ground matters here, so the trees are left out.
    const { world, truck } = await rig(valley.spawns[1], 0.2, { ...valley, props: [], checkpoints: [] });
    let crossings = 0;
    let skipped = 0;
    let hardest = 0;
    let deepest = 0;
    for (let line = 1; line < 8; line++) {
      for (let tile = 0; tile < 8; tile++) {
        for (const alongX of [true, false]) {
          // The gentlest dry, open crossing on this edge.
          const seam = line * CHUNK_SIZE - 512;
          let best = Infinity;
          let spot = 0;
          for (let k = 10; k < CHUNK_SIZE - 10; k += 3) {
            const v = tile * CHUNK_SIZE - 512 + k;
            const at = (d: number): [number, number] => (alongX ? [seam + d, v] : [v, seam + d]);
            let rough = 0;
            for (let d = -11; d <= 11; d++) {
              const [x, z] = at(d);
              rough += Math.abs(heightAt(valley, x, z) - heightAt(valley, ...at(d - 1)));
              for (const s of [-1, 1]) rough += Math.abs(heightAt(valley, x + (alongX ? 0 : s), z + (alongX ? s : 0)) - heightAt(valley, x, z)) * 0.5;
              if (valley.waterLevelAt(x, z) > heightAt(valley, x, z)) rough += 100;
            }
            const [mx, mz] = at(0);
            if (Math.abs(mx) > 500 || Math.abs(mz) > 500) continue;
            if (rough < best) {
              best = rough;
              spot = v;
            }
          }
          if (best > 60) {
            skipped++;
            continue;
          }
          for (const way of [1, -1]) {
            const yaw = (alongX ? Math.PI / 2 : 0) + (way < 0 ? Math.PI : 0);
            truck.placeAt(alongX ? { x: seam - way * 7, z: spot, yaw } : { x: spot, z: seam - way * 7, yaw });
            for (let i = 0; i < 40; i++) world.step(new Map());
            launch(truck, 5);
            let last = truck.body.linvel().y;
            for (let i = 0; i < 150; i++) {
              world.step(new Map([['t', { throttle: 0.4, brake: 0, steer: 0, handbrake: false, lowRange: false }]]));
              const v = truck.body.linvel().y;
              const p = truck.body.translation();
              if (Math.abs((alongX ? p.x : p.z) - seam) < 2.4) hardest = Math.max(hardest, Math.abs(v - last) * 60);
              last = v;
              deepest = Math.max(deepest, heightAt(valley, p.x, p.z) - p.y);
            }
            crossings++;
          }
        }
      }
    }
    world.dispose();
    report('tile edges crossed', crossings / 2, `of 112 (${skipped} are cliffs or water all along)`);
    report('hardest vertical jolt while on a seam', hardest, 'm/s²');
    expect(crossings / 2).toBeGreaterThan(90);
    expect(deepest).toBeLessThan(0.1);
    // Ordinary bumps on open ground reach this too.
    expect(hardest).toBeLessThan(35);
  });

  it('has three bogs, each with firm ground before and after', () => {
    expect(bogs).toHaveLength(3);
    for (const { from, to } of bogs) {
      for (const i of [from - 8, from - 11, to + 8, to + 11]) expect(SURFACES[valley.surfaceAt(shortcut.x[i]!, shortcut.z[i]!)].name).toBe('gravel');
    }
  });

  it('bogs a careful truck and lets a committed one through', async () => {
    const enter = async (speed: number, throttle: number): Promise<{ out: boolean; sink: number; recovered: boolean }> => {
      const { from, to } = bogs[1]!;
      const { world, truck } = await rig(pad(shortcut, from - 7), 1, valley);
      launch(truck, speed);
      const driver = new RouteDriver(followTrail(shortcut, 30, { from: from - 6, to: to + 9, lowRange: true }));
      for (let i = 0; i < 60 * 14 && !driver.finished; i++) {
        const input = driver.drive(truck);
        world.step(new Map([['t', { ...input, throttle: Math.min(throttle, input.throttle) }]]));
      }
      const sink = Math.max(...truck.wheels.map((w) => w.sink));
      const out = driver.finished;
      if (!out) truck.recover();
      const p = truck.body.translation();
      const recovered = valley.surfaceAt(p.x, p.z) !== Surface.Bog;
      world.dispose();
      return { out, sink, recovered };
    };
    const [careful, committed] = await Promise.all([enter(2.5, 0.5), enter(8, 1)]);
    report('depth dug by spinning wheels', careful.sink * 100, 'cm');
    expect(careful.out).toBe(false);
    expect(careful.sink).toBeGreaterThan(0.15);
    expect(careful.recovered).toBe(true);
    expect(committed.out).toBe(true);
  });

  it('stops trucks at boulders and at the edge of the map', async () => {
    const rock = valley.props.find((p) => p.kind === 'rock' && p.radius > 1.1 && Math.abs(p.position.x) < 400 && Math.abs(p.position.z) < 400)!;
    const { world, truck } = await rig(valley.spawns[1], 0.2, valley);
    expect(world.castStatic({ x: rock.position.x, y: rock.position.y + 30, z: rock.position.z }, { x: 0, y: -1, z: 0 }, 60)).toBeLessThan(29.6);
    truck.placeAt({ x: 0, z: 500, yaw: 0 });
    for (let i = 0; i < 600; i++) world.step(new Map([['t', { throttle: 1, brake: 0, steer: 0, handbrake: false, lowRange: false }]]));
    expect(truck.body.translation().z).toBeLessThan(510);
    expect(truck.captureState()[X.recoveries]).toBe(0);
    world.dispose();
  });
});
