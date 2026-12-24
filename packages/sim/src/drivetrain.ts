import { clamp } from './math.ts';
import { TUNING } from './tuning.ts';

const { engine, transmission: box } = TUNING;
const RPM = 60 / (2 * Math.PI);

/** Full-throttle engine torque. */
export function engineTorque(rpm: number): number {
  const curve = engine.torqueCurve;
  if (rpm <= curve[0]![0]) return curve[0]![1];
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i]!;
    if (rpm <= r1) {
      const [r0, t0] = curve[i - 1]!;
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return 0;
}

/** Overall ratio from the turbine to the wheels, negative in reverse. */
export function overallRatio(gear: number, direction: 1 | -1, lowRange: boolean): number {
  const ratio = direction === 1 ? box.ratios[gear - 1]! : -box.reverse;
  return ratio * box.finalDrive * (lowRange ? box.lowRange : 1);
}

export interface DriveOutput {
  /** Torque at each wheel before the locking effects of the differentials. */
  wheelTorque: number;
  /** dTorque/dSpeed at each wheel, for the implicit wheel update. */
  slope: number;
  engineSpeed: number;
}

/**
 * Engine, torque converter and lock-up clutch for one substep.
 *
 * @param coupling 0 leaves the engine idling free, 1 is fully in gear
 * @param locked whether the lock-up clutch is closed
 */
export function stepEngine(
  out: DriveOutput, engineSpeed: number, meanWheelSpeed: number, throttle: number, ratio: number,
  coupling: number, locked: boolean, h: number,
): void {
  const rpm = engineSpeed * RPM;
  const turbine = meanWheelSpeed * ratio;
  let torque = throttle * engineTorque(rpm) - (1 - throttle) * (engine.frictionBase + engine.frictionPerRpm * rpm);
  if (rpm < engine.idleRpm) torque += clamp((engine.idleRpm - rpm) * 1.2, 0, 160);

  let pump = 0;
  let output = 0;
  let slope = 0;
  if (coupling > 0) {
    const speedRatio = turbine / Math.max(engineSpeed, 1);
    if (speedRatio < 1) {
      const sr = Math.max(-0.5, speedRatio);
      pump = box.converterCapacity * engineSpeed * engineSpeed * (1 - sr * sr * sr);
      output = pump * (1 + (box.stallMultiplication - 1) * clamp(1 - sr / 0.88, 0, 1));
      slope = 3.2 * box.converterCapacity * engineSpeed;
    } else {
      // Overrun: the wheels drag the engine round through the fluid.
      pump = output = Math.max(-220, -1.4 * (turbine - engineSpeed));
      slope = 1.4;
    }
    if (locked) {
      const clutch = clamp(9 * (engineSpeed - turbine), -box.lockupTorque, box.lockupTorque);
      pump += clutch;
      output += clutch;
      slope += 9;
    }
    pump *= coupling;
    output *= coupling;
    slope *= coupling;
  }
  out.engineSpeed = Math.max(40, engineSpeed + (h * (torque - pump)) / (engine.inertia + h * slope));
  // Losses oppose the flow of power in either direction.
  const efficiency = output * turbine >= 0 ? box.efficiency : 1 / box.efficiency;
  out.wheelTorque = (output * ratio * efficiency) / 4;
  out.slope = (slope * ratio * ratio) / 4;
}

/** Torque that a locking differential or coupling moves from the faster side to the slower one. */
export function lockTorque(faster: number, slower: number, lock: { slope: number; max: number }): number {
  return clamp((faster - slower) * lock.slope, -lock.max, lock.max);
}

/** Next gear for the automatic gearbox. */
export function chooseGear(gear: number, turbineSpeed: number, throttle: number, lowRange: boolean, slipping: boolean): number {
  const rpm = turbineSpeed * RPM;
  const top = lowRange ? box.lowRangeTopGear : box.ratios.length;
  // Coasting in low range holds the gear, which gives useful engine braking downhill.
  const holding = lowRange && throttle === 0;
  const up = holding ? 4300 : 2000 + 1850 * throttle;
  const down = holding ? 1400 : 1050 + 750 * throttle;
  if (rpm > up && gear < top && !slipping) return gear + 1;
  if (gear > top) return gear - 1;
  if (rpm < down && gear > 1) return gear - 1;
  return gear;
}
