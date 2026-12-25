/**
 * Paints everything leafy onto one sheet: a branch of each conifer, sprays of leaves, blossom, bark and crops. All of it is
 * original and drawn at start-up, in a worker.
 */

export const SHEET_SIDE = 1024;

/** Where a picture lies on the sheet, in pixels from the top left. Branches run from the trunk at its left edge. */
export interface Cell { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export const CELLS = {
  pine: { x: 0, y: 0, w: 512, h: 208 },
  cedar: { x: 0, y: 208, w: 512, h: 208 },
  fir: { x: 0, y: 416, w: 512, h: 160 },
  bark: { x: 0, y: 576, w: 512, h: 64 },
  pale: { x: 0, y: 640, w: 512, h: 64 },
  wheat: { x: 0, y: 704, w: 256, h: 160 },
  mustard: { x: 256, y: 704, w: 256, h: 160 },
  cane: { x: 0, y: 864, w: 256, h: 160 },
  grass: { x: 256, y: 864, w: 256, h: 160 },
  broad: { x: 512, y: 0, w: 256, h: 256 },
  mango: { x: 768, y: 0, w: 256, h: 256 },
  hanging: { x: 512, y: 256, w: 256, h: 256 },
  small: { x: 768, y: 256, w: 256, h: 256 },
  blossom: { x: 512, y: 512, w: 256, h: 256 },
  rhododendron: { x: 768, y: 512, w: 256, h: 256 },
  thorn: { x: 512, y: 768, w: 256, h: 256 },
  weeds: { x: 768, y: 768, w: 256, h: 256 },
} as const satisfies Record<string, Cell>;
export type CellName = keyof typeof CELLS;

type Ctx = OffscreenCanvasRenderingContext2D;

let seed = 1;
const random = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return (seed >>> 0) / 4294967296;
};
const between = (a: number, b: number): number => a + (b - a) * random();
const hsl = (h: number, s: number, l: number): string => `hsl(${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}%)`;

/** Red, green, blue and cover for every pixel of the sheet. */
export function paintSheet(): Uint8ClampedArray {
  const canvas = new OffscreenCanvas(SHEET_SIDE, SHEET_SIDE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.lineCap = 'round';
  seed = 77;
  within(ctx, CELLS.pine, () => branch(ctx, CELLS.pine, { twigs: 9, spread: 0.94, needle: 27, density: 0.72, hue: 84, sat: 34, light: 12, gap: 0.34, tufted: 0.72, fork: 0.8 }));
  within(ctx, CELLS.cedar, () => branch(ctx, CELLS.cedar, { twigs: 15, spread: 0.94, needle: 9.5, density: 1.45, hue: 128, sat: 17, light: 12, gap: 0.12, tufted: 0, fork: 0.95 }));
  within(ctx, CELLS.fir, () => branch(ctx, CELLS.fir, { twigs: 17, spread: 0.92, needle: 11, density: 1.35, hue: 118, sat: 24, light: 8, gap: 0.08, tufted: 0, fork: 0.72 }));
  within(ctx, CELLS.bark, () => bark(ctx, CELLS.bark, false));
  within(ctx, CELLS.pale, () => bark(ctx, CELLS.pale, true));
  within(ctx, CELLS.broad, () => spray(ctx, CELLS.broad, { count: 520, long: 25, wide: 12.5, hue: 88, sat: 38, light: 13, hang: 0.15, twigs: 9 }));
  within(ctx, CELLS.mango, () => spray(ctx, CELLS.mango, { count: 430, long: 38, wide: 10.5, hue: 104, sat: 34, light: 10, hang: 0.4, twigs: 8 }));
  within(ctx, CELLS.hanging, () => strands(ctx, CELLS.hanging));
  within(ctx, CELLS.small, () => spray(ctx, CELLS.small, { count: 1050, long: 12.5, wide: 9, hue: 78, sat: 44, light: 17, hang: 0, twigs: 12 }));
  within(ctx, CELLS.blossom, () => {
    spray(ctx, CELLS.blossom, { count: 420, long: 14, wide: 8, hue: 84, sat: 36, light: 18, hang: 0, twigs: 11 });
    flowers(ctx, CELLS.blossom, 330, 6.2, () => (random() < 0.3 ? hsl(344, 62, between(80, 88)) : hsl(20, 30, between(89, 97))), 5);
  });
  within(ctx, CELLS.rhododendron, () => {
    spray(ctx, CELLS.rhododendron, { count: 380, long: 36, wide: 10, hue: 108, sat: 26, light: 9, hang: 0.1, twigs: 8 });
    for (let i = 0; i < 7; i++) {
      const [a, d] = [random() * 6.283, Math.sqrt(random()) * 96];
      const [cx, cy] = [CELLS.rhododendron.x + 128 + Math.cos(a) * d, CELLS.rhododendron.y + 128 + Math.sin(a) * d];
      for (let k = 0; k < 22; k++) disc(ctx, cx + between(-11, 11), cy + between(-10, 9), between(3.5, 5.5), hsl(between(350, 358), 78, between(26, 47)));
    }
  });
  within(ctx, CELLS.thorn, () => thorn(ctx, CELLS.thorn));
  within(ctx, CELLS.weeds, () => blades(ctx, CELLS.weeds, { count: 330, tall: 0.8, wide: 3.4, hue: 74, sat: 32, light: 22, lean: 0.34, head: null }));
  within(ctx, CELLS.wheat, () => blades(ctx, CELLS.wheat, { count: 270, tall: 0.86, wide: 3.1, hue: 84, sat: 40, light: 20, lean: 0.16, head: 'ear' }));
  within(ctx, CELLS.mustard, () => blades(ctx, CELLS.mustard, { count: 190, tall: 0.86, wide: 2.8, hue: 88, sat: 34, light: 19, lean: 0.2, head: 'flower' }));
  within(ctx, CELLS.cane, () => blades(ctx, CELLS.cane, { count: 170, tall: 0.95, wide: 5, hue: 82, sat: 36, light: 21, lean: 0.34, head: null }));
  within(ctx, CELLS.grass, () => blades(ctx, CELLS.grass, { count: 330, tall: 0.88, wide: 2.8, hue: 72, sat: 34, light: 20, lean: 0.4, head: null }));
  return ctx.getImageData(0, 0, SHEET_SIDE, SHEET_SIDE).data;
}

/** Keeps a picture inside its cell, with a few clear pixels around it. */
function within(ctx: Ctx, c: Cell, draw: () => void): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(c.x, c.y, c.w, c.h);
  ctx.clip();
  draw();
  ctx.restore();
}

