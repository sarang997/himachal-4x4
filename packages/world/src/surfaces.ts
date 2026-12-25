export const Surface = { Gravel: 0, Grass: 1, Mud: 2, Water: 3, Timber: 4, Rock: 5, Bog: 6, Tarmac: 7, Soil: 8, Sand: 9, Snow: 10, Slush: 11, WetTarmac: 12, Ice: 13 } as const;
export type SurfaceId = (typeof Surface)[keyof typeof Surface];

/** Tyre behaviour on one surface. Loose ground peaks late and falls off little. */
export interface SurfaceProperties {
  readonly name: string;
  /** Peak friction coefficient at nominal load. */
  readonly grip: number;
  /** Share of peak grip that remains when the tyre slides outright. */
  readonly slideGrip: number;
  /** Slip ratio at peak longitudinal grip. */
  readonly peakSlip: number;
  /** Tangent of the slip angle at peak lateral grip. */
  readonly peakAngle: number;
  /** Rolling resistance as a fraction of wheel load. */
  readonly rollingResistance: number;
  /** Force needed to plough through soft ground, as a fraction of wheel load. Momentum carries a truck over what its engine cannot. */
  readonly plough: number;
  /** Metres that a wheel can dig itself in by spinning. */
  readonly sink: number;
}

export const SURFACES: Readonly<Record<SurfaceId, SurfaceProperties>> = {
  [Surface.Gravel]: { name: 'gravel', grip: 0.78, slideGrip: 0.86, peakSlip: 0.18, peakAngle: 0.2, rollingResistance: 0.02, plough: 0, sink: 0 },
  [Surface.Grass]: { name: 'grass', grip: 0.62, slideGrip: 0.8, peakSlip: 0.16, peakAngle: 0.2, rollingResistance: 0.045, plough: 0, sink: 0 },
  [Surface.Mud]: { name: 'mud', grip: 0.42, slideGrip: 0.95, peakSlip: 0.45, peakAngle: 0.38, rollingResistance: 0.14, plough: 0, sink: 0 },
  [Surface.Bog]: { name: 'deep mud', grip: 0.34, slideGrip: 0.95, peakSlip: 0.5, peakAngle: 0.42, rollingResistance: 0.1, plough: 0.35, sink: 0.24 },
  [Surface.Water]: { name: 'creek bed', grip: 0.55, slideGrip: 0.85, peakSlip: 0.22, peakAngle: 0.22, rollingResistance: 0.04, plough: 0, sink: 0 },
  [Surface.Timber]: { name: 'timber', grip: 0.68, slideGrip: 0.78, peakSlip: 0.11, peakAngle: 0.15, rollingResistance: 0.015, plough: 0, sink: 0 },
  [Surface.Tarmac]: { name: 'tarmac', grip: 1, slideGrip: 0.78, peakSlip: 0.11, peakAngle: 0.14, rollingResistance: 0.012, plough: 0, sink: 0 },
  [Surface.Soil]: { name: 'earth', grip: 0.66, slideGrip: 0.86, peakSlip: 0.2, peakAngle: 0.22, rollingResistance: 0.05, plough: 0, sink: 0 },
  [Surface.Sand]: { name: 'river sand', grip: 0.55, slideGrip: 0.94, peakSlip: 0.36, peakAngle: 0.32, rollingResistance: 0.11, plough: 0, sink: 0 },
  [Surface.Snow]: { name: 'snow', grip: 0.36, slideGrip: 0.86, peakSlip: 0.22, peakAngle: 0.24, rollingResistance: 0.06, plough: 0, sink: 0 },
  [Surface.Slush]: { name: 'slush', grip: 0.4, slideGrip: 0.9, peakSlip: 0.24, peakAngle: 0.26, rollingResistance: 0.09, plough: 0, sink: 0 },
  [Surface.WetTarmac]: { name: 'wet tarmac', grip: 0.76, slideGrip: 0.74, peakSlip: 0.1, peakAngle: 0.13, rollingResistance: 0.016, plough: 0, sink: 0 },
  [Surface.Ice]: { name: 'ice', grip: 0.17, slideGrip: 0.8, peakSlip: 0.06, peakAngle: 0.08, rollingResistance: 0.012, plough: 0, sink: 0 },
  [Surface.Rock]: { name: 'rock', grip: 0.92, slideGrip: 0.84, peakSlip: 0.11, peakAngle: 0.15, rollingResistance: 0.015, plough: 0, sink: 0 },
};
