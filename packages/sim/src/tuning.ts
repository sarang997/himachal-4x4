/** All handling inputs in one place. SI units throughout, engine speeds in rpm where named so. */
export const TUNING = {
  mass: 1800,
  /** Relative to the chassis origin, which sits at hub height when the truck is at rest. */
  centreOfMass: { x: 0, y: 0.25, z: 0.05 },
  /** Principal inertia about the pitch, yaw and roll axes. */
  inertia: { x: 2700, y: 2950, z: 800 },

  wheelbase: 2.6,
  trackWidth: 1.62,
  tyreRadius: 0.42,

  suspension: {
    /** Strut length at full droop. Travel runs from here down to `droopLength - travel`. */
    droopLength: 0.5,
    travel: 0.32,
    springRate: 32500,
    /** Damper rates at low shaft speed. Above the knee they rise at a fraction of the slope. */
    bump: 2500,
    rebound: 4100,
    kneeSpeed: 0.35,
    kneeSlope: 0.4,
    /** Rubber stop over the last part of the travel. */
    bumpStopLength: 0.06,
    bumpStopRate: 240000,
    antiRollFront: 13000,
    antiRollRear: 5000,
    /** Wheel, hub and brake at each corner. */
    unsprungMass: 52,
  },

  tyre: {
    radialRate: 210000,
    radialDamping: 1400,
    /** Distance rolled while a slip force builds up. */
    relaxX: 0.32,
    relaxY: 0.45,
    /** Grip lost per unit of load above nominal. */
    loadSensitivity: 0.1,
    /** Contact-patch damping that settles a stationary truck. */
    patchDamping: 5200,
    wheelInertia: 1.9,
  },

  engine: {
    /** Turbo-diesel torque curve as [rpm, newton metres]. */
    torqueCurve: [[600, 150], [1000, 225], [1400, 300], [1700, 325], [2800, 325], [3300, 300], [3800, 262], [4200, 205], [4600, 0]],
    idleRpm: 800,
    inertia: 0.28,
    /** Friction torque at rest and its growth per rpm. This is what engine braking comes from. */
    frictionBase: 22,
    frictionPerRpm: 0.016,
  },

  transmission: {
    ratios: [3.6, 2.09, 1.49, 1.0, 0.69, 0.58],
    reverse: 3.1,
    finalDrive: 3.9,
    lowRange: 2.6,
    /** Highest gear used in low range. */
    lowRangeTopGear: 3,
    efficiency: 0.86,
    shiftTicks: 16,
    minTicksBetweenShifts: 40,
    /** Torque-converter capacity in Nm per (rad/s)^2, and its multiplication at stall. */
    converterCapacity: 0.0058,
    stallMultiplication: 1.85,
    lockupTorque: 460,
    /** Locking torque limits and slopes. The centre coupling behaves like a part-time 4x4 system. */
    centreLock: { slope: 420, max: 2600 },
    frontDiff: { slope: 40, max: 260 },
    rearDiff: { slope: 160, max: 1100 },
  },

  brakes: { front: 3300, rear: 1950, handbrake: 3600, absSlip: 0.24 },

  steering: {
    lock: 0.62,
    /** Lateral acceleration that full input aims for once speed limits the lock. */
    targetLateral: 6.8,
    slipAllowance: 0.1,
    rate: 1.15,
    returnRate: 1.7,
    /** Self-steer from caster, as a share of the front slip angle, with hands on and off the wheel. */
    casterHeld: 0.3,
    casterFree: 0.85,
  },

  /** Brakes the outer front wheel when the truck rotates faster than it is steered. High range only. */
  stability: { minSpeed: 6, tolerance: 0.14, gain: 9000, maxTorque: 2600, understeer: 0.0035 },

  pedals: { throttleRate: 2.8, throttleRelease: 7, brakeRate: 4.5, brakeRelease: 9 },
  /** Speed below which a held brake selects reverse, after a short pause. */
  gearChangeSpeed: 0.5,
  gearChangeTicks: 12,
  /** The transfer case only changes range below this speed. */
  rangeChangeSpeed: 6,

  /** Soft ground: metres dug per metre of wheelspin, and how far a wheel rolls to climb most of the way out. */
  digging: { rate: 0.028, settle: 0.05, climbOut: 1.1, resistance: 1.35 },

  /** The cable is a stiff spring that only pulls. Distances in metres, forces in newtons. */
  winch: {
    /** Longest cable that can be attached, and the length at which it lets go. */
    reach: 12,
    breakLength: 16,
    /** The drum stops here, which leaves the trucks a gap. */
    shortest: 4,
    reelSpeed: 0.6,
    stiffness: 60000,
    damping: 7500,
    stallForce: 18000,
    maxForce: 20000,
    anchorHeight: 0.28,
    anchorReach: 2.08,
    /** Height of ground that the cable may rest against before it counts as blocked. */
    crest: 0.35,
  },

  airDrag: 0.8,
  water: { dragPerMetre: 145, buoyancyPerMetre: 1500 },
  chassisFriction: 0.4,
} as const;

/** Static strut length on level ground, from the spring rate. */
export const STATIC_LENGTH = TUNING.suspension.droopLength - (TUNING.mass * 9.81) / 4 / TUNING.suspension.springRate;

/** Wheel order everywhere: front left, front right, rear left, rear right. Left is +X. */
export const WHEEL_POSITIONS = [
  { x: TUNING.trackWidth / 2, z: TUNING.wheelbase / 2 },
  { x: -TUNING.trackWidth / 2, z: TUNING.wheelbase / 2 },
  { x: TUNING.trackWidth / 2, z: -TUNING.wheelbase / 2 },
  { x: -TUNING.trackWidth / 2, z: -TUNING.wheelbase / 2 },
] as const;

/** Chassis compound collider, relative to the chassis origin. */
export const CHASSIS_BOXES = [
  { centre: { x: 0, y: 0.42, z: 0 }, half: { x: 0.8, y: 0.26, z: 2.02 } },
  { centre: { x: 0, y: 1.02, z: -0.6 }, half: { x: 0.7, y: 0.4, z: 1.24 } },
] as const;

/** Guards that stop the tyres passing sideways through trees, rocks and other trucks. */
export const WHEEL_GUARD = { x: 0.66, y: 0.1, radius: 0.29 } as const;

/** Stable fingerprint, so that peers with different handling refuse to play together. */
export function tuningHash(): string {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify([TUNING, CHASSIS_BOXES, WHEEL_GUARD])) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
