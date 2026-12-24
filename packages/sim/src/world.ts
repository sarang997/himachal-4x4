import RAPIER from '@dimforge/rapier3d-compat';
import { GATE_POST, gatePosts, heightAt, Surface, type GameMap, type SpawnPad, type RockProp, type SurfaceId, type TreeProp, type Vec3 } from '@switchback/world';
import { STEP_SECONDS } from './clock.ts';
import { NEUTRAL_INPUT, type ControlInput } from './controls.ts';
import { Group, GroundQuery, groups } from './ground.ts';
import { Truck } from './truck.ts';
import { TUNING } from './tuning.ts';
import { closestBumpers, placeOf, Winch, type Hitch } from './winch.ts';

/** Large maps group trunks and boulders into this many tiles a side. */
const OBSTACLE_TILES = 8;
/** Height of the unseen wall around the map. */
const WALL = 400;
/** What stops a winch cable. Loose drums are simply pushed aside. */
const CABLE_GROUPS = groups(0xffff, Group.Prop | Group.Tree | Group.Truck);

let ready: Promise<void> | null = null;

/** Loads the physics WASM once per runtime. */
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

/** One physics world with its terrain, props and trucks. Await `initPhysics` first. */
export class SimWorld {
  readonly map: GameMap;
  readonly physics: RAPIER.World;
  readonly trucks = new Map<string, Truck>();
  /** Movable props, in the order of `map.barrels`. */
  readonly barrels: RAPIER.RigidBody[] = [];
  /** The one cable in this world, if two trucks are attached. */
  winch: Winch | null = null;
  tick = 0;
  readonly ground: GroundQuery;
  private readonly propSurfaces = new Map<number, SurfaceId>();

