import { hash2, Plant, PLANT_SIZE } from '@switchback/world';
import { CELLS, SHEET_SIDE, type CellName } from './sheet.ts';

/** A plant of unit height whose crown reaches one unit to each side. */
export interface FloraShape {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly uv: Float32Array;
  /** Colour that the sheet is multiplied by, up to 2, and how open to the sky each place is. */
  readonly hue: Float32Array;
  readonly index: Uint16Array;
}

/** Every plant that is drawn in its own way. Broadleaf trees come in two sorts. */
export const Model = { Pine: 0, Cedar: 1, Fir: 2, Birch: 3, Broadleaf: 4, Eucalyptus: 5, Poplar: 6, Apple: 7, Rhododendron: 8, Willow: 9, Shrub: 10, Mango: 11 } as const;
export type ModelId = (typeof Model)[keyof typeof Model];
export const MODELS = 12;

/** Which model stands for a plant of one kind. `luck` runs from 0 to 1. */
export const modelOf = (kind: number, luck: number): number => (kind === Plant.Broadleaf && luck * 7 - Math.floor(luck * 7) < 0.42 ? Model.Mango : kind);

/** Half the width of a model as a share of its height, before each plant differs. */
export const aspectOf = (model: number): number => PLANT_SIZE[model === Model.Mango ? Plant.Broadleaf : model]![2];

type V3 = readonly [number, number, number];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Gathers triangles in true proportions, with the height of the plant as one unit. */
class Maker {
  readonly p: number[] = [];
  readonly n: number[] = [];
  readonly t: number[] = [];
  readonly h: number[] = [];
  readonly i: number[] = [];
  private readonly tint: V3;

  constructor(tint: V3) {
    this.tint = tint;
  }

  vertex(at: V3, normal: V3, u: number, v: number, tone: number, tint: V3 = this.tint): number {
    this.p.push(at[0], at[1], at[2]);
    this.n.push(normal[0], normal[1], normal[2]);
    this.t.push(u / SHEET_SIDE, v / SHEET_SIDE);
    this.h.push(tint[0] * tone, tint[1] * tone, tint[2] * tone, Math.min(1, 0.25 + tone * 0.75));
    return this.p.length / 3 - 1;
  }

  /** A tapered tube through a list of points, wrapped in bark. */
  tube(points: readonly V3[], radii: readonly number[], sides: number, cell: 'bark' | 'pale', tint: V3): void {
    const c = CELLS[cell];
    const first = this.p.length / 3;
    points.forEach((at, k) => {
      const from = points[Math.max(0, k - 1)]!;
      const to = points[Math.min(points.length - 1, k + 1)]!;
      const along = unit([to[0] - from[0], to[1] - from[1], to[2] - from[2]]);
      const across = unit(cross(along, Math.abs(along[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]));
      const up = cross(along, across);
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const n: V3 = [across[0] * Math.cos(a) + up[0] * Math.sin(a), across[1] * Math.cos(a) + up[1] * Math.sin(a), across[2] * Math.cos(a) + up[2] * Math.sin(a)];
        const r = radii[k]!;
        this.vertex([at[0] + n[0] * r, at[1] + n[1] * r, at[2] + n[2] * r], n, c.x + ((k * 170) % (c.w - 4)) + 2, c.y + 3 + (s / sides) * (c.h - 6), 0.9 - at[1] * 0.45, tint);
      }
    });
    for (let k = 0; k < points.length - 1; k++) {
      for (let s = 0; s < sides; s++) {
        const a = first + k * (sides + 1) + s;
        this.i.push(a, a + 1, a + sides + 1, a + 1, a + sides + 2, a + sides + 1);
      }
    }
  }

  /** A flat card with a picture from the sheet. Its light comes as if from the surface of the whole crown. */
  card(centre: V3, right: V3, up: V3, cell: CellName, heart: V3, tone: (at: V3) => number, flip: boolean): void {
    const c = CELLS[cell];
    const first = this.p.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const at: V3 = [centre[0] + right[0] * a + up[0] * b, centre[1] + right[1] * a + up[1] * b, centre[2] + right[2] * a + up[2] * b];
      const n = unit([at[0] - heart[0], (at[1] - heart[1]) * 0.9 + 0.12, at[2] - heart[2]]);
      this.vertex(at, n, c.x + (flip ? 0.5 - a * 0.49 : 0.5 + a * 0.49) * c.w, c.y + (0.5 - b * 0.49) * c.h, tone(at));
    }
    this.i.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
  }

  done(aspect: number): FloraShape {
    const position = Float32Array.from(this.p);
    for (let k = 0; k < position.length; k += 3) {
      position[k] = position[k]! / aspect;
      position[k + 2] = position[k + 2]! / aspect;
    }
    return { position, normal: Float32Array.from(this.n), uv: Float32Array.from(this.t), hue: Float32Array.from(this.h), index: Uint16Array.from(this.i) };
  }
}

