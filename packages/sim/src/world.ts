import RAPIER from '@dimforge/rapier3d-compat';
import { GATE_POST, gatePosts, heightAt, Surface, throughTunnel, type BoxProp, type GameMap, type LogProp, type SpawnPad, type RockProp, type SurfaceId, type TreeProp, type Vec3 } from '@switchback/world';
import { STEP_SECONDS } from './clock.ts';
import type { RoadTraffic } from './journey/road-traffic.ts';
import { Traffic } from './traffic.ts';
import { NEUTRAL_INPUT, type ControlInput } from './controls.ts';
import { Group, GroundQuery, groups } from './ground.ts';
import { multiplyQuat } from './math.ts';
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

/** Turns +Z toward a unit direction in the ground plane. */
function toward({ x, z }: { readonly x: number; readonly z: number }): { x: number; y: number; z: number; w: number } {
  const w = Math.sqrt(Math.max(0, (1 + z) / 2));
  return w < 1e-3 ? { x: 0, y: 1, z: 0, w: 0 } : { x: 0, y: x / (2 * w), z: 0, w };
}

/** Turns a box to where it faces, and tips it by its pitch. */
export function turnOf({ facing, pitch }: Pick<BoxProp, 'facing' | 'pitch'>): { x: number; y: number; z: number; w: number } {
  const tip = { x: Math.sin(pitch / 2), y: 0, z: 0, w: Math.cos(pitch / 2) };
  return facing ? multiplyQuat(toward(facing), tip) : tip;
}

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
  /** Vehicles on the highway, if the map has one. */
  readonly traffic: Traffic | null;
  /** Everyone on the roads of a roaming map, once a journey has put them there. */
  flow: RoadTraffic | null = null;
  readonly ground: GroundQuery;
  /** Called in every tick once the trucks have pushed and before anything moves. The one moment when everything may be shifted. */
  beforeMotion: (() => void) | null = null;
  private readonly propSurfaces = new Map<number, SurfaceId>();

  constructor(map: GameMap) {
    this.map = map;
    this.physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.physics.timestep = STEP_SECONDS;

    // A roaming map has its ground and solids put in place as it moves.
    if (!map.roaming) this.addGround(map.heights, map.cells, map.size, 0, 0);
    this.ground = new GroundQuery(map, this.physics);
    for (const prop of map.props) if (prop.kind === 'box' || prop.kind === 'log') this.addSolid(prop);
    this.plantObstacles();
    // Nothing can leave the map, whatever it climbs.
    const edge = map.size / 2 - 3;
    for (const [x, z] of map.roaming ? [] : [[edge + 5, 0], [-edge - 5, 0], [0, edge + 5], [0, -edge - 5]] as const) {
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
    this.traffic = map.highway ? new Traffic(map.highway, this.physics) : null;
    // Queries only see colliders once the broad phase has been built.
    this.physics.step();
  }

  /** Puts a square of ground in place, with its middle at (x, z). */
  addGround(heights: Float32Array, cells: number, size: number, x: number, z: number): RAPIER.Collider {
    // Rapier stores heights column-major with rows along Z, which is our layout transposed.
    const n = cells + 1;
    const columns = new Float32Array(n * n);
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) columns[ix * n + iz] = heights[iz * n + ix]!;
    }
    return this.physics.createCollider(
      RAPIER.ColliderDesc.heightfield(cells, cells, columns, { x: size, y: 1, z: size }).setTranslation(x, 0, z).setFriction(0.8).setCollisionGroups(groups(Group.Terrain)),
    );
  }

  /** Puts a fixed box or log in place. */
  addSolid(prop: BoxProp | LogProp): RAPIER.Collider {
    const p = prop.position;
    const desc = prop.kind === 'box'
      ? RAPIER.ColliderDesc.cuboid(prop.half.x, prop.half.y, prop.half.z).setRotation(turnOf(prop))
      : RAPIER.ColliderDesc.cylinder(prop.halfLength, prop.radius).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 });
    desc.setTranslation(p.x, p.y, p.z).setFriction(0.6).setCollisionGroups(groups(Group.Prop));
    const collider = this.physics.createCollider(desc);
    this.propSurfaces.set(collider.handle, prop.surface);
    return collider;
  }

  removeSolid(collider: RAPIER.Collider): void {
    this.propSurfaces.delete(collider.handle);
    this.physics.removeCollider(collider, false);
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
    this.traffic?.drive(this.trucks.values());
    this.flow?.drive(this.trucks.values());
    this.beforeMotion?.();
    this.physics.step();
    this.traffic?.afterStep();
    this.flow?.afterStep();
    for (const truck of this.trucks.values()) {
      truck.afterStep();
      if (!this.map.highway) continue;
      const p = truck.body.translation();
      const shift = throughTunnel(this.map.highway, p.x, p.z, truck.body.linvel().x);
      if (shift) truck.carry(shift);
    }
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

  /** Puts trunks and boulders in place as one collider. */
  addObstacles(items: readonly Pick<TreeProp | RockProp, 'kind' | 'position' | 'radius'>[]): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.compound(
      items.map((t) => (t.kind === 'tree' ? new RAPIER.Cylinder(1.5, t.radius) : new RAPIER.Ball(t.radius * 0.92))),
      items.map((t) => ({ x: t.position.x, y: t.position.y + (t.kind === 'tree' ? 1.2 : 0), z: t.position.z })),
      items.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
    );
    return this.physics.createCollider(desc.setFriction(0.6).setCollisionGroups(groups(Group.Tree)));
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
    for (const items of tiles.values()) this.addObstacles(items);
  }

  private readonly surfaceOf = (collider: RAPIER.Collider | null, x: number, z: number): SurfaceId => {
    if (!collider) return this.map.surfaceAt(x, z);
    return this.propSurfaces.get(collider.handle) ?? Surface.Rock;
  };
}
