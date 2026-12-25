import { Built, Cover, Crop, drynessAt, FAR, fieldAt, REAL_HEIGHT, RoadKind, ROAD_STEP, smoothstep, snowiness, valueNoise, type Field, type Land, type Survey } from '@switchback/world';

type Rgb = readonly [number, number, number];

/** Colours as they would be mixed for a painting, in sRGB. */
const C = {
  needles: [104, 84, 56], leafLitter: [98, 88, 54], pines: [66, 80, 40], cedars: [40, 56, 38], broadleaf: [72, 90, 44], birch: [96, 104, 62], bloom: [176, 166, 150],
  scrub: [116, 112, 68], plainsGrass: [128, 128, 72], hillGrass: [112, 126, 62], meadow: [138, 146, 80], dryGrass: [156, 136, 92],
  soil: [138, 110, 78], darkSoil: [112, 88, 62], wheat: [86, 118, 42], ripening: [142, 144, 66], mustard: [206, 180, 42], cane: [118, 142, 64], stubble: [180, 158, 104], bund: [122, 118, 70],
  town: [134, 124, 108], roof: [178, 172, 162], tin: [120, 142, 152], rust: [150, 96, 70],
  rock: [128, 120, 108], darkRock: [96, 90, 84], scree: [146, 134, 118], ochre: [170, 138, 98], umber: [130, 100, 76], sandstone: [188, 164, 124], slate: [116, 104, 104],
  stones: [148, 146, 139], sand: [160, 151, 131], silt: [134, 129, 116], bed: [84, 86, 72], marsh: [96, 108, 60], lichen: [130, 122, 82],
  verge: [121, 111, 95], tarmac: [92, 91, 90], track: [152, 130, 100], masonry: [138, 132, 122], cut: [126, 103, 78],
} as const satisfies Record<string, Rgb>;

/** Colours and kinds of ground for a survey that has one extra sample around its edge. */
export interface Painting {
  /** Red, green, blue in sRGB, and how snowy the place is from 1,500 to 5,500 real metres. */
  readonly colour: Uint8Array;
  /** Shares of rock, loose stones, bare earth and fallen needles. Whatever is left is grass. */
  readonly ground: Uint8Array;
  /** What grows at each sample, times 32, plus how densely from 0 to 31. Only made on request. */
  readonly growth: Uint8Array | null;
}

/** What grows low on the ground. */
export const Growth = { None: 0, Grass: 1, Weeds: 2, Wheat: 3, Mustard: 4, Cane: 5, Ripe: 6, Fern: 7 } as const;

/** Real metres that the alpha channel of the colours covers. */
export const SNOW_RANGE = { from: 1500, to: 5500 } as const;

const field: Field = { crop: Crop.Wheat, tint: 0, edge: 0, row: 0 };

/**
 * Decides what the land looks like, from its real cover, height, steepness and region. `far` is 0 where trees and houses
 * are drawn one by one and 1 where the ground has to stand in for them. With `lines` the road itself is drawn later, over
 * the bare earth that is painted here.
 */