interface Whorls {
  readonly cell: 'pine' | 'cedar' | 'fir';
  readonly tint: V3;
  /** Height of the lowest branches. */
  readonly from: number;
  readonly levels: number;
  readonly cards: number;
  readonly droop: number;
  readonly lift: number;
  /** Width of a branch as a share of its length, and how far its sides fold down. */
  readonly width: number;
  readonly fold: number;
  /** Length of a branch by its height in the crown, from 0 to 1. */
  readonly reach: (rise: number) => number;
  readonly uneven: number;
  readonly trunk: number;
  readonly thin: number;
}

const CONIFERS: Readonly<Partial<Record<number, Whorls>>> = {
  // Chir pine: a long bare trunk under a loose, rounded crown of upturned branches.
  [Model.Pine]: {
    cell: 'pine', tint: [1.1, 1.12, 0.9], from: 0.34, levels: 15, cards: 7, droop: 0.2, lift: 0.46, width: 0.95, fold: 0.36, uneven: 0.42, trunk: 0.0165, thin: 0.55,
    reach: (r) => Math.min(1, 0.52 + r * 1.5) * Math.sqrt(Math.max(0, 1 - (Math.max(0, r - 0.12) / 0.92) ** 2.4)),
  },
  // Deodar: wide level tiers with drooping tips, one above another.
  [Model.Cedar]: {
    cell: 'cedar', tint: [0.96, 1.08, 1.04], from: 0.09, levels: 22, cards: 8, droop: 0.42, lift: 0.14, width: 0.82, fold: 0.34, uneven: 0.4, trunk: 0.02, thin: 0.25,
    reach: (r) => (1 - r) ** 0.86 * 0.95 + 0.07,
  },
  // Himalayan fir: a dark, dense spire.
  [Model.Fir]: {
    cell: 'fir', tint: [0.9, 1, 0.94], from: 0.05, levels: 25, cards: 7, droop: 0.6, lift: 0.02, width: 0.78, fold: 0.42, uneven: 0.24, trunk: 0.0165, thin: 0.2,
    reach: (r) => (1 - r) ** 0.8 * 0.96 + 0.06,
  },
};

