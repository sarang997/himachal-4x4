import { describe, expect, it } from 'vitest';
import { chooseGear, engineTorque, frictionCurve, stepTyre, TUNING } from '@switchback/sim';
import { Surface, SURFACES } from '@switchback/world';

const steady = (slipX: number, slipY: number, roll: number, load = 4400, surface: 0 | 2 | 5 = Surface.Gravel) => {
  const patch = { ux: 0, uy: 0, fx: 0, fy: 0, slip: 0, stiffness: 0 };
  for (let i = 0; i < 2000; i++) stepTyre(patch, SURFACES[surface], load, slipX, slipY, roll, 1 / 360);
  return patch;
};

describe('tyre', () => {
  it('peaks at the stated slip and then falls to sliding friction', () => {
    expect(frictionCurve(0, 0.8)).toBe(0);
    expect(frictionCurve(1, 0.8)).toBeCloseTo(1, 6);
    expect(frictionCurve(0.5, 0.8)).toBeLessThan(1);
    expect(frictionCurve(30, 0.8)).toBeCloseTo(0.8, 2);
  });

  it('gives peak grip along the wheel at the peak slip ratio of the surface', () => {
    const g = SURFACES[Surface.Gravel];
    const force = (k: number): number => steady(10 * k, 0, 10).fx;
    expect(force(g.peakSlip)).toBeCloseTo(g.grip * 4400, -2);
    expect(force(g.peakSlip / 4)).toBeLessThan(force(g.peakSlip));
    expect(force(g.peakSlip * 4)).toBeLessThan(force(g.peakSlip));
  });

  it('shares one friction budget between driving and cornering', () => {
    const both = steady(3, 3, 10);
    const limit = SURFACES[Surface.Gravel].grip * 4400 * 1.01;
    expect(Math.hypot(both.fx, both.fy)).toBeLessThanOrEqual(limit);
    expect(both.fy).toBeLessThan(steady(0, 3, 10).fy);
  });

  it('gains less than proportional grip as load rises', () => {
    const light = steady(0, 4, 10, 3000).fy / 3000;
    const heavy = steady(0, 4, 10, 8000).fy / 8000;
    expect(heavy).toBeLessThan(light);
  });

  it('produces nothing in the air', () => {
    expect(steady(5, 5, 10, 0)).toMatchObject({ fx: 0, fy: 0 });
  });
});

describe('drivetrain', () => {
  it('follows the torque curve and runs out at the limiter', () => {
    expect(engineTorque(2200)).toBe(325);
    expect(engineTorque(4000)).toBeLessThan(engineTorque(3300));
    expect(engineTorque(4700)).toBe(0);
  });

  it('never picks a gear that immediately shifts back', () => {
    const ratios = TUNING.transmission.ratios;
    for (const low of [false, true]) {
      for (const throttle of [0, 0.3, 0.6, 1]) {
        for (let gear = 1; gear < (low ? 3 : 6); gear++) {
          for (let rpm = 800; rpm < 4600; rpm += 50) {
            const w = (rpm * Math.PI) / 30;
            if (chooseGear(gear, w, throttle, low, false) !== gear + 1) continue;
            const after = (w * ratios[gear]!) / ratios[gear - 1]!;
            expect(chooseGear(gear + 1, after, throttle, low, false), `gear ${gear}, ${rpm} rpm, throttle ${throttle}, low ${low}`).not.toBe(gear);
          }
        }
      }
    }
  });
});
