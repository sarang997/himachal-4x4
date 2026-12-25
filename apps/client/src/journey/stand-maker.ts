import { drynessAt, hash2, HomeStyle, homesOn, MODELS as SHAPES, Plant, plantsOn, PLANT_STRIDE, signBook, streetOn, type Land, type ModelName, type Sign } from '@switchback/world';
import { MODELS, modelOf } from './flora/shapes.ts';
import { PICTURES } from './flora/impostors.ts';
import { buildHome, openShare } from './town/houses.ts';
import { buildStreet, type Strung } from './town/landmarks.ts';
import { MeshMaker, type BuiltMesh } from './town/mesh.ts';
import { buildWorks, type DeckMesh } from './town/works.ts';
import { makeWater, type WaterMesh } from './water/water-maker.ts';

/** Metres along one side of a patch of things that stand on the ground, and between the samples used to place them. */
export const PATCH = { near: { size: 128, step: 1 }, far: { size: 256, step: 4 } } as const;
export type Reach = keyof typeof PATCH;

/** Numbers for each near plant: x and z from the corner of the patch, y, height, half width, sine, cosine, luck, model. */
export const NEAR_STRIDE = 9;
/** Boulders follow the models of plants, in this many shapes. */
export const BOULDER = MODELS;
export const BOULDER_SHAPES = 3;

/** Names of the models that stand beside roads, in a fixed order. */
export const PROP_NAMES = Object.keys(SHAPES) as ModelName[];
/** Numbers for each model: x and z from the corner of the patch, y, direction of its front, which model, and its paint. */
export const PROP_STRIDE = 7;
/** Numbers for each lamp: x and z from the corner of the patch around the height of its foot, metres it reaches, brightness, and metres from its foot to its light. */
export const LIGHT_STRIDE = 6;
/** Models that are large enough to be seen from far patches. */
const LARGE = /^(dhaba|temple|tea|shelter|hay|wood|parked_(bus|lorry|pickup|jeep|car))$/;

/** Everything that stands on one patch of land, ready to be drawn. */
export interface Stand {
  readonly reach: Reach;
  readonly px: number;
  readonly pz: number;
  /** NEAR_STRIDE numbers for each plant of a near patch. */
  readonly plants: Float32Array<ArrayBuffer>;
  /** Instances of the plants of a far patch, those that last longest first: x, y, z, height. */
  readonly spot: Float32Array<ArrayBuffer>;
  /** Half width, picture, luck, and metres at which each is gone. */
  readonly form: Float32Array<ArrayBuffer>;
  readonly low: number;
  readonly high: number;
  /** Buildings and roadworks: detailed in a near patch, simple in a far one. */
  readonly built: BuiltMesh | null;
  /** Road that does not lie on the ground, and water. Only far patches carry them. */
  readonly deck: DeckMesh | null;
  readonly water: WaterMesh | null;
  /** Models: the large ones in far patches, and the small ones in near patches. */
  readonly props: Float32Array<ArrayBuffer>;
  /** Pairs of points along the wires between poles, and LIGHT_STRIDE numbers for each street lamp and lit shop. Only near patches carry them. */
  readonly wires: Float32Array<ArrayBuffer>;
  readonly lights: Float32Array<ArrayBuffer>;
  /** Road signs. Only far patches carry them. */
  readonly signs: readonly Sign[];
  /** How much of it goes to the graphics card. */
  readonly bytes: number;
  /** Balls around each of its meshes, by which they are left out when nobody looks at them. */
  readonly balls: { readonly built: Ball; readonly deck: Ball; readonly water: Ball };
}

/** Middle and radius. */
export type Ball = readonly [x: number, y: number, z: number, radius: number];

function ballAround(position: Float32Array | undefined): Ball {
  if (!position || position.length === 0) return [0, 0, 0, 0];
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let k = 0; k < position.length; k++) {
    const [axis, v] = [k % 3, position[k]!];
    if (v < low[axis]!) low[axis] = v;
    if (v > high[axis]!) high[axis] = v;
  }
  const [x, y, z] = [0, 1, 2].map((a) => (low[a]! + high[a]!) / 2) as [number, number, number];
  let most = 0;
  for (let k = 0; k < position.length; k += 3) most = Math.max(most, (position[k]! - x) ** 2 + (position[k + 1]! - y) ** 2 + (position[k + 2]! - z) ** 2);
  return [x, y, z, Math.sqrt(most)];
}

/** The memory that a stand owns, to be handed from one thread to another instead of copied. */
export function buffersOf({ plants, spot, form, built, deck, water, props, wires, lights }: Made): ArrayBuffer[] {
  const parts = [plants, spot, form, props, wires, lights, ...(built ? [built.position, built.normal, built.uv, built.skin, built.home, built.trait, built.index] : []), ...(deck ? Object.values(deck) : []), ...(water ? Object.values(water) : [])] as { buffer: ArrayBuffer; length: number }[];
  return parts.filter((a) => a.length > 0).map((a) => a.buffer);
}

type Made = Omit<Stand, 'bytes' | 'balls'>;

