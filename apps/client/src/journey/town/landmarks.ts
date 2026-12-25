import { hash2, METRO, type Land, type Post, type Site, type Street } from '@switchback/world';
import type { MeshMaker, Rgb } from './mesh.ts';
import { Skin } from './skins.ts';

type V3 = readonly [number, number, number];
const WHITE: Rgb = [246, 243, 235];
const GREY: Rgb = [196, 194, 188];
const STEEL: Rgb = [158, 164, 168];
const GOLD: Rgb = [214, 164, 58];
const MAROON: Rgb = [112, 34, 28];
const SANDSTONE: Rgb = [216, 186, 142];

/** Wires as pairs of points, and lamps as x, y, z, the metres they reach, how bright they are and how high they hang, all from the corner of the patch. */
export interface Strung { readonly wires: number[]; readonly lights: number[] }

/** Adds poles, lamps, the metro and every landmark of a patch. */
export function buildStreet(land: Land, m: MeshMaker, street: Street, x0: number, z0: number, near: boolean, strung: Strung): void {
  for (const post of street.posts) {
    m.brief = post.kind !== 'metro';
    m.begin(post.x - x0, post.y, post.z - z0, post.hx, post.hz, post.seed);
    if (post.kind === 'metro') viaduct(m, post, near);
    else if (post.kind === 'lamp') lamp(m, post, near);
    else pole(m, post, near);
    m.brief = false;
    if (!near) continue;
    if (post.kind === 'pole' && post.next) string(post, post.next, x0, z0, strung.wires);
    if (post.lit) {
      // Lamps reach out over the road.
      const at = post.kind === 'lamp' ? [3.4, -3.4] : [post.toRoad * 2.2];
      for (const u of at) strung.lights.push(post.x + post.hz * u - x0, post.y, post.z - post.hx * u - z0, ...(post.kind === 'lamp' ? [12.5, 0.72, post.tall] : [9, 0.62, post.tall - 1]));
    }
  }
  for (const site of street.sites) {
    const build = BUILDERS[site.kind];
    if (!build) continue;
    m.begin(site.x - x0, site.y, site.z - z0, site.hx, site.hz, site.seed & 255);
    build(m, site, near, land);
  }
}

/** Where wires are tied to a pole, as metres to its left and up from the foot. */
const TIES: readonly (readonly [number, number])[] = [[-0.78, -0.42], [0.78, -0.42], [0.06, 0.08], [0.1, -1.5]];

function string(a: Post, b: NonNullable<Post['next']>, x0: number, z0: number, out: number[]): void {
  const steps = 5;
  for (const [u, up] of TIES) {
    const [ax, ay, az] = [a.x + a.hz * u - x0, a.y + a.tall + up, a.z - a.hx * u - z0];
    const [bx, by, bz] = [b.x + b.hz * u - x0, b.y + b.tall + up, b.z - b.hx * u - z0];
    const sag = 0.55 + (up < -1 ? 0.35 : 0);
    let last: V3 = [ax, ay, az];
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const here: V3 = [ax + (bx - ax) * t, ay + (by - ay) * t - sag * 4 * t * (1 - t), az + (bz - az) * t];
      out.push(...last, ...here);
      last = here;
    }
  }
}

