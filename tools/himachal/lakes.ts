/** Still water: reservoirs and mountain lakes, found where the land cover says water and the ground is level. */
import type { Ground } from './ground.ts';
import { GRID } from './raster.ts';

export interface Lake { readonly level: number; readonly cells: number; readonly x: number; readonly z: number }

const WATER = 80;

/** Returns a lake number for every grid cell, counted from 1, and lowers the ground under each. */
export function sinkLakes(ground: Ground, land: Uint8Array): { lakes: Lake[]; mask: Uint16Array } {
  const { width, x0, z0 } = ground.grid;
  const h = ground.heights;
  const seen = new Uint8Array(land.length);
  const mask = new Uint16Array(land.length);
  const lakes: Lake[] = [];
  for (let start = 0; start < land.length; start++) {
    if (land[start] !== WATER || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k]!;
      const i = c % width;
      for (const d of [i > 0 ? -1 : 0, i < width - 1 ? 1 : 0, -width, width]) {
        const next = c + d;
        // Follow the surface, not a river running down into it.
        if (d === 0 || next < 0 || next >= land.length || seen[next] || land[next] !== WATER || Math.abs(h[next]! - h[c]!) > 0.7) continue;
        seen[next] = 1;
        cells.push(next);
      }
    }
    if (cells.length < 14) continue;
    const sorted = cells.map((c) => h[c]!).sort((a, b) => a - b);
    const q = (f: number): number => sorted[Math.floor((sorted.length - 1) * f)]!;
    // Most of a lake lies at one height. A river slopes.
    if (q(0.8) - q(0.15) > 1.1) continue;
    const level = q(0.5);
    const number = lakes.length + 1;
    let [sx, sz] = [0, 0];
    for (const c of cells) {
      mask[c] = number;
      sx += c % width;
      sz += Math.floor(c / width);
    }
    lakes.push({ level, cells: cells.length, x: x0 + (sx / cells.length) * GRID, z: z0 + (sz / cells.length) * GRID });
  }
  // Depth grows away from the shore.
  let reach = new Float32Array(land.length).fill(0);
  for (let pass = 1; pass <= 5; pass++) {
    const next = Float32Array.from(reach);
    for (let c = width; c < land.length - width; c++) {
      if (!mask[c]) continue;
      if (mask[c - 1] && mask[c + 1] && mask[c - width] && mask[c + width] && Math.min(reach[c - 1]!, reach[c + 1]!, reach[c - width]!, reach[c + width]!) >= pass - 1) next[c] = pass;
    }
    reach = next;
  }
  for (let c = 0; c < land.length; c++) if (mask[c]) h[c] = lakes[mask[c]! - 1]!.level - 0.9 - reach[c]! * 1.5;
  // Land beside a lake must stand above it.
  for (let c = width + 1; c < land.length - width - 1; c++) {
    if (mask[c]) continue;
    for (const d of [-1, 1, -width, width, -width - 1, -width + 1, width - 1, width + 1]) {
      const lake = mask[c + d];
      if (lake) h[c] = Math.max(h[c]!, lakes[lake - 1]!.level + 0.8);
    }
  }
  return { lakes, mask };
}
