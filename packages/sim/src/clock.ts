export const STEP_SECONDS = 1 / 60;
export const MAX_CATCH_UP_STEPS = 5;

/** Absorbs floating-point residue so that ten seconds of frames yields exactly 600 ticks. */
const EPSILON = 1e-9;

/** Turns variable frame intervals into fixed simulation steps. */
export class FixedClock {
  private accumulator = 0;
  tick = 0;
  droppedSeconds = 0;
  readonly maxSteps: number;

  constructor(maxSteps = MAX_CATCH_UP_STEPS) {
    this.maxSteps = maxSteps;
  }

  /** Runs the steps owed for this frame and returns how many ran. */
  advance(elapsedSeconds: number, step: (tick: number) => void): number {
    this.accumulator += Math.max(0, elapsedSeconds);
    let steps = 0;
    while (this.accumulator >= STEP_SECONDS - EPSILON && steps < this.maxSteps) {
      this.accumulator = Math.max(0, this.accumulator - STEP_SECONDS);
      step(this.tick);
      this.tick++;
      steps++;
    }
    const owed = Math.floor((this.accumulator + EPSILON) / STEP_SECONDS);
    if (owed > 0) {
      this.droppedSeconds += owed * STEP_SECONDS;
      this.accumulator = Math.max(0, this.accumulator - owed * STEP_SECONDS);
    }
    return steps;
  }

  /** Blend factor between the previous and current poses. */
  get alpha(): number {
    return Math.min(1, this.accumulator / STEP_SECONDS);
  }

  /** Discards partial time, for example after a hidden tab resumes. */
  resync(skippedSeconds = 0): void {
    this.droppedSeconds += Math.max(0, skippedSeconds) + this.accumulator;
    this.accumulator = 0;
  }
}
