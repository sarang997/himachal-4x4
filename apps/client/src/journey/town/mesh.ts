import { CUT_FROM, CUT_TO } from './skins.ts';

/** One mesh for everything built on a patch of land. Positions are measured from the corner of the patch. */
export interface BuiltMesh {
  readonly position: Float32Array<ArrayBuffer>;
  /** Direction that each face looks, and how open it is to the sky. */
  readonly normal: Int8Array<ArrayBuffer>;
  /** Repeats of the skin, as shares of UV_RANGE. */
  readonly uv: Int16Array<ArrayBuffer>;
  /** Paint in sRGB, and the number of the skin. */
  readonly skin: Uint8Array<ArrayBuffer>;
  /** Middle of the building, from -64 to 448 m of the corner, by which it picks its level of detail. */
  readonly home: Uint16Array<ArrayBuffer>;
  /** Number that sets which windows are lit, how glossy the paint is, whether it is inside a tunnel, and how much it glows. */
  readonly trait: Uint8Array<ArrayBuffer>;
  /** Solid faces first, then the ones with holes in them. */
  readonly index: Uint32Array<ArrayBuffer>;
  /** Where the faces with holes begin. */
  readonly solid: number;
}

/** Texture coordinates run from minus this to plus this. */
export const UV_RANGE = 64;

export type Rgb = readonly [number, number, number];
type V3 = readonly [number, number, number];

/** Gathers quads for the buildings of one patch. */
export class MeshMaker {
  private position = new Float32Array(3 * 4096);
  private normal = new Int8Array(4 * 4096);
  private uv = new Int16Array(2 * 4096);
  private skin = new Uint8Array(4 * 4096);
  private home = new Uint16Array(2 * 4096);
  private trait = new Uint8Array(4 * 4096);
  private index = new Uint32Array(6 * 2048);
  private cut = new Uint32Array(6 * 256);
  private count = 0;
  private indices = 0;
  private cuts = 0;
  /** Set for whatever is added next. */
  inside = 0;
  /** 1 for lamps that always burn, and 0.5 for those that come on at dusk. */
  glow = 0;
  /** Whether the next building is something slender, which cannot be seen from far away. */
  brief = false;
  /** Where the building stands and which way its own axes point. */
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private hx = 0;
  private hz = 1;
  private seed = 0;
  private middle: readonly [number, number] = [0, 0];

  /** Starts a building. (hx, hz) is where its front faces, which is its own +Z. */
  begin(x: number, y: number, z: number, hx: number, hz: number, seed: number): void {
    [this.ox, this.oy, this.oz, this.hx, this.hz, this.seed] = [x, y, z, hx, hz, seed & 255];
    const pack = (v: number): number => Math.max(0, Math.min(65535, Math.round((v + 64) * 128)));
    // The last bit tells slender things apart.
    this.middle = [(pack(x) & ~1) | (this.brief ? 1 : 0), pack(z)];
  }

  /** A corner of the current building. Returns its number. */
  corner(p: V3, n: V3, u: number, v: number, skin: number, tint: Rgb, open = 1, gloss = 0): number {
    if (this.count * 3 + 3 > this.position.length) this.grow();
    const k = this.count++;
    const { hx, hz } = this;
    this.position.set([this.ox + p[0] * hz + p[2] * hx, this.oy + p[1], this.oz - p[0] * hx + p[2] * hz], k * 3);
    this.normal.set([Math.round((n[0] * hz + n[2] * hx) * 127), Math.round(n[1] * 127), Math.round((-n[0] * hx + n[2] * hz) * 127), Math.round(open * 127)], k * 4);
    this.uv.set([Math.round((u * 32767) / UV_RANGE), Math.round((v * 32767) / UV_RANGE)], k * 2);
    this.skin.set([tint[0], tint[1], tint[2], skin], k * 4);
    this.home.set(this.middle, k * 2);
    this.trait.set([this.seed, Math.round(gloss * 255), this.inside * 255, this.glow * 255], k * 4);
    return k;
  }

  triangle(a: number, b: number, c: number): void {
    const skin = this.skin[a * 4 + 3]!;
    if (skin >= CUT_FROM && skin <= CUT_TO) {
      if (this.cuts + 3 > this.cut.length) this.cut = widen(this.cut);
      this.cut[this.cuts++] = a;
      this.cut[this.cuts++] = b;
      this.cut[this.cuts++] = c;
      return;
    }
    if (this.indices + 3 > this.index.length) this.index = widen(this.index);
    this.index[this.indices++] = a;
    this.index[this.indices++] = b;
    this.index[this.indices++] = c;
  }

