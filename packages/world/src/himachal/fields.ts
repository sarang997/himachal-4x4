import { hash2 } from '../noise.ts';

/** What grows on a field in spring. */
export const Crop = { Wheat: 0, Mustard: 1, Fallow: 2, Ploughed: 3, Cane: 4, Stubble: 5 } as const;
export type CropId = (typeof Crop)[keyof typeof Crop];

export interface Field {
  crop: CropId;
  /** 0 to 1, different for each field. */
  tint: number;
  /** Metres to the nearest edge of the field, where a low bank runs. */
  edge: number;
  /** Metres across the rows that it was sown in. */
  row: number;
}

const BLOCK = 230;
/** The fields of the plains lie at a slight angle to the map. */
const [COS, SIN] = [0.9563, 0.2924];

/** The field at a place on the plains. Blocks of land are divided again and again, as farms are between children. */
export function fieldAt(x: number, z: number, out: Field): Field {
  const u = x * COS + z * SIN;
  const v = z * COS - x * SIN;
  const [a, b] = [Math.floor(u / BLOCK), Math.floor(v / BLOCK)];
  let [u0, v0, u1, v1] = [a * BLOCK, b * BLOCK, (a + 1) * BLOCK, (b + 1) * BLOCK];
  let id = 1;
  for (let k = 0; k < 4; k++) {
    const [w, h] = [u1 - u0, v1 - v0];
    if (w * h < 5200 || (k > 1 && hash2(a * 16 + id, b, 601) < 0.3)) break;
    const f = 0.36 + hash2(a * 16 + id, b, 602) * 0.28;
    id *= 2;
    if (w > h * (0.8 + hash2(a * 16 + id, b, 603) * 0.5)) {
      const at = u0 + w * f;
      if (u < at) u1 = at;
      else [u0, id] = [at, id + 1];
    } else {
      const at = v0 + h * f;
      if (v < at) v1 = at;
      else [v0, id] = [at, id + 1];
    }
  }
  const r = hash2(a * 64 + id, b, 604);
  out.crop = r < 0.42 ? Crop.Wheat : r < 0.63 ? Crop.Mustard : r < 0.74 ? Crop.Cane : r < 0.84 ? Crop.Ploughed : r < 0.93 ? Crop.Stubble : Crop.Fallow;
  out.tint = hash2(a * 64 + id, b, 605);
  out.edge = Math.min(u - u0, u1 - u, v - v0, v1 - v);
  out.row = u1 - u0 > v1 - v0 ? v : u;
  return out;
}