export function paint(land: Land, s: Survey, far: number, lines = false, growing = false): Painting {
  const inner = s.side - 2;
  const colour = new Uint8Array(inner * inner * 4);
  const ground = new Uint8Array(inner * inner * 4);
  const growth = growing ? new Uint8Array(inner * inner) : null;
  const { height, step, side } = s;
  let [r, g, b] = [0, 0, 0];
  const to = (c: Rgb, share: number): void => {
    r += (c[0] - r) * share;
    g += (c[1] - g) * share;
    b += (c[2] - b) * share;
  };
  for (let j = 0; j < inner; j++) {
    for (let i = 0; i < inner; i++) {
      const k = (j + 1) * side + i + 1;
      const o = (j * inner + i) * 4;
      const [x, z] = [s.x0 + (i + 1) * step, s.z0 + (j + 1) * step];
      const y = height[k]!;
      const real = y * REAL_HEIGHT;
      const gx = (height[k + 1]! - height[k - 1]!) / (2 * step);
      const gz = (height[k + side]! - height[k - side]!) / (2 * step);
      const steep = Math.sqrt(gx * gx + gz * gz);
      // North is toward smaller z, so land that rises to the south faces north.
      const north = gz / (1 + steep);
      // Hollows hold water and shade, and ridges dry out.
      const hollow = Math.min(1, Math.max(-1, ((height[k + 1]! + height[k - 1]! + height[k + side]! + height[k - side]! - 4 * y) / step) * 1.6));
      const broad = valueNoise(x * 0.0061, z * 0.0061, 501);
      const middle = valueNoise(x * 0.034, z * 0.034, 502);
      const small = step < 6 ? valueNoise(x * 0.19, z * 0.19, 503) : 0.5;
      const dry = drynessAt(x, z);
      const cover = land.useAt(x, z, y, s.slope[k]!);
      const lush = Math.min(1, Math.max(0, 0.5 + (broad - 0.5) * 1.1 + hollow * 0.35 + north * 0.5 - dry * 0.7));

      let [rock, stones, soil, litter] = [0, 0, 0, 0];
      let grows: number = Growth.Grass;
      let dense = 0;
      switch (cover) {
        case Cover.Trees: {
          // Pine below about 1,900 m, cedar and fir above, broadleaf trees on the plains and along streams.
          const high = smoothstep(1700, 2300, real + (middle - 0.5) * 500);
          const low = 1 - smoothstep(550, 1000, real + (middle - 0.5) * 300);
          [r, g, b] = C.needles;
          to(C.leafLitter, Math.max(low, lush * 0.5));
          litter = 0.85;
          grows = Growth.Fern;
          dense = Math.max(0, lush - 0.25) * 0.75;
          if (far > 0) {
            let [cr, cg, cb]: [number, number, number] = [...C.pines];
            const mix = (c: Rgb, f: number): void => { cr += (c[0] - cr) * f; cg += (c[1] - cg) * f; cb += (c[2] - cb) * f; };
            mix(C.cedars, high);
            mix(C.broadleaf, low);
            mix(C.birch, smoothstep(3000, 3500, real) * 0.6);
            const crown = 0.78 + middle * 0.3 + small * 0.14;
            to([cr * crown, cg * crown, cb * crown], far * 0.92);
          }
          break;
        }
        case Cover.Orchard: {
          // Mown grass under rows of apple trees, white with blossom in spring.
          [r, g, b] = C.hillGrass;
          to(C.leafLitter, 0.2);
          soil = 0.2;
          dense = 0.95;
          if (far > 0) to(small > 0.45 ? C.bloom : C.broadleaf, far * 0.62);
          break;
        }
        case Cover.Shrub:
          [r, g, b] = C.scrub;
          to(C.hillGrass, lush * 0.6);
          to(C.dryGrass, dry * 0.7);
          soil = 0.22 + dry * 0.3;
          grows = Growth.Weeds;
          dense = 0.35 + lush * 0.5 - dry * 0.4;
          break;
        case Cover.Crops:
          soil = 0.75;
          if (real < 420 && s.slope[k]! < 0.09) {
            fieldAt(x, z, field);
            const { crop, tint, edge } = field;
            if (crop === Crop.Wheat) { [r, g, b] = C.wheat; to(C.ripening, tint * 0.55); soil = 0.3; }
            else if (crop === Crop.Mustard) { [r, g, b] = C.mustard; to(C.wheat, 0.18 + tint * 0.3); soil = 0.25; }
            else if (crop === Crop.Cane) { [r, g, b] = C.cane; soil = 0.3; }
            else if (crop === Crop.Stubble) [r, g, b] = C.stubble;
            else if (crop === Crop.Ploughed) { [r, g, b] = C.soil; to(C.darkSoil, tint * 0.7); soil = 1; }
            else { [r, g, b] = C.plainsGrass; to(C.dryGrass, tint); soil = 0.4; }
            grows = edge < 0.75 ? Growth.Grass : crop === Crop.Wheat ? (tint > 0.72 ? Growth.Ripe : Growth.Wheat) : crop === Crop.Mustard ? Growth.Mustard : crop === Crop.Cane ? Growth.Cane : crop === Crop.Fallow ? Growth.Weeds : Growth.Grass;
            dense = edge < 0.75 ? 0.8 : crop === Crop.Stubble ? 0.12 : crop === Crop.Ploughed ? 0 : crop === Crop.Fallow ? 0.55 : 1;
            const bank = 1 - smoothstep(0.5 + step * 0.3, 1.1 + step * 0.8, edge);
            to(C.bund, bank * Math.min(1, 2 / step) * 0.85);
            soil *= 1 - bank * 0.7;
          } else {
            // Hill terraces, each one sown on its own.
            const strip = valueNoise(x * 0.027, z * 0.027 + y * 0.31, 504);
            [r, g, b] = strip < 0.52 ? C.wheat : strip < 0.66 ? C.ripening : strip < 0.8 ? C.soil : C.hillGrass;
            to(C.hillGrass, 0.25);
            to(C.dryGrass, dry * 0.45);
            soil = 0.45;
            grows = strip < 0.52 ? Growth.Wheat : strip < 0.66 ? Growth.Ripe : Growth.Grass;
            dense = strip < 0.66 ? 1 : strip < 0.8 ? 0.05 : 0.9;
          }
          break;
        case Cover.Built: {
          [r, g, b] = C.town;
          to(C.soil, 0.3 + small * 0.2);
          // Yards in the hills are green, with paths trodden between them. On the plains they are dust.
          const yard = smoothstep(0.3, 0.62, middle * 0.6 + small * 0.4 + (lush - 0.5) * 0.3) * (real > 500 ? 0.85 : 0.45) * (1 - dry * 0.9);
          to(C.hillGrass, yard);
          soil = 0.8 * (1 - yard * 0.8);
          dense = yard;
          if (far > 0) {
            const lot = valueNoise(x * 0.085, z * 0.085, 505);
            to(lot < 0.4 ? C.roof : lot < 0.55 ? C.tin : lot < 0.64 ? C.rust : C.town, far * 0.7);
            to(C.broadleaf, far * (middle > 0.62 ? 0.5 : 0.1));
          }
          break;
        }
        case Cover.Snow:
        case Cover.Bare: {
          [r, g, b] = C.scree;
          to(C.darkRock, 0.25 + broad * 0.3);
          if (dry > 0) {
            // The cliffs of Spiti show their layers, tilted by the mountains.
            const layer = valueNoise((y + x * 0.11 - z * 0.05 + (middle - 0.5) * 9) * 0.085, broad * 3, 506);
            to(layer < 0.34 ? C.umber : layer < 0.56 ? C.ochre : layer < 0.78 ? C.sandstone : C.slate, dry * 0.8);
          }
          stones = 0.75;
          break;
        }
        case Cover.Wetland: [r, g, b] = C.marsh; soil = 0.4; grows = Growth.Weeds; dense = 1; break;
        case Cover.Moss: [r, g, b] = C.lichen; stones = 0.3; break;
        case Cover.Water: [r, g, b] = C.silt; stones = 0.4; soil = 0.3; break;
        default: {
          [r, g, b] = real < 500 ? C.plainsGrass : C.hillGrass;
          to(C.meadow, smoothstep(2300, 3200, real) * 0.8);
          to(C.dryGrass, Math.min(0.9, (1 - lush) * 0.55 + dry * 0.55 + smoothstep(3700, 4300, real) * 0.3));
          stones = smoothstep(3500, 4300, real) * 0.45 + dry * 0.25;
          dense = (0.4 + lush * 0.65) * (1 - dry * 0.85) * (1 - smoothstep(3900, 4500, real) * 0.7);
        }
      }

      // Cliffs, and faces that were cut or built for a road.
      const bare = cover === Cover.Bare || cover === Cover.Snow ? 0.3 : 0;
      const ragged = (small - 0.5) * 0.28 + (middle - 0.5) * 0.3;
      rock = smoothstep(0.78 - bare, 1.12 - bare, steep + ragged);
      const gap = s.gap[k]!;
      if (rock > 0) {
        // Beds of rock lie tilted and folded, and come out darker here and there.
        const bed = valueNoise(y * 0.24 + x * 0.05 - z * 0.034 + (middle - 0.5) * 3.2 + (small - 0.5) * 0.7, broad * 9, 507);
        const darker = smoothstep(0.42, 0.72, bed) * smoothstep(0.2, 0.62, valueNoise(x * 0.013 + 7, z * 0.013 + y * 0.02, 508));
        to(dry > 0.4 ? C.ochre : C.rock, rock * 0.9);
        to(dry > 0.4 ? C.umber : C.darkRock, rock * darker * 0.72);
        to(C.hillGrass, rock * 0.24 * lush);
        // The walls between terraces are low, and mostly overgrown.
        const walls = s.terraced[k]!;
        if (walls > 0) {
          to(C.dryGrass, walls * rock * 0.5);
          to(C.hillGrass, walls * rock * 0.45);
          rock *= 1 - walls * 0.65;
        }
      }
      if (gap < 14 && gap > 0) {
        const road = land.roads[s.road[k]!]!;
        const a = Math.min(road.count - 1, Math.round(s.along[k]! / ROAD_STEP));
        const kind = road.kind[a]!;
        const beaten = Math.max(0, road.lay[a]! * Math.sign(s.aside[k]!));
        const verge = 1 - smoothstep(kind <= RoadKind.FourLane ? 2 : 1.3, 3.6 + small * 2, gap - beaten);
        const made = smoothstep(0.7, 1.05, steep);
        if (made > 0 && road.built[a] === Built.Open) {
          // Stone walls hold the road up. Above it the hill is raw earth.
          const wall = y < road.y[a]! - 0.2;
          to(wall ? C.masonry : C.cut, made * (1 - smoothstep(6, 14, gap)) * 0.8);
          // Cuttings through a steep hill go down to its rock, and green things find a hold on it.
          if (!wall) {
            to(dry > 0.5 ? C.ochre : C.rock, made * smoothstep(0.45, 0.9, s.slope[k]! + (middle - 0.5) * 0.5) * 0.75);
            to(C.hillGrass, made * smoothstep(0.5, 0.75, small * 0.55 + middle * 0.5 + lush * 0.12) * (1 - dry) * 0.7);
          }
          rock = Math.max(rock, made * (wall ? 0.9 : 0.6));
        }
        to(dry > 0.5 ? C.sandstone : C.verge, verge * 0.75 * (1 - made));
        stones = stones * (1 - verge) + verge * 0.7;
        soil *= 1 - verge * 0.5;
        litter *= 1 - verge;
        // Weeds thin out toward the traffic.
        if (gap < 4) grows = grows === Growth.Grass || grows === Growth.Weeds ? grows : Growth.Weeds;
        dense = Math.max(dense, (1 - dry) * 0.5) * (1 - verge * 0.92) * smoothstep(0.35, 1.2, gap);
      }
      if (gap <= 0.5 * step) {
        // From afar the road is a line that covers part of each sample.
        const road = land.roads[s.road[k]!]!;
        const a = Math.min(road.count - 1, Math.round(s.along[k]! / ROAD_STEP));
        const paved = road.paved[a]!;
        const sealed = road.kind[a]! <= RoadKind.Hill;
        const share = Math.min(1, Math.max(0, (0.5 * step - gap) / step)) * Math.min(1, (paved * 2) / step) * (road.built[a] === Built.Tunnel ? 0 : 1);
        to(sealed ? (lines ? (dry > 0.5 ? C.sandstone : C.verge) : C.tarmac) : C.track, share);
        stones = stones * (1 - share) + share * 0.6;
        soil = soil * (1 - share) + share * 0.4;
        litter *= 1 - share;
        rock *= 1 - share;
        dense = 0;
        // Grass and shrubs grow between the carriageways.
        const middle = road.median[a]! - Math.abs(s.aside[k]!);
        if (middle > 0.3 && road.median[a]! > 0.9) {
          const green = Math.min(1, (middle - 0.3) * 2) * Math.min(1, 3 / step);
          to(C.hillGrass, green * 0.8);
          stones *= 1 - green;
          soil = soil * (1 - green) + green * 0.4;
          grows = small > 0.6 ? Growth.Weeds : Growth.Grass;
          dense = green;
        }
      }

      // Beds and shores.
      const [shore, bank] = [s.shore[k]!, s.bank[k]!];
      if (shore < FAR && bank < 2) {
        const wet = 1 - smoothstep(-0.4, 2, bank);
        const sandy = valueNoise(x * 0.05, z * 0.05, 412) > 0.62;
        to(sandy ? C.sand : C.stones, wet * 0.85);
        stones = stones * (1 - wet) + wet * (sandy ? 0.2 : 1);
        rock *= 1 - wet;
        litter *= 1 - wet;
        soil = soil * (1 - wet) + wet * (sandy ? 0.6 : 0);
        dense *= 1 - wet;
      }
      const deep = s.water[k]! - y;
      if (deep > 0) to(C.bed, Math.min(1, deep * 1.4));
      else if (deep > -1.2) to(C.silt, (1 + deep / 1.2) * 0.5);

      // Broad changes of tone keep every scale interesting.
      const tone = 0.9 + broad * 0.14 + (middle - 0.5) * 0.12 + (small - 0.5) * 0.08 - hollow * 0.1;
      colour[o] = Math.min(255, Math.max(0, r * tone));
      colour[o + 1] = Math.min(255, Math.max(0, g * tone));
      colour[o + 2] = Math.min(255, Math.max(0, b * tone));
      // Beside a road the snow lies as it does on the hill that the road was cut into.
      const drift = gap < 20 && s.road[k]! >= 0 ? land.roads[s.road[k]!]!.drift[Math.round(s.along[k]! / ROAD_STEP)] ?? 0 : 0;
      const walled = drift > 0 ? Math.min(1, drift) * smoothstep(1.6, 2.6, gap) * (1 - smoothstep(8, 20, gap)) : 0;
      if (walled > 0) {
        rock *= 1 - walled;
        stones *= 1 - walled;
      }
      const snowy = snowiness(y, (gap < 14 ? Math.max(steep, s.slope[k]!) : steep) * (1 - walled), north, x, z) - (1 - smoothstep(3, 14, gap)) * 260 * (1 - walled) + walled * 900;
      colour[o + 3] = Math.min(255, Math.max(0, ((snowy - SNOW_RANGE.from) / (SNOW_RANGE.to - SNOW_RANGE.from)) * 255));
      const rest = 1 - rock;
      ground[o] = rock * 255;
      ground[o + 1] = Math.min(1, stones) * rest * 255;
      ground[o + 2] = Math.min(1, soil) * rest * 255;
      ground[o + 3] = Math.min(1, litter) * rest * 255;
      if (growth) {
        dense *= (1 - rock * 0.75) * (1 - smoothstep(2900, 3200, snowy));
        growth[j * inner + i] = deep > -0.06 || dense < 0.02 ? 0 : grows * 32 + Math.round(Math.min(1, dense) * 31);
      }
    }
  }
  return { colour, ground, growth };
}
