import { aspectOf, buildPlant, MODELS, type FloraShape } from './shapes.ts';
import { SHEET_SIDE, shrink, type Cell, type Level } from './sheet.ts';

/** Pictures of every plant for the distance: two sides of each, seen level, from a little above and from high above. */
export const PICTURES = { across: 2048, down: 384, wide: 64, tall: 128, sides: 2 } as const;
/** Angles in radians that the three rows look down from. */
export const RISES = [0, 0.56, 1.05] as const;
/** Room for branches that reach past the nominal width and height. */
export const MARGIN = 1.24;
export const HEADROOM = 1.06;

export interface Impostors {
  /** Colour in sRGB and cover. */
  readonly colour: Level[];
  /** Normal to the right and upward in the picture, and openness to the sky. */
  readonly shape: Level[];
}

/** Pixels in each direction that are averaged into one. */
const FINE = 3;
const W = PICTURES.wide * FINE;
const H = PICTURES.tall * FINE;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const encode = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055);

/** Draws every plant onto one sheet of pictures. `sheet` holds the painted leaves and its smaller copies. */
export function bakeImpostors(sheet: readonly Level[]): Impostors {
  const colour = new Uint8Array(PICTURES.across * PICTURES.down * 4);
  const shape = new Uint8Array(PICTURES.across * PICTURES.down * 4);
  const cells: Cell[] = [];
  for (let model = 0; model < MODELS; model++) {
    const plant = buildPlant(model, 0);
    for (let side = 0; side < PICTURES.sides; side++) {
      RISES.forEach((rise, row) => {
        const cell = { x: (model * PICTURES.sides + side) * PICTURES.wide, y: row * PICTURES.tall, w: PICTURES.wide, h: PICTURES.tall };
        cells.push(cell);
        draw(plant, aspectOf(model), side * 1.9 + model, rise, sheet);
        resolve(cell, colour, shape);
      });
    }
  }
  return { colour: shrink(colour, PICTURES.across, PICTURES.down, cells), shape: shrink(shape, PICTURES.across, PICTURES.down, cells) };
}

const depth = new Float32Array(W * H);
/** Red, green, blue, two parts of the normal and openness. */
const drawn = new Float32Array(W * H * 6);

