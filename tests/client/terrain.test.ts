import { describe, expect, it } from 'vitest';
import { CHUNK_SIZE, getMap, hash2, heightAt } from '@switchback/world';
import { buildChunkIndex, buildChunkPositions, SPACING, type EdgeRatios, type Level } from '../../apps/client/src/valley/chunk-mesh.ts';
import type { TileBuilder } from '../../apps/client/src/valley/builder.ts';
import { TerrainStreamer } from '../../apps/client/src/valley/terrain-streamer.ts';

const valley = getMap('valley')!;
const side = valley.size / CHUNK_SIZE;
/** Nothing is drawn here, so the material is never touched. */
const NO_MATERIAL = {} as ConstructorParameters<typeof TerrainStreamer>[2];
const LEVELS: readonly Level[] = [0, 1, 2];

interface Tile { level: Level; ratios: EdgeRatios; positions: Float32Array; index: Uint16Array }

/** Border points that a tile's triangles really use, as "along:height". */
function border(tile: Tile, axis: 0 | 2, at: number): Set<string> {
  const used = new Set<string>();
  for (const v of tile.index) {
    if (tile.positions[v * 3 + axis] !== at) continue;
    used.add(`${tile.positions[v * 3 + (2 - axis)]}:${tile.positions[v * 3 + 1]}`);
  }
  return used;
}

describe('terrain tiles', () => {
  it('covers its square exactly once for every combination of neighbours', () => {
    for (const level of LEVELS) {
      const positions = buildChunkPositions(valley.heights, valley.cells, 3, 4, level);
      const coarser = [1, 2, 4].filter((r) => SPACING[level] * r <= 4);
      for (const w of coarser) for (const e of coarser) for (const s of coarser) for (const n of coarser) {
        const index = buildChunkIndex(level, [w, e, s, n]);
        let area = 0;
        let flipped = 0;
        for (let i = 0; i < index.length; i += 3) {
          const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3];
          const twice = (positions[b + 2]! - positions[a + 2]!) * (positions[c]! - positions[a]!) - (positions[b]! - positions[a]!) * (positions[c + 2]! - positions[a + 2]!);
          if (twice <= 0) flipped++;
          area += twice / 2;
        }
        expect(flipped).toBe(0);
        expect(area).toBe(CHUNK_SIZE * CHUNK_SIZE);
      }
    }
  });

  it('draws the collision surface exactly at full detail, including inside triangles', () => {
    let worst = 0;
    for (let t = 0; t < 12; t++) {
      const [cx, cz] = [Math.floor(hash2(t, 1, 3) * side), Math.floor(hash2(t, 2, 3) * side)];
      const p = buildChunkPositions(valley.heights, valley.cells, cx, cz, 0);
      const index = buildChunkIndex(0, [1, 1, 1, 1]);
      for (let i = 0; i < index.length; i += 3) {
        const [u, v] = [hash2(i, t, 4) * 0.5, hash2(i, t, 5) * 0.5];
        const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3];
        const mix = (k: number): number => p[a + k]! * (1 - u - v) + p[b + k]! * u + p[c + k]! * v;
        worst = Math.max(worst, Math.abs(mix(1) - heightAt(valley, mix(0), mix(2))));
      }
    }
    expect(worst).toBeLessThan(1e-4);
  });
});

/** Builds tiles at once or on demand, in place of the worker. */
class FakeBuilder {
  readonly held: (() => void)[] = [];
  hold = false;
  built = 0;

  build(cx: number, cz: number, level: Level): Promise<Float32Array> {
    this.built++;
    const positions = buildChunkPositions(valley.heights, valley.cells, cx, cz, level);
    if (!this.hold) return Promise.resolve(positions);
    return new Promise((resolve) => { this.held.push(() => resolve(positions)); });
  }
}

const at = (x: number, z: number) => ({ x, y: 0, z });
const settle = (): Promise<void> => new Promise((done) => { setImmediate(done); });

async function streamer(): Promise<{ terrain: TerrainStreamer; builder: FakeBuilder }> {
  const builder = new FakeBuilder();
  const terrain = new TerrainStreamer(valley.size, builder as unknown as TileBuilder, NO_MATERIAL);
  await terrain.prepare(at(60, -400));
  return { terrain, builder };
}