function conifer(model: number, w: Whorls, level: 0 | 1): FloraShape {
  const full = level === 0;
  const aspect = aspectOf(model);
  const m = new Maker(w.tint);
  const cell = CELLS[w.cell];
  const levels = full ? w.levels : Math.ceil(w.levels * 0.52);
  const cards = full ? w.cards : Math.max(4, w.cards - 2);
  const along = full ? 2 : 1;
  const wide0 = full ? w.width : w.width * 1.42;
  for (let l = 0; l < levels; l++) {
    const t = l / (levels - 1);
    const y = w.from + (0.965 - w.from) * t ** 0.94;
    const rise = (y - w.from) / (1 - w.from);
    for (let c = 0; c < cards; c++) {
      const r = (k: number): number => hash2(l * 16 + c, k, 300 + model);
      const angle = ((c + (l % 2) * 0.5 + (r(0) - 0.5) * 0.62) / cards) * Math.PI * 2;
      const length = Math.max(0.03, w.reach(rise) * aspect * (1 - w.uneven * 0.62 + r(1) * w.uneven));
      const wide = length * wide0 * (0.85 + r(2) * 0.3) * 0.5;
      const [sx, cx] = [Math.sin(angle), Math.cos(angle)];
      const first = m.p.length / 3;
      const drop = w.droop * (1 - rise * 0.7) * (0.75 + r(3) * 0.5);
      const yy = y + (r(4) - 0.5) * 0.024;
      for (let i = 0; i <= along; i++) {
        const u = i / along;
        const out = u * length;
        for (let j = 0; j <= 2; j++) {
          const v = j / 2;
          const side = (v - 0.5) * 2 * wide * (0.6 + u * 0.5);
          const fall = (-drop * u ** 1.6 + w.lift * u) * length - Math.abs(v - 0.5) * 2 * wide * w.fold;
          const n = unit([sx * (0.4 + u * 0.55) + cx * (v - 0.5) * 0.7, 0.6 + rise * 0.3, cx * (0.4 + u * 0.55) - sx * (v - 0.5) * 0.7]);
          const tone = Math.min(1, 0.2 + u * 0.5 + rise * 0.32);
          m.vertex([sx * out + cx * side, yy + fall, cx * out - sx * side], n, cell.x + (0.015 + u * 0.97) * cell.w, cell.y + (0.02 + v * 0.96) * cell.h, tone * 1.5 + 0.12);
        }
      }
      for (let i = 0; i < along; i++) {
        for (let j = 0; j < 2; j++) {
          const a = first + i * 3 + j;
          m.i.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
        }
      }
    }
  }
  // The leading shoot, as two upright cards that cross.
  for (const angle of [0.3, 0.3 + Math.PI / 2]) {
    const first = m.p.length / 3;
    const wide = 0.02;
    for (const [u, side] of [[0, -1], [0, 1], [1, -1], [1, 1]] as const) {
      m.vertex([Math.sin(angle) * side * wide, 0.9 + u * 0.1, Math.cos(angle) * side * wide], unit([Math.sin(angle) * side * 0.5, 0.86, Math.cos(angle) * side * 0.5]),
        cell.x + (0.45 + u * 0.52) * cell.w, cell.y + (0.5 + side * 0.22) * cell.h, 1.35);
    }
    m.i.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
  }
  const lean = (hash2(model, 1, 310) - 0.5) * 0.01;
  const steps = full ? 4 : 2;
  const points: V3[] = [];
  const radii: number[] = [];
  for (let k = 0; k <= steps; k++) {
    const y = (k / steps) ** 1.25 * 0.94;
    points.push([lean * Math.sin(y * 5), y, lean * Math.cos(y * 4)]);
    radii.push(w.trunk * (k === 0 ? 1.5 : 1 - (1 - w.thin * 0.3) * (y / 0.94)));
  }
  m.tube(points, radii, full ? 8 : 5, 'bark', model === Model.Pine ? [1.55, 1.2, 1] : [1.1, 1.05, 1]);
  return m.done(aspect);
}

interface Crown {
  readonly cells: readonly CellName[];
  readonly tint: V3;
  readonly bark: 'bark' | 'pale';
  readonly barkTint: V3;
  /** Height where the crown starts, and of its middle. */
  readonly from: number;
  readonly heart: number;
  /** Reach by the height in the crown from 0 to 1, as a share of the widest. */
  readonly reach: (rise: number) => number;
  readonly clumps: number;
  /** Size of a clump of leaves as a share of the height. */
  readonly size: number;
  /** Clumps bunch around this many boughs, with gaps between. 0 spreads them evenly. */
  readonly boughs: number;
  readonly stems: number;
  readonly trunk: number;
  /** Leaves hang down instead of turning every way. */
  readonly hangs: boolean;
}

