import { CHUNK_SIZE } from '@switchback/world';

/** Metres between vertices at each level of detail, finest first. */
export const SPACING = [1, 2, 4] as const;
export type Level = 0 | 1 | 2;
export const COARSEST: Level = 2;

/** How many times coarser each neighbour is, in the order -X, +X, -Z, +Z. */
export type EdgeRatios = readonly [number, number, number, number];

/** World-space positions for one tile, sampled from the shared height grid so that neighbours agree on their common edge. */
export function buildChunkPositions(heights: Float32Array, cells: number, cx: number, cz: number, level: Level): Float32Array {
  const spacing = SPACING[level];
  const n = CHUNK_SIZE / spacing + 1;
  const half = cells / 2;
  const out = new Float32Array(n * n * 3);
  let k = 0;
  for (let j = 0; j < n; j++) {
    const iz = cz * CHUNK_SIZE + j * spacing;
    for (let i = 0; i < n; i++) {
      const ix = cx * CHUNK_SIZE + i * spacing;
      out[k++] = ix - half;
      out[k++] = heights[iz * (cells + 1) + ix]!;
      out[k++] = iz - half;
    }
  }
  return out;
}

/**
 * Triangles for a tile, split along the same diagonal as the collision surface. On an edge shared with a
 * coarser neighbour, vertices are pulled onto the neighbour's, so that the two surfaces meet without gaps.
 */
export function buildChunkIndex(level: Level, [west, east, south, north]: EdgeRatios): Uint16Array {
  const last = CHUNK_SIZE / SPACING[level];
  const n = last + 1;
  const vertex = (i: number, j: number): number => {
    if (i === 0) j -= j % west;
    else if (i === last) j -= j % east;
    if (j === 0) i -= i % south;
    else if (j === last) i -= i % north;
    return j * n + i;
  };
  const out: number[] = [];
  const add = (a: number, b: number, c: number): void => {
    if (a !== b && b !== c && a !== c) out.push(a, b, c);
  };
  for (let j = 0; j < last; j++) {
    for (let i = 0; i < last; i++) {
      const [a, b, c, d] = [vertex(i, j), vertex(i, j + 1), vertex(i + 1, j), vertex(i + 1, j + 1)];
      if (i === last - 1 && j === last - 1 && east > 1 && north > 1) {
        // Both outer corners have moved away, so the usual diagonal would fold over itself.
        add(a, b, d);
        add(a, d, c);
      } else {
        add(a, b, c);
        add(c, b, d);
      }
    }
  }
  return Uint16Array.from(out);
}
