import type { Highway } from '@switchback/world';

/** Metres either side of the road that the lane map covers. */
const REACH = 10;
/** Metres from the start of one centre dash to the next. */
export const DASH = 9;
/** Stored where there is no road. */
const NOWHERE = -9;

const float = new Float32Array(1);
const bits = new Uint32Array(float.buffer);

/** Rounds to a 16-bit float. Good for values between 0.0001 and 60000. */
function half(v: number): number {
  float[0] = v;
  const b = bits[0]!;
  const sign = (b >>> 16) & 0x8000;
  const exponent = ((b >>> 23) & 255) - 112;
  if (exponent <= 0) return sign;
  return sign | ((exponent << 10) + (((b & 0x7fffff) + 0x1000) >>> 13));
}

/**
 * Where the highway runs, one texel per terrain vertex: metres left of its middle, then a wave that repeats with every
 * centre dash. Both change evenly from texel to texel, so lines painted from them stay sharp close up.
 */
export function bakeLanes({ road, portals, bridge }: Highway, size: number): Uint16Array<ArrayBuffer> {
  const middle = (size - 1) / 2;
  const out = new Uint16Array(size * size * 2);
  const nearest = new Float32Array(size * size).fill(REACH);
  const nowhere = half(NOWHERE);
  for (let k = 0; k < size * size; k++) out[k * 2 + 1] = nowhere;
  const last = road.count - 1;
  for (let i = Math.max(1, portals[0] - 3); i <= Math.min(last - 1, portals[1] + 3); i++) {
    // The bridge deck is drawn on its own, above the creek.
    if (i > bridge[0] && i < bridge[1]) continue;
    const [x, z] = [road.x[i]!, road.z[i]!];
    const [dx, dz] = [road.x[i + 1]! - road.x[i - 1]!, road.z[i + 1]! - road.z[i - 1]!];
    const l = Math.hypot(dx, dz);
    const [hx, hz] = [dx / l, dz / l];
    for (let iz = Math.max(0, Math.ceil(z + middle - REACH)); iz <= Math.min(size - 1, z + middle + REACH); iz++) {
      for (let ix = Math.max(0, Math.ceil(x + middle - REACH)); ix <= Math.min(size - 1, x + middle + REACH); ix++) {
        const [ox, oz] = [ix - middle - x, iz - middle - z];
        const d = Math.hypot(ox, oz);
        const k = iz * size + ix;
        if (d >= nearest[k]!) continue;
        const along = ox * hx + oz * hz;
        // Past either end of a stretch only what lies beside it counts.
        if (Math.abs(along) > 1.2) continue;
        nearest[k] = d;
        const aside = ox * hz - oz * hx;
        out[k * 2] = half(aside);
        out[k * 2 + 1] = half(Math.cos(((i + along) * road.step * 2 * Math.PI) / DASH));
      }
    }
  }
  return out;
}
