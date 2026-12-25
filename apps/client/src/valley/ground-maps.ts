import { lerp, smoothstep, Surface, valueNoise, wild, type BoxProp, type ValleyData } from '@switchback/world';
import { bakeLanes } from './lanes.ts';

/** Direction to the sun as a unit vector. Shared by the light, the sky and the shadows baked here. */
export const SUN = (() => {
  const [x, y, z] = [0.7, 0.44, -0.5];
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l } as const;
})();

export interface GroundMaps {
  /** Texels a side. */
  readonly size: number;
  /** Gravel, mud (0.5 firm to 1 deep), wetness, and distance to the middle of the road over 8 m. */
  readonly cover: Uint8Array<ArrayBuffer>;
  /** Ground normal X and Z, sunlight past the hills, and sunlight past the trees. */
  readonly light: Uint8Array<ArrayBuffer>;
  /** Where the highway runs, as 16-bit floats. See lanes.ts. */
  readonly lanes: Uint16Array<ArrayBuffer>;
}

const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

/** One texel per terrain vertex: what the ground is made of, which way it faces and how much sun reaches it. */
export function bakeGroundMaps(data: ValleyData, size: number): GroundMaps {
  const { heights, surfaces, trailDistance, creek, props } = data;
  const half = (size - 1) / 2;
  const cover = new Uint8Array(size * size * 4);
  const light = new Uint8Array(size * size * 4);

  const wetness = (ix: number, iz: number, h: number): number => {
    const gap = Math.abs(iz - half - creek.z[ix]!) - creek.half[ix]!;
    if (gap > 14) return 0;
    const above = h - creek.level[ix]!;
    return 1 - smoothstep(0.05, 0.75, above);
  };
  for (let iz = 0; iz < size; iz++) {
    for (let ix = 0; ix < size; ix++) {
      const k = iz * size + ix;
      const s = surfaces[k];
      const h = heights[k]!;
      const o = k * 4;
      const muddy = s === Surface.Bog ? 1 : s === Surface.Mud ? 0.5 : 0;
      cover[o] = byte(s === Surface.Gravel || s === Surface.Tarmac ? 1 : 0);
      cover[o + 1] = byte(muddy);
      cover[o + 2] = byte(Math.max(wetness(ix, iz, h), muddy === 1 ? 0.9 : muddy * 0.7));
      cover[o + 3] = byte(trailDistance[k]! / 8);
      const west = heights[iz * size + Math.max(0, ix - 1)]!;
      const east = heights[iz * size + Math.min(size - 1, ix + 1)]!;
      const south = heights[Math.max(0, iz - 1) * size + ix]!;
      const north = heights[Math.min(size - 1, iz + 1) * size + ix]!;
      const [nx, nz] = [west - east, south - north];
      const l = Math.sqrt(nx * nx + 4 + nz * nz);
      light[o] = byte((nx / l) * 0.5 + 0.5);
      light[o + 1] = byte((nz / l) * 0.5 + 0.5);
    }
  }

  castHillShadows(heights, size, light);
  castTreeShadows(props, size, light);
  castBuildingShadows(props, heights, size, light);
  return { size, cover, light, lanes: bakeLanes(data.highway, size) };
}

/** Sweeps away from the sun, carrying the height of the shadow edge from row to row. */
function castHillShadows(heights: Float32Array, size: number, light: Uint8Array): void {
  // The sun is mostly along X, so step one column at a time from the sunny side.
  const drift = SUN.z / SUN.x;
  const drop = SUN.y / Math.abs(SUN.x);
  const way = Math.sign(SUN.x);
  let edge = new Float32Array(size).fill(-1e6);
  let next = new Float32Array(size);
  for (let step = 0; step < size; step++) {
    const ix = way > 0 ? size - 1 - step : step;
    for (let iz = 0; iz < size; iz++) {
      const from = iz + drift * way;
      const a = Math.floor(from);
      const t = from - a;
      const shade = a >= 0 && a + 1 < size ? lerp(edge[a]!, edge[a + 1]!, t) - drop : -1e6;
      const k = iz * size + ix;
      const h = heights[k]!;
      light[k * 4 + 2] = byte(1 - smoothstep(-0.4, 2.6, shade - h));
      next[iz] = Math.max(h, shade);
    }
    [edge, next] = [next, edge];
  }
}

