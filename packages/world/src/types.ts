import type { SurfaceId } from './surfaces.ts';
import type { Highway } from './highway.ts';
import type { Placement } from './roadside.ts';
import type { Trail } from './trail.ts';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Pose for a truck standing on the ground. Yaw 0 faces +Z, and positive yaw turns left toward +X. */
export interface SpawnPad {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

interface PropBase {
  readonly id: string;
  readonly position: Vec3;
  readonly surface: SurfaceId;
}

/** Box with half extents, pitched about +X by `pitch` radians, or turned so that its +Z points along `facing`. */
export interface BoxProp extends PropBase {
  readonly kind: 'box';
  readonly half: Vec3;
  readonly pitch: number;
  readonly facing?: { readonly x: number; readonly z: number };
}

/** Log lying along the X axis. */
export interface LogProp extends PropBase {
  readonly kind: 'log';
  readonly radius: number;
  readonly halfLength: number;
}

/** Upright pine. Only the trunk collides. */
export interface TreeProp extends PropBase {
  readonly kind: 'tree';
  readonly radius: number;
  readonly height: number;
  readonly yaw: number;
  /** Selects the shape to draw. */
  readonly species?: number;
}

/** Boulder, partly buried. It collides as a sphere. */
export interface RockProp extends PropBase {
  readonly kind: 'rock';
  readonly radius: number;
  readonly yaw: number;
}

/** Loose object that trucks can knock about. */
export interface BarrelProp {
  readonly id: string;
  readonly position: Vec3;
  readonly radius: number;
  readonly halfHeight: number;
  /** Kilograms. */
  readonly mass: number;
}

/** Ordered gate on the course. */
export interface Checkpoint {
  readonly name?: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly yaw: number;
}

/** Bamboo posts either side of a gate. They are solid, so rendering and physics share this. */
export const GATE_POST = { radius: 0.07, height: 4.2, margin: 1.5 } as const;

export function gatePosts(gate: Checkpoint): { x: number; z: number }[] {
  const reach = gate.radius + GATE_POST.margin;
  return [1, -1].map((side) => ({ x: gate.x + Math.cos(gate.yaw) * reach * side, z: gate.z - Math.sin(gate.yaw) * reach * side }));
}

export type StaticProp = BoxProp | LogProp | TreeProp | RockProp;

/**
 * Everything the simulation and the renderer need to agree on. Units are metres, Y is up and
 * +Z is the forward axis of a truck with zero yaw.
 */
export interface GameMap {
  readonly id: string;
  /** Bump whenever heights, surfaces or static colliders change. */
  readonly version: number;
  readonly seed: number;
  /** Edge length of the square terrain, centred on the origin. */
  readonly size: number;
  /** Spacing of the shared height grid. */
  readonly cellSize: number;
  /** Row-major by z then x: `heights[iz * (cells + 1) + ix]`. */
  readonly heights: Float32Array;
  readonly cells: number;
  readonly props: readonly StaticProp[];
  readonly barrels: readonly BarrelProp[];
  readonly checkpoints: readonly Checkpoint[];
  /** True when the last checkpoint leads back to the first. */
  readonly circuit?: boolean;
  readonly spawns: readonly SpawnPad[];
  /** Named routes across the map. */
  readonly trails: readonly Trail[];
  /** True for a window that moves across a larger world. Its heights and solids then come and go. */
  readonly roaming?: boolean;
  /** The road that traffic uses, where there is one. */
  readonly highway?: Highway;
  /** What stands along that road. */
  readonly roadside?: readonly Placement[];
  surfaceAt(x: number, z: number): SurfaceId;
  /** Water surface height, or -Infinity where there is none. */
  waterLevelAt(x: number, z: number): number;
}
