import type { ActionBody } from '@switchback/protocol';
import type { FixedClock, Roaming, SimWorld, Truck, TruckPose, TruckState } from '@switchback/sim';
import type { InputFrame } from './codec.ts';
import type { ExpeditionState } from './expedition.ts';
import type { TowNotice, TowState } from './towing.ts';
import type { BodyPose } from './tracks.ts';

/** One truck as the player sees it. */
export interface Actor {
  readonly slot: number;
  readonly local: boolean;
  /** Pose to draw this frame. */
  pose: TruckPose;
  /** Newest known simulation state, for speed, effects and progress. */
  state: TruckState;
  /** The simulated truck, or null while the actor is only interpolated. */
  truck: Truck | null;
  connected: boolean;
  /** True while the driver leans on the horn. */
  horn: boolean;
  /** Increases whenever the pose jumps, so that followers can snap with it. */
  jumps: number;
}

/** A running drive, either solo or in a shared room. */
export interface Drive {
  readonly sim: SimWorld;
  readonly clock: FixedClock;
  readonly slot: number;
  /** The newest tick that the local truck has been simulated to. */
  readonly tick: number;
  /** The timed run, as the owner of the simulation last described it. */
  readonly expedition: ExpeditionState;
  /** The tow that is asked for or attached, if any. */
  readonly tow: TowState | null;
  /** The local driver's truck, or null before the first server state arrives. */
  readonly truck: Truck | null;
  readonly actors: ReadonlyMap<number, Actor>;
  readonly barrels: readonly BodyPose[];
  /** Poses to draw, in the order of `sim.traffic.vehicles`. */
  readonly traffic: readonly BodyPose[];
  /** Present when the drive crosses a world that is larger than the physics can hold. */
  readonly roaming?: Roaming;
  /** How far all coordinates have moved since the last call, because the window followed the truck. Null when they have not. */
  takeShift?(): { x: number; z: number } | null;
  /** Runs the ticks owed for this frame, then updates every pose for display. */
  advance(dt: number, sample: (truck: Truck) => InputFrame): void;
  /** Asks for something to happen. The answer shows up in `expedition`, `tow` or a notice. */
  act(action: ActionBody): void;
  /** Hands over what has happened to a tow since the last call. */
  takeNotices(): TowNotice[];
  dispose(): void;
}
