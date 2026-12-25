import { hash2, HomeStyle, STOREY, type Home } from '@switchback/world';
import type { MeshMaker, Rgb } from './mesh.ts';
import { Skin } from './skins.ts';

/** Colours that people paint their houses, in sRGB. Most are pale, and a few are not. */
const PAINTS: readonly Rgb[] = [
  [244, 238, 224], [238, 222, 190], [246, 214, 170], [240, 196, 186], [226, 178, 176], [190, 214, 226], [150, 196, 218], [196, 222, 196], [160, 204, 176], [216, 204, 226], [244, 226, 150], [232, 176, 120], [250, 250, 246], [214, 206, 192], [122, 178, 190], [226, 140, 116],
];
const TRIMS: readonly Rgb[] = [[250, 248, 242], [196, 92, 62], [120, 60, 44], [70, 110, 140], [90, 130, 96], [212, 172, 92], [150, 146, 140]];
const TINS: readonly Rgb[] = [[176, 62, 48], [64, 122, 88], [66, 104, 152], [186, 190, 194], [148, 84, 58], [92, 150, 150], [206, 206, 200]];
const SHUTTERS: readonly Rgb[] = [[120, 150, 176], [92, 128, 110], [176, 178, 180], [150, 92, 74], [212, 182, 96], [96, 104, 140]];
const WOODS: readonly Rgb[] = [[176, 128, 84], [150, 104, 66], [198, 156, 108], [124, 92, 66]];
const CLOTHS: readonly Rgb[] = [[52, 104, 176], [208, 112, 44], [58, 128, 86], [196, 190, 170]];
/** Metres that walls go on into the ground, because it may dip between the places where a site was measured. */
const ROOTS = 1.8;
const WHITE: Rgb = [255, 255, 255];
const GREY: Rgb = [186, 182, 174];
const TANK: Rgb = [26, 26, 28];

const pick = <T>(list: readonly T[], r: number): T => list[Math.min(list.length - 1, Math.floor(r * list.length))]!;

/** One of the four walls: its left corner, the way along it, how wide it is and how many bays it has. */
interface Side { readonly name: 'f' | 'b' | 'l' | 'r'; readonly x: number; readonly z: number; readonly ax: number; readonly az: number; readonly long: number; readonly bays: number }

function sidesOf(w: number, d: number): Side[] {
  const bays = (long: number): number => Math.max(1, Math.round(long / 3));
  return [
    { name: 'f', x: -w / 2, z: d / 2, ax: 1, az: 0, long: w, bays: bays(w) },
    { name: 'b', x: w / 2, z: -d / 2, ax: -1, az: 0, long: w, bays: bays(w) },
    { name: 'l', x: w / 2, z: d / 2, ax: 0, az: -1, long: d, bays: bays(d) },
    { name: 'r', x: -w / 2, z: -d / 2, ax: 0, az: 1, long: d, bays: bays(d) },
  ];
}

/** Part of a wall between two bays and two heights. The picture repeats once for each storey. */
function panel(m: MeshMaker, s: Side, from: number, to: number, y0: number, y1: number, skin: number, tint: Rgb, first: number, lean = 0, open: readonly [number, number] = [1, 1]): void {
  const [a, b] = [(from / s.bays) * s.long, (to / s.bays) * s.long];
  // Leaning walls are drawn in toward their tops.
  const [ix, iz] = [s.az * lean, -s.ax * lean];
  const storeys = (y1 - y0) / STOREY;
  m.quad([s.x + s.ax * a, y0, s.z + s.az * a], [s.x + s.ax * b, y0, s.z + s.az * b], [s.x + s.ax * b + ix, y1, s.z + s.az * b + iz], [s.x + s.ax * a + ix, y1, s.z + s.az * a + iz], first + from, first + storeys, first + to, first, skin, tint, open);
}

