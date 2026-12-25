import type { Quat, Vec3 } from '@switchback/world';
import type * as THREE from 'three/webgpu';
import type { TerrainReport } from '../valley/terrain-streamer.ts';
import type { Shining } from './beams.ts';

/** Sunlight, sky and haze. */
export interface Atmosphere {
  /** Keeps the live shadows and the sky centred on the player. */
  follow(focus: Vec3, camera: THREE.Vector3): void;
}

/** What the sky does to everything that is out on the road, from 0 to 1. */
export interface Climate {
  rain: number;
  snow: number;
  /** Water on the road, and whether falling snow stays where it lands. */
  wet: number;
  cold: number;
  /** How dark it is, and how much drivers want their lamps on. */
  dark: number;
  dim: number;
}
export const FAIR: Readonly<Climate> = { rain: 0, snow: 0, wet: 0, cold: 0, dark: 0, dim: 0 };

/** Something in the scenery that sounds for as long as it is near, such as a train. Scene coordinates, and strength from 0 to 1. */
export interface Sounding {
  readonly kind: 'train' | 'fire' | 'prayer' | 'bells' | 'birds';
  x: number;
  y: number;
  z: number;
  strength: number;
}

/** The ground and everything standing on it. */
export interface Scenery {
  readonly group: THREE.Group;
  /** How quickly haze builds up, per metre. */
  readonly haze: number;
  /** True when nothing is drawn beyond the edge of the map. */
  readonly needsBackdrop: boolean;
  /** Makes its own sky and sun, where the usual ones will not do. */
  atmosphere?(scene: THREE.Scene): Atmosphere;
  /** Resolves when everything around `focus` can be drawn. */
  prepare(focus: Vec3): Promise<void>;
  /** Makes everything visible that is only drawn at times, until the next update. */
  reveal?(): void;
  update(focus: Vec3, velocity: Vec3, camera: THREE.Camera, now: number): void;
  /** Lets other materials share the scenery's sunlight. */
  light(material: THREE.Material): void;
  /** Hears where the player's truck is, for its headlamps. */
  ride?(position: Vec3, rotation: Quat): void;
  /** How far the eye opens for the light around the player, where 1 is a clear day. */
  readonly exposure?: number;
  /** The weather around the player, where there is any. */
  readonly climate?: Climate;
  /** What can be heard in it all the time. */
  readonly soundings?: readonly Sounding[];
  /** Hears which lamps of other vehicles are shining. */
  shine?(lamps: Shining): void;
  /** Metres that the player is inside a tunnel, or below zero in the open. */
  readonly enclosed?: number;
  report(): TerrainReport | null;
}
