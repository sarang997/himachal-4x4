import { describe, expect, it } from 'vitest';
import { getMap, heightAt, Surface } from '@switchback/world';
import { Tracks } from '../../apps/client/src/render/tracks.ts';

const map = getMap('valley')!;
const STRIDE = 12;

/** Corners of a print, worked out as the vertex shader does. */
function corners(tracks: Tracks, print: number): [number, number, number][] {
  const { geometry } = tracks.mesh;
  const data = (geometry.getAttribute('middle') as unknown as { data: { array: Float32Array } }).data.array.subarray(print * STRIDE, (print + 1) * STRIDE);
  const flat = geometry.getAttribute('position');
  return Array.from(geometry.getIndex()!.array, (v) => {
    const [across, along] = [flat.getX(v), flat.getZ(v)];
    return [0, 1, 2].map((k) => data[k]! + data[4 + k]! * along + data[8 + k]! * across) as [number, number, number];
  });
}

describe('tyre prints', () => {
  it('face up whichever way the truck drives, or nobody would see them', () => {
    const tracks = new Tracks(map);
    const ways = [[0, 0.5], [0.5, 0], [0, -0.5], [-0.4, 0.3]] as const;
    ways.forEach(([dx, dz]) => tracks.press(60, -400, 60 + dx, -400 + dz, Surface.Gravel, 0, 3, 1));
    ways.forEach((_, print) => {
      const p = corners(tracks, print);
      for (const t of [0, 3]) {
        const [a, b, c] = [p[t]!, p[t + 1]!, p[t + 2]!];
        const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        expect(up, `print ${print}`).toBeGreaterThan(0);
        for (const [x, y, z] of [a, b, c]) expect(Math.abs(y - heightAt(map, x, z))).toBeLessThan(0.05);
      }
    });
  });

  it('mark tarmac only when a tyre slides', () => {
    const tracks = new Tracks(map);
    const { array } = (tracks.mesh.geometry.getAttribute('middle') as unknown as { data: { array: Float32Array } }).data;
    tracks.press(60, -400, 60, -399.5, Surface.Tarmac, 0.5, 3, 1);
    expect(array[3]).toBeLessThan(0);
    tracks.press(60, -400, 60, -399.5, Surface.Tarmac, 8, 3, 1);
    expect(array[3]).toBe(1);
  });
});