/** A ledge along part of a wall: a sunshade, a slab or a band. */
function ledge(m: MeshMaker, s: Side, from: number, to: number, y: number, out: number, thick: number, skin: number, tint: Rgb): void {
  const [a, b] = [(from / s.bays) * s.long, (to / s.bays) * s.long];
  const [nx, nz] = [-s.az, s.ax];
  const at = (t: number, o: number, h: number): [number, number, number] => [s.x + s.ax * t + nx * o, h, s.z + s.az * t + nz * o];
  const u = (b - a) / 3;
  m.quad(at(a, out, y), at(b, out, y), at(b, out, y + thick), at(a, out, y + thick), 0, 0.05, u, 0, skin, tint);
  m.quad(at(a, out, y + thick), at(b, out, y + thick), at(b, 0, y + thick), at(a, 0, y + thick), 0, 0.2, u, 0, skin, tint);
  m.quad(at(a, 0, y), at(b, 0, y), at(b, out, y), at(a, out, y), 0, 0.2, u, 0, skin, tint, [0.4, 0.5]);
  m.quad(at(a, 0, y), at(a, out, y), at(a, out, y + thick), at(a, 0, y + thick), 0, 0.05, 0.2, 0, skin, tint);
  m.quad(at(b, out, y), at(b, 0, y), at(b, 0, y + thick), at(b, out, y + thick), 0, 0.05, 0.2, 0, skin, tint);
}

/** A flat roof with a low wall around it, and what gathers there: a tank, a stair head, and rods left for the next floor. */
function flatRoof(m: MeshMaker, w: number, d: number, top: number, wall: Rgb, trim: Rgb, r: (k: number) => number): void {
  m.quad([-w / 2, top, d / 2], [w / 2, top, d / 2], [w / 2, top, -d / 2], [-w / 2, top, -d / 2], 0, d / 3, w / 3, 0, Skin.Roof, GREY, [0.85, 0.85]);
  const unfinished = r(20) < 0.34;
  if (!unfinished) {
    const high = 0.55 + r(21) * 0.4;
    for (const s of sidesOf(w, d)) {
      const at = (t: number, o: number, y: number): [number, number, number] => [s.x + s.ax * t - s.az * o, y, s.z + s.az * t + s.ax * o];
      const tint = r(22) < 0.5 ? trim : wall;
      m.quad(at(0, 0.05, top - 0.12), at(s.long, 0.05, top - 0.12), at(s.long, 0.05, top + high), at(0, 0.05, top + high), 0, 0.3, s.long / 3, 0, Skin.Plaster, tint);
      m.quad(at(s.long, -0.14, top), at(0, -0.14, top), at(0, -0.14, top + high), at(s.long, -0.14, top + high), 0, 0.3, s.long / 3, 0, Skin.Plaster, wall, [0.6, 0.9]);
      m.quad(at(0, 0.05, top + high), at(s.long, 0.05, top + high), at(s.long, -0.14, top + high), at(0, -0.14, top + high), 0, 0.06, s.long / 3, 0, Skin.Concrete, WHITE);
    }
  } else {
    // Rods stand ready for a floor that may never come.
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 1], [0, -1]] as const) {
      const [x, z] = [a * (w / 2 - 0.2), b * (d / 2 - 0.2)];
      m.box(x, top + 0.4, z, 0.3, 0.8, 0.3, Skin.Concrete, WHITE, 'fblrt');
      for (const [p, q] of [[-0.08, 0], [0.08, 0.05]] as const) m.box(x + p, top + 1.1, z + q, 0.03, 0.75, 0.03, Skin.Planks, [96, 58, 40], 'fl');
    }
  }
  const [sx, sz] = [r(23) < 0.5 ? 1 : -1, -1];
  if (r(24) < 0.72 && w > 5.5) {
    const [x, z] = [sx * (w / 2 - 1.35), sz * (d / 2 - 1.35)];
    m.box(x, top + 1.15, z, 2.5, 2.3, 2.5, Skin.Plaster, wall, 'fblr');
    m.box(x, top + 2.36, z, 2.9, 0.12, 2.9, Skin.Concrete, WHITE, 'fblrtu');
    if (r(25) < 0.7) m.drum(x, top + 2.42, z, 0.56, 1.15, 9, Skin.Plaster, r(26) < 0.75 ? TANK : [212, 214, 212], 0.5);
  } else if (r(25) < 0.8) {
    const [x, z] = [sx * (w / 2 - 1), sz * (d / 2 - 1)];
    m.box(x, top + 0.45, z, 1.2, 0.9, 1.2, Skin.Brick, WHITE, 'fblr');
    m.drum(x, top + 0.9, z, 0.56, 1.15, 9, Skin.Plaster, r(26) < 0.75 ? TANK : [212, 214, 212], 0.5);
  }
}

