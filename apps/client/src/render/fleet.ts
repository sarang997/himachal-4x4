import type { VehicleName } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import type { WheelName } from './props.ts';

interface Wheels {
  readonly model: WheelName;
  readonly scale: number;
  /** Metres to the axle from the ground, and so the rolling radius. */
  readonly radius: number;
  /** Metres to the left and forward. The front pair steers. */
  readonly places: readonly (readonly [x: number, z: number])[];
}

const pair = (x: number, z: number): (readonly [number, number])[] => [[x, z], [-x, z]];

/** Where the wheels go. The bodies built by tools/roadside/vehicles.py have arches in these places. */
export const VEHICLE_WHEELS: Readonly<Record<VehicleName, Wheels>> = {
  bus: { model: 'wheel_heavy', scale: 1, radius: 0.5, places: [...pair(1, 2.5), ...pair(1, -2.5)] },
  lorry: { model: 'wheel_heavy', scale: 1, radius: 0.5, places: [...pair(0.95, 2.1), ...pair(1, -2.1), ...pair(0.7, -2.1)] },
  jeep: { model: 'wheel_light', scale: 1.03, radius: 0.36, places: [...pair(0.76, 1.325), ...pair(0.76, -1.325)] },
  car: { model: 'wheel_light', scale: 0.8, radius: 0.28, places: [...pair(0.7, 1.2), ...pair(0.7, -1.2)] },
  pickup: { model: 'wheel_light', scale: 1, radius: 0.35, places: [...pair(0.73, 1.475), ...pair(0.73, -1.475)] },
  bike: { model: 'wheel_bike', scale: 1, radius: 0.315, places: [[0, 0.69], [0, -0.69]] },
};

/** Paint for each vehicle in turn. */
const PAINTS: Readonly<Record<VehicleName, readonly number[]>> = {
  bus: [0x2f7d5b, 0x2b5f9e], lorry: [0xd9722e, 0x2a5fa8, 0xb3372b, 0x2f8060, 0xe0a52c], jeep: [0xf0f0ec, 0xc9bfa4, 0x5a1f22, 0x3c5a48],
  car: [0xf2f2ef, 0xb3282a, 0xb9bfc4, 0x2d5f94, 0xd9d2bf], pickup: [0xf0eee8, 0x27405f, 0x8c2f26], bike: [0x17181b, 0x9c1f22, 0x24487a],
};

export const paintOf = (name: VehicleName, i: number): THREE.Color => new THREE.Color(PAINTS[name][i % PAINTS[name].length]!);

const TURNED = new THREE.Matrix4().makeRotationY(Math.PI);
const SPIN = new THREE.Matrix4();

/** Matrix of one wheel relative to its vehicle. The modelled face points left, so right-hand wheels are turned around. */
export function wheelMatrix({ scale, radius }: Wheels, [x, z]: readonly [number, number], steer: number, turned: number, out: THREE.Matrix4): THREE.Matrix4 {
  out.makeRotationY(steer).setPosition(x, radius, z).multiply(SPIN.makeRotationX(turned));
  if (x < 0) out.multiply(TURNED);
  if (scale !== 1) out.scale(SCALE.setScalar(scale));
  return out;
}

const SCALE = new THREE.Vector3();