  /** Four corners, anticlockwise from outside: bottom left, bottom right, top right, top left. (u0, v0) is the bottom left. */
  quad(a: V3, b: V3, c: V3, d: V3, u0: number, v0: number, u1: number, v1: number, skin: number, tint: Rgb, open: readonly [low: number, high: number] = [1, 1], gloss = 0): void {
    const [ex, ey, ez] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [fx, fy, fz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n: V3 = [ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    const i = this.corner(a, n, u0, v0, skin, tint, open[0], gloss);
    this.corner(b, n, u1, v0, skin, tint, open[0], gloss);
    this.corner(c, n, u1, v1, skin, tint, open[1], gloss);
    this.corner(d, n, u0, v1, skin, tint, open[1], gloss);
    this.triangle(i, i + 1, i + 2);
    this.triangle(i, i + 2, i + 3);
  }

  /** A box by its middle and full size. `faces` lists which are drawn: front, back, left (+X), right (-X), top, bottom. */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, skin: number, tint: Rgb, faces = 'fblrtu', scale = 1 / 3, open: readonly [number, number] = [1, 1]): void {
    const [x0, x1, y0, y1, z0, z1] = [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2, cz - d / 2, cz + d / 2];
    const [su, sv, sd] = [w * scale, h * scale, d * scale];
    for (const f of faces) {
      if (f === 'f') this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, sv, su, 0, skin, tint, open);
      else if (f === 'b') this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, sv, su, 0, skin, tint, open);
      else if (f === 'l') this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 0, sv, sd, 0, skin, tint, open);
      else if (f === 'r') this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], 0, sv, sd, 0, skin, tint, open);
      else if (f === 't') this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, sd, su, 0, skin, tint);
      else this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, sd, su, 0, skin, tint, [0.45, 0.45]);
    }
  }

  /** A shape turned around an upright axis. `profile` lists radius and height from its foot to its top. */
  lathe(cx: number, y0: number, cz: number, profile: readonly (readonly [number, number])[], sides: number, skin: number, tint: Rgb, gloss = 0, square = false): void {
    let before: number[] = [];
    for (let k = 0; k < profile.length; k++) {
      const [r, y] = profile[k]!;
      const [a, b] = [profile[Math.max(0, k - 1)]!, profile[Math.min(profile.length - 1, k + 1)]!];
      const [dr, dy] = [b[0] - a[0], b[1] - a[1]];
      const l = Math.hypot(dr, dy) || 1;
      const ring: number[] = [];
      for (let s = 0; s <= sides; s++) {
        const turn = ((s + (square ? 0.5 : 0)) / sides) * Math.PI * 2;
        const [sn, cs] = [Math.sin(turn), Math.cos(turn)];
        ring.push(this.corner([cx + sn * r, y0 + y, cz + cs * r], [(sn * dy) / l, -dr / l, (cs * dy) / l], (s / sides) * Math.max(1, Math.round(r * 2)), -y / 3 + 8, skin, tint, 0.9, gloss));
      }
      if (k > 0) {
        for (let s = 0; s < sides; s++) {
          this.triangle(before[s]!, before[s + 1]!, ring[s + 1]!);
          this.triangle(before[s]!, ring[s + 1]!, ring[s]!);
        }
      }
      before = ring;
    }
  }

  /** An upright cylinder with a flat top. */
  drum(cx: number, y0: number, cz: number, r: number, h: number, sides: number, skin: number, tint: Rgb, gloss = 0, taper = 1): void {
    const first: number[] = [];
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const n: V3 = [Math.sin(a), 0, Math.cos(a)];
      first.push(this.corner([cx + n[0] * r, y0, cz + n[2] * r], n, s / sides, 1, skin, tint, 0.8, gloss));
      this.corner([cx + n[0] * r * taper, y0 + h, cz + n[2] * r * taper], n, s / sides, 0, skin, tint, 1, gloss);
    }
    const top = this.corner([cx, y0 + h * 1.08, cz], [0, 1, 0], 0.5, 0.5, skin, tint, 1, gloss);
    for (let s = 0; s < sides; s++) {
      const [a, b] = [first[s]!, first[s + 1]!];
      this.triangle(a, b, b + 1);
      this.triangle(a, b + 1, a + 1);
      this.triangle(a + 1, b + 1, top);
    }
  }

  get empty(): boolean {
    return this.count === 0;
  }

  get triangles(): number {
    return (this.indices + this.cuts) / 3;
  }

  done(): BuiltMesh {
    const n = this.count;
    const index = new Uint32Array(this.indices + this.cuts);
    index.set(this.index.subarray(0, this.indices));
    index.set(this.cut.subarray(0, this.cuts), this.indices);
    return { position: this.position.slice(0, n * 3), normal: this.normal.slice(0, n * 4), uv: this.uv.slice(0, n * 2), skin: this.skin.slice(0, n * 4), home: this.home.slice(0, n * 2), trait: this.trait.slice(0, n * 4), index, solid: this.indices };
  }

  private grow(): void {
    this.position = widen(this.position);
    this.normal = widen(this.normal);
    this.uv = widen(this.uv);
    this.skin = widen(this.skin);
    this.home = widen(this.home);
    this.trait = widen(this.trait);
  }
}

function widen<T extends Float32Array | Int8Array | Int16Array | Uint8Array | Uint16Array | Uint32Array>(a: T): T {
  const b = new (a.constructor as new (n: number) => T)(a.length * 2);
  b.set(a);
  return b;
}
