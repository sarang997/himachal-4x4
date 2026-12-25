import { smoothstep, valueNoise } from '../noise.ts';

/** Real metres above the sea for a height in the game. */
export const REAL_HEIGHT = 5;

/** 1 in the high deserts of Spiti and Lahaul, which the mountains shelter from rain, and 0 on the green side. */
export function drynessAt(x: number, z: number): number {
  const divide = -22300 + (x > 0 ? x * 0.72 : x * 0.3);
  return smoothstep(-400, 1900, divide - z);
}

/**
 * How snowy a place is, as the real altitude that it counts as. Snow holds longer on slopes that face north, lies in
 * patches, and slides off cliffs. `north` is the share of the slope that faces north.
 */
export function snowiness(y: number, slope: number, north: number, x: number, z: number): number {
  const patchy = (valueNoise(x * 0.013, z * 0.013, 401) - 0.5) * 520 + (valueNoise(x * 0.071, z * 0.071, 402) - 0.5) * 260;
  // Little snow crosses the mountains into Spiti.
  return y * REAL_HEIGHT + patchy + north * 420 - smoothstep(0.95, 1.5, slope) * 1600 - drynessAt(x, z) * 1450;
}

/** Share of the ground that is white where snow stays above `line`, a real altitude. */
export const snowCover = (snowy: number, line: number): number => smoothstep(line - 110, line + 170, snowy);

/** Metres of snow that the ploughs leave standing beside a road. It is deepest on the last climb to the Rohtang Pass. */
export function driftBeside(x: number, z: number, y: number, along: number): number {
  const real = y * REAL_HEIGHT - drynessAt(x, z) * 900;
  const uneven = valueNoise(along * 0.021, 3.7, 405) * 0.75 + valueNoise(along * 0.11, 8.1, 406) * 0.25;
  return smoothstep(3380, 3800, real) * (0.5 + uneven * 4.4);
}
