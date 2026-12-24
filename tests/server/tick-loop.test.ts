import { describe, expect, it } from 'vitest';
import { percentile, TickLoop } from '../../apps/server/src/tick-loop.ts';

describe('server TickLoop', () => {
  it('tracks wall-clock time exactly, however irregular the wake-ups', () => {
    let now = 0;
    let steps = 0;
    const loop = new TickLoop(60, () => steps++, { now: () => now });
    for (let i = 0; now < 10_000; i++) {
      now = Math.min(10_000, now + [3, 21, 16, 40, 9][i % 5]!);
      loop.pump();
    }
    expect(steps).toBe(600);
    expect(loop.stats()).toMatchObject({ tick: 600, backlogTicks: 0, droppedTicks: 0 });
  });

  it('reports backlog and drops ticks beyond the burst limit', () => {
    let now = 0;
    const loop = new TickLoop(60, () => {}, { now: () => now, maxBurst: 15 });
    now = 1000;
    expect(loop.stats().backlogTicks).toBe(60);
    loop.pump();
    expect(loop.stats()).toMatchObject({ tick: 15, backlogTicks: 0, droppedTicks: 45 });
  });

  it('computes nearest-rank percentiles', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect([percentile(values, 0.5), percentile(values, 0.95), percentile(values, 0.99), percentile([], 0.5)]).toEqual([50, 95, 99, 0]);
  });
});