function pole(m: MeshMaker, p: Post, near: boolean): void {
  const lean = (hash2(p.seed, 1, 901) - 0.5) * 0.12;
  if (!near) {
    m.box(0, p.tall / 2, 0, 0.2, p.tall, 0.2, Skin.Concrete, p.steel ? STEEL : GREY, 'fblr');
    return m.box(0, p.tall - 0.45, 0, 1.7, 0.12, 0.12, Skin.Concrete, STEEL, 'fbt');
  }
  if (p.steel) m.drum(lean, -1.2, 0, 0.1, p.tall + 1.2, 6, Skin.Plaster, STEEL, 0.35, 0.75);
  else m.drum(lean, -1.2, 0, 0.19, p.tall + 1.2, 5, Skin.Concrete, WHITE, 0, 0.62);
  m.box(0, p.tall - 0.5, 0, 1.75, 0.09, 0.09, Skin.Plaster, STEEL, 'fbtulr');
  m.box(0, p.tall - 1.6, 0, 0.34, 0.07, 0.07, Skin.Plaster, STEEL, 'fbtu');
  for (const u of [-0.78, 0.78]) m.box(u, p.tall - 0.38, 0, 0.09, 0.16, 0.09, Skin.Plaster, [120, 62, 40], 'fblrt');
  m.box(0.06, p.tall + 0.03, 0, 0.09, 0.16, 0.09, Skin.Plaster, [120, 62, 40], 'fblrt');
  if (p.lit) head(m, p.toRoad, 1.5, p.tall - 1.05);
  // Every so often a transformer hums on a platform.
  if (hash2(p.seed, 2, 901) < 0.09) {
    m.box(0, 3.4, 0.42, 1.1, 0.9, 0.62, Skin.Plaster, [118, 128, 124], 'fblrtu');
    m.box(0, 2.88, 0.3, 1.5, 0.08, 0.95, Skin.Planks, STEEL, 'fblrtu');
    m.box(0.35, 1.45, 0.2, 0.55, 0.8, 0.3, Skin.DoorMetal, [150, 156, 150], 'fblrt', 1);
  }
}

/** A lamp on an arm that reaches `out` metres to one side. */
function head(m: MeshMaker, side: number, out: number, y: number): void {
  const [a, b]: [V3, V3] = [[0, y - 0.35, 0], [side * out, y, 0]];
  const w = 0.03;
  m.quad([a[0], a[1], w], [b[0], b[1], w], [b[0], b[1] + 0.06, w], [a[0], a[1] + 0.06, w], 0, 0, 0.3, 0.1, Skin.Plaster, STEEL);
  m.quad([b[0], b[1], -w], [a[0], a[1], -w], [a[0], a[1] + 0.06, -w], [b[0], b[1] + 0.06, -w], 0, 0, 0.3, 0.1, Skin.Plaster, STEEL);
  m.box(side * (out + 0.22), y + 0.05, 0, 0.62, 0.11, 0.2, Skin.Plaster, STEEL, 'fblrt');
  m.glow = 0.5;
  m.box(side * (out + 0.22), y + 0.0, 0, 0.5, 0.04, 0.16, Skin.Plaster, [255, 226, 176], 'fblru');
  m.glow = 0;
}

function lamp(m: MeshMaker, p: Post, near: boolean): void {
  if (!near) {
    m.box(0, p.tall / 2, 0, 0.18, p.tall, 0.18, Skin.Plaster, STEEL, 'fblr');
    m.box(0, p.tall, 0, 4.2, 0.12, 0.16, Skin.Plaster, STEEL, 'fbt');
    m.glow = 0.5;
    for (const s of [1, -1]) m.box(s * 2.1, p.tall - 0.08, 0, 0.7, 0.1, 0.3, Skin.Plaster, [255, 226, 176], 'fblru');
    m.glow = 0;
    return;
  }
  m.drum(0, -0.3, 0, 0.12, p.tall + 0.3, 8, Skin.Plaster, STEEL, 0.4, 0.6);
  for (const s of [1, -1]) head(m, s, 2.0, p.tall - 0.02);
}

