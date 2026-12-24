import type { Quat, Vec3 } from '@switchback/world';
import { STATIC_LENGTH, TUNING, WHEEL_POSITIONS } from './tuning.ts';

/** Layout of the internal state after the 13 rigid-body floats: position, rotation, velocity, spin. */
export const X = {
  steer: 13, throttle: 14, brake: 15, engine: 16, gear: 17, direction: 18, shiftTimer: 19, sinceShift: 20,
  directionTimer: 21, lowRange: 22, safeX: 23, safeZ: 24, safeYaw: 25, pendingX: 26, pendingZ: 27, pendingYaw: 28,
  pendingTicks: 29, recoveries: 30, checkpoint: 31, laps: 32,
  /** Times the truck was put somewhere rather than driven there. */
  placements: 33, wheels: 34,
} as const;
/** Per wheel: strut length, strut speed, spin speed, patch deflection along and across, roll angle, depth dug into soft ground. */
export const WHEEL_STRIDE = 7;
export const TRUCK_STATE_SIZE = X.wheels + WHEEL_STRIDE * 4;

/** Everything needed to rewind a truck and replay inputs, as 32-bit floats. */
export type TruckState = Float32Array;

export interface WheelPose {
  suspensionLength: number;
  steer: number;
  /** Roll angle in radians. */
  spin: number;
}

/** What a renderer needs to draw a truck. */
export interface TruckPose {
  position: Vec3;
  rotation: Quat;
  wheels: WheelPose[];
  braking: boolean;
  reversing: boolean;
}

export const createPose = (): TruckPose => ({
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  wheels: WHEEL_POSITIONS.map(() => ({ suspensionLength: STATIC_LENGTH, steer: 0, spin: 0 })),
  braking: false,
  reversing: false,
});

/** Ackermann geometry: the inner wheel turns further than the outer one. */
export function wheelSteer(steer: number, wheel: number): number {
  if (wheel > 1 || Math.abs(steer) < 1e-4) return 0;
  return Math.atan(TUNING.wheelbase / (TUNING.wheelbase / Math.tan(steer) - WHEEL_POSITIONS[wheel]!.x));
}

export function readPose(s: TruckState, out: TruckPose): TruckPose {
  Object.assign(out.position, { x: s[0]!, y: s[1]!, z: s[2]! });
  Object.assign(out.rotation, { x: s[3]!, y: s[4]!, z: s[5]!, w: s[6]! });
  out.braking = s[X.brake]! > 0.05;
  out.reversing = s[X.direction] === -1;
  for (let i = 0; i < 4; i++) {
    const w = out.wheels[i]!;
    const k = X.wheels + i * WHEEL_STRIDE;
    w.suspensionLength = s[k]!;
    w.steer = wheelSteer(s[X.steer]!, i);
    w.spin = s[k + 5]!;
  }
  return out;
}

/** Signed speed along the nose, in m/s. */
export function stateSpeed(s: TruckState): number {
  const [x, y, z, w] = [s[3]!, s[4]!, s[5]!, s[6]!];
  return 2 * (x * z + w * y) * s[7]! + 2 * (y * z - w * x) * s[8]! + (1 - 2 * (x * x + y * y)) * s[9]!;
}
