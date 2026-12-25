import { heightAt, type GameMap, type Vec3 } from '@switchback/world';

const STEPS = 9;

/** How far hills stand between two places, from 0 in plain sight to 1 well behind a ridge. */
export function shelter(map: GameMap, a: Vec3, b: Vec3): number {
  let deepest = 0;
  for (let i = 1; i < STEPS; i++) {
    const t = i / STEPS;
    const over = heightAt(map, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) - (a.y + (b.y - a.y) * t);
    if (over > deepest) deepest = over;
  }
  return Math.min(1, deepest / 7);
}