/** Lays each crown's shadow on the ground as a soft wedge pointing away from the sun. */
function castTreeShadows(props: ValleyData['props'], size: number, light: Uint8Array): void {
  const half = (size - 1) / 2;
  const flat = Math.hypot(SUN.x, SUN.z);
  const [ax, az] = [-SUN.x / flat, -SUN.z / flat];
  const lit = new Float32Array(size * size).fill(1);
  for (const p of props) {
    if (p.kind !== 'tree') continue;
    const reach = (p.height * flat) / SUN.y;
    const width = p.height * (p.species === 1 ? 0.15 : 0.19);
    const [x, z] = [p.position.x + half, p.position.z + half];
    const [ex, ez] = [x + ax * reach, z + az * reach];
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(x, ex) - width)), Math.min(size - 1, Math.ceil(Math.max(x, ex) + width))];
    const [z0, z1] = [Math.max(0, Math.floor(Math.min(z, ez) - width)), Math.min(size - 1, Math.ceil(Math.max(z, ez) + width))];
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const along = ((ix - x) * ax + (iz - z) * az) / reach;
        if (along < -0.12 || along > 1) continue;
        const across = Math.abs((ix - x) * az - (iz - z) * ax);
        const crown = width * (along < 0.14 ? 0.55 + along * 3.2 : (1 - along) * 1.16) + 0.25;
        const shade = 0.82 * (1 - smoothstep(crown * 0.55, crown * 1.25, across));
        if (shade > 0) lit[iz * size + ix]! *= 1 - shade;
      }
    }
  }
  for (let k = 0; k < lit.length; k++) light[k * 4 + 3] = byte(lit[k]!);
}

/** Smallest thing beside the road whose shadow is worth keeping at a distance, by its half height and half width. */
const BULK = { tall: 0.9, wide: 0.7 } as const;

/** Darkens every texel from which a straight line to the sun meets a building. */
function castBuildingShadows(props: ValleyData['props'], heights: Float32Array, size: number, light: Uint8Array): void {
  const half = (size - 1) / 2;
  const boxes = props.filter((p): p is BoxProp => p.kind === 'box' && p.half.y > BULK.tall && Math.max(p.half.x, p.half.z) > BULK.wide);
  for (const { position: p, half: h, facing = { x: 0, z: 1 } } of boxes) {
    const flat = Math.hypot(SUN.x, SUN.z);
    const reach = Math.min(40, ((p.y + h.y) * flat) / SUN.y);
    const wide = Math.hypot(h.x, h.z) + 1;
    const [ex, ez] = [p.x - (SUN.x / flat) * reach, p.z - (SUN.z / flat) * reach];
    // The sun's direction in the box's own axes.
    const s = [SUN.x * facing.z - SUN.z * facing.x, SUN.y, SUN.x * facing.x + SUN.z * facing.z] as const;
    const size3 = [h.x, h.y, h.z] as const;
    for (let iz = Math.max(0, Math.floor(Math.min(p.z, ez) - wide + half)); iz <= Math.min(size - 1, Math.max(p.z, ez) + wide + half); iz++) {
      for (let ix = Math.max(0, Math.floor(Math.min(p.x, ex) - wide + half)); ix <= Math.min(size - 1, Math.max(p.x, ex) + wide + half); ix++) {
        const k = iz * size + ix;
        const [dx, dy, dz] = [ix - half - p.x, heights[k]! + 0.05 - p.y, iz - half - p.z];
        const o = [dx * facing.z - dz * facing.x, dy, dx * facing.x + dz * facing.z] as const;
        let [near, far] = [0, 1e9];
        for (let a = 0; a < 3; a++) {
          const [t0, t1] = [(-size3[a]! - o[a]!) / s[a]!, (size3[a]! - o[a]!) / s[a]!];
          near = Math.max(near, Math.min(t0, t1));
          far = Math.min(far, Math.max(t0, t1));
        }
        if (near < far) light[k * 4 + 3] = Math.min(light[k * 4 + 3]!, 30);
      }
    }
  }
}

