import type { Land, OpenTunnels } from './land.ts';
import { surfaceOf } from './material.ts';
import { thingsOn, TILE, type TileThings } from './things.ts';

/** One square of ground as physics needs it, with everything that stands on it. */
export interface GroundTile {
  readonly tx: number;
  readonly tz: number;
  /** Heights at every metre, both edges included. */
  readonly heights: Float32Array;
  /** Surface and height of water of every square metre. */
  readonly surfaces: Uint8Array;
  readonly water: Float32Array;
  readonly things: TileThings;
}

/** Makes one tile of the world. The same tile is always the same, whoever makes it. */
export function makeGroundTile(land: Land, tx: number, tz: number, open: OpenTunnels): GroundTile {
  const survey = land.survey(tx * TILE, tz * TILE, 1, TILE + 1, 1, open);
  const surfaces = new Uint8Array(TILE * TILE);
  const water = new Float32Array(TILE * TILE);
  for (let j = 0; j < TILE; j++) {
    for (let i = 0; i < TILE; i++) {
      const k = j * (TILE + 1) + i;
      surfaces[j * TILE + i] = surfaceOf(land, survey, k);
      water[j * TILE + i] = survey.water[k]!;
    }
  }
  return { tx, tz, heights: survey.height, surfaces, water, things: thingsOn(land, tx, tz, survey, open) };
}
