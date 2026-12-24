import { SURFACES } from './surfaces.ts';
import type { GameMap } from './types.ts';

/**
 * Exact height of the collision surface, including triangle interiors. Each cell is split along
 * the diagonal from (x+1, z) to (x, z+1), matching both Rapier's heightfield and the render mesh.
 */
export function heightAt(map: Pick<GameMap, 'size' | 'cellSize' | 'cells' | 'heights'>, x: number, z: number): number {
  const gx = (x + map.size / 2) / map.cellSize;
  const gz = (z + map.size / 2) / map.cellSize;
  const ix = Math.min(map.cells - 1, Math.max(0, Math.floor(gx)));
  const iz = Math.min(map.cells - 1, Math.max(0, Math.floor(gz)));
  const fx = Math.min(1, Math.max(0, gx - ix));
  const fz = Math.min(1, Math.max(0, gz - iz));
  const stride = map.cells + 1;
  const h = map.heights;
  const h00 = h[iz * stride + ix]!;
  const h10 = h[iz * stride + ix + 1]!;
  const h01 = h[(iz + 1) * stride + ix]!;
  const h11 = h[(iz + 1) * stride + ix + 1]!;
  if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
}

const checksums = new WeakMap<GameMap, string>();

/** Fingerprint of every height, plus the surfaces sampled across the map. Peers whose ground differs must not share a simulation. */
export function terrainChecksum(map: GameMap): string {
  const known = checksums.get(map);
  if (known) return known;
  const words = new Uint32Array(map.heights.buffer, map.heights.byteOffset, map.heights.length);
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i]!, 0x01000193);
  const step = map.size / 128;
  for (let z = 1 - map.size / 2; z < map.size / 2; z += step) {
    for (let x = 1 - map.size / 2; x < map.size / 2; x += step) h = Math.imul(h ^ map.surfaceAt(x, z), 0x01000193);
  }
  for (const c of JSON.stringify([SURFACES, map.props.length])) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  const sum = (h >>> 0).toString(16).padStart(8, '0');
  checksums.set(map, sum);
  return sum;
}