const CROWNS: Readonly<Partial<Record<number, Crown>>> = {
  [Model.Broadleaf]: { cells: ['broad'], tint: [1.12, 1.12, 0.92], bark: 'bark', barkTint: [1.25, 1.2, 1.15], from: 0.24, heart: 0.56, reach: (r) => Math.sqrt(Math.max(0, 1 - ((r - 0.42) / 0.62) ** 2)), clumps: 88, size: 0.125, boughs: 9, stems: 1, trunk: 0.026, hangs: false },
  [Model.Mango]: { cells: ['mango'], tint: [0.98, 1.06, 0.88], bark: 'bark', barkTint: [1.05, 1, 0.95], from: 0.17, heart: 0.5, reach: (r) => Math.sqrt(Math.max(0, 1 - ((r - 0.36) / 0.66) ** 2)) ** 0.8, clumps: 92, size: 0.128, boughs: 12, stems: 1, trunk: 0.034, hangs: false },
  [Model.Birch]: { cells: ['small'], tint: [1.12, 1.12, 0.9], bark: 'pale', barkTint: [1.25, 1.22, 1.18], from: 0.2, heart: 0.58, reach: (r) => Math.sqrt(Math.max(0, 1 - ((r - 0.4) / 0.64) ** 2)), clumps: 52, size: 0.115, boughs: 7, stems: 3, trunk: 0.015, hangs: false },
  [Model.Eucalyptus]: { cells: ['hanging'], tint: [0.98, 1.05, 0.95], bark: 'pale', barkTint: [1.3, 1.24, 1.16], from: 0.4, heart: 0.72, reach: (r) => 0.55 + 0.45 * Math.sin(Math.min(1, r * 1.15) * 2.7), clumps: 50, size: 0.088, boughs: 7, stems: 1, trunk: 0.014, hangs: true },
  [Model.Poplar]: { cells: ['small'], tint: [1.02, 1.2, 0.84], bark: 'pale', barkTint: [0.95, 0.95, 0.88], from: 0.05, heart: 0.5, reach: (r) => 0.35 + 0.65 * Math.sin((0.16 + r * 0.8) * Math.PI) ** 0.7, clumps: 66, size: 0.07, boughs: 0, stems: 1, trunk: 0.012, hangs: false },
  [Model.Apple]: { cells: ['blossom', 'blossom', 'small'], tint: [1.1, 1.08, 1.02], bark: 'bark', barkTint: [1.35, 1.3, 1.25], from: 0.24, heart: 0.6, reach: (r) => Math.sqrt(Math.max(0, 1 - ((r - 0.42) / 0.6) ** 2)), clumps: 40, size: 0.215, boughs: 6, stems: 1, trunk: 0.034, hangs: false },
  [Model.Rhododendron]: { cells: ['rhododendron'], tint: [1.05, 1.02, 0.95], bark: 'bark', barkTint: [1.45, 1.2, 1.05], from: 0.2, heart: 0.58, reach: (r) => Math.sqrt(Math.max(0, 1 - ((r - 0.4) / 0.62) ** 2)), clumps: 46, size: 0.165, boughs: 7, stems: 3, trunk: 0.022, hangs: false },
  [Model.Willow]: { cells: ['hanging'], tint: [1.24, 1.28, 0.98], bark: 'bark', barkTint: [1.2, 1.15, 1.05], from: 0.2, heart: 0.58, reach: (r) => Math.sqrt(Math.max(0, 1 - ((r - 0.4) / 0.62) ** 2)), clumps: 46, size: 0.17, boughs: 7, stems: 2, trunk: 0.032, hangs: true },
  [Model.Shrub]: { cells: ['thorn', 'thorn', 'weeds'], tint: [1.1, 1.08, 0.95], bark: 'bark', barkTint: [1, 1, 1], from: 0, heart: 0.1, reach: (r) => Math.sqrt(Math.max(0, 1 - r * r)), clumps: 11, size: 0.42, boughs: 0, stems: 0, trunk: 0, hangs: false },
};