export interface FarLand {
  readonly positions: Float32Array<ArrayBuffer>;
  readonly normals: Float32Array<ArrayBuffer>;
  readonly colours: Float32Array<ArrayBuffer>;
  readonly index: Uint32Array<ArrayBuffer>;
}

/** Mountains beyond the edge of the map, coarser with distance. Nothing can drive there. */
export function buildFarLand(mapSize: number): FarLand {
  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];
  const index: number[] = [];
  // Sharp ridgelines rise with distance from the map.
  const height = (x: number, z: number): number => {
    let h = wild(x, z);
    const wildness = smoothstep(540, 1300, Math.hypot(x, z));
    if (wildness > 0) {
      const bend = (valueNoise(x / 310, z / 310, 97) - 0.5) * 190;
      for (const [scale, tall, seed] of [[520, 210, 94], [210, 84, 95], [88, 34, 96]] as const) {
        const n = 1 - Math.abs(valueNoise((x * 0.8 + z * 0.6 + bend) / scale, (z * 0.8 - x * 0.6 - bend) / scale, seed) * 2 - 1);
        h += (n * n - 0.33) * tall * wildness;
      }
    }
    return h;
  };
  const ring = (inner: number, outer: number, cell: number, sink: number): void => {
    const n = (outer * 2) / cell;
    const first = positions.length / 3;
    const tuck = inner - cell;
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const [x, z] = [i * cell - outer, j * cell - outer];
        const y = height(x, z);
        const reach = Math.max(Math.abs(x), Math.abs(z));
        // The inner rim dives under the finer land that it meets.
        positions.push(x, reach < inner ? y - 60 : reach === inner ? y - sink : y, z);
        const e = cell * 0.5;
        const [nx, nz] = [height(x - e, z) - height(x + e, z), height(x, z - e) - height(x, z + e)];
        const l = Math.hypot(nx, 2 * e, nz);
        normals.push(nx / l, (2 * e) / l, nz / l);
        const steep = Math.hypot(nx, nz) / (2 * e);
        const rock = smoothstep(0.62, 0.95, steep + (valueNoise(x / 40, z / 40, 91) - 0.5) * 0.35) * 0.85 + smoothstep(280, 400, y) * 0.8;
        const wood = 0.55 + valueNoise(x / 55, z / 55, 92) * 0.7;
        const mix = Math.min(1, rock);
        const snow = smoothstep(430, 520, y + (valueNoise(x / 30, z / 30, 93) - 0.5) * 70) * (1 - smoothstep(0.7, 1.3, steep));
        colours.push(
          lerp(lerp(0.050 * wood, 0.20, mix), 0.78, snow), lerp(lerp(0.075 * wood, 0.185, mix), 0.80, snow), lerp(lerp(0.036 * wood, 0.165, mix), 0.86, snow),
        );
      }
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = Math.min(Math.abs(i * cell - outer), Math.abs((i + 1) * cell - outer));
        const z = Math.min(Math.abs(j * cell - outer), Math.abs((j + 1) * cell - outer));
        if (Math.max(x, z) < tuck) continue;
        const a = first + j * (n + 1) + i;
        const b = a + n + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  };
  ring(mapSize / 2, 1536, 32, 0.6);
  ring(1536, 4608, 128, 6);
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), colours: Float32Array.from(colours), index: Uint32Array.from(index),
  };
}