  constructor(map: GameMap) {
    this.map = map;
    this.physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.physics.timestep = STEP_SECONDS;

    // Rapier stores heights column-major with rows along Z, which is our layout transposed.
    const n = map.cells + 1;
    const columns = new Float32Array(n * n);
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) columns[ix * n + iz] = map.heights[iz * n + ix]!;
    }
    this.physics.createCollider(
      RAPIER.ColliderDesc.heightfield(map.cells, map.cells, columns, { x: map.size, y: 1, z: map.size }).setFriction(0.8).setCollisionGroups(groups(Group.Terrain)),
    );
    this.ground = new GroundQuery(map, this.physics);

    for (const prop of map.props) {
      if (prop.kind === 'tree' || prop.kind === 'rock') continue;
      const p = prop.position;
      const desc = prop.kind === 'box'
        ? RAPIER.ColliderDesc.cuboid(prop.half.x, prop.half.y, prop.half.z)
          .setRotation({ x: Math.sin(prop.pitch / 2), y: 0, z: 0, w: Math.cos(prop.pitch / 2) })
        : RAPIER.ColliderDesc.cylinder(prop.halfLength, prop.radius)
          .setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 });
      desc.setTranslation(p.x, p.y, p.z).setFriction(0.6).setCollisionGroups(groups(Group.Prop));
      this.propSurfaces.set(this.physics.createCollider(desc).handle, prop.surface);
    }
    this.plantObstacles();
    // Nothing can leave the map, whatever it climbs.
    const edge = map.size / 2 - 3;
    for (const [x, z] of [[edge + 5, 0], [-edge - 5, 0], [0, edge + 5], [0, -edge - 5]] as const) {
      const desc = RAPIER.ColliderDesc.cuboid(x === 0 ? map.size : 5, WALL, z === 0 ? map.size : 5).setTranslation(x, 0, z);
      this.physics.createCollider(desc.setFriction(0.1).setCollisionGroups(groups(Group.Terrain)));
    }
    const posts = map.checkpoints.flatMap(gatePosts);
    for (const { x, z } of posts) {
      const desc = RAPIER.ColliderDesc.cylinder(GATE_POST.height / 2, GATE_POST.radius).setTranslation(x, heightAt(map, x, z) + GATE_POST.height / 2, z);
      this.physics.createCollider(desc.setFriction(0.5).setCollisionGroups(groups(Group.Tree)));
    }
    for (const barrel of map.barrels) {
      const { x, y, z } = barrel.position;
      const body = this.physics.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.05).setAngularDamping(0.25).setCcdEnabled(true),
      );
      const shape = RAPIER.ColliderDesc.cylinder(barrel.halfHeight, barrel.radius).setMass(barrel.mass).setFriction(0.55).setRestitution(0.12)
        .setCollisionGroups(groups(Group.Barrel));
      this.propSurfaces.set(this.physics.createCollider(shape, body).handle, Surface.Rock);
      this.barrels.push(body);
      this.ground.addMovable(body);
    }
    // Queries only see colliders once the broad phase has been built.
    this.physics.step();
  }

  addTruck(id: string, spawn: SpawnPad = this.map.spawns[this.trucks.size % this.map.spawns.length]!): Truck {
    if (this.trucks.has(id)) throw new Error(`Truck "${id}" already exists`);
    const truck = new Truck(id, this.physics, this.map, spawn, this.ground, this.surfaceOf);
    this.trucks.set(id, truck);
    return truck;
  }

  removeTruck(id: string): void {
    const truck = this.trucks.get(id);
    if (truck && this.winch?.holds(truck)) this.winch = null;
    truck?.dispose();
    this.trucks.delete(id);
  }

  /** Advances exactly one tick. Trucks without an input coast. */
  step(inputs: ReadonlyMap<string, Readonly<ControlInput>>): void {
    for (const truck of this.trucks.values()) truck.update(inputs.get(truck.id) ?? NEUTRAL_INPUT);
    if (this.winch && !this.winch.intact) this.winch = null;
    this.winch?.apply();
    this.physics.step();
    for (const truck of this.trucks.values()) truck.afterStep();
    this.tick++;
  }

  /** Bumpers that a cable could join, or why it could not. */
  hitch(a: Truck, b: Truck): Hitch | 'far' | 'blocked' {
    const hitch = closestBumpers(placeOf(a), placeOf(b));
    if (hitch.distance > TUNING.winch.reach) return 'far';
    return this.obstructed(hitch.from, hitch.to, a, b) ? 'blocked' : hitch;
  }

  /** Whether ground, trees, rocks, props or another truck stand between two points. */
  obstructed(from: Vec3, to: Vec3, a: Truck, b: Truck): boolean {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 1e-3) return false;
    const steps = Math.ceil(distance * 2);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (heightAt(this.map, from.x + dx * t, from.z + dz * t) > from.y + dy * t + TUNING.winch.crest) return true;
    }
    const ray = new RAPIER.Ray(from, { x: dx / distance, y: dy / distance, z: dz / distance });
    return this.physics.castRay(ray, distance, true, undefined, CABLE_GROUPS, undefined, undefined, (collider) => {
      const parent = collider.parent()?.handle;
      return parent === undefined || (parent !== a.body.handle && parent !== b.body.handle);
    }) !== null;
  }

  /** Stands every loose prop back where the map puts it. */
  resetBarrels(): void {
    this.barrels.forEach((body, i) => {
      body.setTranslation(this.map.barrels[i]!.position, true);
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    });
  }

  /** Distance to the first static obstacle along a ray, or `maxDistance` when clear. */
  castStatic(origin: { x: number; y: number; z: number }, direction: { x: number; y: number; z: number }, maxDistance: number): number {
    const hit = this.physics.castRay(
      new RAPIER.Ray(origin, direction), maxDistance, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC,
    );
    return hit ? hit.timeOfImpact : maxDistance;
  }

  dispose(): void {
    for (const id of [...this.trucks.keys()]) this.removeTruck(id);
    this.physics.free();
  }

  /** Rapier's step cost grows with the number of colliders, so each map tile holds its trunks and boulders in one. */
  private plantObstacles(): void {
    const size = this.map.size / OBSTACLE_TILES;
    const tiles = new Map<string, (TreeProp | RockProp)[]>();
    for (const prop of this.map.props) {
      if (prop.kind !== 'tree' && prop.kind !== 'rock') continue;
      const key = `${Math.floor(prop.position.x / size)},${Math.floor(prop.position.z / size)}`;
      const tile = tiles.get(key);
      if (tile) tile.push(prop);
      else tiles.set(key, [prop]);
    }
    for (const items of tiles.values()) {
      const desc = RAPIER.ColliderDesc.compound(
        items.map((t) => (t.kind === 'tree' ? new RAPIER.Cylinder(1.5, t.radius) : new RAPIER.Ball(t.radius * 0.92))),
        items.map((t) => ({ x: t.position.x, y: t.position.y + (t.kind === 'tree' ? 1.2 : 0), z: t.position.z })),
        items.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
      );
      this.physics.createCollider(desc.setFriction(0.6).setCollisionGroups(groups(Group.Tree)));
    }
  }

  private readonly surfaceOf = (collider: RAPIER.Collider | null, x: number, z: number): SurfaceId => {
    if (!collider) return this.map.surfaceAt(x, z);
    return this.propSurfaces.get(collider.handle) ?? Surface.Rock;
  };
}
