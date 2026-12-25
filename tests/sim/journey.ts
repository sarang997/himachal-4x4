import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { NEUTRAL_INPUT, type ControlInput } from '@switchback/sim';
import type { InputFrame, JourneyDrive } from '@switchback/netcode';
import { decodeWorld, Land, type PlaceData } from '@switchback/world';

/** The world file as it is sent to players, and unpacked. */
export const packed = readFileSync(new URL('../../apps/client/public/worlds/himachal.world', import.meta.url));
export const bytes = new Uint8Array(gunzipSync(packed));
/** Delhi to Spiti, read once for each file of tests. */
export const land = new Land(decodeWorld(bytes));

/** Roads by name, because their numbers may change when the world is baked again. */
export const roadNamed = (id: string): number => {
  const road = land.data.roads.findIndex((r) => r.id === id);
  if (road < 0) throw new Error(`No road is called ${id}`);
  return road;
};

export const placeNamed = (name: string): PlaceData => {
  const place = land.data.places.find((p) => p.name === name);
  if (!place) throw new Error(`No place is called ${name}`);
  return place;
};

export const PARKED: ControlInput = { ...NEUTRAL_INPUT, handbrake: true };

/** Lets a journey run for some seconds with the same input throughout. */
export function run(drive: JourneyDrive, seconds: number, input: ControlInput = PARKED, each?: (tick: number) => void): void {
  const frame = { ...input, recover: false } as InputFrame;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    drive.step(() => frame);
    each?.(i);
  }
}