function disc(ctx: Ctx, x: number, y: number, r: number, colour: string): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 6.283);
  ctx.fill();
}

interface BranchStyle {
  twigs: number;
  /** Reach of the longest twigs as a share of the half width. */
  spread: number;
  /** Needle length in pixels. */
  needle: number;
  density: number;
  hue: number;
  sat: number;
  light: number;
  /** Bare share of the stem next to the trunk. */
  gap: number;
  /** 0 has needles all along each twig, and 1 only at its tip. */
  tufted: number;
  fork: number;
}

function branch(ctx: Ctx, c: Cell, style: BranchStyle): void {
  const middle = c.y + c.h / 2;
  const half = c.h / 2 - 7;
  const stems: { x: number; y: number; angle: number; length: number; order: number }[] = [];
  const end = c.w - 24;
  stems.push({ x: c.x, y: middle, angle: 0, length: end, order: 0 });
  for (let i = 0; i < style.twigs; i++) {
    const t = style.gap + ((1 - style.gap) * i) / style.twigs;
    // Longest a third of the way out, tapering to the tip.
    const reach = half * style.spread * Math.min(1, 0.45 + (t - style.gap) * 2.2) * Math.min(1, (1.04 - t) * 1.75);
    for (const side of [-1, 1]) {
      const angle = side * (style.fork + random() * 0.3);
      const length = (reach * (0.78 + random() * 0.35)) / Math.sin(Math.min(1.5, Math.abs(angle)));
      const twig = { x: c.x + t * end, y: middle, angle, length, order: 1 };
      stems.push(twig);
      for (let k = 1; k < 4; k++) {
        if (length < 46) continue;
        const f = 0.24 + k * 0.19;
        stems.push({ x: twig.x + Math.cos(angle) * length * f, y: twig.y + Math.sin(angle) * length * f, angle: angle + (k % 2 ? -1 : 1) * side * 0.65, length: length * (0.46 - k * 0.07), order: 2 });
      }
    }
  }
  // Dark needles underneath first, then lighter ones over them.
  for (const pass of [0, 1, 2]) {
    for (const s of stems) {
      if (pass === 0) {
        ctx.strokeStyle = s.order === 0 ? '#4c3826' : '#54412b';
        ctx.lineWidth = s.order === 0 ? 6 : s.order === 1 ? 2.6 : 1.6;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x + Math.cos(s.angle) * s.length, s.y + Math.sin(s.angle) * s.length);
        ctx.stroke();
      }
      const from = Math.max(s.order === 0 ? style.gap : 0, style.tufted * (s.order === 0 ? 0.8 : 1)) * s.length;
      const count = Math.floor((((s.length - from) / 3.1) * style.density) / (1 - style.tufted * 0.62));
      for (let i = 0; i < count; i++) {
        const d = from + ((s.length - from) * (i + random())) / count;
        const x = s.x + Math.cos(s.angle) * d;
        const y = s.y + Math.sin(s.angle) * d;
        const side = random() < 0.5 ? -1 : 1;
        const a = s.angle + side * (0.3 + random() * 0.9);
        const l = style.needle * (0.6 + random() * 0.6) * Math.min(1, 0.55 + (1 - d / s.length) * 1.5);
        const tip = d / s.length;
        const light = style.light + pass * 5 + random() * 8 + tip * (s.order === 0 ? 3 : 6);
        ctx.strokeStyle = hsl(style.hue - pass * 6 - tip * 6 + random() * 14, style.sat + random() * 12, light);
        ctx.lineWidth = 2.1 - pass * 0.35;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        ctx.stroke();
      }
    }
  }
}

