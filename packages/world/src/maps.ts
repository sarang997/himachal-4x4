import { createProvingGround } from './proving-ground.ts';
import type { GameMap } from './types.ts';
import { createValley } from './valley.ts';

const MAPS: Readonly<Record<string, () => GameMap>> = { valley: () => createValley(), 'proving-ground': createProvingGround };
export const DEFAULT_MAP = 'valley';

const made = new Map<string, GameMap>();

/** Builds a map once and shares it, or returns null for an id that does not exist. Maps are never modified. */
export function getMap(id: unknown): GameMap | null {
  if (typeof id !== 'string' || !Object.hasOwn(MAPS, id)) return null;
  let map = made.get(id);
  if (!map) {
    map = MAPS[id]!();
    made.set(id, map);
  }
  return map;
}