/** Every shared edge must use the same points on both sides, or there would be a gap. */
function expectSealed(terrain: TerrainStreamer): void {
  for (let cz = 0; cz < side; cz++) {
    for (let cx = 0; cx < side; cx++) {
      const tile = terrain.inspect(cx, cz);
      if (cx + 1 < side) {
        const seam = (cx + 1) * CHUNK_SIZE - valley.size / 2;
        expect(border(tile, 0, seam)).toEqual(border(terrain.inspect(cx + 1, cz), 0, seam));
      }
      if (cz + 1 < side) {
        const seam = (cz + 1) * CHUNK_SIZE - valley.size / 2;
        expect(border(tile, 2, seam)).toEqual(border(terrain.inspect(cx, cz + 1), 2, seam));
      }
    }
  }
}

describe('terrain streaming', () => {
  it('leaves no gap between tiles of different detail', async () => {
    const { terrain } = await streamer();
    expectSealed(terrain);
    let now = 0;
    for (const [x, z] of [[-10, -160], [300, 20], [-240, 156], [250, 288]] as const) {
      for (let i = 0; i < 60; i++) {
        terrain.update(at(x, z), at(0, 0), (now += 0.05));
        await settle();
      }
      expectSealed(terrain);
    }
  });

  it('keeps the old detail on screen until the new one arrives', async () => {
    const { terrain, builder } = await streamer();
    builder.hold = true;
    const far = at(-300, 300);
    const [cx, cz] = [Math.floor((far.x + 512) / CHUNK_SIZE), Math.floor((far.z + 512) / CHUNK_SIZE)];
    for (let i = 0; i < 20; i++) terrain.update(far, at(0, 0), i * 0.05);
    expect(terrain.inspect(cx, cz).level).toBe(2);
    expect(terrain.report().pending).toBeGreaterThan(0);
    for (let i = 20; i < 80; i++) {
      for (const release of builder.held.splice(0)) release();
      await settle();
      terrain.update(far, at(0, 0), i * 0.05);
    }
    expect(terrain.inspect(cx, cz).level).toBe(0);
  });

  it('prepares the ground ahead of a moving truck, whichever way it drives', async () => {
    for (const way of [1, -1]) {
      const { terrain } = await streamer();
      let now = 0;
      for (let d = -400; d < 400; d += 1.1) {
        const z = d * way;
        terrain.update(at(20, z), at(0, 22 * way), (now += 0.05));
        await settle();
        if (d > -300) expect(terrain.inspect(4, Math.floor((z + 512) / CHUNK_SIZE)).level).toBe(0);
      }
    }
  });

  it('holds a bounded number of tiles however often the route is repeated', async () => {
    const { terrain, builder } = await streamer();
    const trail = valley.trails[0]!;
    const peaks: number[] = [];
    let now = 0;
    for (let lap = 0; lap < 3; lap++) {
      let peak = 0;
      for (let i = 0; i < trail.count - 1; i += 1) {
        const k = lap % 2 ? trail.count - 2 - i : i;
        const v = lap % 2 ? -11 : 11;
        terrain.update(at(trail.x[k]!, trail.z[k]!), at((trail.x[k + 1]! - trail.x[k]!) * v, (trail.z[k + 1]! - trail.z[k]!) * v), (now += 0.09));
        await settle();
        peak = Math.max(peak, terrain.report().loaded);
      }
      peaks.push(peak);
    }
    console.log(`[measured] most tiles held per lap: ${peaks.join(', ')}, built ${builder.built}`);
    expect(Math.max(...peaks)).toBeLessThan(64 + 45);
    expect(peaks[2]!).toBeLessThanOrEqual(Math.max(peaks[0]!, peaks[1]!));
  });

  it('does not flicker between levels at a boundary', async () => {
    const { terrain } = await streamer();
    let now = 0;
    for (let i = 0; i < 100; i++) {
      terrain.update(at(60, -400), at(0, 0), (now += 0.05));
      await settle();
    }
    const before = terrain.report().swaps;
    for (let i = 0; i < 400; i++) {
      terrain.update(at(60 + Math.sin(i) * 9, -400 + Math.cos(i * 1.3) * 9), at(0, 0), (now += 0.05));
      await settle();
    }
    // Swaying by 18 m may bring tiles in once, but never back and forth.
    expect(terrain.report().swaps - before).toBeLessThan(12);
  });
});
