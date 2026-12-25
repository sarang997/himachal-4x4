import { hash2, lerp } from '@switchback/world';

/** Order of the close-up ground textures. */
export const DETAIL = { Turf: 0, Gravel: 1, Mud: 2, Rock: 3, Tarmac: 4 } as const;
export const DETAIL_LAYERS = 5;
export const DETAIL_SIZE = 512;

const wrap = (v: number, n: number): number => ((v % n) + n) % n;

/** Value noise that repeats every `period` lattice cells. */
function tiled(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const h = (a: number, b: number): number => hash2(wrap(a, period), wrap(b, period), seed);
  return lerp(lerp(h(ix, iy), h(ix + 1, iy), ux), lerp(h(ix, iy + 1), h(ix + 1, iy + 1), ux), uy);
}

function octaves(u: number, v: number, base: number, count: number, seed: number): number {
  let sum = 0;
  let total = 0;
  for (let o = 0, f = base, a = 1; o < count; o++, f *= 2, a *= 0.55) {
    sum += tiled(u * f, v * f, f, seed + o) * a;
    total += a;
  }
  return sum / total;
}

/** Nearest pebble: how far inside it the point is (0 at the rim, 1 in the middle) and its own shade. */
function pebble(u: number, v: number, cells: number, seed: number, out: { inside: number; shade: number }): void {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  out.inside = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const a = wrap(ix + i, cells);
      const b = wrap(iy + j, cells);
      const size = 0.24 + hash2(a, b, seed + 2) * 0.42;
      const dx = x - (ix + i + hash2(a, b, seed));
      const dy = y - (iy + j + hash2(a, b, seed + 1));
      const turn = hash2(a, b, seed + 3) * 1.6;
      const long = Math.abs(dx + dy * turn) / Math.sqrt(1 + turn * turn);
      const d = Math.sqrt((dx * dx + dy * dy) * 0.7 + long * long * 0.5) / size;
      const inside = 1 - d;
      if (inside > out.inside) {
        out.inside = inside;
        out.shade = hash2(a, b, seed + 4);
      }
    }
  }
}

/** How close a point is to the border between two irregular cells: 1 on it and 0 well inside. */
function crack(u: number, v: number, cells: number, seed: number, width: number): number {
  const x = (u + (octaves(u, v, 24, 2, seed + 5) - 0.5) * 0.05) * cells;
  const y = (v + (octaves(u, v, 24, 2, seed + 6) - 0.5) * 0.05) * cells;
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  let [first, second] = [9, 9];
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const [a, b] = [wrap(ix + i, cells), wrap(iy + j, cells)];
      const [dx, dy] = [x - (ix + i + hash2(a, b, seed)), y - (iy + j + hash2(a, b, seed + 1))];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < first) [first, second] = [d, first];
      else if (d < second) second = d;
    }
  }
  return Math.max(0, 1 - (second - first) / width);
}

/** Fallen blades of grass, each lying over the ones before. */
function scatterBlades(size: number): Float32Array {
  const out = new Float32Array(size * size).fill(0.12);
  const count = 15_000;
  for (let i = 0; i < count; i++) {
    const angle = hash2(i, 0, 11) * Math.PI;
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const length = (0.03 + hash2(i, 1, 11) * 0.05) * size;
    const level = 0.2 + (i / count) * 0.35 + hash2(i, 2, 11) * 0.45;
    const [x, y] = [hash2(i, 3, 11) * size, hash2(i, 4, 11) * size];
    const bend = (hash2(i, 5, 11) - 0.5) * 0.5;
    for (let s = 0; s < length; s++) {
      const curve = (s * s * bend) / length;
      const px = wrap(Math.floor(x + dx * s - dy * curve), size);
      const py = wrap(Math.floor(y + dy * s + dx * curve), size);
      const tone = level * (0.55 + (0.45 * s) / length);
      out[py * size + px] = tone;
      out[py * size + wrap(px + 1, size)] = tone * 0.86;
    }
  }
  return out;
}

