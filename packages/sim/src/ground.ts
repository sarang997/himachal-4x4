import RAPIER from '@dimforge/rapier3d-compat';
import type { GameMap, SurfaceId } from '@switchback/world';

/** Collision groups. Everything collides with everything, but tyres only probe solid objects. */
export const Group = { Terrain: 1, Prop: 2, Tree: 4, Truck: 8, Barrel: 16 } as const;

/** Packs a membership for Rapier: membership in the high half, filter in the low half. */
export const groups = (membership: number, filter = 0xffff): number => ((membership << 16) | filter) >>> 0;

const PROBE_GROUPS = groups(0xffff, Group.Prop | Group.Truck | Group.Barrel);

export interface GroundHit {
  /** Distance along the ray, or Infinity. */
  distance: number;
  nx: number;
  ny: number;
  nz: number;
  /** Null when the terrain was hit. */
  collider: RAPIER.Collider | null;
}

/**
 * Finds what lies under a tyre. Terrain is solved directly from the height grid, which is far
 * cheaper than a physics ray and exactly matches the collider. Rays are used only near objects.
 */
export class GroundQuery {
  private readonly map: GameMap;
  private readonly world: RAPIER.World;
  /** One byte per metre cell, set where a tyre could touch a static prop. */
  private readonly occupied: Uint8Array;
  private readonly size: number;
  private readonly movable: RAPIER.RigidBody[] = [];
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  constructor(map: GameMap, world: RAPIER.World) {
    this.map = map;
    this.world = world;
    this.size = Math.ceil(map.size);
    this.occupied = new Uint8Array(this.size * this.size);
    for (const prop of map.props) {
      if (prop.kind === 'tree' || prop.kind === 'rock') continue;
      const hx = prop.kind === 'log' ? prop.halfLength : prop.half.x;
      const hz = prop.kind === 'log' ? prop.radius : prop.half.z;
      this.mark(prop.position.x, prop.position.z, hx + 1.2, hz + 1.2);
    }
  }

  addMovable(body: RAPIER.RigidBody): void {
    this.movable.push(body);
  }

  removeMovable(body: RAPIER.RigidBody): void {
    const i = this.movable.indexOf(body);
    if (i >= 0) this.movable.splice(i, 1);
  }

  /** Whether anything other than terrain could be under a tyre here. */
  near(x: number, y: number, z: number, self: RAPIER.RigidBody): boolean {
    const ix = Math.floor(x + this.size / 2);
    const iz = Math.floor(z + this.size / 2);
    if (ix >= 0 && iz >= 0 && ix < this.size && iz < this.size && this.occupied[iz * this.size + ix]) return true;
    for (const body of this.movable) {
      if (body.handle === self.handle || !body.isEnabled()) continue;
      const p = body.translation();
      if (Math.abs(p.x - x) < 3.2 && Math.abs(p.z - z) < 3.2 && Math.abs(p.y - y) < 3) return true;
    }
    return false;
  }

  /** Casts from `o` along unit `d`, which must point broadly downward for terrain to register. */
  cast(out: GroundHit, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number, objects: boolean, self: RAPIER.RigidBody): void {
    out.distance = Infinity;
    out.collider = null;
    if (dy < -0.2) this.castTerrain(out, ox, oy, oz, dx, dy, dz, reach);
    if (!objects) return;
    const { origin, dir } = this.ray;
    origin.x = ox;
    origin.y = oy;
    origin.z = oz;
    dir.x = dx;
    dir.y = dy;
    dir.z = dz;
    const hit = this.world.castRayAndGetNormal(this.ray, reach, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, PROBE_GROUPS, undefined, self);
    // A ray that starts inside something is beside it, not on top of it.
    if (hit && hit.timeOfImpact > 0.02 && hit.timeOfImpact < out.distance) {
      out.distance = hit.timeOfImpact;
      out.nx = hit.normal.x;
      out.ny = hit.normal.y;
      out.nz = hit.normal.z;
      out.collider = hit.collider;
    }
  }

  private castTerrain(out: GroundHit, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): void {
    const { heights, cells, cellSize, size } = this.map;
    const stride = cells + 1;
    let t = 0;
    let gradientX = 0;
    let gradientZ = 0;
    // Each pass intersects the ray with the plane of the triangle it currently points at.
    for (let pass = 0; pass < 4; pass++) {
      const x = ox + dx * t;
      const z = oz + dz * t;
      const gx = (x + size / 2) / cellSize;
      const gz = (z + size / 2) / cellSize;
      const ix = Math.min(cells - 1, Math.max(0, Math.floor(gx)));
      const iz = Math.min(cells - 1, Math.max(0, Math.floor(gz)));
      const fx = gx - ix;
      const fz = gz - iz;
      const h10 = heights[iz * stride + ix + 1]!;
      const h01 = heights[(iz + 1) * stride + ix]!;
      let y: number;
      if (fx + fz <= 1) {
        const h00 = heights[iz * stride + ix]!;
        gradientX = h10 - h00;
        gradientZ = h01 - h00;
        y = h00 + gradientX * fx + gradientZ * fz;
      } else {
        const h11 = heights[(iz + 1) * stride + ix + 1]!;
        gradientX = h11 - h01;
        gradientZ = h11 - h10;
        y = h11 - gradientX * (1 - fx) - gradientZ * (1 - fz);
      }
      gradientX /= cellSize;
      gradientZ /= cellSize;
      const gap = oy + dy * t - y;
      const approachRate = gradientX * dx + gradientZ * dz - dy;
      const move = gap / Math.max(approachRate, 0.1);
      t += move;
      if (Math.abs(move) < 1e-5) break;
    }
    if (t > reach) return;
    const size3 = Math.hypot(gradientX, 1, gradientZ);
    out.distance = t;
    out.nx = -gradientX / size3;
    out.ny = 1 / size3;
    out.nz = -gradientZ / size3;
  }

  private mark(x: number, z: number, hx: number, hz: number): void {
    const half = this.size / 2;
    for (let iz = Math.floor(z - hz + half); iz <= Math.floor(z + hz + half); iz++) {
      for (let ix = Math.floor(x - hx + half); ix <= Math.floor(x + hx + half); ix++) {
        if (ix >= 0 && iz >= 0 && ix < this.size && iz < this.size) this.occupied[iz * this.size + ix] = 1;
      }
    }
  }
}

export type SurfaceLookup = (collider: RAPIER.Collider | null, x: number, z: number) => SurfaceId;
