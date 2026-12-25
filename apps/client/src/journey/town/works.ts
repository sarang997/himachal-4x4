import { Built, DECK_DEPTH, hash2, RoadKind, roadworks, ROAD_STEP, TILE, type Item, type Land, type RoadLine } from '@switchback/world';
import type { MeshMaker, Rgb } from './mesh.ts';
import { Skin } from './skins.ts';

type V3 = [number, number, number];

/** Road surface that does not lie on the ground: the decks of bridges and the floors of tunnels. */
export interface DeckMesh {
  /** From the corner of the patch. */
  readonly position: Float32Array<ArrayBuffer>;
  /** Metres left of the middle, metres along, half the paved width, and the kind of road, plus 8 inside tunnels. */
  readonly road: Float32Array<ArrayBuffer>;
  readonly index: Uint32Array<ArrayBuffer>;
}

/** Painted dashes and lamps repeat in this many metres. */
const ALONG = 36;
/** Metres that the road of a bridge is drawn onto each bank. */
const APRON = 3;
/** Metres between lamps in a tunnel. */
export const LAMPS = 12;
/** Height at which the walls of a tunnel start to bend inward. */
const SPRING = 3.1;

const WHITE: Rgb = [255, 255, 255];
const STEEL: Rgb = [176, 182, 186];
const YELLOW: Rgb = [236, 190, 52];
const LIMEWASH: Rgb = [240, 238, 230];

/** Adds everything that was built for the roads of one patch, and returns the surfaces that wheels run on. */
export function buildWorks(land: Land, m: MeshMaker, x0: number, z0: number, size: number, near: boolean): DeckMesh | null {
  const items: Item[] = [];
  for (let tz = z0 / TILE; tz < (z0 + size) / TILE; tz++) for (let tx = x0 / TILE; tx < (x0 + size) / TILE; tx++) roadworks(land, tx, tz, items);
  const [position, road, index]: [number[], number[], number[]] = [[], [], []];
  for (const item of items) {
    const line = land.roads[item.road]!;
    m.begin(item.x - x0, item.y, item.z - z0, item.hx, item.hz, Math.floor(item.tint * 256));
    if (item.kind === 'deck' || item.kind === 'lining') {
      const { sample: i } = item;
      const half = item.wide / 2;
      const first = position.length / 3;
      const tunnel = item.kind === 'lining';
      const start = ((i * ROAD_STEP) % ALONG) + ALONG;
      // Bridges lap over their banks. The drawn ground gets coarser with distance and falls away earlier there.
      const rows: (readonly [number, number, number])[] = [[i, start, 0], [i + 1, start + ROAD_STEP, 0]];
      if (!tunnel && line.built[i - 1] !== Built.Bridge) rows.unshift([i, start - APRON, -APRON]);
      if (!tunnel && line.built[i + 2] !== Built.Bridge) rows.push([i + 1, start + ROAD_STEP + APRON, APRON]);
      for (const [k, along, on] of rows) {
        const climb = on === 0 ? 0 : (line.y[i + 1]! - line.y[i]!) / ROAD_STEP;
        for (const side of on === 0 ? [half, -half] : [half - 0.65, 0.65 - half]) {
          position.push(line.x[k]! + line.hz[k]! * side + line.hx[k]! * on - x0, line.y[k]! + climb * on + (tunnel || on !== 0 ? 0.03 : 0.01), line.z[k]! - line.hx[k]! * side + line.hz[k]! * on - z0);
          road.push(side, along, line.paved[k]!, line.kind[i]! + (tunnel ? 8 : 0));
        }
      }
      for (let q = 0; q + 1 < rows.length; q++) index.push(first + q * 2, first + q * 2 + 1, first + q * 2 + 2, first + q * 2 + 1, first + q * 2 + 3, first + q * 2 + 2);
      if (tunnel) lining(m, item, line, near);
      else deck(m, item, line, near);
    } else if (item.kind === 'deck-rail') rail(m, item, line, near);
    else if (item.kind === 'pier') pier(m, item);
    else if (item.kind === 'barrier') barrier(m, item, line, near);
    else if (item.kind === 'parapet') parapet(m, item);
    else portal(m, item, near);
  }
  return index.length === 0 ? null : { position: Float32Array.from(position), road: Float32Array.from(road), index: Uint32Array.from(index) };
}

/** A point beside a sample of a road, seen from an item on that road. */
function beside(item: Item, line: RoadLine, k: number, aside: number, up: number): V3 {
  const [dx, dz] = [line.x[k]! + line.hz[k]! * aside - item.x, line.z[k]! - line.hx[k]! * aside - item.z];
  return [dx * item.hz - dz * item.hx, line.y[k]! + up - item.y, dx * item.hx + dz * item.hz];
}