function draw(plant: FloraShape, aspect: number, turn: number, rise: number, sheet: readonly Level[]): void {
  depth.fill(-Infinity);
  const count = plant.position.length / 3;
  const [sf, cf, se, ce] = [Math.sin(turn), Math.cos(turn), Math.sin(rise), Math.cos(rise)];
  const wide = aspect * MARGIN;
  const [low, high] = [-wide * se, HEADROOM * ce + wide * se];
  const at = new Float32Array(count * 3);
  const lit = new Float32Array(count * 2);
  for (let k = 0; k < count; k++) {
    const [x, y, z] = [plant.position[k * 3]! * aspect, plant.position[k * 3 + 1]!, plant.position[k * 3 + 2]! * aspect];
    at[k * 3] = ((x * cf - z * sf) / wide / 2 + 0.5) * W;
    at[k * 3 + 1] = (1 - (-x * sf * se + y * ce - z * cf * se - low) / (high - low)) * H;
    at[k * 3 + 2] = x * sf * ce + y * se + z * cf * ce;
    const [nx, ny, nz] = [plant.normal[k * 3]!, plant.normal[k * 3 + 1]!, plant.normal[k * 3 + 2]!];
    lit[k * 2] = nx * cf - nz * sf;
    lit[k * 2 + 1] = -nx * sf * se + ny * ce - nz * cf * se;
  }
  for (let t = 0; t < plant.index.length; t += 3) {
    const [a, b, c] = [plant.index[t]!, plant.index[t + 1]!, plant.index[t + 2]!];
    const [ax, ay, bx, by, cx, cy] = [at[a * 3]!, at[a * 3 + 1]!, at[b * 3]!, at[b * 3 + 1]!, at[c * 3]!, at[c * 3 + 1]!];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 0.05) continue;
    const [ua, va, ub, vb, uc, vc] = [plant.uv[a * 2]!, plant.uv[a * 2 + 1]!, plant.uv[b * 2]!, plant.uv[b * 2 + 1]!, plant.uv[c * 2]!, plant.uv[c * 2 + 1]!];
    const texels = Math.abs((ub - ua) * (vc - va) - (vb - va) * (uc - ua)) * SHEET_SIDE * SHEET_SIDE;
    const level = sheet[Math.min(4, Math.max(0, Math.round(0.5 * Math.log2(texels / Math.abs(area)))))]!;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(ax, bx, cx))), Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(ay, by, cy))), Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)))];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const fb = ((px - ax) * (cy - ay) - (py - ay) * (cx - ax)) / area;
        const fc = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / area;
        const fa = 1 - fb - fc;
        if (fa < 0 || fb < 0 || fc < 0) continue;
        const z = at[a * 3 + 2]! * fa + at[b * 3 + 2]! * fb + at[c * 3 + 2]! * fc;
        const o = y * W + x;
        if (z <= depth[o]!) continue;
        const u = Math.min(level.width - 1, Math.max(0, Math.floor((ua * fa + ub * fb + uc * fc) * level.width)));
        const v = Math.min(level.height - 1, Math.max(0, Math.floor((va * fa + vb * fb + vc * fc) * level.height)));
        const s = (v * level.width + u) * 4;
        if (level.data[s + 3]! < 118) continue;
        depth[o] = z;
        for (let k = 0; k < 3; k++) drawn[o * 6 + k] = LINEAR[level.data[s + k]!]! * (plant.hue[a * 4 + k]! * fa + plant.hue[b * 4 + k]! * fb + plant.hue[c * 4 + k]! * fc);
        drawn[o * 6 + 3] = lit[a * 2]! * fa + lit[b * 2]! * fb + lit[c * 2]! * fc;
        drawn[o * 6 + 4] = lit[a * 2 + 1]! * fa + lit[b * 2 + 1]! * fb + lit[c * 2 + 1]! * fc;
        drawn[o * 6 + 5] = plant.hue[a * 4 + 3]! * fa + plant.hue[b * 4 + 3]! * fb + plant.hue[c * 4 + 3]! * fc;
      }
    }
  }
}

/** Averages the picture that was just drawn into its cell. */
function resolve(cell: Cell, colour: Uint8Array, shape: Uint8Array): void {
  const sum = new Float32Array(6);
  for (let y = 0; y < cell.h; y++) {
    for (let x = 0; x < cell.w; x++) {
      sum.fill(0);
      let n = 0;
      for (let b = 0; b < FINE; b++) {
        for (let a = 0; a < FINE; a++) {
          const o = (y * FINE + b) * W + x * FINE + a;
          if (depth[o] === -Infinity) continue;
          n++;
          for (let k = 0; k < 6; k++) sum[k]! += drawn[o * 6 + k]!;
        }
      }
      const o = ((cell.y + y) * PICTURES.across + cell.x + x) * 4;
      const edge = x === 0 || x === cell.w - 1 || y === 0;
      const cover = edge ? 0 : n / (FINE * FINE);
      colour[o + 3] = shape[o + 3] = Math.round(cover * 255);
      if (n === 0) {
        shape[o] = shape[o + 1] = 128;
        continue;
      }
      for (let k = 0; k < 3; k++) colour[o + k] = Math.round(encode(sum[k]! / n));
      shape[o] = Math.round((Math.max(-1, Math.min(1, sum[3]! / n)) * 0.5 + 0.5) * 255);
      shape[o + 1] = Math.round((Math.max(-1, Math.min(1, sum[4]! / n)) * 0.5 + 0.5) * 255);
      shape[o + 2] = Math.round(Math.min(1, sum[5]! / n) * 255);
    }
  }
}