/** Two slopes that meet along the house, with overhanging eaves. */
function gable(m: MeshMaker, w: number, d: number, eave: number, rise: number, over: number, skin: number, tint: Rgb, ends: number, endTint: Rgb, near: boolean): void {
  const [x, z] = [w / 2 + over * 0.7, d / 2 + over];
  const drop = (rise / (d / 2)) * over;
  const slope = Math.hypot(z, rise + drop);
  const [low, high] = [eave - drop, eave + rise];
  m.quad([-x, low, z], [x, low, z], [x, high, 0], [-x, high, 0], 0, slope / 3, (x * 2) / 3, 0, skin, tint, [1, 1], 0.4);
  m.quad([x, low, -z], [-x, low, -z], [-x, high, 0], [x, high, 0], 0, slope / 3, (x * 2) / 3, 0, skin, tint, [1, 1], 0.4);
  for (const s of [1, -1]) {
    const n: [number, number, number] = [s, 0, 0];
    const px = (s * w) / 2;
    const a = m.corner([px, eave, s * (d / 2)], n, 0, 0.5, ends, endTint, 0.8);
    const b = m.corner([px, eave, -s * (d / 2)], n, d / 3, 0.5, ends, endTint, 0.8);
    const c = m.corner([px, high, 0], n, d / 6, 0, ends, endTint, 0.7);
    m.triangle(a, b, c);
  }
  if (!near) return;
  // Undersides, and boards along the edges.
  m.quad([x, low - 0.06, z], [-x, low - 0.06, z], [-x, high - 0.06, 0], [x, high - 0.06, 0], 0, slope / 3, (x * 2) / 3, 0, Skin.Planks, [96, 70, 48], [0.35, 0.35]);
  m.quad([-x, low - 0.06, -z], [x, low - 0.06, -z], [x, high - 0.06, 0], [-x, high - 0.06, 0], 0, slope / 3, (x * 2) / 3, 0, Skin.Planks, [96, 70, 48], [0.35, 0.35]);
  m.box(0, low - 0.02, z, x * 2, 0.16, 0.05, Skin.Planks, endTint, 'fu');
  m.box(0, low - 0.02, -z, x * 2, 0.16, 0.05, Skin.Planks, endTint, 'bu');
}

/** A walkway along the front of an upper floor. */
function balcony(m: MeshMaker, w: number, d: number, y: number, out: number, share: number, rail: 'iron' | 'wood' | 'wall', tint: Rgb, slab: Rgb): void {
  const [x0, x1, z0, z1] = [-w * share * 0.5, w * share * 0.5, d / 2, d / 2 + out];
  m.box(0, y - 0.07, (z0 + z1) / 2, x1 - x0, 0.14, out, rail === 'wood' ? Skin.Planks : Skin.Concrete, slab, 'flrtu');
  const [skin, high, per] = rail === 'iron' ? [Skin.RailIron, 0.95, 1.9] : rail === 'wood' ? [Skin.RailWood, 1, 2.4] : [Skin.Plaster, 0.85, 3];
  const card = (a: [number, number, number], b: [number, number, number], long: number): void => m.quad(a, b, [b[0], y + high, b[2]], [a[0], y + high, a[2]], 0, 1, long / per, 0, skin, rail === 'iron' ? [150, 160, 170] : tint, [0.8, 1], 0.2);
  card([x0, y, z1], [x1, y, z1], x1 - x0);
  card([x1, y, z1], [x1, y, z0], out);
  card([x0, y, z0], [x0, y, z1], out);
}

