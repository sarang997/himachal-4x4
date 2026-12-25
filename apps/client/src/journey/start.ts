import { RoadNet, type Land, type PlaceData, type SpawnPad } from '@switchback/world';

/** Where everyone sets off from unless they choose somewhere else. */
export const HOME = 'Delhi';
/** Samples of road that should lie ahead of someone who sets off. */
const ROOM = 60;

/** A place by its name. Unknown names lead to Delhi. */
export function whereFrom(land: Land, name: string | null): PlaceData {
  const { places } = land.data;
  const wanted = name?.toLowerCase();
  return places.find((p) => p.name.toLowerCase() === wanted) ?? places.find((p) => p.name === HOME) ?? places[0]!;
}

/** The left lane of the road beside a place, facing away from the start of the road unless it ends just ahead. */
export function startingPlace(land: Land, name: string | null): SpawnPad {
  const { road, sample } = whereFrom(land, name);
  const line = land.roads[road]!;
  const net = new RoadNet(land);
  if (line.count - sample >= ROOM) return net.pad(road, sample, 1);
  const goesOn = line.end !== null || land.roads.some((r) => [r.start, r.end].some((j) => j && j[0] === road && line.count - j[1] < ROOM));
  // Where another road goes on from the end of this one, there must be room to reach it.
  return goesOn ? net.pad(road, Math.max(0, line.count - 1 - ROOM), 1) : net.pad(road, sample, -1);
}
