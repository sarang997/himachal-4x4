import { COARSE, Cover, drynessAt, FINE, REAL_HEIGHT, smoothstep, snowCover, snowiness, type LakeData } from '@switchback/world';

/** What the relief is painted from. */
export interface ReliefJob {
  readonly x0: number;
  readonly z0: number;
  readonly width: number;
  readonly height: number;
  readonly heights: Float32Array;
  readonly land: Uint8Array;
  readonly lakes: readonly LakeData[];
}

/** Pixels along one cell of the coarse grid. */
export const FINER = 2;
/** Real altitude above which snow lies on the map. */
const SNOW_LINE = 4000;
/** Metres of the game between contour lines, which are 500 real metres. */
const CONTOUR = 100;

type Tone = readonly [number, number, number];
/** Paper colours by real altitude. */
const GROUND: readonly (readonly [altitude: number, tone: Tone])[] = [
  [200, [230, 223, 180]], [500, [219, 217, 166]], [1000, [203, 209, 153]], [2000, [186, 197, 146]], [2900, [199, 192, 150]], [3600, [214, 194, 156]], [4600, [226, 209, 180]], [6000, [240, 232, 218]],
];
const WOODS: Tone = [139, 166, 116];
const DESERT: Tone = [222, 194, 148];
const TOWN: Tone = [214, 180, 150];
const SNOW: Tone = [250, 250, 248];
const WATER: Tone = [136, 183, 199];
const SHADE: Tone = [92, 84, 112];

/** A value between grid samples, on a curve through the four nearest. */
const curve = (a: number, b: number, c: number, d: number): number => b + 0.25 * (c - a) + 0.125 * (2 * a - 5 * b + 4 * c - d) + 0.0625 * (3 * (b - c) + d - a);

/** Heights at twice the density of the grid, on smooth curves. */
function doubled(from: Float32Array, w: number, h: number): Float32Array {
  const W = w * FINER;
  const out = new Float32Array(W * h * FINER);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const at = (k: number): number => from[j * w + Math.min(w - 1, Math.max(0, k))]!;
      out[j * 2 * W + i * 2] = at(i);
      out[j * 2 * W + i * 2 + 1] = curve(at(i - 1), at(i), at(i + 1), at(i + 2));
    }
  }
  for (let j = 0; j < h; j++) {
    const row = (k: number): number => Math.min(h - 1, Math.max(0, k)) * 2 * W;
    const [a, b, c, d] = [row(j - 1), row(j), row(j + 1), row(j + 2)];
    for (let i = 0; i < W; i++) out[(j * 2 + 1) * W + i] = curve(out[a + i]!, out[b + i]!, out[c + i]!, out[d + i]!);
  }
  return out;
}

/** Paints the whole land as a shaded map on paper, lit from the north-west. North is up. */
export function paintRelief({ x0, z0, width, height, heights, land, lakes }: ReliefJob): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  const [W, H] = [width * FINER, height * FINER];
  const ground = doubled(heights, width, height);
  const step = COARSE / FINER;
  const data = new Uint8ClampedArray(W * H * 4);
  const tone = [0, 0, 0];
  const toward = (to: Tone, share: number): void => {
    for (let c = 0; c < 3; c++) tone[c] = tone[c]! + (to[c]! - tone[c]!) * share;
  };
  /** Share of a kind of cover around a pixel, so that woods have soft edges. */
  const share = (i: number, j: number, test: (cover: number) => boolean): number => {
    const [x, y] = [Math.max(0, i / FINER - 0.25), Math.max(0, j / FINER - 0.25)];
    const [a, b] = [Math.floor(x), Math.floor(y)];
    const [c, d] = [Math.min(width - 1, a + 1), Math.min(height - 1, b + 1)];
    const [u, v] = [x - a, y - b];
    const at = (p: number, q: number): number => (test(land[q * width + p]!) ? 1 : 0);
    return (at(a, b) * (1 - u) + at(c, b) * u) * (1 - v) + (at(a, d) * (1 - u) + at(c, d) * u) * v;
  };
  const woods = (c: number): boolean => c === Cover.Trees || c === Cover.Orchard;
  const built = (c: number): boolean => c === Cover.Built;
  for (let j = 0; j < H; j++) {
    const [up, down] = [Math.max(0, j - 1) * W, Math.min(H - 1, j + 1) * W];
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      const [l, r] = [Math.max(0, i - 1), Math.min(W - 1, i + 1)];
      const y = ground[k]!;
      const [sx, sz] = [(ground[j * W + r]! - ground[j * W + l]!) / (2 * step), (ground[down + i]! - ground[up + i]!) / (2 * step)];
      const [x, z] = [x0 + i * step, z0 + j * step];
      const real = y * REAL_HEIGHT;
      let g = 1;
      while (g < GROUND.length - 1 && GROUND[g]![0] < real) g++;
      const [low, high] = [GROUND[g - 1]!, GROUND[g]!];
      const f = Math.min(1, Math.max(0, (real - low[0]) / (high[0] - low[0])));
      for (let c = 0; c < 3; c++) tone[c] = low[1][c]! + (high[1][c]! - low[1][c]!) * f;
      const dry = drynessAt(x, z);
      toward(DESERT, dry * 0.55 * smoothstep(2200, 3000, real));
      toward(WOODS, share(i, j, woods) * 0.62 * (1 - dry * 0.6));
      toward(TOWN, share(i, j, built) * 0.75);
      const slope = Math.sqrt(sx * sx + sz * sz);
      const snow = snowCover(snowiness(y, slope, slope > 0.01 ? (sz / slope) * Math.min(1, slope * 1.6) : 0, x, z), SNOW_LINE);
      toward(SNOW, snow * 0.92);
      // Light from the north-west, and a little from the west, so that ridges that run toward the light show as well.
      const steep = 1 / Math.sqrt(1 + 2.6 * slope * slope);
      const lit = (0.62 + 1.6 * (0.42 * sx + 0.42 * sz)) * steep;
      const side = (0.62 + 1.6 * 0.6 * sx) * steep;
      const light = lit * 0.75 + side * 0.25 - 0.62;
      if (light < 0) toward(SHADE, Math.min(0.72, -light * 1.15) * (1 - snow * 0.25));
      else toward(SNOW, Math.min(0.6, light * 0.75));
      const band = Math.floor(y / CONTOUR);
      if (band !== Math.floor(ground[j * W + r]! / CONTOUR) || band !== Math.floor(ground[down + i]! / CONTOUR)) for (let c = 0; c < 3; c++) tone[c]! *= [0.9, 0.86, 0.8][c]!;
      for (let c = 0; c < 3; c++) data[k * 4 + c] = tone[c]!;
      data[k * 4 + 3] = 255;
    }
  }
  // Lakes are stored as rows on the fine grid.
  const fine = step / FINE;
  for (const { rows } of lakes) {
    for (let n = 0; n + 2 < rows.length; n += 3) {
      const j = Math.floor(rows[n]! / fine);
      for (let i = Math.floor(rows[n + 1]! / fine); i <= Math.floor(rows[n + 2]! / fine); i++) {
        if (i < 0 || j < 0 || i >= W || j >= H) continue;
        for (let c = 0; c < 3; c++) data[(j * W + i) * 4 + c] = WATER[c]!;
      }
    }
  }
  return { data, width: W, height: H };
}