function bark(ctx: Ctx, c: Cell, pale: boolean): void {
  ctx.fillStyle = pale ? '#b5ab9a' : '#4b3b2d';
  ctx.fillRect(c.x, c.y, c.w, c.h);
  for (let i = 0; i < (pale ? 460 : 900); i++) {
    const [x, y] = [c.x + random() * c.w, c.y + random() * c.h];
    const dark = random() < (pale ? 0.42 : 0.55);
    const a = 0.2 + random() * 0.38;
    if (pale) ctx.fillStyle = dark ? `rgb(92 80 66 / ${a})` : `rgb(222 214 200 / ${a})`;
    else ctx.fillStyle = dark ? `rgb(38 28 21 / ${a + 0.1})` : `rgb(126 101 78 / ${a})`;
    if (pale && dark) ctx.fillRect(x, y, 2 + random() * 5, 5 + random() * 12);
    else ctx.fillRect(x, y, 14 + random() * 46, 1 + random() * (dark ? 2 : 3));
  }
}

function leaf(ctx: Ctx, x: number, y: number, angle: number, long: number, wide: number, colour: string, rib: string | null): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(long * 0.42, -wide * 0.86, long, 0);
  ctx.quadraticCurveTo(long * 0.42, wide * 0.86, 0, 0);
  ctx.fill();
  if (rib) {
    ctx.strokeStyle = rib;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(long * 0.9, 0);
    ctx.stroke();
  }
  ctx.restore();
}

interface SprayStyle { count: number; long: number; wide: number; hue: number; sat: number; light: number; hang: number; twigs: number }

/** A ragged clump of leaves around a few twigs, lighter toward its outside. */
function spray(ctx: Ctx, c: Cell, style: SprayStyle): void {
  const [cx, cy] = [c.x + c.w / 2, c.y + c.h / 2];
  const radius = c.w / 2 - 6;
  const lobes = Array.from({ length: 9 }, () => between(0.72, 1));
  const rim = (a: number): number => {
    const at = ((a / 6.283 + 1) % 1) * lobes.length;
    const i = Math.floor(at);
    const f = at - i;
    return (lobes[i % lobes.length]! * (1 - f) + lobes[(i + 1) % lobes.length]! * f) * radius;
  };
  ctx.strokeStyle = '#4a3a28';
  for (let i = 0; i < style.twigs; i++) {
    const a = (i / style.twigs) * 6.283 + random() * 0.5;
    const l = rim(a) * 0.86;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(cx + Math.cos(a + 0.25) * l * 0.5, cy + Math.sin(a + 0.25) * l * 0.5, cx + Math.cos(a) * l, cy + Math.sin(a) * l);
    ctx.stroke();
  }
  for (const pass of [0, 1, 2]) {
    const n = Math.round(style.count * [0.42, 0.34, 0.24][pass]!);
    for (let i = 0; i < n; i++) {
      const a = random() * 6.283;
      const share = Math.sqrt(random()) * (1 - pass * 0.05);
      const d = Math.max(0, share * rim(a) - style.long * 0.72);
      const [x, y] = [cx + Math.cos(a) * d, cy + Math.sin(a) * d];
      // Leaves point outward, and heavy ones hang.
      let [dx, dy] = [Math.cos(a) + between(-0.8, 0.8), Math.sin(a) + between(-0.8, 0.8) + style.hang * 1.6];
      const l = Math.hypot(dx, dy) || 1;
      [dx, dy] = [dx / l, dy / l];
      const size = between(0.72, 1.12);
      const light = style.light + pass * 6.5 + random() * 8 - dy * 3;
      leaf(ctx, x, y, Math.atan2(dy, dx), style.long * size, style.wide * size, hsl(style.hue + between(-9, 9) - pass * 3, style.sat + between(-6, 8), light), style.wide > 10 && pass > 0 ? hsl(style.hue - 6, style.sat, light + 9) : null);
    }
  }
}

