import { afterEach, describe, expect, it } from 'vitest';
import { DriveHost, encodeInputs, TOW_REQUEST_TICKS, type InputFrame, type TowCode } from '@switchback/netcode';
import type { ActionBody } from '@switchback/protocol';
import { Bumper, initPhysics, NEUTRAL_INPUT, SimWorld, TUNING, Winch, type ControlInput, type Truck } from '@switchback/sim';
import { headingAt, Surface, type SpawnPad } from '@switchback/world';
import { bogs, launch, map, pad, report, shortcut, valley } from './helpers.ts';

const W = TUNING.winch;
const PARK = { handbrake: true };
const crawl = (truck: Truck, limit = 2.5): Partial<ControlInput> => ({ throttle: truck.forwardSpeed < limit ? 0.6 : 0, lowRange: true });

/** Two trucks nose to tail on the flat, `gap` metres between bumpers. The second is behind. */
async function pair(gap: number, at: SpawnPad = map.spawns[1]!) {
  await initPhysics();
  const world = new SimWorld(map);
  const front = world.addTruck('front', at);
  const back = world.addTruck('back', { ...at, z: at.z - gap - 2 * W.anchorReach });
  const step = (a: Partial<ControlInput>, b: Partial<ControlInput>): void => world.step(new Map([['front', { ...NEUTRAL_INPUT, ...a }], ['back', { ...NEUTRAL_INPUT, ...b }]]));
  for (let i = 0; i < 60; i++) step(PARK, PARK);
  const attach = (): Winch => {
    const hitch = world.hitch(front, back);
    if (typeof hitch === 'string') throw new Error(hitch);
    return world.winch = new Winch(front, back, hitch.ends, hitch.distance);
  };
  return { world, front, back, step, attach };
}

describe('winch cable', () => {
  it('pulls equally in opposite directions, only when taut, and never beyond its rating', async () => {
    const { world, front, back, attach } = await pair(8);
    const winch = attach();
    expect(winch.ends).toEqual([Bumper.Rear, Bumper.Front]);
    const forces = (length: number): { a: number[]; b: number[] } => {
      for (const t of [front, back]) {
        t.body.resetForces(true);
        t.body.resetTorques(true);
      }
      winch.length = length;
      winch.apply();
      return { a: Object.values(front.body.userForce()), b: Object.values(back.body.userForce()) };
    };
    const slack = forces(winch.distance + 1);
    expect(winch.tension).toBe(0);
    for (const v of [...slack.a, ...slack.b]) expect(Math.abs(v)).toBe(0);
    for (const stretch of [0.05, 0.2, 3]) {
      const { a, b } = forces(winch.distance - stretch);
      expect(winch.tension).toBeGreaterThan(0);
      expect(winch.tension).toBeLessThanOrEqual(W.maxForce);
      expect(Math.hypot(...a) / winch.tension).toBeCloseTo(1, 4);
      a.forEach((v, i) => expect(Math.abs(v + b[i]!)).toBeLessThan(0.01));
      // The front truck is pulled back and the back truck forward.
      expect(b[2]).toBeGreaterThan(0);
    }
    // The overloaded drum paid out instead of pulling harder.
    expect(winch.distance - winch.length).toBeLessThanOrEqual(W.maxForce / W.stiffness + 1e-3);
    world.dispose();
  });

  it('reels in no faster than its motor and stops short of the bumper', async () => {
    const { world, front, back, step, attach } = await pair(10);
    const winch = attach();
    let fastest = 0;
    let furthest = 0;
    for (let i = 0; i < 60 * 25; i++) {
      const [length, z] = [winch.length, back.body.translation().z];
      step(PARK, {});
      fastest = Math.max(fastest, (length - winch.length) * 60);
      furthest = Math.max(furthest, Math.abs(back.body.translation().z - z));
    }
    report('top reel speed', fastest, 'm/s');
    expect(fastest).toBeLessThanOrEqual(W.reelSpeed + 1e-4);
    // Moved by force alone. A teleport would show up as one long step.
    expect(furthest).toBeLessThan(0.03);
    expect(winch.distance).toBeGreaterThan(W.shortest - 1.5);
    expect(winch.distance).toBeLessThan(W.shortest + 0.4);
    expect(Math.abs(front.forwardSpeed)).toBeLessThan(0.05);
    world.dispose();
  });

  it('tows a coasting truck smoothly', async () => {
    const { world, front, back, step, attach } = await pair(5, { x: 0, z: -40, yaw: 0 });
    const winch = attach();
    const tensions: number[] = [];
    for (let i = 0; i < 60 * 7; i++) {
      step({ throttle: front.forwardSpeed < 5 ? 0.6 : 0.15 }, {});
      if (i > 60 * 4) tensions.push(winch.tension);
    }
    report('tension while towing on the flat', tensions.reduce((a, b) => a + b, 0) / tensions.length, 'N');
    expect(back.forwardSpeed).toBeGreaterThan(3);
    expect(Math.abs(back.forwardSpeed - front.forwardSpeed)).toBeLessThan(0.6);
    expect(Math.max(...tensions)).toBeLessThan(W.maxForce / 2);
    world.dispose();
  });

  it('lets go when either truck is put somewhere else', async () => {
    const { world, back, step, attach } = await pair(6);
    attach();
    step({}, {});
    back.placeAt({ x: 30, z: -30, yaw: 0 });
    const before = back.body.translation();
    step(PARK, PARK);
    expect(world.winch).toBeNull();
    expect(Math.hypot(back.body.translation().x - before.x, back.body.translation().z - before.z)).toBeLessThan(0.02);
    world.dispose();
  });

  it('needs a clear line, though it may lie over a low crest', async () => {
    await initPhysics();
    const world = new SimWorld(valley);
    const a = world.addTruck('a', valley.spawns[0]);
    const b = world.addTruck('b', valley.spawns[1]);
    const c = world.addTruck('c', valley.spawns[2]);
    for (const t of [a, b, c]) t.placeAt({ x: 60, z: -420, yaw: 0 });
    a.placeAt(pad(shortcut, 20));
    b.placeAt(pad(shortcut, 30));
    world.step(new Map());
    expect(world.hitch(a, b)).toMatchObject({ ends: [Bumper.Front, Bumper.Rear] });
    b.placeAt(pad(shortcut, 40));
    world.step(new Map());
    expect(world.hitch(a, b)).toBe('far');
    // A tree halfway along the line stops it.
    const tree = valley.props.find((p) => p.kind === 'tree' && Math.hypot(p.position.x, p.position.z) < 300
      && [-7, 7].every((dz) => Math.abs(valley.heights[Math.round(p.position.z + dz + 512) * 1025 + Math.round(p.position.x + 512)]! - p.position.y) < 0.5))!;
    a.placeAt({ x: tree.position.x, z: tree.position.z - 6, yaw: 0 });
    b.placeAt({ x: tree.position.x, z: tree.position.z + 6, yaw: 0 });
    world.step(new Map());
    expect(world.hitch(a, b)).toBe('blocked');
    world.dispose();
  });
});

