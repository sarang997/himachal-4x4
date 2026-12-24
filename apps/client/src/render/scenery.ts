import type { Vec3 } from '@switchback/world';
import type * as THREE from 'three/webgpu';
import type { TerrainReport } from '../valley/terrain-streamer.ts';

/** The ground and everything standing on it. */
export interface Scenery {
  readonly group: THREE.Group;
  /** How quickly haze builds up, per metre. */
  readonly haze: number;
  /** True when nothing is drawn beyond the edge of the map. */
  readonly needsBackdrop: boolean;
  /** Resolves when everything around `focus` can be drawn. */
  prepare(focus: Vec3): Promise<void>;
  update(focus: Vec3, velocity: Vec3, camera: THREE.Camera, now: number): void;
  /** Lets other materials share the scenery's sunlight. */
  light(material: THREE.Material): void;
  report(): TerrainReport | null;
}
