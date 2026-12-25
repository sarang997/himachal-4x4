/**
 * Where a real place lands in the game. East is +X and north is -Z, as on a printed map.
 * The mountains are drawn at 1:6. The plains are flat, so they are squeezed to 1:16 from south to north
 * without anything being lost but driving time. Heights are divided by 5 everywhere.
 */
export const MOUNTAIN_SCALE = 6;
export const PLAINS_SCALE = 16;
export const HEIGHT_SCALE = 5;

const LON0 = 77.2;
const LAT0 = 31.2;
const METRES_PER_LAT = 110_870;
const METRES_PER_LON = 111_320 * Math.cos((31.5 * Math.PI) / 180);
/** Latitudes between which the scale changes, south of the first hills. */
const EASE = [30.05, 30.6] as const;

// Distance north of LAT0 is the integral of 1 / scale, worked out once in small steps.
const STEP = 0.002;
const [FROM, TO] = [28, 33.2];
const table: number[] = [0];
for (let lat = FROM; lat < TO; lat += STEP) {
  const t = Math.min(1, Math.max(0, (lat + STEP / 2 - EASE[0]) / (EASE[1] - EASE[0])));
  const ease = t * t * (3 - 2 * t);
  table.push(table[table.length - 1]! + (STEP * METRES_PER_LAT) * ((1 - ease) / PLAINS_SCALE + ease / MOUNTAIN_SCALE));
}
const northAt = (lat: number): number => {
  const k = Math.min(table.length - 1.001, Math.max(0, (lat - FROM) / STEP));
  const i = Math.floor(k);
  return table[i]! + (table[i + 1]! - table[i]!) * (k - i);
};
const NORTH0 = northAt(LAT0);

export interface Point { x: number; z: number }

export const toGame = (lat: number, lon: number): Point => ({ x: ((lon - LON0) * METRES_PER_LON) / MOUNTAIN_SCALE, z: NORTH0 - northAt(lat) });

export function toReal(x: number, z: number): { lat: number; lon: number } {
  const north = NORTH0 - z;
  let [low, high] = [0, table.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (table[middle]! <= north) low = middle;
    else high = middle;
  }
  return { lat: FROM + (low + (north - table[low]!) / (table[high]! - table[low]!)) * STEP, lon: LON0 + (x * MOUNTAIN_SCALE) / METRES_PER_LON };
}

/** Real metres between two real places, near enough for road lengths. */
export function realDistance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const east = (b.lon - a.lon) * 111_320 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(east, (b.lat - a.lat) * METRES_PER_LAT);
}