/** A drive with its messages, run without a network. */
class Table {
  readonly host: DriveHost;
  readonly said: TowCode[] = [];
  readonly slots: number[];
  private id = 0;

  constructor(pads: readonly SpawnPad[], on = valley) {
    this.host = new DriveHost(on);
    this.slots = pads.map((p) => {
      const slot = this.host.join()!;
      this.truck(slot).reset(p);
      return slot;
    });
    this.run(0.8);
  }

  truck(slot: number): Truck {
    return this.host.world.trucks.get(String(slot))!;
  }

  act(slot: number, body: ActionBody): void {
    this.host.act(slot, { ...body, id: ++this.id });
    this.listen();
  }

  run(seconds: number, inputs: (slot: number) => Partial<InputFrame> = () => PARK, done: () => boolean = () => false): boolean {
    for (let i = 0; i < seconds * 60; i++) {
      if (done()) return true;
      for (const slot of this.host.slots) this.host.receive(slot, encodeInputs(this.host.tick + 1, [{ ...NEUTRAL_INPUT, recover: false, ...inputs(slot) }]));
      this.host.step();
      this.listen();
    }
    return done();
  }

  /** Asks and agrees, so that `puller` winches `towed`. */
  hitch(towed: number, puller: number): void {
    this.act(towed, { kind: 'tow', puller });
    this.act(puller, { kind: 'accept', towed });
  }

  private listen(): void {
    this.said.push(...this.host.towing.notices.splice(0).map((n) => n.code));
  }
}

const table = async (...pads: SpawnPad[]): Promise<Table> => {
  await initPhysics();
  return current = new Table(pads);
};
let current: Table | null = null;
afterEach(() => {
  current?.host.dispose();
  current = null;
});
/** A straight, firm stretch of the shortcut, before the first bog. */
const FIRM = [pad(shortcut, 50), pad(shortcut, 61)] as const;