/** Share of a building's shops that are open, and lit after dark. */
export function openShare(h: Home): number {
  const { bays } = sidesOf(h.wide, h.deep).find((s) => s.name === 'f')!;
  let open = 0;
  for (let b = 0; b < bays; b++) if (hash2(h.seed, 31 + b, 751) < 0.62) open++;
  return open / bays;
}

/** A shop at street level: its shutters or shelves, the board above and a cloth against the sun. */
function shopFront(m: MeshMaker, s: Side, w: number, d: number, first: number, r: (k: number) => number, wall: Rgb): void {
  const tint = pick(SHUTTERS, r(30));
  for (let b = 0; b < s.bays; b++) {
    const open = r(31 + b) < 0.62;
    panel(m, s, b, b + 1, 0, STOREY, open ? Skin.Shop : Skin.Shutter, open ? wall : tint, first);
  }
  const board = Math.floor(r(36) * 16);
  const [u, v] = [(board % 2) * 0.5, Math.floor((board % 8) / 2) * 0.25];
  const [skin, high] = [board < 8 ? Skin.Signs : Skin.SignsTwo, 0.85];
  const half = Math.min(w / 2 - 0.1, high * 2.1);
  const at = (r(37) - 0.5) * (w - half * 2);
  m.quad([at - half, STOREY - 0.72, d / 2 + 0.1], [at + half, STOREY - 0.72, d / 2 + 0.1], [at + half, STOREY - 0.72 + high, d / 2 + 0.28], [at - half, STOREY - 0.72 + high, d / 2 + 0.28], u + 0.005, v + 0.245, u + 0.495, v + 0.005, skin, WHITE);
  if (r(38) < 0.55) {
    const cloth = pick(CLOTHS, r(39));
    const [a, b] = [-w / 2 + 0.2, w / 2 - 0.2];
    m.quad([a, 2.12, d / 2 + 1.5], [b, 2.12, d / 2 + 1.5], [b, 2.5, d / 2 + 0.05], [a, 2.5, d / 2 + 0.05], 0, 0.5, w / 3, 0, Skin.Plaster, cloth);
    m.quad([b, 2.1, d / 2 + 1.5], [a, 2.1, d / 2 + 1.5], [a, 2.48, d / 2 + 0.05], [b, 2.48, d / 2 + 0.05], 0, 0.5, w / 3, 0, Skin.Plaster, cloth, [0.5, 0.4]);
    for (const x of [a, b]) m.box(x, 1.06, d / 2 + 1.46, 0.06, 2.12, 0.06, Skin.Planks, [120, 88, 60], 'fblr');
  }
}

