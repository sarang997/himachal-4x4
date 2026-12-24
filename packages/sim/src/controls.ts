import { clamp } from './math.ts';

/** One tick of driver intent. Plain data, so it can be recorded, replayed and sent. */
export interface ControlInput {
  /** 0 to 1. */
  throttle: number;
  /** 0 to 1. Becomes reverse throttle once the truck has nearly stopped. */
  brake: number;
  /** -1 is full right, +1 is full left. */
  steer: number;
  handbrake: boolean;
  lowRange: boolean;
}

export const NEUTRAL_INPUT: Readonly<ControlInput> = Object.freeze({
  throttle: 0, brake: 0, steer: 0, handbrake: false, lowRange: false,
});

const finite = (v: number): number => (Number.isFinite(v) ? v : 0);

export function sanitizeInput(input: Readonly<ControlInput>): ControlInput {
  return {
    throttle: clamp(finite(input.throttle), 0, 1),
    brake: clamp(finite(input.brake), 0, 1),
    steer: clamp(finite(input.steer), -1, 1),
    handbrake: input.handbrake === true,
    lowRange: input.lowRange === true,
  };
}