describe('asking for a tow', () => {
  it('attaches only once the person who was asked agrees', async () => {
    const t = await table(...FIRM, pad(shortcut, 72));
    t.act(0, { kind: 'accept', towed: 1 });
    expect(t.host.towing.state).toBeNull();
    t.act(0, { kind: 'tow', puller: 1 });
    expect(t.host.towing.state).toMatchObject({ attached: false, towed: 0, puller: 1 });
    t.act(2, { kind: 'accept', towed: 0 });
    t.act(0, { kind: 'accept', towed: 0 });
    t.act(1, { kind: 'accept', towed: 2 });
    expect(t.host.towing.state!.attached).toBe(false);
    t.act(1, { kind: 'accept', towed: 0 });
    expect(t.host.towing.state).toMatchObject({ attached: true, towed: 0, puller: 1, ends: [Bumper.Rear, Bumper.Front] });
    // One pair at a time, and nobody outside it can let go for them.
    t.act(2, { kind: 'tow', puller: 1 });
    t.act(0, { kind: 'tow', puller: 1 });
    t.act(2, { kind: 'release' });
    expect(t.said).toEqual(['attached', 'busy', 'busy']);
    expect(t.host.towing.state!.attached).toBe(true);
  });

  it('can be declined, cancelled or left unanswered', async () => {
    const t = await table(...FIRM);
    t.act(0, { kind: 'tow', puller: 1 });
    t.act(1, { kind: 'release' });
    expect(t.host.towing.state).toBeNull();
    t.act(0, { kind: 'tow', puller: 1 });
    expect(t.said).toEqual(['declined', 'cooldown']);
    t.run(4.1);
    t.act(0, { kind: 'tow', puller: 1 });
    t.act(0, { kind: 'release' });
    t.act(0, { kind: 'tow', puller: 1 });
    t.run(TOW_REQUEST_TICKS / 60 + 0.1);
    expect(t.said).toEqual(['declined', 'cooldown', 'cancelled', 'unanswered']);
    t.act(1, { kind: 'accept', towed: 0 });
    expect(t.host.world.winch).toBeNull();
  });

  it('takes two drivers asking each other as agreement', async () => {
    const t = await table(...FIRM);
    t.act(0, { kind: 'tow', puller: 1 });
    t.act(1, { kind: 'tow', puller: 0 });
    expect(t.host.towing.state).toMatchObject({ attached: true, towed: 0, puller: 1 });
    expect(t.said).toEqual(['attached']);
  });

  it('is refused when the trucks are too far apart or something is in between', async () => {
    const t = await table(pad(shortcut, 50), pad(shortcut, 70), pad(shortcut, 58));
    t.act(0, { kind: 'tow', puller: 1 });
    t.truck(1).reset(pad(shortcut, 65));
    t.run(0.5);
    t.act(0, { kind: 'tow', puller: 1 });
    t.act(0, { kind: 'tow', puller: 9 });
    t.act(0, { kind: 'tow', puller: 0 });
    expect(t.said).toEqual(['far', 'blocked']);
    expect(t.host.towing.state).toBeNull();
  });

  it('counts each action once and ignores old ones', async () => {
    const t = await table(...FIRM);
    t.host.act(0, { id: 1000, kind: 'tow', puller: 1 });
    t.host.act(0, { id: 1000, kind: 'release' });
    t.host.act(0, { id: 999, kind: 'release' });
    expect(t.host.towing.state).not.toBeNull();
    t.host.act(0, { id: 1001, kind: 'release' });
    expect(t.host.towing.state).toBeNull();
  });
});