function leafy(model: number, w: Crown, level: 0 | 1): FloraShape {
  const full = level === 0;
  const aspect = aspectOf(model);
  const m = new Maker(w.tint);
  const heart: V3 = [0, w.heart, 0];
  const r = (i: number, k: number): number => hash2(i, k, 330 + model);
  const boughs = Array.from({ length: w.boughs }, (_, b) => {
    const rise = 0.12 + ((b + 0.5) / w.boughs) * 0.8;
    const angle = b * 2.4 + r(b, 40) * 0.9;
    const out = aspect * w.reach(rise) * (0.5 + r(b, 41) * 0.28);
    return [Math.sin(angle) * out, w.from + (1 - w.from) * rise, Math.cos(angle) * out] as V3;
  });
  const clumps = full ? w.clumps : Math.ceil(w.clumps * 0.3);
  const size = full ? w.size : w.size * 1.72;
  for (let c = 0; c < clumps; c++) {
    const t = (c + 0.5) / clumps;
    const rise = Math.min(1, Math.max(0, t + (r(c, 0) - 0.5) * 0.1));
    const angle = c * 2.39996 + (r(c, 1) - 0.5) * 0.8;
    const share = Math.sqrt(0.3 + r(c, 2) * 0.7);
    const room = Math.max(0, aspect * w.reach(rise) - size * 0.45);
    let at: V3 = [Math.sin(angle) * room * share, w.from + size * 0.35 + (1 - w.from - size * 0.95) * rise, Math.cos(angle) * room * share];
    if (boughs.length > 0) {
      // Leaves gather around the ends of the boughs, and light falls through between them.
      let best = boughs[0]!;
      let least = Infinity;
      for (const b of boughs) {
        const d = (b[0] - at[0]) ** 2 + (b[1] - at[1]) ** 2 * 1.3 + (b[2] - at[2]) ** 2;
        if (d < least) [least, best] = [d, b];
      }
      const pull = 0.34;
      at = [at[0] + (best[0] - at[0]) * pull, at[1] + (best[1] - at[1]) * pull, at[2] + (best[2] - at[2]) * pull];
    }
    const outward = unit([at[0] - heart[0], (at[1] - heart[1]) * 0.8 + 0.02, at[2] - heart[2]]);
    const cell = w.cells[c % w.cells.length]!;
    const tone = (p: V3): number => {
      const depth = Math.hypot(p[0], p[2]) / aspect;
      return 0.36 + depth * 0.5 + ((p[1] - w.from) / (1 - w.from)) * 0.62 + (r(c, 3) - 0.5) * 0.22;
    };
    const s = size * (0.78 + r(c, 4) * 0.44);
    if (w.hangs) {
      const turn = r(c, 5) * 3.14159;
      for (let k = 0; k < 2; k++) {
        const a = turn + (k * Math.PI) / 2;
        m.card([at[0], at[1] - s * 0.35, at[2]], [Math.cos(a) * s, 0, Math.sin(a) * s], [0, s * 1.15, 0], cell, heart, tone, r(c, 6 + k) < 0.5);
      }
      continue;
    }
    // One card faces out of the crown, and one stands across it, so that no side looks thin.
    const helper: V3 = Math.abs(outward[1]) > 0.85 ? [1, 0, 0] : [0, 1, 0];
    const right = unit(cross(helper, outward));
    const up = cross(outward, right);
    const roll = model === Model.Shrub ? 0 : r(c, 5) * 6.283;
    const [cs, sn] = [Math.cos(roll) * s, Math.sin(roll) * s];
    const tilt = (r(c, 8) - 0.5) * 0.7;
    const one: V3 = [right[0] * cs + up[0] * sn, right[1] * cs + up[1] * sn, right[2] * cs + up[2] * sn];
    const two: V3 = [up[0] * cs - right[0] * sn + outward[0] * tilt * s, up[1] * cs - right[1] * sn + outward[1] * tilt * s, up[2] * cs - right[2] * sn + outward[2] * tilt * s];
    if (model === Model.Shrub) {
      const a = r(c, 5) * 6.283;
      m.card([at[0] * 0.6, s * 0.92, at[2] * 0.6], [Math.cos(a) * s, 0, Math.sin(a) * s], [at[0] * 0.5, s * 0.95, at[2] * 0.5], cell, heart, tone, r(c, 6) < 0.5);
      continue;
    }
    m.card(at, one, two, cell, heart, tone, r(c, 6) < 0.5);
    if (full || c % 2 === 0) m.card(at, [outward[0] * s * 0.9, outward[1] * s * 0.9, outward[2] * s * 0.9], two, cell, heart, tone, r(c, 7) < 0.5);
  }
  // Stems, and limbs that reach up to the boughs.
  for (let s = 0; s < w.stems; s++) {
    const a = s * 2.2 + r(s, 50);
    const lean = w.stems > 1 ? 0.13 : 0.022;
    const top = Math.min(0.92, w.heart + 0.22);
    const steps = full ? 4 : 2;
    const points: V3[] = [];
    const radii: number[] = [];
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      const bow = Math.sin(f * 2.2 + s) * lean;
      points.push([Math.sin(a) * bow * (0.4 + f), f * top, Math.cos(a) * bow * (0.4 + f)]);
      radii.push(w.trunk * (k === 0 ? 1.45 : 1 - f * 0.72) * (w.stems > 1 ? 0.8 : 1));
    }
    m.tube(points, radii, full ? 7 : 4, w.bark, w.barkTint);
    if (!full) continue;
    boughs.filter((_, b) => b % w.stems === s).forEach((b, k) => {
      const f = Math.max(0.2, Math.min(0.85, (b[1] - 0.16) / top));
      const from = points[Math.min(steps, Math.max(0, Math.floor(f * steps)))]!;
      const root: V3 = [from[0], Math.min(b[1] - 0.05, from[1] + 0.02), from[2]];
      m.tube([root, [(root[0] + b[0]) / 2, (root[1] + b[1]) / 2 + 0.02 + (k % 2) * 0.02, (root[2] + b[2]) / 2], b], [w.trunk * 0.46, w.trunk * 0.3, w.trunk * 0.12], 4, w.bark, w.barkTint);
    });
  }
  return m.done(aspect);
}

/** Builds a plant, in full detail for level 0 and with about a quarter of it for level 1. */
export function buildPlant(model: number, level: 0 | 1): FloraShape {
  const w = CONIFERS[model];
  if (w) return conifer(model, w, level);
  return leafy(model, CROWNS[model]!, level);
}
