import { describe, expect, it } from 'vitest';
import { FixedClock, NEUTRAL_INPUT, scriptedInput, STEP_SECONDS } from '@switchback/sim';
import { rig } from './helpers.ts';

describe('FixedClock', () => {
  it.each([30, 60, 120])('advances exactly 600 ticks in ten seconds at %i FPS', (fps) => {
    const clock = new FixedClock();
    for (let i = 0; i < fps * 10; i++) clock.advance(1 / fps, () => {});
    expect(clock.tick).toBe(600);
    expect(clock.droppedSeconds).toBe(0);
  });

  it('caps catch-up at five steps and records the time it dropped', () => {
    const clock = new FixedClock();
    expect(clock.advance(1, () => {})).toBe(5);
    expect(clock.droppedSeconds).toBeCloseTo(1 - 5 * STEP_SECONDS, 6);
    expect(clock.advance(STEP_SECONDS, () => {})).toBe(1);
  });

  it('forgets partial time on resync', () => {
    const clock = new FixedClock();
    clock.advance(STEP_SECONDS * 0.9, () => {});
    clock.resync(30);
    expect(clock.alpha).toBe(0);
    expect(clock.droppedSeconds).toBeGreaterThan(30);
  });
});

describe('render-rate independence', () => {
  it('ends in an identical state for identical tick-indexed inputs at 30, 60 and 120 FPS', async () => {
    const finals = [];
    for (const fps of [30, 60, 120]) {
      const { world, truck } = await rig();
      const clock = new FixedClock();
      for (let i = 0; i < fps * 18; i++) {
        clock.advance(1 / fps, (tick) => world.step(new Map([['t', scriptedInput(tick) ?? NEUTRAL_INPUT]])));
      }
      expect(clock.tick).toBe(18 * 60);
      finals.push(truck.captureState());
      world.dispose();
    }
    expect(finals[1]).toEqual(finals[0]);
    expect(finals[2]).toEqual(finals[0]);
    expect(Math.hypot(finals[0]![0]! + 2.5, finals[0]![2]! + 45)).toBeGreaterThan(5);
  });
});