/** Thin twigs that hang down with narrow leaves on them, for willows and eucalyptus. */
function strands(ctx: Ctx, c: Cell): void {
  for (const pass of [0, 1, 2]) {
    for (let i = 0; i < 15; i++) {
      const x0 = c.x + 20 + random() * (c.w - 40);
      const y0 = c.y + 8 + random() * 78;
      const long = between(92, 158) * (1 - Math.abs(x0 - c.x - c.w / 2) / c.w);
      const lean = between(-0.25, 0.25);
      ctx.strokeStyle = '#6b5c44';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + lean * long, y0 + long);
      ctx.stroke();
      const n = Math.floor(long / 4.4);
      for (let k = 0; k < n; k++) {
        const f = (k + random()) / n;
        const side = k % 2 ? 1 : -1;
        const light = 21 + pass * 6 + random() * 9;
        leaf(ctx, x0 + lean * long * f, y0 + long * f, Math.PI / 2 - side * between(0.25, 0.95), between(20, 33), between(4.6, 7), hsl(between(82, 102), between(17, 29), light), null);
      }
    }
  }
}

function flowers(ctx: Ctx, c: Cell, count: number, size: number, colour: () => string, petals: number): void {
  const [cx, cy] = [c.x + c.w / 2, c.y + c.h / 2];
  for (let i = 0; i < count; i++) {
    const a = random() * 6.283;
    const d = Math.sqrt(random()) * (c.w / 2 - 20);
    // Blossom sits in bunches.
    const [x, y] = [cx + Math.cos(a) * d + Math.sin(i * 1.7) * 5, cy + Math.sin(a) * d + Math.cos(i * 2.3) * 5];
    const tint = colour();
    const turn = random() * 6.283;
    for (let p = 0; p < petals; p++) disc(ctx, x + Math.cos(turn + (p / petals) * 6.283) * size * 0.5, y + Math.sin(turn + (p / petals) * 6.283) * size * 0.5, size * 0.42, tint);
    disc(ctx, x, y, size * 0.17, '#d8b84a');
  }
}

/** Dry, thorny scrub: many bare twigs and few leaves. */
function thorn(ctx: Ctx, c: Cell): void {
  const [cx, base] = [c.x + c.w / 2, c.y + c.h - 4];
  const tips: [number, number][] = [];
  const grow = (x: number, y: number, angle: number, length: number, order: number): void => {
    const [x1, y1] = [x + Math.cos(angle) * length, y + Math.sin(angle) * length];
    ctx.strokeStyle = hsl(between(26, 36), between(14, 24), between(24, 40));
    ctx.lineWidth = [4, 2.6, 1.7, 1.2][order]!;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    for (let k = 0; k < 4; k++) tips.push([x + (x1 - x) * random(), y + (y1 - y) * random()]);
    if (order < 3) for (let k = 0; k < 4; k++) grow(x + (x1 - x) * between(0.35, 1), y + (y1 - y) * between(0.35, 1), angle + between(-0.75, 0.75), length * between(0.5, 0.72), order + 1);
  };
  for (let i = 0; i < 8; i++) grow(cx + between(-16, 16), base, -Math.PI / 2 + between(-1.05, 1.05), between(66, 96), 0);
  for (const pass of [0, 1]) {
    for (const [x, y] of tips) {
      if (random() < 0.42) continue;
      leaf(ctx, x, y, random() * 6.283, between(7, 13), between(4, 7), hsl(between(62, 88), between(20, 34), 20 + pass * 9 + random() * 10), null);
    }
  }
}

interface BladeStyle { count: number; tall: number; wide: number; hue: number; sat: number; light: number; lean: number; head: 'ear' | 'flower' | null }