/** Repeating close-up textures: brightness, normal X and Z, and height. One layer after another. */
export function bakeDetail(size = DETAIL_SIZE): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size * size * 4 * DETAIL_LAYERS);
  const relief = new Float32Array(size * size);
  const shade = new Float32Array(size * size);
  const big = { inside: 0, shade: 0 };
  const small = { inside: 0, shade: 0 };
  const blades = scatterBlades(size);
  const strength = [1.8, 2.2, 2.4, 5.2, 1.5];
  for (let layer = 0; layer < DETAIL_LAYERS; layer++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [u, v] = [x / size, y / size];
        const k = y * size + x;
        if (layer === DETAIL.Turf) {
          const stems = blades[k]!;
          const clumps = octaves(u, v, 10, 3, 16);
          relief[k] = stems * 0.55 + clumps * 0.45;
          shade[k] = 0.16 + stems * 0.42 + clumps * 0.46;
        } else if (layer === DETAIL.Gravel) {
          pebble(u, v, 40, 21, big);
          pebble(u, v, 104, 31, small);
          const grit = octaves(u, v, 64, 2, 41);
          const lump = Math.sqrt(Math.max(0, big.inside));
          const chip = Math.sqrt(Math.max(0, small.inside)) * 0.5;
          relief[k] = Math.max(lump, chip) * 0.8 + grit * 0.18;
          shade[k] = lump > chip ? 0.42 + big.shade * 0.26 + lump * 0.08 : chip > 0.05 ? 0.42 + small.shade * 0.22 : 0.4 + grit * 0.2;
        } else if (layer === DETAIL.Mud) {
          const broad = octaves(u, v, 7, 4, 51);
          const churn = 1 - Math.abs(octaves(u, v, 13, 3, 61) * 2 - 1);
          relief[k] = broad * 0.6 + churn * churn * 0.4;
          shade[k] = 0.3 + broad * 0.5 + churn * 0.12;
        } else if (layer === DETAIL.Tarmac) {
          // Stone chips in tar, with a net of cracks sunk into it.
          pebble(u, v, 128, 111, small);
          const chip = Math.sqrt(Math.max(0, small.inside));
          const grit = octaves(u, v, 128, 2, 121);
          const split = Math.max(crack(u, v, 7, 131, 0.045), crack(u, v, 17, 141, 0.06) * 0.8);
          relief[k] = Math.max(0, 0.46 + chip * 0.26 + grit * 0.2 - split * 0.6);
          shade[k] = 0.3 + (chip > 0.25 ? small.shade * 0.34 : 0.04) + grit * 0.26;
        } else {
          // Sharp ridges at every size, which read as broken faces and joints.
          let sum = 0;
          for (let o = 0, f = 4, a = 0.5; o < 6; o++, f *= 2, a *= 0.56) {
            const bend = tiled(u * f, v * f, f, 81 + o) * 0.5;
            const n = 1 - Math.abs(tiled(u * f + bend, v * f - bend, f, 71 + o) * 2 - 1);
            sum += n * n * a;
          }
          relief[k] = sum;
          shade[k] = 0.24 + sum * 0.5 + octaves(u, v, 60, 2, 91) * 0.16;
        }
      }
    }
    const force = strength[layer]! * (size / 512);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const k = y * size + x;
        const nx = (relief[y * size + wrap(x - 1, size)]! - relief[y * size + wrap(x + 1, size)]!) * force;
        const nz = (relief[wrap(y - 1, size) * size + x]! - relief[wrap(y + 1, size) * size + x]!) * force;
        const l = Math.sqrt(nx * nx + 1 + nz * nz);
        const o = (layer * size * size + k) * 4;
        out[o] = Math.min(255, Math.max(0, shade[k]! * 255));
        out[o + 1] = (nx / l) * 127 + 128;
        out[o + 2] = (nz / l) * 127 + 128;
        out[o + 3] = Math.min(255, relief[k]! * 255);
      }
    }
  }
  return out;
}