/** Concrete houses with flat or tin roofs. On a slope they gain floors below the road. */
function modern(m: MeshMaker, h: Home, near: boolean): void {
  const r = (k: number): number => hash2(h.seed, k, 751);
  const [w, d] = [h.wide, h.deep];
  const brick = h.style === HomeStyle.Brick;
  const wall: Rgb = brick ? WHITE : pick(PAINTS, r(1));
  const trim = pick(TRIMS, r(2));
  const first = Math.floor(r(3) * 32);
  const plain = brick ? Skin.Brick : r(4) < 0.14 ? Skin.Concrete : Skin.Plaster;
  const window = brick ? Skin.WindowBrick : r(5) < (h.style === HomeStyle.Tin ? 0.7 : 0.35) ? Skin.WindowWood : Skin.WindowModern;
  const top = h.floors * STOREY;
  const below = Math.min(3, Math.floor((h.foot - 0.4) / STOREY));
  const tint: Rgb = plain === Skin.Concrete ? WHITE : wall;
  for (const s of sidesOf(w, d)) {
    const front = s.name === 'f';
    if (!near) {
      panel(m, s, 0, s.bays, front && h.shop ? STOREY : 0, top, window, wall, first);
      if (front && h.shop) panel(m, s, 0, s.bays, 0, STOREY, r(31) < 0.62 ? Skin.Shop : Skin.Shutter, wall, first);
      if (!front || below > 0) panel(m, s, 0, s.bays, -h.foot - ROOTS, 0, below > 0 && !front ? window : plain, tint, first, 0, [0.6, 0.9]);
      continue;
    }
    if (front && h.shop) shopFront(m, s, w, d, first, r, wall);
    const door = Math.floor(r(6) * s.bays);
    for (let b = 0; b < s.bays; b++) {
      const seen = r(40 + b + (front ? 0 : s.name === 'b' ? 8 : s.name === 'l' ? 16 : 24)) < (front ? 0.94 : 0.62);
      const skin = seen ? window : plain;
      if (front && !h.shop) panel(m, s, b, b + 1, 0, STOREY, b === door ? (r(7) < 0.4 ? Skin.DoorMetal : brick ? Skin.WindowBrick : Skin.Door) : skin, wall, first, 0, [0.72, 1]);
      if (top > STOREY || !front) panel(m, s, b, b + 1, front ? STOREY : 0, top, skin, skin === plain ? tint : wall, first, 0, [front ? 1 : 0.75, 1]);
      if (seen) for (let k = front ? 1 : 0; k < h.floors; k++) ledge(m, s, b + 0.16, b + 0.84, k * STOREY + 2.42, 0.42, 0.07, Skin.Concrete, r(8) < 0.4 ? trim : WHITE);
      // Floors below the road look out over the drop.
      if (below > 0 && !front) panel(m, s, b, b + 1, -below * STOREY, 0, skin, skin === plain ? tint : wall, first, 0, [0.7, 0.85]);
    }
    panel(m, s, 0, s.bays, -h.foot - ROOTS, below > 0 && !front ? -below * STOREY : 0, Skin.Concrete, GREY, first, 0, [0.5, 0.8]);
    if (r(9) < 0.45 && !brick) for (let k = 1; k <= h.floors; k++) ledge(m, s, 0, s.bays, k * STOREY - 0.12, 0.09, 0.16, Skin.Plaster, trim);
  }
  if (near && h.floors > 1 && r(10) < 0.62 && !brick) {
    const rail = h.style === HomeStyle.Tin && r(11) < 0.5 ? 'wood' : r(11) < 0.62 ? 'iron' : 'wall';
    for (let k = 1; k < h.floors; k++) balcony(m, w, d, k * STOREY, 1.05, r(12) < 0.5 ? 1 : 0.62, rail, rail === 'wood' ? pick(WOODS, r(13)) : trim, rail === 'wood' ? pick(WOODS, r(13)) : GREY);
  }
  if (h.style === HomeStyle.Tin) {
    const roof = pick(TINS, r(14));
    gable(m, w, d, top, d * (0.2 + r(15) * 0.1), 0.65, Skin.Tin, roof, r(16) < 0.5 ? Skin.Planks : Skin.Plaster, r(16) < 0.5 ? pick(WOODS, r(17)) : wall, near);
    return;
  }
  if (near) return flatRoof(m, w, d, top, wall, trim, r);
  m.quad([-w / 2, top, d / 2], [w / 2, top, d / 2], [w / 2, top, -d / 2], [-w / 2, top, -d / 2], 0, d / 3, w / 3, 0, Skin.Roof, GREY);
  if (r(24) < 0.72 && w > 5.5) m.box((r(23) < 0.5 ? 1 : -1) * (w / 2 - 1.35), top + 1.2, -(d / 2 - 1.35), 2.6, 2.4, 2.6, Skin.Plaster, wall, 'fblrt');
}