/** A strip between two lines that follow the road, each given as metres aside and up. Where the second is above the first, it looks to the left. */
function strip(m: MeshMaker, item: Item, line: RoadLine, a: readonly [number, number], b: readonly [number, number], skin: number, tint: Rgb, open: readonly [number, number] = [1, 1], v0 = 1, v1 = 0, gloss = 0): void {
  const { sample: i } = item;
  const u = ((i * ROAD_STEP) % ALONG) / 3;
  m.quad(beside(item, line, i + 1, a[0], a[1]), beside(item, line, i, a[0], a[1]), beside(item, line, i, b[0], b[1]), beside(item, line, i + 1, b[0], b[1]), u + ROAD_STEP / 3, v0, u, v1, skin, tint, open, gloss);
}

function deck(m: MeshMaker, item: Item, line: RoadLine, near: boolean): void {
  const half = item.wide / 2;
  strip(m, item, line, [half, -DECK_DEPTH], [half, 0.01], Skin.Concrete, WHITE, [0.8, 1], 0.25, 0);
  strip(m, item, line, [-half, 0.01], [-half, -DECK_DEPTH], Skin.Concrete, WHITE, [1, 0.8], 0, 0.25);
  strip(m, item, line, [-half, -DECK_DEPTH], [half, -DECK_DEPTH], Skin.Concrete, [170, 166, 160], [0.4, 0.4], 0, half * 0.66);
  // Beams run beneath the slab.
  for (const at of near ? [-0.55, 0, 0.55] : [0]) {
    const [c, w, d] = [half * at, near ? 0.28 : half * 0.6, DECK_DEPTH + 0.95];
    strip(m, item, line, [c + w, -d], [c + w, -DECK_DEPTH], Skin.Concrete, [200, 196, 188], [0.55, 0.5], 0.3, 0);
    strip(m, item, line, [c - w, -DECK_DEPTH], [c - w, -d], Skin.Concrete, [200, 196, 188], [0.5, 0.55], 0, 0.3);
    strip(m, item, line, [c - w, -d], [c + w, -d], Skin.Concrete, [160, 156, 150], [0.4, 0.4], 0, 0.2);
  }
}

/** Which side of its road an item stands on: 1 for the left and -1 for the right. */
function sideOf(item: Item, line: RoadLine): 1 | -1 {
  const k = item.sample;
  const [mx, mz] = [(line.x[k]! + line.x[k + 1]!) / 2, (line.z[k]! + line.z[k + 1]!) / 2];
  return (item.x - mx) * item.hz - (item.z - mz) * item.hx > 0 ? 1 : -1;
}

function rail(m: MeshMaker, item: Item, line: RoadLine, near: boolean): void {
  const side = sideOf(item, line);
  const at = side * ((line.paved[item.sample]! + line.paved[item.sample + 1]!) / 2 + 0.5);
  const solid = line.kind[item.sample]! <= RoadKind.FourLane;
  const wall = (from: number, to: number, w: number, skin: number, tint: Rgb): void => {
    strip(m, item, line, [at + w, from], [at + w, to], skin, tint, [0.85, 1], (to - from) / 3, 0);
    strip(m, item, line, [at - w, to], [at - w, from], skin, tint, [1, 0.85], 0, (to - from) / 3);
    strip(m, item, line, [at + w, to], [at - w, to], skin, tint, [1, 1], 0, 0.1);
  };
  if (solid) return wall(0, 0.95, 0.14, Skin.Concrete, WHITE);
  if (!near) return wall(0.1, 0.95, 0.06, Skin.Plaster, [150, 156, 160]);
  wall(0, 0.3, 0.2, Skin.Bands, Math.floor(item.sample / 40) % 2 ? YELLOW : LIMEWASH);
  strip(m, item, line, [at, 0.28], [at, 1.08], Skin.RailIron, [205, 214, 222], [0.9, 1], 1, 0, 0.3);
  strip(m, item, line, [at, 1.08], [at, 0.28], Skin.RailIron, [205, 214, 222], [1, 0.9], 0, 1, 0.3);
  const [x, y, z] = beside(item, line, item.sample, at, 0.56);
  m.box(x, y, z, 0.2, 1.16, 0.2, Skin.Concrete, WHITE, 'fblrt');
}