/** A row of stalks that repeats from side to side. */
function blades(ctx: Ctx, c: Cell, style: BladeStyle): void {
  const base = c.y + c.h;
  for (let i = 0; i < style.count; i++) {
    const depth = i / style.count;
    const x = c.x + 5 + random() * (c.w - 10);
    const tall = c.h * style.tall * between(0.62, 1) * (style.head ? 1 : 1 - Math.abs(x - c.x - c.w / 2) / c.w);
    const lean = between(-style.lean, style.lean) * tall;
    const [tx, ty] = [Math.min(c.x + c.w - 5, Math.max(c.x + 5, x + lean)), base - tall];
    const light = style.light + depth * 15 + random() * 7;
    const colour = hsl(style.hue + between(-8, 8), style.sat + between(-6, 6), light);
    // Blades narrow to their tips and are darker near the ground.
    const g = ctx.createLinearGradient(0, base, 0, ty);
    g.addColorStop(0, hsl(style.hue - 6, style.sat * 0.8, light * 0.5));
    g.addColorStop(0.55, colour);
    ctx.fillStyle = g;
    const w = style.wide * between(0.7, 1.2);
    ctx.beginPath();
    ctx.moveTo(x - w / 2, base);
    ctx.quadraticCurveTo(x - w * 0.35 + lean * 0.2, base - tall * 0.6, tx, ty);
    ctx.quadraticCurveTo(x + w * 0.5 + lean * 0.2, base - tall * 0.6, x + w / 2, base);
    ctx.fill();
    if (style.head === 'ear' && depth > 0.45) {
      for (let k = 0; k < 7; k++) leaf(ctx, tx - lean * 0.04 * k, ty + k * 3.1, -Math.PI / 2 + (k % 2 ? 0.45 : -0.45), 8, 5, hsl(between(66, 82), 38, between(36, 50)), null);
    }
    if (style.head === 'flower' && depth > 0.2) {
      for (let k = 0; k < 9; k++) disc(ctx, Math.min(c.x + c.w - 6, Math.max(c.x + 6, tx + between(-7, 7))), ty + between(-2, 13), between(1.9, 3.4), hsl(between(49, 56), 92, between(48, 60)));
    }
  }
}

export interface Level { readonly data: Uint8Array<ArrayBuffer>; readonly width: number; readonly height: number }

/**
 * Smaller and smaller copies of a picture that keep the same share of each cell solid, so that distant trees do not go
 * bald. Cells must start at multiples of their smallest side, which keeps neighbours apart in every copy.
 */
export function shrink(pixels: Uint8ClampedArray | Uint8Array, width: number, height: number, cells: readonly Cell[]): Level[] {
  const levels: Level[] = [];
  let colour = Float32Array.from(pixels);
  // Clear pixels take the average colour of their cell, so that edges do not pick up black.
  for (const c of cells) {
    const sum = [0, 0, 0];
    let weight = 0;
    each(c, width, (o) => {
      const a = colour[o + 3]!;
      for (let k = 0; k < 3; k++) sum[k]! += colour[o + k]! * a;
      weight += a;
    });
    if (weight === 0) continue;
    each(c, width, (o) => { if (colour[o + 3]! < 10) for (let k = 0; k < 3; k++) colour[o + k] = sum[k]! / weight; });
  }
  const solid = (data: Float32Array, w: number, c: Cell, scale: number): number => {
    let n = 0;
    each(c, w, (o) => { if (data[o + 3]! * scale > 127) n++; });
    return n / (c.w * c.h);
  };
  const target = cells.map((c) => solid(colour, width, c, 1));
  let [w, h] = [width, height];
  for (let level = 0; ; level++) {
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < data.length; i++) data[i] = colour[i]!;
    if (level > 0) {
      cells.forEach((cell, i) => {
        const c = { x: cell.x >> level, y: cell.y >> level, w: Math.max(1, cell.w >> level), h: Math.max(1, cell.h >> level) };
        let [low, high] = [0.5, 8];
        for (let k = 0; k < 9; k++) {
          const scale = (low + high) / 2;
          if (solid(colour, w, c, scale) < target[i]!) low = scale;
          else high = scale;
        }
        each(c, w, (o) => { data[o + 3] = Math.min(255, colour[o + 3]! * high); });
      });
    }
    levels.push({ data, width: w, height: h });
    if (w === 1 && h === 1) return levels;
    const [nw, nh] = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
    const next = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        let alpha = 0;
        const [sum, plain] = [[0, 0, 0], [0, 0, 0]];
        for (let q = 0; q < 4; q++) {
          const o = (Math.min(h - 1, y * 2 + (q >> 1)) * w + Math.min(w - 1, x * 2 + (q & 1))) * 4;
          const a = colour[o + 3]!;
          alpha += a;
          for (let k = 0; k < 3; k++) {
            sum[k]! += colour[o + k]! * a;
            plain[k]! += colour[o + k]! / 4;
          }
        }
        const o = (y * nw + x) * 4;
        for (let k = 0; k < 3; k++) next[o + k] = alpha > 4 ? sum[k]! / alpha : plain[k]!;
        next[o + 3] = alpha / 4;
      }
    }
    colour = next;
    [w, h] = [nw, nh];
  }
}

function each(c: Cell, width: number, visit: (o: number) => void): void {
  for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) visit((y * width + x) * 4);
}
