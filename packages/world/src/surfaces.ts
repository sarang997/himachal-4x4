export const Surface = { Gravel: 0, Grass: 1, Mud: 2, Water: 3, Timber: 4, Rock: 5, Bog: 6 } as const;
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
  [Surface.Rock]: { name: 'rock', grip: 0.92, slideGrip: 0.84, peakSlip: 0.11, peakAngle: 0.15, rollingResistance: 0.015, plough: 0, sink: 0 },
};