/** Old houses of Kullu: stone laced with beams below, a timber floor that juts out all round, and a heavy slate roof. */
function timber(m: MeshMaker, h: Home, near: boolean): void {
  const r = (k: number): number => hash2(h.seed, k, 752);
  const [w, d] = [h.wide * 0.86, h.deep * 0.86];
  const wood = pick(WOODS, r(1));
  const first = Math.floor(r(3) * 32);
  const base = Math.max(1, h.floors - 1) * STOREY;
  const top = h.floors * STOREY;
  for (const s of sidesOf(w, d)) {
    panel(m, s, 0, s.bays, -h.foot - ROOTS, base, Skin.Stone, WHITE, first, 0, [0.6, 0.9]);
    if (near && s.name === 'f') panel(m, { ...s, z: s.z + 0.04 }, 0, 1, 0, STOREY, Skin.Door, [196, 178, 150], first);
    if (near && base > STOREY) for (let b = 0; b < s.bays; b++) if (r(20 + b) < 0.6) panel(m, { ...s, x: s.x - s.az * 0.04, z: s.z + s.ax * 0.04 }, b, b + 1, STOREY, base, Skin.WindowWood, [214, 196, 166], first);
  }
  const [uw, ud] = [w + 1.7, d + 1.7];
  for (const s of sidesOf(uw, ud)) panel(m, s, 0, s.bays, base, top, Skin.WindowKullu, wood, first);
  m.quad([-uw / 2, base, -ud / 2], [uw / 2, base, -ud / 2], [uw / 2, base, ud / 2], [-uw / 2, base, ud / 2], 0, ud / 3, uw / 3, 0, Skin.Planks, [110, 80, 54], [0.35, 0.35]);
  if (near) {
    for (const s of sidesOf(uw, ud)) {
      const at = (t: number, y: number): [number, number, number] => [s.x + s.ax * t - s.az * 0.14, y, s.z + s.az * t + s.ax * 0.14];
      m.quad(at(0, base - 0.1), at(s.long, base - 0.1), at(s.long, base + 0.92), at(0, base + 0.92), 0, 1, s.long / 2.2, 0, Skin.RailWood, WHITE);
    }
  }
  gable(m, uw, ud, top, ud * (0.27 + r(5) * 0.08), 0.95, Skin.Slate, WHITE, Skin.Planks, wood, near);
}

/** Houses of Spiti: thick white walls that lean in, black-framed windows, and firewood stacked along the roof. */
function mud(m: MeshMaker, h: Home, near: boolean): void {
  const r = (k: number): number => hash2(h.seed, k, 753);
  const [w, d] = [h.wide, h.deep];
  const top = h.floors * STOREY * 0.92;
  const first = Math.floor(r(3) * 32);
  const lean = 0.22 * h.floors;
  const wash: Rgb = r(1) < 0.8 ? [250, 247, 240] : [228, 210, 182];
  for (const s of sidesOf(w, d)) {
    const front = s.name === 'f' || s.name === 'l';
    panel(m, s, 0, s.bays, -h.foot - ROOTS, 0, Skin.Stone, [212, 196, 170], first, 0, [0.6, 0.85]);
    if (!near) panel(m, s, 0, s.bays, 0, top, front ? Skin.WindowSpiti : Skin.Mud, wash, first, lean);
    else {
      for (let b = 0; b < s.bays; b++) {
        const seen = front && r(20 + b + (s.name === 'l' ? 8 : 0)) < 0.86;
        panel(m, s, b, b + 1, 0, top, s.name === 'f' && b === Math.floor(r(6) * s.bays) && h.floors === 1 ? Skin.Door : seen ? Skin.WindowSpiti : Skin.Mud, wash, first, lean, [0.75, 1]);
      }
    }
  }
  const [tw, td] = [w - lean * 2, d - lean * 2];
  m.quad([-tw / 2, top, td / 2], [tw / 2, top, td / 2], [tw / 2, top, -td / 2], [-tw / 2, top, -td / 2], 0, td / 3, tw / 3, 0, Skin.Mud, [206, 178, 140]);
  // A band of red-brown clay under a parapet of brush.
  for (const s of sidesOf(tw + 0.16, td + 0.16)) {
    const at = (t: number, o: number, y: number): [number, number, number] => [s.x + s.ax * t - s.az * o, y, s.z + s.az * t + s.ax * o];
    m.quad(at(0, 0, top - 0.42), at(s.long, 0, top - 0.42), at(s.long, 0, top + 0.06), at(0, 0, top + 0.06), 0, 0.2, s.long / 3, 0, Skin.Mud, [142, 66, 46]);
    if (near) {
      m.quad(at(0, 0.06, top + 0.02), at(s.long, 0.06, top + 0.02), at(s.long, 0.02, top + 0.6), at(0, 0.02, top + 0.6), 0, 1, s.long / 1.8, 0, Skin.Brush, WHITE);
      m.quad(at(s.long, -0.4, top + 0.02), at(0, -0.4, top + 0.02), at(0, -0.36, top + 0.56), at(s.long, -0.36, top + 0.56), 0, 1, s.long / 1.8, 0, Skin.Brush, WHITE, [0.6, 0.9]);
    } else m.box(s.x + (s.ax * s.long) / 2 + s.az * 0.2, top + 0.24, s.z + (s.az * s.long) / 2 - s.ax * 0.2, s.ax ? s.long : 0.4, 0.4, s.ax ? 0.4 : s.long, Skin.Planks, [104, 78, 54], 'fblrt');
  }
}