/** One span of the metro above the middle of the highway: a pier, and the trough that carries the trains to the next. */
function viaduct(m: MeshMaker, p: Post, near: boolean): void {
  const top = p.tall - 2.1;
  m.drum(0, -1, 0, 0.98, top + 0.2, near ? 14 : 7, Skin.Concrete, WHITE, 0.05);
  // The head of the pier widens in two steps.
  m.box(0, top - 0.75, 0, 4.4, 0.8, 2.1, Skin.Concrete, WHITE, 'fblru');
  m.box(0, top - 0.2, 0, 5.6, 0.5, 2.1, Skin.Concrete, WHITE, 'fblru');
  if (!p.next) return;
  const { next } = p;
  const local = (x: number, y: number, z: number): V3 => [(x - p.x) * p.hz - (z - p.z) * p.hx, y - p.y, (x - p.x) * p.hx + (z - p.z) * p.hz];
  const end = (u: number, up: number): V3 => local(next.x + next.hz * u, next.y + up, next.z - next.hx * u);
  const half = METRO.wide / 2;
  // Half of its section, from the middle of the underside around to the top of the parapet.
  const ring: readonly (readonly [number, number])[] = [[-2.1, top], [2.1, top], [half, top + 1.35], [half, top + 2.95], [half - 0.22, top + 2.95], [half - 0.22, top + 1.75], [0.22 - half, top + 1.75], [0.22 - half, top + 2.95], [-half, top + 2.95], [-half, top + 1.35], [-2.1, top]];
  const long = Math.hypot(next.x - p.x, next.z - p.z);
  for (let k = 0; k + 1 < ring.length; k++) {
    const [a, b] = [ring[k]!, ring[k + 1]!];
    const w = Math.hypot(b[0] - a[0], b[1] - a[1]) / 3;
    m.quad([a[0], a[1], 0], end(a[0], a[1]), end(b[0], b[1]), [b[0], b[1], 0], 0, w, long / 3, 0, Skin.Concrete, k === 0 ? [176, 174, 168] : WHITE, k < 2 || k > 8 ? [0.6, 0.75] : [0.95, 1]);
  }
}

const quadBoth = (m: MeshMaker, a: V3, b: V3, c: V3, d: V3, skin: number, tint: Rgb): void => {
  m.quad(a, b, c, d, 0, 1, 1, 0, skin, tint);
  m.quad(b, a, d, c, 0, 1, 1, 0, skin, tint);
};

/** A dome that swells before it closes, as those of temples and tombs do. */
const onion = (r: number, y: number): (readonly [number, number])[] => [[r * 0.86, y], [r, y + r * 0.32], [r * 0.97, y + r * 0.62], [r * 0.78, y + r * 0.98], [r * 0.42, y + r * 1.26], [r * 0.12, y + r * 1.42], [r * 0.05, y + r * 1.75], [0.01, y + r * 1.95]];

/** Four roofs that slope up from the eaves of a square building. */
function hipped(m: MeshMaker, half: number, y: number, inner: number, rise: number, skin: number, tint: Rgb): void {
  for (let k = 0; k < 4; k++) {
    const [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][k] as [number, number];
    const at = (u: number, v: number, h: number): V3 => [u * c + v * s, h, v * c - u * s];
    m.quad(at(-half, half, y), at(half, half, y), at(inner, inner, y + rise), at(-inner, inner, y + rise), 0, rise / 3, (half * 2) / 3, 0, skin, tint);
    m.quad(at(half, half, y), at(-half, half, y), at(-half * 0.8, half * 0.8, y - 0.12), at(half * 0.8, half * 0.8, y - 0.12), 0, 0.2, half / 2, 0, Skin.Planks, [96, 70, 50], [0.5, 0.4]);
  }
}

