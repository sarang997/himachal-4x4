import type { TruckPose } from '@switchback/sim';
import type * as THREE from 'three/webgpu';
import { DetailedTruck, type TruckAsset } from './detailed-truck.ts';
import { ProceduralTruck } from './procedural-truck.ts';

export interface TruckView {
  readonly root: THREE.Object3D;
  pose(pose: TruckPose): void;
  /** Dust on the bodywork, from 0 to 1. */
  setDust(amount: number): void;
  /** Water and snow on the bodywork, and how much of its lamps can be seen, all from 0 to 1. */
  setWeather?(wet: number, snow: number, dim: number): void;
  /** Metres from the camera, which selects the level of detail. */
  setDistance(metres: number): void;
  dispose(): void;
}

export const createTruckView = (asset: TruckAsset | null, colour: number): TruckView =>
  (asset ? new DetailedTruck(asset, colour) : new ProceduralTruck(colour));