describe('letting go', () => {
  it('happens for either driver, even under load', async () => {
    for (const by of [0, 1]) {
      const t = await table(...FIRM);
      t.hitch(0, 1);
      t.run(4, (slot) => (slot === 1 ? crawl(t.truck(1)) : { brake: t.truck(0).forwardSpeed > 0.2 ? 1 : 0, handbrake: true }));
      const load = t.host.towing.state!.tension;
      report('load when released', load / 1000, 'kN');
      expect(load).toBeGreaterThan(3000);
      const before = t.truck(1).forwardSpeed;
      t.act(by, { kind: 'release' });
      expect(t.host.world.winch).toBeNull();
      t.run(0.5);
      // The freed truck neither jumps nor spins round.
      expect(Math.abs(t.truck(1).forwardSpeed - before)).toBeLessThan(1.5);
      expect(t.truck(1).uprightness).toBeGreaterThan(0.95);
      expect(t.said).toEqual(['attached', 'released']);
      t.host.dispose();
      current = null;
    }
  });

  it('happens when a driver recovers, drops out or leaves, and works again after they return', async () => {
    const t = await table(...FIRM);
    t.hitch(0, 1);
    t.host.setConnected(1, false);
    expect(t.host.towing.state).toBeNull();
    t.act(0, { kind: 'tow', puller: 1 });
    expect(t.said).toEqual(['attached', 'lost', 'lost']);
    t.host.setConnected(1, true);
    t.run(0.5);
    t.hitch(0, 1);
    expect(t.host.towing.state!.attached).toBe(true);
    // A recovery while the cable is attached must not be dragged back by it.
    let sent = false;
    t.run(0.5, (slot) => {
      const recover = slot === 0 && !sent;
      if (recover) sent = true;
      return { ...PARK, recover };
    });
    expect(t.truck(0).recoveries).toBe(1);
    expect(t.host.towing.state).toBeNull();
    expect(t.said.slice(3)).toEqual(['attached', 'moved']);
    t.truck(0).reset(FIRM[0]);
    t.run(0.5);
    t.hitch(0, 1);
    t.host.leave(1);
    expect(t.host.world.winch).toBeNull();
    t.run(0.2);
  });

  it('happens when the trucks pull too far apart or something comes between them', async () => {
    const t = await table(...FIRM, pad(shortcut, 80));
    t.hitch(0, 1);
    t.truck(2).reset(pad(shortcut, 56));
    t.run(0.5);
    expect(t.said).toEqual(['attached', 'obstructed']);
    t.truck(2).reset(pad(shortcut, 95));
    t.run(0.3);
    t.hitch(0, 1);
    t.host.world.winch!.length = 30;
    // Slack cable: it lets go at its limit instead of snatching.
    t.run(12, (slot) => (slot === 1 ? { throttle: 0.5 } : PARK), () => t.host.towing.state === null || void (t.host.world.winch && (t.host.world.winch.length = 30)) === null);
    expect(t.said.at(-1)).toBe('stretched');
  });
});

describe('rescue from deep mud', () => {
  it('pulls a bogged truck onto dry gravel when both drivers help, without a jump', async () => {
    for (const { from, to } of bogs) {
      const t = await table(pad(shortcut, from - 7), pad(shortcut, to + 7));
      const [towed, puller] = [t.truck(0), t.truck(1)];
      const along = (truck: Truck): Partial<ControlInput> => {
        const p = truck.body.translation();
        let i = 0;
        for (let k = 0; k < shortcut.count; k++) if (Math.hypot(shortcut.x[k]! - p.x, shortcut.z[k]! - p.z) < Math.hypot(shortcut.x[i]! - p.x, shortcut.z[i]! - p.z)) i = k;
        const h = headingAt(shortcut, i);
        const q = truck.body.rotation();
        const error = Math.atan2(h.x, h.z) - Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
        return { ...crawl(truck), steer: Math.max(-1, Math.min(1, 2 * Math.atan2(Math.sin(error), Math.cos(error)))) };
      };
      const inBog = (): boolean => towed.wheels.some((w) => w.surface === Surface.Bog);
      launch(towed, 3);
      t.run(9, (slot) => (slot === 0 ? along(towed) : PARK));
      const stuckAt = { ...towed.body.translation() };
      t.run(3, (slot) => (slot === 0 ? along(towed) : PARK));
      const now = towed.body.translation();
      expect(inBog()).toBe(true);
      expect(Math.hypot(now.x - stuckAt.x, now.z - stuckAt.z)).toBeLessThan(0.3);

      t.hitch(0, 1);
      expect(t.said).toEqual(['attached']);
      let step = 0;
      let peak = 0;
      let last = { ...towed.body.translation() };
      const began = t.host.tick;
      const out = t.run(25, (slot) => along(slot === 0 ? towed : puller), () => {
        const p = towed.body.translation();
        step = Math.max(step, Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z));
        last = { ...p };
        peak = Math.max(peak, t.host.towing.state?.tension ?? 0);
        return !inBog();
      });
      report('time to pull a bogged truck out', (t.host.tick - began) / 60, 's');
      report('peak cable tension', peak / 1000, 'kN');
      expect(out).toBe(true);
      expect(step).toBeLessThan(0.08);
      expect(peak).toBeLessThanOrEqual(W.maxForce);
      expect(towed.wheels.every((w) => valley.surfaceAt(w.point.x, w.point.z) !== Surface.Bog)).toBe(true);
      t.host.dispose();
      current = null;
    }
  });
});
