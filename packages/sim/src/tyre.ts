import type { SurfaceProperties } from '@switchback/world';
import { TUNING } from './tuning.ts';

const { relaxX, relaxY, loadSensitivity, patchDamping } = TUNING.tyre;
const NOMINAL_LOAD = (TUNING.mass * 9.81) / 4;
/** Beyond this multiple of peak slip the patch is fully sliding and stores no more deflection. */
const MAX_SLIP = 4;

/**
 * Share of peak friction at a normalised slip, where 1 is the peak. Below the peak this is the
 * brush model, with part of the patch still gripping. Above it, grip decays to the sliding value.
 */
export function frictionCurve(slip: number, slideGrip: number): number {
  if (slip < 1) return slip * (3 - 3 * slip + slip * slip);
  const past = (slip - 1) / 0.9;
  return slideGrip + (1 - slideGrip) / (1 + past * past);
}

/** Deflection of the contact patch plus the forces it produces. Reused between calls. */
export interface TyrePatch {
  /** Carcass deflection in metres, along and across the wheel. */
  ux: number;
  uy: number;
  fx: number;
  fy: number;
  /** Normalised combined slip, where 1 is peak grip. */
  slip: number;
  /** dFx/d(slip speed), for the implicit wheel update. */
  stiffness: number;
}

/**
 * Advances the patch by `h` seconds. Deflection follows slip speed over a relaxation length, so the
 * same equations give a steady slip curve at speed and a spring that holds the truck when parked.
 *
 * @param slipX wheel surface speed minus ground speed along the wheel
 * @param slipY minus the ground speed across the wheel
 * @param roll absolute forward speed of the hub
 */
export function stepTyre(
  patch: TyrePatch, surface: SurfaceProperties, load: number, slipX: number, slipY: number, roll: number, h: number,
): void {
  if (load <= 0) {
    patch.ux = patch.uy = patch.fx = patch.fy = patch.slip = patch.stiffness = 0;
    return;
  }
  let ux = (patch.ux + h * slipX) / (1 + (h * roll) / relaxX);
  let uy = (patch.uy + h * slipY) / (1 + (h * roll) / relaxY);
  const kx = 1 / (relaxX * surface.peakSlip);
  const ky = 1 / (relaxY * surface.peakAngle);
  let slip = Math.hypot(ux * kx, uy * ky);
  if (slip > MAX_SLIP) {
    ux *= MAX_SLIP / slip;
    uy *= MAX_SLIP / slip;
    slip = MAX_SLIP;
  }
  const sensitivity = Math.min(1.12, Math.max(0.7, 1 - loadSensitivity * (load / NOMINAL_LOAD - 1)));
  const limit = surface.grip * sensitivity * load;
  const share = slip > 1e-6 ? (limit * frictionCurve(slip, surface.slideGrip)) / slip : 3 * limit;
  // Damping matters only at a crawl, while the patch is still gripping.
  const grip = Math.max(0, 1 - slip);
  const damping = (patchDamping * grip) / (1 + roll * 1.5);
  let fx = share * ux * kx + damping * slipX;
  let fy = share * uy * ky + damping * slipY;
  const total = Math.hypot(fx, fy);
  if (total > limit) {
    fx *= limit / total;
    fy *= limit / total;
  }
  patch.ux = ux;
  patch.uy = uy;
  patch.fx = fx;
  patch.fy = fy;
  patch.slip = slip;
  patch.stiffness = damping + (slip < 1 ? 3 * limit * kx * grip * h : 0);
}