/** Blocks of flats, with a balcony for every one. */
function tower(m: MeshMaker, h: Home, near: boolean): void {
  const r = (k: number): number => hash2(h.seed, k, 754);
  const [w, d] = [h.wide, h.deep];
  const block = Math.floor(h.seed / 7) % 97;
  const wall = pick(PAINTS, hash2(block, 1, 755));
  const trim = pick(TRIMS, hash2(block, 2, 755));
  const top = h.floors * STOREY;
  const first = Math.floor(r(3) * 32);
  for (const s of sidesOf(w, d)) {
    panel(m, s, 0, s.bays, -h.foot - ROOTS, STOREY, Skin.Concrete, GREY, first, 0, [0.6, 0.8]);
    if (!near) {
      panel(m, s, 0, s.bays, STOREY, top, Skin.Flat, wall, first);
      continue;
    }
    for (let b = 0; b < s.bays; b++) {
      const inner = b === Math.floor(s.bays / 2);
      panel(m, s, b, b + 1, STOREY, top, inner ? Skin.WindowModern : Skin.Flat, inner ? trim : wall, first);
      if (!inner) for (let k = 1; k < h.floors; k++) ledge(m, s, b + 0.1, b + 0.9, k * STOREY + 0.3, 0.75, 0.75, Skin.Plaster, wall);
    }
  }
  m.quad([-w / 2, top, d / 2], [w / 2, top, d / 2], [w / 2, top, -d / 2], [-w / 2, top, -d / 2], 0, d / 3, w / 3, 0, Skin.Roof, GREY);
  m.box(0, top + 1.5, 0, 5, 3, 4.4, Skin.Plaster, trim, 'fblrt');
  if (near) for (const [x, z] of [[-1.5, 0], [0, 0.8], [1.5, 0]] as const) m.drum(x, top + 3, z, 0.7, 1.5, 9, Skin.Plaster, TANK, 0.5);
}

/** Adds one building to a mesh. (x0, z0) is the corner of its patch. */
export function buildHome(m: MeshMaker, h: Home, x0: number, z0: number, near: boolean): void {
  m.begin(h.x - x0, h.y, h.z - z0, h.hx, h.hz, Math.floor(hash2(h.seed, 0, 756) * 256));
  switch (h.style) {
    case HomeStyle.Timber: return timber(m, h, near);
    case HomeStyle.Mud: return mud(m, h, near);
    case HomeStyle.Tower: return tower(m, h, near);
    default: return modern(m, h, near);
  }
}