/** Works out here what the main thread would otherwise have to find out about the meshes. */
const measured = (stand: Made): Stand => ({
  ...stand, bytes: buffersOf({ ...stand, plants: NONE, props: NONE, lights: NONE }).reduce((n, b) => n + b.byteLength, 0),
  balls: { built: ballAround(stand.built?.position), deck: ballAround(stand.deck?.position), water: ballAround(stand.water?.position) },
});

/** Metres at which a far plant is gone. */
const lasting = (kind: number, height: number, luck: number, least: number, most: number): number => {
  if (kind === Plant.Shrub) return 150 + luck * 190;
  const last = least + (most - least) * luck;
  return kind === Plant.Apple ? last * 0.72 : last * Math.min(1, 0.55 + height * 0.05);
};

export function makeStand(land: Land, reach: Reach, px: number, pz: number, fades: { readonly least: number; readonly most: number }): Stand {
  const { size, step } = PATCH[reach];
  const [x0, z0] = [px * size, pz * size];
  const survey = land.survey(x0, z0, step, size / step + 1, step);
  const homes = homesOn(land, x0 - 16, z0 - 16, size + 32, []);
  const grown: number[] = [];
  plantsOn(land, survey, x0, z0, size, homes, grown);
  const count = grown.length / PLANT_STRIDE;
  let [low, high] = [Infinity, -Infinity];
  for (const y of survey.height) {
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  const at = (n: number, k: number): number => grown[n * PLANT_STRIDE + k]!;
  const maker = new MeshMaker();
  for (const h of homes) if (h.x >= x0 && h.x < x0 + size && h.z >= z0 && h.z < z0 + size) buildHome(maker, h, x0, z0, reach === 'near');
  const deck = buildWorks(land, maker, x0, z0, size, reach === 'near');
  const street = streetOn(land, x0, z0, size, homes);
  const strung: Strung = { wires: [], lights: [] };
  buildStreet(land, maker, street, x0, z0, reach === 'near', strung);
  if (reach === 'near') {
    for (const h of homes) {
      if (!h.shop || h.style === HomeStyle.Timber || h.x < x0 || h.x >= x0 + size || h.z < z0 || h.z >= z0 + size) continue;
      const out = h.deep / 2 + 1.7;
      strung.lights.push(h.x + h.hx * out - x0, h.y, h.z + h.hz * out - z0, 5.2, 0.4 * openShare(h), 1.9);
    }
  }
  const built = maker.empty ? null : maker.done();
  const props: number[] = [];
  for (const p of street.models) if (LARGE.test(p.model) === (reach === 'far')) props.push(p.x - x0, p.z - z0, p.y, p.fx, p.fz, PROP_NAMES.indexOf(p.model), p.tint);
  const extra = { props: Float32Array.from(props), wires: Float32Array.from(strung.wires), lights: Float32Array.from(strung.lights), signs: reach === 'far' ? signBook(land).within(x0, z0, x0 + size, z0 + size) : [] };
  if (reach === 'near') {
    const plants = new Float32Array(count * NEAR_STRIDE);
    for (let n = 0; n < count; n++) {
      const [kind, luck] = [at(n, 5), at(n, 7)];
      const stone = kind === Plant.Boulder;
      // Boulders carry how dry their valley is, in eighths, in front of their luck.
      const look = stone ? Math.round(drynessAt(at(n, 0), at(n, 2)) * 7) + luck * 0.99 : luck;
      const model = stone ? BOULDER + Math.floor(luck * 97) % BOULDER_SHAPES : modelOf(kind, luck);
      plants.set([at(n, 0) - x0, at(n, 1), at(n, 2) - z0, at(n, 3), at(n, 4), Math.sin(at(n, 6)), Math.cos(at(n, 6)), look, model], n * NEAR_STRIDE);
    }
    return measured({ reach, px, pz, plants, spot: NONE, form: NONE, low, high, built, deck: null, water: null, ...extra });
  }
  const kept: { n: number; last: number }[] = [];
  const stones: number[] = [];
  for (let n = 0; n < count; n++) {
    if (at(n, 5) === Plant.Boulder) {
      stones.push(at(n, 0), at(n, 1), at(n, 2), at(n, 3), at(n, 4));
      continue;
    }
    kept.push({ n, last: lasting(at(n, 5), at(n, 3), hash2(Math.round(at(n, 0) * 4), Math.round(at(n, 2) * 4), 741), fades.least, fades.most) });
  }
  kept.sort((a, b) => b.last - a.last);
  const spot = new Float32Array(kept.length * 4);
  const form = new Float32Array(kept.length * 4);
  kept.forEach(({ n, last }, i) => {
    const luck = at(n, 7);
    spot.set([at(n, 0) - x0, at(n, 1), at(n, 2) - z0, at(n, 3)], i * 4);
    form.set([at(n, 4), modelOf(at(n, 5), luck) * PICTURES.sides + (luck * 5 - Math.floor(luck * 5) < 0.5 ? 0 : 1), luck, last], i * 4);
  });
  return measured({ reach, px, pz, plants: NONE, spot, form, low, high, built, deck, water: makeWater(land, survey, stones), ...extra });
}

const NONE = new Float32Array(0);
