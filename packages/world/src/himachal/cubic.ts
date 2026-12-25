/** Smooth height between the samples of a grid, passing exactly through each one. Uses only sums and products, so every machine agrees. */
export function cubic(values: Float32Array, width: number, height: number, u: number, v: number): number {
  const i = Math.min(width - 2, Math.max(0, Math.floor(u)));
  const j = Math.min(height - 2, Math.max(0, Math.floor(v)));
  const f = Math.min(1, Math.max(0, u - i));
  const g = Math.min(1, Math.max(0, v - j));
  const i0 = i > 0 ? i - 1 : 0;
  const i3 = i + 2 < width ? i + 2 : width - 1;
  const j0 = (j > 0 ? j - 1 : 0) * width;
  const j1 = j * width;
  const j2 = j1 + width;
  const j3 = (j + 2 < height ? j + 2 : height - 1) * width;
  const f2 = f * f;
  const f3 = f2 * f;
  const a0 = -0.5 * f + f2 - 0.5 * f3;
  const a1 = 1 - 2.5 * f2 + 1.5 * f3;
  const a2 = 0.5 * f + 2 * f2 - 1.5 * f3;
  const a3 = -0.5 * f2 + 0.5 * f3;
  const g2 = g * g;
  const g3 = g2 * g;
  const p = values[j0 + i0]! * a0 + values[j0 + i]! * a1 + values[j0 + i + 1]! * a2 + values[j0 + i3]! * a3;
  const q = values[j1 + i0]! * a0 + values[j1 + i]! * a1 + values[j1 + i + 1]! * a2 + values[j1 + i3]! * a3;
  const r = values[j2 + i0]! * a0 + values[j2 + i]! * a1 + values[j2 + i + 1]! * a2 + values[j2 + i3]! * a3;
  const s = values[j3 + i0]! * a0 + values[j3 + i]! * a1 + values[j3 + i + 1]! * a2 + values[j3 + i3]! * a3;
  return p * (-0.5 * g + g2 - 0.5 * g3) + q * (1 - 2.5 * g2 + 1.5 * g3) + r * (0.5 * g + 2 * g2 - 1.5 * g3) + s * (-0.5 * g2 + 0.5 * g3);
}