function pier(m: MeshMaker, item: Item): void {
  const { wide, tall, long } = item;
  m.box(0, tall / 2, 0, wide, tall, long, Skin.Concrete, WHITE, 'fblr', 1 / 3, [0.7, 0.6]);
  m.box(0, tall - 0.45, 0, wide + 1.6, 0.9, long + 0.7, Skin.Concrete, WHITE, 'fblru', 1 / 3, [0.7, 0.55]);
}

/** Steel crash barriers: a folded beam on short posts. */
function barrier(m: MeshMaker, item: Item, line: RoadLine, near: boolean): void {
  const side = sideOf(item, line);
  const at = side * ((line.paved[item.sample]! + line.paved[item.sample + 1]!) / 2 + (line.kind[item.sample]! === RoadKind.Hill ? 1.15 : 0.95));
  // The profile is drawn from its foot to its top, as metres toward the road and up.
  const folds: readonly (readonly [number, number])[] = near ? [[0.05, 0.42], [0.14, 0.49], [0.14, 0.53], [0.06, 0.58], [0.14, 0.64], [0.14, 0.68], [0.05, 0.75]] : [[0.08, 0.42], [0.08, 0.75]];
  const put = (a: readonly [number, number], b: readonly [number, number], back: boolean): void => {
    const [p, q] = back === (side === 1) ? [a, b] : [b, a];
    strip(m, item, line, [at - side * p[0], p[1]], [at - side * q[0], q[1]], Skin.Plaster, STEEL, [0.95, 1], 0.1, 0, 0.55);
  };
  for (let k = 0; k + 1 < folds.length; k++) put(folds[k]!, folds[k + 1]!, false);
  put([0.03, 0.42], [0.03, 0.75], true);
  if (!near) return;
  for (const f of [0.25, 0.75]) {
    const [a, b] = [beside(item, line, item.sample, at, 0.36), beside(item, line, item.sample + 1, at, 0.36)];
    m.box(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, 0.09, 0.8, 0.13, Skin.Plaster, [150, 154, 156], 'fblrt');
  }
}

/** Blocks along the edge of a hill road, painted in bands or left as bare stone. */
function parapet(m: MeshMaker, item: Item): void {
  const { wide, tall, long, climb } = item;
  const stretch = Math.floor(item.sample / 60);
  const r = hash2(stretch, item.road, 771);
  const [skin, tint]: [number, Rgb] = r < 0.42 ? [Skin.Bands, YELLOW] : r < 0.72 ? [Skin.Bands, LIMEWASH] : [Skin.Rubble, WHITE];
  const [w, l, s] = [wide / 2, long / 2, climb * (long / 2)];
  // Each stands a little out of line, as though a lorry had leaned on it.
  const lean = (item.tint - 0.5) * 0.09;
  const at = (x: number, y: number, z: number): V3 => [x + y * lean, y + (z > 0 ? s : -s), z];
  const v = tall / 1.2;
  const u = long / 3;
  m.quad(at(w, -0.3, l), at(w, -0.3, -l), at(w, tall, -l), at(w, tall, l), 0, v, u, 0, skin, tint, [0.75, 1]);
  m.quad(at(-w, -0.3, -l), at(-w, -0.3, l), at(-w, tall, l), at(-w, tall, -l), 0, v, u, 0, skin, tint, [0.75, 1]);
  m.quad(at(-w, -0.3, l), at(w, -0.3, l), at(w, tall, l), at(-w, tall, l), 0.02, v, 0.15, 0, skin, tint, [0.75, 1]);
  m.quad(at(w, -0.3, -l), at(-w, -0.3, -l), at(-w, tall, -l), at(w, tall, -l), 0.02, v, 0.15, 0, skin, tint, [0.75, 1]);
  m.quad(at(w, tall, l), at(w, tall, -l), at(-w, tall, -l), at(-w, tall, l), 0, 0.3, u, 0, skin, tint);
}

/** The arch of a tunnel from its left foot to its right one, as metres aside and up. */
export function arch(half: number, tall: number, steps: number): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [[half, 0], [half, SPRING]];
  for (let k = 1; k < steps; k++) {
    const a = (k / steps) * Math.PI;
    out.push([Math.cos(a) * half, SPRING + Math.sin(a) * (tall - SPRING)]);
  }
  out.push([-half, SPRING], [-half, 0]);
  return out;
}