type Builder = (m: MeshMaker, site: Site, near: boolean, land: Land) => void;
const BUILDERS: Partial<Readonly<Record<Site['kind'], Builder>>> = {
  /** A memorial arch of sandstone, like the one at the heart of Delhi. */
  gate: (m, _site, near) => {
    const [w, d, spring, top] = [9.4, 5.2, 14, 21];
    m.box(0, 0.3, 0, 34, 1.2, 18, Skin.Stone, [226, 206, 172], 'fblrt');
    for (const s of [1, -1]) {
      m.box(s * w, spring / 2 + 0.4, 0, 8.8, spring + 0.8, d * 2, Skin.Plaster, SANDSTONE, 'fblr');
      m.box(s * w, 1.4, 0, 9.6, 1.6, d * 2 + 0.8, Skin.Plaster, [198, 166, 122], 'fblrt');
      m.box(s * w, spring + 0.5, 0, 9.4, 0.7, d * 2 + 0.7, Skin.Plaster, [198, 166, 122], 'fblrtu');
    }
    // The arch itself, front and back, with its vault between them.
    const steps = near ? 14 : 8;
    const r = w - 4.4;
    for (let k = 0; k < steps; k++) {
      const [a, b] = [(k / steps) * Math.PI, ((k + 1) / steps) * Math.PI];
      const [p, q] = [[Math.cos(a) * r, spring + 0.8 + Math.sin(a) * r], [Math.cos(b) * r, spring + 0.8 + Math.sin(b) * r]] as const;
      for (const z of [d, -d]) {
        const face: [V3, V3, V3, V3] = [[q[0], q[1], z], [p[0], p[1], z], [p[0], top, z], [q[0], top, z]];
        if (z > 0) m.quad(...face, q[0] / 3, -q[1] / 3, p[0] / 3, -top / 3, Skin.Plaster, SANDSTONE);
        else m.quad(face[1], face[0], face[3], face[2], p[0] / 3, -q[1] / 3, q[0] / 3, -top / 3, Skin.Plaster, SANDSTONE);
      }
      m.quad([p[0], p[1], d], [q[0], q[1], d], [q[0], q[1], -d], [p[0], p[1], -d], 0, 0, 0.6, d / 1.5, Skin.Plaster, [186, 154, 112], [0.6, 0.6]);
    }
    for (const s of [1, -1]) m.box(s * w, (spring + 0.8 + top) / 2, 0, 8.8, top - spring - 0.8, d * 2, Skin.Plaster, SANDSTONE, 'fblr');
    m.box(0, top + 0.5, 0, 29, 1, d * 2 + 1.4, Skin.Plaster, [198, 166, 122], 'fblrtu');
    m.box(0, top + 2.4, 0, 26, 2.8, d * 2 - 0.4, Skin.Plaster, SANDSTONE, 'fblrt');
    m.box(0, top + 4.6, 0, 18, 1.6, 7.6, Skin.Plaster, SANDSTONE, 'fblrt');
    m.box(0, top + 6, 0, 10, 1.2, 5.4, Skin.Plaster, SANDSTONE, 'fblrt');
    m.lathe(0, top + 6.6, 0, [[2.6, 0], [2.4, 0.8], [1.2, 1.4], [0.01, 1.5]], near ? 12 : 6, Skin.Plaster, SANDSTONE);
  },

  /** An overhead water tank, as stands in every town of the plains. */
  tank: (m, site, near) => {
    const tall = 11 + hash2(site.seed, 1, 902) * 5;
    const r = 3.4 + hash2(site.seed, 2, 902) * 1.1;
    const paint: Rgb = hash2(site.seed, 3, 902) < 0.6 ? [232, 232, 226] : [168, 198, 214];
    m.drum(0, -1.5, 0, 0.75, tall + 2, near ? 10 : 5, Skin.Concrete, WHITE);
    const legs = near ? 6 : 4;
    for (let k = 0; k < legs; k++) {
      const a = (k / legs) * Math.PI * 2;
      m.box(Math.sin(a) * r * 0.86, tall / 2 - 0.8, Math.cos(a) * r * 0.86, 0.42, tall + 1.6, 0.42, Skin.Concrete, WHITE, 'fblr');
    }
    const sides = near ? 16 : 8;
    if (near) for (const y of [tall * 0.36, tall * 0.7]) m.lathe(0, y, 0, [[r * 0.8, 0], [r * 0.92, 0], [r * 0.92, 0.35], [r * 0.8, 0.35]], sides, Skin.Concrete, WHITE);
    m.lathe(0, tall, 0, [[0.8, 0], [r * 0.95, 1.5], [r, 1.9], [r, 2.6]], sides, Skin.Plaster, [204, 200, 190]);
    m.lathe(0, tall, 0, [[r, 2.6], [r, 5.2], [r * 1.03, 5.2], [r * 1.03, 5.5], [r * 0.6, 6.2], [0.3, 6.5], [0.01, 6.5]], sides, Skin.Plaster, paint, 0.1);
  },

  /** A mast for mobile telephones, painted in bands. */
  mast: (m, site, near) => {
    const tall = 22 + hash2(site.seed, 1, 903) * 9;
    const bays = near ? 9 : 5;
    const half = (y: number): number => 1.05 - (y / tall) * 0.72;
    for (let k = 0; k < bays; k++) {
      const [y0, y1] = [(k / bays) * tall - (k === 0 ? 1.2 : 0), ((k + 1) / bays) * tall];
      const [a, b] = [half(y0), half(y1)];
      const tint: Rgb = k % 2 ? [236, 236, 232] : [196, 62, 44];
      const w = near ? 0.075 : 0.14;
      for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const) {
        // Each leg shows two faces outward.
        m.quad([sx * a - (sx > 0 ? w * 2 : 0), y0, sz * a], [sx * a + (sx > 0 ? 0 : w * 2), y0, sz * a], [sx * b + (sx > 0 ? 0 : w * 2), y1, sz * b], [sx * b - (sx > 0 ? w * 2 : 0), y1, sz * b], 0, 1, 0.1, 0, Skin.Plaster, tint);
        quadBoth(m, [sx * a, y0, sz * a], [sx * a, y0, sz * (a - w * 2)], [sx * b, y1, sz * (b - w * 2)], [sx * b, y1, sz * b], Skin.Plaster, tint);
      }
      if (!near) continue;
      for (const s of [1, -1]) {
        const flip = k % 2 ? 1 : -1;
        quadBoth(m, [-a * flip, y0, s * a], [-a * flip, y0 + 0.1, s * a], [b * flip, y1, s * b], [b * flip, y1 - 0.1, s * b], Skin.Plaster, tint);
        quadBoth(m, [s * a, y0, -a * flip], [s * a, y0 + 0.1, -a * flip], [s * b, y1, b * flip], [s * b, y1 - 0.1, b * flip], Skin.Plaster, tint);
      }
    }
    for (let k = 0; k < (near ? 6 : 3); k++) {
      const a = (k / (near ? 6 : 3)) * Math.PI * 2;
      const y = tall - 1.6 - (k % 2) * 2.6;
      m.box(Math.sin(a) * 0.95, y, Math.cos(a) * 0.95, 0.34, 2, 0.34, Skin.Plaster, WHITE, 'fblrtu');
    }
    m.box(0, 1, 2.6, 1.7, 2.1, 1.1, Skin.DoorMetal, [190, 196, 190], 'fblrt', 0.5);
    m.glow = 1;
    m.box(0, tall + 0.3, 0, 0.24, 0.34, 0.24, Skin.Plaster, [255, 90, 60], 'fblrt');
    m.glow = 0;
  },

  /** A brick kiln: a tall chimney over a long oven, with bricks drying in rows all around. */
  kiln: (m, site, near) => {
    const brick: Rgb = [178, 92, 62];
    m.box(0, -0.2, 0, 15, 3.6, 34, Skin.Brick, brick, 'fblr');
    m.box(0, 1.65, 0, 15, 0.1, 34, Skin.Mud, [150, 104, 78], 't');
    m.lathe(0, 0, 0, [[2, 0], [1.6, 9], [1.12, 26], [1.26, 26.3], [1.26, 27], [1, 27]], near ? 14 : 7, Skin.Brick, brick);
    for (let k = 0; k < (near ? 13 : 7); k++) {
      const a = hash2(site.seed, k, 904) * 6.28;
      const d = 13 + hash2(site.seed, k, 905) * 14;
      const fresh = hash2(site.seed, k, 906) < 0.5;
      m.box(Math.sin(a) * d * 0.9, 0.35, Math.cos(a) * d * 1.15, 1.1 + hash2(site.seed, k, 907) * 2, 1.7, 5 + hash2(site.seed, k, 908) * 5, Skin.Brick, fresh ? [164, 142, 118] : brick, 'fblrt');
    }
  },

  fuel: (m, site, near) => {
    const band: Rgb = ([[202, 44, 40], [30, 84, 160], [236, 150, 32]] as const)[Math.floor(hash2(site.seed, 1, 909) * 3)]!;
    m.box(0, -0.35, 0, 26, 0.9, 20, Skin.Concrete, GREY, 'fblrt');
    m.box(0, 5.75, 0.4, 14.5, 0.8, 9, Skin.Plaster, band, 'fblr');
    m.box(0, 5.75, 0.4, 14.4, 0.78, 8.9, Skin.Plaster, WHITE, 'tu');
    m.box(0, 5.42, 0.4, 14.6, 0.16, 9.1, Skin.Plaster, WHITE, 'fblr');
    for (const s of [1, -1]) {
      m.box(s * 5.4, 2.7, 0.4, 0.55, 5.3, 0.55, Skin.Plaster, WHITE, 'fblr');
      m.box(s * 3, 0.2, 0.4, 1.1, 0.3, 3.4, Skin.Concrete, WHITE, 'fblrt');
      if (near) for (const z of [-0.5, 1.3]) {
        m.box(s * 3, 1.15, z, 0.62, 1.7, 0.46, Skin.Plaster, WHITE, 'fblrt');
        m.box(s * 3, 1.72, z, 0.64, 0.34, 0.48, Skin.Plaster, band, 'fblr');
      }
    }
    m.glow = 0.5;
    if (near) for (const u of [-4.4, 0, 4.4]) m.box(u, 5.32, 0.4, 1.4, 0.05, 0.4, Skin.Plaster, [255, 240, 214], 'u');
    m.glow = 0;
    m.box(0, 1.75, -8.5, 10, 3.6, 4.4, Skin.Plaster, WHITE, 'blrt');
    m.quad([-5, 0.1, -6.28], [5, 0.1, -6.28], [5, 3.1, -6.28], [-5, 3.1, -6.28], 0, 1, 3, 0, Skin.Shop, WHITE);
    m.box(0, 3.45, -6.2, 10.2, 0.75, 0.3, Skin.Plaster, band, 'fblrtu');
    m.box(10.2, 2.6, 9.4, 0.2, 5.4, 0.2, Skin.Plaster, STEEL, 'fblr');
    m.box(10.2, 5.4, 9.4, 1.9, 3, 0.24, Skin.Plaster, band, 'fblrt');
    m.box(10.2, 5.1, 9.4, 1.6, 1.7, 0.3, Skin.Plaster, WHITE, 'fb');
  },

  /** A toll plaza spans both carriageways. Its +Z runs along the road. */
  toll: (m, _site, near) => {
    const blue: Rgb = [38, 86, 150];
    m.box(0, 6.6, 0, 38, 0.7, 13, Skin.Plaster, WHITE, 'fblrtu');
    m.box(0, 7.3, 0, 38.4, 0.9, 13.4, Skin.Plaster, blue, 'fblr');
    for (const x of [0, 16.9, -16.9]) for (const z of [-4.6, 4.6]) m.drum(x, -0.5, z, 0.4, 7, near ? 10 : 6, Skin.Plaster, WHITE, 0.2);
    for (const [x, w] of [[0, 1.7], [16.9, 1.5], [-16.9, 1.5]] as const) {
      m.box(x, 1.55, 0, w, 2.7, 3.4, Skin.WindowModern, WHITE, 'fblr', 0.36);
      m.box(x, 3, 0, w + 0.3, 0.2, 3.8, Skin.Plaster, blue, 'fblrtu');
      if (near) for (const z of [-7.4, 7.4]) m.box(x, 0.35, z, w * 0.9, 0.9, 0.5, Skin.Bands, [236, 190, 52], 'fblrt');
    }
    m.glow = 1;
    for (const x of [-11.9, -8.4, -4.9, 4.9, 8.4, 11.9]) for (const z of [-6.8, 6.8]) m.box(x, 5.75, z, 1.5, 0.6, 0.16, Skin.Plaster, x * z > 0 ? [90, 230, 120] : [240, 70, 50], 'fb');
    m.glow = 0;
  },

  gurdwara: (m, site, near) => {
    const f = site.foot;
    m.box(0, 0.3 - f / 2, 0, 27, 1.4 + f, 27, Skin.Stone, [238, 234, 226], 'fblrt');
    m.box(0, 3.9, 0, 19, 5.8, 19, Skin.Plaster, WHITE, 'fblr');
    if (near) for (const [c, s] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      for (let k = -2; k <= 2; k++) {
        // Tall windows with pointed heads.
        const at = (u: number, h: number): V3 => [u * c + 9.54 * s, h, 9.54 * c - u * s];
        const u = k * 3.5;
        m.quad(at(u - 0.85, 1.7), at(u + 0.85, 1.7), at(u + 0.85, 4.6), at(u - 0.85, 4.6), 0, 1, 1, 0, k === 0 ? Skin.Door : Skin.WindowModern, WHITE);
        m.quad(at(u - 0.85, 4.6), at(u + 0.85, 4.6), at(u + 0.05, 5.6), at(u - 0.05, 5.6), 0, 0.3, 0.6, 0, Skin.Plaster, GOLD);
      }
    }
    m.box(0, 7, 0, 20.4, 0.5, 20.4, Skin.Plaster, WHITE, 'fblrtu');
    m.box(0, 7.7, 0, 19.4, 0.9, 19.4, Skin.Plaster, WHITE, 'fblr');
    m.box(0, 9.4, 0, 11, 4.4, 11, Skin.WindowModern, WHITE, 'fblr', 0.3);
    m.box(0, 11.8, 0, 12, 0.5, 12, Skin.Plaster, WHITE, 'fblrtu');
    const sides = near ? 20 : 10;
    m.lathe(0, 12, 0, [[3.7, 0], [3.7, 1.5]], sides, Skin.Plaster, WHITE);
    m.lathe(0, 13.4, 0, onion(4.3, 0), sides, Skin.Plaster, WHITE, 0.25);
    m.lathe(0, 21, 0, [[0.34, 0], [0.4, 0.4], [0.12, 0.8], [0.2, 1.1], [0.01, 1.9]], 8, Skin.Plaster, GOLD, 0.6);
    for (const [x, z] of [[9, 9], [-9, 9], [9, -9], [-9, -9]] as const) {
      m.lathe(x, 7.4, z, [[1.25, 0], [1.25, 2.3], [1.5, 2.4], [1.5, 2.6]], near ? 10 : 6, Skin.Plaster, WHITE);
      m.lathe(x, 10, z, onion(1.45, 0), near ? 12 : 6, Skin.Plaster, GOLD, 0.45);
    }
    // The saffron pennant of every gurdwara.
    m.drum(11.5, 0, 11.5, 0.17, 24, 8, Skin.Plaster, [232, 132, 30], 0.2, 0.7);
    quadBoth(m, [11.5, 20.8, 11.6], [11.5, 22, 15.2], [11.5, 22.1, 15.2], [11.5, 23.4, 11.6], Skin.Plaster, [236, 134, 26]);
  },

  /** A monastery of the high desert: whitewashed blocks that climb over each other to a red temple. */
  monastery: (m, site, near) => {
    const f = site.foot;
    const block = (x: number, z: number, y: number, w: number, h: number, d: number, red = false): void => {
      const walls: Rgb = red ? [150, 58, 42] : WHITE;
      m.box(x, y + h / 2, z, w, h, d, red ? Skin.Plaster : Skin.WindowSpiti, walls, 'fblr', 0.3);
      m.box(x, y - 2.5 - f / 2, z, w, 5 + f, d, Skin.Plaster, walls, 'fblr');
      m.box(x, y + h + 0.35, z, w + 0.35, 0.75, d + 0.35, Skin.Plaster, MAROON, 'fblr');
      m.box(x, y + h + 0.6, z, w, 0.1, d, Skin.Mud, [176, 152, 122], 't');
      if (near && !red) for (const s of [1, -1]) m.box(x + (s * w) / 2, y + h + 1.1, z + d / 2, 0.45, 0.9, 0.45, Skin.Brush, WHITE, 'fblrt');
    };
    for (let k = 0; k < 9; k++) {
      const a = -1.5 + (k / 8) * 3;
      const d = 13 + hash2(site.seed, k, 911) * 5;
      block(Math.sin(a) * d, Math.cos(a) * d * 0.72 - 1, hash2(site.seed, k, 912) * 1.4 - 1.2, 4 + hash2(site.seed, k, 913) * 2.4, 3 + hash2(site.seed, k, 914) * 1.6, 4 + hash2(site.seed, k, 915) * 1.6);
    }
    block(0, 1.5, 1.4, 17, 5, 10);
    block(-5.4, -2.6, 5.4, 9, 5.2, 8);
    block(5.6, -2.4, 5.2, 8, 4.2, 7.4);
    block(0.4, -4, 9.6, 8.6, 5, 7, true);
    m.lathe(0.4, 15.4, -4, [[0.9, 0], [1, 0.5], [0.4, 1.1], [0.5, 1.5], [0.01, 2.6]], near ? 12 : 6, Skin.Plaster, GOLD, 0.6);
    if (near) for (const s of [1, -1]) m.lathe(0.4 + s * 3.6, 15, -1, [[0.3, 0], [0.34, 0.9], [0.01, 1.4]], 8, Skin.Plaster, GOLD, 0.6);
  },

  /** A temple among the deodars: stone and timber below three square roofs and a cone of brass. */
  pagoda: (m, site, near) => {
    const f = site.foot;
    const wood: Rgb = [128, 88, 60];
    m.box(0, 0.1 - f / 2, 0, 12.5, 1.1 + f, 12.5, Skin.Stone, WHITE, 'fblrt');
    m.box(0, 2.5, 0, 8.4, 4, 8.4, Skin.WindowKullu, WHITE, 'fblr', 0.33);
    hipped(m, 6.4, 3.9, 3.5, 2, Skin.Planks, wood);
    m.box(0, 6.4, 0, 6.6, 1.6, 6.6, Skin.Planks, [104, 70, 48], 'fblr');
    hipped(m, 4.9, 7, 2.6, 1.8, Skin.Planks, wood);
    m.box(0, 9.2, 0, 4.9, 1.4, 4.9, Skin.Planks, [104, 70, 48], 'fblr');
    hipped(m, 3.7, 9.8, 1.9, 1.5, Skin.Planks, wood);
    m.lathe(0, 11.2, 0, [[2.7, 0], [1.9, 1.7], [0.9, 3.7], [0.25, 5]], near ? 16 : 8, Skin.Tin, [150, 112, 74], 0.25);
    m.lathe(0, 16.1, 0, [[0.3, 0], [0.42, 0.4], [0.1, 0.9], [0.01, 1.9]], 8, Skin.Plaster, GOLD, 0.6);
    m.box(0, 1.6, 4.3, 1.5, 2.3, 0.2, Skin.Door, [150, 104, 70], 'flr', 0.6);
  },

  /** A chorten, with strings of prayer flags to both sides. */
  chorten: (m, _site, near) => {
    const z = -1.4;
    for (const [w, y, h, tint] of [[3.2, 0.15, 0.9, WHITE], [2.6, 0.85, 0.55, WHITE], [2.15, 1.35, 0.5, MAROON], [1.8, 1.8, 0.42, WHITE]] as const) m.box(0, y, z, w, h, w, Skin.Plaster, tint, 'fblrt');
    m.lathe(0, 2, z, [[0.62, 0], [0.82, 0.35], [0.9, 0.85], [0.74, 1.3], [0.4, 1.52]], near ? 14 : 7, Skin.Plaster, WHITE);
    m.box(0, 3.66, z, 0.62, 0.42, 0.62, Skin.Plaster, GOLD, 'fblrt');
    m.lathe(0, 3.85, z, [[0.3, 0], [0.06, 1.35], [0.2, 1.4], [0.01, 1.75]], near ? 10 : 5, Skin.Plaster, [196, 92, 40], 0.3);
    if (near) for (const x of [-9, -3, 3, 9]) m.drum(x, -0.6, -0.4, 0.05, 4, 5, Skin.Planks, [150, 120, 90]);
  },
};