function lining(m: MeshMaker, item: Item, line: RoadLine, near: boolean): void {
  const half = item.wide / 2;
  const ring = arch(half, item.tall, near ? 8 : 4);
  m.inside = 1;
  for (let k = 0; k + 1 < ring.length; k++) {
    const [a, b] = [ring[k]!, ring[k + 1]!];
    const low = k === 0 || k === ring.length - 2;
    strip(m, item, line, b, a, Skin.Concrete, low ? [214, 208, 192] : [150, 146, 138], [1, 1], 0, Math.hypot(b[0] - a[0], b[1] - a[1]) / 3);
  }
  if (near && (item.sample * ROAD_STEP) % LAMPS === 0) {
    m.glow = 1;
    for (const side of [1, -1]) {
      const [x, y, z] = beside(item, line, item.sample, side * (half - 0.42), 4.45);
      m.box(x, y, z, 0.14, 0.2, 1.3, Skin.Plaster, [255, 214, 150], side === 1 ? 'ru' : 'lu');
    }
    m.glow = 0;
  }
  m.inside = 0;
}

/** The stone face around the mouth of a tunnel. Its +Z looks out over the road. */
function portal(m: MeshMaker, item: Item, near: boolean): void {
  const half = item.wide / 2;
  const [w, h] = [half + 3.4, item.tall + 2.8];
  const ring = arch(half, item.tall, near ? 12 : 6);
  const face = (p: readonly [number, number], z = 0): V3 => [p[0], p[1], z];
  const flat = (a: V3, b: V3, c: V3, d: V3, skin: number, tint: Rgb): void => {
    const n: V3 = [0, 0, 1];
    const i = [a, b, c, d].map((p) => m.corner(p, n, p[0] / 3 + 8, -p[1] / 3 + 8, skin, tint));
    m.triangle(i[0]!, i[1]!, i[2]!);
    m.triangle(i[0]!, i[2]!, i[3]!);
  };
  for (const s of [1, -1]) {
    const [a, b] = s === 1 ? [half, w] : [-w, -half];
    flat([a, -2.5, 0], [b, -2.5, 0], [b, SPRING, 0], [a, SPRING, 0], Skin.Rubble, WHITE);
  }
  // Above the springing, the wall fans out from the arch to its square top.
  const top = ring.slice(1, -1);
  const outer = (p: readonly [number, number]): V3 => {
    const [dx, dy] = [p[0], p[1] - SPRING];
    const f = Math.min(Math.abs(dx) > 1e-3 ? w / Math.abs(dx) : Infinity, dy > 1e-3 ? (h - SPRING) / dy : Infinity);
    return [dx * f, SPRING + dy * f, 0];
  };
  for (let k = 0; k + 1 < top.length; k++) {
    const [p, q] = [top[k]!, top[k + 1]!];
    const [a, b] = [outer(p), outer(q)];
    flat(face(q), face(p), a, b, Skin.Rubble, WHITE);
    // The corner of the square between two rays that hit different edges of it.
    if (Math.abs(a[0]) === w && b[1] === h) flat(b, a, [a[0], h, 0], [a[0], h, 0], Skin.Rubble, WHITE);
    else if (a[1] === h && Math.abs(b[0]) === w) flat(b, a, [b[0], h, 0], [b[0], h, 0], Skin.Rubble, WHITE);
  }
  // A painted ring marks the edge of the opening.
  let along = 0;
  for (let k = 0; k + 1 < ring.length; k++) {
    const [p, q] = [ring[k]!, ring[k + 1]!];
    const out = (r: readonly [number, number]): V3 => {
      const [dx, dy] = [r[0], Math.max(0, r[1] - SPRING)];
      const l = Math.hypot(dx, dy) || 1;
      return [r[0] + (dx / l) * 0.55, r[1] + (dy / l) * 0.55, 0.12];
    };
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]) / 3;
    m.quad(face(q, 0.12), face(p, 0.12), out(p), out(q), along + long, 0.5, along, 0, Skin.Bands, YELLOW);
    m.quad(face(q, -0.6), face(p, -0.6), face(p, 0.12), face(q, 0.12), along + long, 0.3, along, 0, Skin.Concrete, WHITE, [0.4, 0.9]);
    along += long;
  }
  m.box(0, h + 0.2, -0.4, w * 2 + 0.5, 0.45, 1.3, Skin.Concrete, WHITE);
  for (const s of [1, -1]) {
    // Wings lean back into the hill on both sides.
    const [a, b]: [V3, V3] = [[s * w, -2.5, 0], [s * (w + 5), -2.5, 3.6]];
    const [c, d]: [V3, V3] = [[s * (w + 5), 2.4, 3.6], [s * w, h, 0]];
    if (s === 1) m.quad(a, b, c, d, 0, 3, 2, 0, Skin.Rubble, WHITE);
    else m.quad(b, a, d, c, 0, 3, 2, 0, Skin.Rubble, WHITE);
  }
}
