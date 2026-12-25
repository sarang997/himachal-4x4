/** Paints the walls, windows, doors, shop fronts, signs and roofs of every building. All of it is original and drawn in a worker. */

export const SKIN_SIDE = 512;
/** One picture each. Walls cover a storey and a bay, and repeat. */
export const Skin = {
  Plaster: 0, Brick: 1, Stone: 2, Concrete: 3, Tin: 4, Slate: 5, Planks: 6, Mud: 7,
  WindowModern: 8, WindowWood: 9, WindowSpiti: 10, WindowKullu: 11, Door: 12, DoorMetal: 13, Shutter: 14, Shop: 15, Flat: 16, WindowBrick: 17,
  RailIron: 18, RailWood: 19, Brush: 20, Signs: 21, SignsTwo: 22, Roof: 23, Bands: 24, Rubble: 25,
} as const;
export type SkinId = (typeof Skin)[keyof typeof Skin];
export const SKINS = 26;
/** Skins whose fourth channel cuts holes. In the others it tells painted wall (255), fittings (128) and glass (0) apart. */
export const CUT_FROM = Skin.RailIron;
export const CUT_TO = Skin.Brush;

type Ctx = OffscreenCanvasRenderingContext2D;
const S = SKIN_SIDE;

let seed = 5;
const random = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return (seed >>> 0) / 4294967296;
};
const between = (a: number, b: number): number => a + (b - a) * random();

/** A picture and what each part of it is made of. */
class Sheet {
  readonly c: Ctx;
  readonly m: Ctx;

  constructor() {
    this.c = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true })!;
    this.m = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true })!;
  }

  clear(kind: number): void {
    this.c.globalAlpha = 1;
    this.c.fillStyle = '#fff';
    this.c.fillRect(0, 0, S, S);
    this.mark(0, 0, S, S, kind);
  }

  mark(x: number, y: number, w: number, h: number, kind: number): void {
    this.m.fillStyle = `rgb(${kind} ${kind} ${kind})`;
    this.m.fillRect(x, y, w, h);
  }

  rect(x: number, y: number, w: number, h: number, colour: string, kind?: number): void {
    this.c.fillStyle = colour;
    this.c.fillRect(x, y, w, h);
    if (kind !== undefined) this.mark(x, y, w, h, kind);
  }

  /** Soft spots that repeat from edge to edge. */
  blots(count: number, least: number, most: number, colour: (a: number) => string, strength: number): void {
    for (let i = 0; i < count; i++) {
      const [x, y, r] = [random() * S, random() * S, between(least, most)];
      for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]] as const) {
        const g = this.c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, colour(strength * between(0.4, 1)));
        g.addColorStop(1, colour(0));
        this.c.fillStyle = g;
        this.c.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }

  /** Grit over everything, so that nothing looks like plastic. */
  grit(count: number, strength: number): void {
    for (let i = 0; i < count; i++) {
      this.c.fillStyle = random() < 0.5 ? `rgb(0 0 0 / ${random() * strength})` : `rgb(255 255 255 / ${random() * strength})`;
      const s = 1 + random() * 2;
      this.c.fillRect(random() * S, random() * S, s, s);
    }
  }

  /** Dark streaks that rain leaves below ledges. */
  streaks(x0: number, x1: number, y: number, count: number, long: number, strength: number): void {
    for (let i = 0; i < count; i++) {
      const [x, l, w] = [between(x0, x1), long * between(0.3, 1), between(1.5, 6)];
      const g = this.c.createLinearGradient(0, y, 0, y + l);
      g.addColorStop(0, `rgb(38 32 24 / ${strength * between(0.4, 1)})`);
      g.addColorStop(1, 'rgb(38 32 24 / 0)');
      this.c.fillStyle = g;
      this.c.fillRect(x, y, w, l);
    }
  }
}

const [WALL, FITTING, GLASS] = [255, 128, 0];

function plaster(s: Sheet): void {
  s.clear(WALL);
  s.rect(0, 0, S, S, '#f1eee8');
  s.blots(26, 40, 130, (a) => `rgb(120 104 84 / ${a})`, 0.13);
  s.blots(14, 30, 90, (a) => `rgb(255 255 255 / ${a})`, 0.25);
  s.grit(2600, 0.06);
}

function grille(s: Sheet, x: number, y: number, w: number, h: number, bars: number, colour: string): void {
  for (let i = 1; i < bars; i++) s.rect(x + (w * i) / bars - 1.5, y, 3, h, colour, FITTING);
  for (const f of [0.34, 0.67]) s.rect(x, y + h * f - 1.5, w, 3, colour, FITTING);
}

/** A dark pane with a reflection of the sky and the edge of a curtain. */
function pane(s: Sheet, x: number, y: number, w: number, h: number): void {
  const g = s.c.createLinearGradient(x, y, x + w * 0.4, y + h);
  g.addColorStop(0, '#5d7280');
  g.addColorStop(0.45, '#26323a');
  g.addColorStop(1, '#12181d');
  s.c.fillStyle = g;
  s.c.fillRect(x, y, w, h);
  s.mark(x, y, w, h, GLASS);
  if (random() < 0.7) {
    s.c.fillStyle = ['rgb(190 120 90 / 0.5)', 'rgb(210 200 170 / 0.5)', 'rgb(110 140 150 / 0.5)'][Math.floor(random() * 3)]!;
    s.c.fillRect(x, y, w * between(0.14, 0.3), h);
  }
}

function shadeUnder(s: Sheet, x: number, y: number, w: number, h: number): void {
  const g = s.c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgb(0 0 0 / 0.42)');
  g.addColorStop(1, 'rgb(0 0 0 / 0)');
  s.c.fillStyle = g;
  s.c.fillRect(x, y, w, h);
}

function windowModern(s: Sheet): void {
  plaster(s);
  const [x, y, w, h] = [126, 128, 260, 218];
  s.rect(x - 12, y - 12, w + 24, h + 24, '#d9d4ca', WALL);
  s.rect(x - 4, y - 4, w + 8, h + 8, '#8f8a80', FITTING);
  for (let k = 0; k < 2; k++) pane(s, x + 4 + (k * w) / 2, y + 4, w / 2 - 8, h - 8);
  grille(s, x, y, w, h, 7, '#e3e0d6');
  shadeUnder(s, x, y, w, 40);
  s.rect(x - 22, y + h + 8, w + 44, 13, '#cbc5b9', WALL);
  s.streaks(x - 20, x + w + 20, y + h + 21, 24, 130, 0.3);
}

function windowWood(s: Sheet): void {
  plaster(s);
  const [x, y, w, h] = [146, 122, 220, 236];
  s.rect(x - 16, y - 16, w + 32, h + 32, '#5a3c26', FITTING);
  s.rect(x - 6, y - 6, w + 12, h + 12, '#3a2618', FITTING);
  for (let k = 0; k < 2; k++) {
    const x0 = x + (k * w) / 2 + 4;
    s.rect(x0, y, w / 2 - 8, h, '#7c5636', FITTING);
    for (let r = 0; r < 3; r++) pane(s, x0 + 10, y + 10 + (r * (h - 10)) / 3, w / 2 - 28, (h - 10) / 3 - 10);
  }
  shadeUnder(s, x, y, w, 34);
  s.rect(x - 26, y + h + 16, w + 52, 12, '#6a4a30', FITTING);
  s.streaks(x - 20, x + w + 20, y + h + 28, 16, 100, 0.25);
}

function mud(s: Sheet): void {
  s.clear(WALL);
  s.rect(0, 0, S, S, '#efe8da');
  s.blots(34, 30, 120, (a) => `rgb(150 120 82 / ${a})`, 0.24);
  s.streaks(0, S, 0, 46, 300, 0.16);
  s.grit(4200, 0.08);
}

function windowSpiti(s: Sheet): void {
  mud(s);
  const [cx, y, h] = [256, 176, 190];
  // The black surround widens toward its foot.
  s.c.fillStyle = '#171412';
  s.m.fillStyle = `rgb(${FITTING} ${FITTING} ${FITTING})`;
  for (const c of [s.c, s.m]) {
    c.beginPath();
    c.moveTo(cx - 98, y - 26);
    c.lineTo(cx + 98, y - 26);
    c.lineTo(cx + 122, y + h + 20);
    c.lineTo(cx - 122, y + h + 20);
    c.fill();
  }
  s.rect(cx - 72, y, 144, h, '#7a2d22', FITTING);
  for (let r = 0; r < 3; r++) for (let k = 0; k < 2; k++) pane(s, cx - 64 + k * 68, y + 8 + r * 61, 60, 52);
  s.rect(cx - 122, y - 44, 244, 18, '#a8472c', FITTING);
  for (let i = 0; i < 12; i++) s.rect(cx - 118 + i * 20, y - 56, 12, 13, '#efe8da', FITTING);
}

function planks(s: Sheet, upright = true): void {
  s.clear(WALL);
  const n = 12;
  for (let i = 0; i < n; i++) {
    const [a, w] = [(i * S) / n, S / n];
    const v = Math.round(between(150, 205));
    const colour = `rgb(${v} ${Math.round(v * 0.93)} ${Math.round(v * 0.86)})`;
    if (upright) s.rect(a, 0, w, S, colour);
    else s.rect(0, a, S, w, colour);
    for (let k = 0; k < 26; k++) {
      s.c.fillStyle = `rgb(40 24 12 / ${between(0.05, 0.22)})`;
      const [p, q, l] = [a + random() * w, random() * S, between(40, 220)];
      if (upright) s.c.fillRect(p, q, 1.4, l);
      else s.c.fillRect(q, p, l, 1.4);
    }
    s.c.fillStyle = 'rgb(20 10 4 / 0.75)';
    if (upright) s.c.fillRect(a, 0, 2.5, S);
    else s.c.fillRect(0, a, S, 2.5);
  }
}

function windowKullu(s: Sheet): void {
  planks(s);
  // A row of small openings with carved posts between them.
  s.rect(0, 118, S, 236, '#4b2f1b', FITTING);
  for (let k = 0; k < 4; k++) {
    const x = 14 + k * 126;
    s.rect(x, 138, 108, 196, '#2c1a0e', FITTING);
    if (k % 2 === 0) {
      pane(s, x + 12, 152, 38, 168);
      pane(s, x + 58, 152, 38, 168);
    } else {
      for (let r = 0; r < 4; r++) s.rect(x + 12, 150 + r * 44, 84, 36, r % 2 ? '#8a5a32' : '#7a4e2a', FITTING);
    }
    for (let q = 0; q < 5; q++) s.rect(x - 12 + (q % 2) * 3, 122 + q * 46, 16, 28, '#a06a3a', FITTING);
  }
  s.rect(0, 100, S, 20, '#9a6636', FITTING);
  s.rect(0, 352, S, 22, '#9a6636', FITTING);
  for (let i = 0; i < 22; i++) s.rect(6 + i * 24, 356, 12, 14, '#5a3719', FITTING);
}

function brickwork(s: Sheet, base: string, colours: readonly string[], rows: number, across: number, joint: number): void {
  s.clear(FITTING);
  s.rect(0, 0, S, S, base);
  const [h, w] = [S / rows, S / across];
  for (let r = 0; r < rows; r++) {
    for (let k = -1; k <= across; k++) {
      const x = k * w + (r % 2 ? w / 2 : 0);
      s.c.fillStyle = colours[Math.floor(random() * colours.length)]!;
      s.c.fillRect(x + joint, r * h + joint, w - joint * 2, h - joint * 2);
    }
  }
}

function brick(s: Sheet): void {
  brickwork(s, '#a89d8c', ['#a5553a', '#9a4c34', '#b0613f', '#934a36', '#a85a45', '#8b4433'], 36, 13, 1.6);
  s.blots(18, 40, 120, (a) => `rgb(60 44 30 / ${a})`, 0.24);
  s.grit(3000, 0.12);
}

function windowBrick(s: Sheet): void {
  brick(s);
  const [x, y, w, h] = [164, 146, 184, 200];
  s.rect(x - 14, y - 26, w + 28, 26, '#b3aa9b', FITTING);
  s.rect(x - 8, y - 4, w + 16, h + 12, '#4d6d58', FITTING);
  for (let k = 0; k < 2; k++) s.rect(x + (k * w) / 2 + 3, y + 4, w / 2 - 6, h - 4, k ? '#54785f' : '#4a6a55', FITTING);
  pane(s, x + w / 2 + 10, y + 12, w / 2 - 22, h - 22);
  grille(s, x + w / 2 + 6, y + 8, w / 2 - 14, h - 12, 5, '#2f3b34');
}

/** Dry stone between beams, as the old houses of Kullu were built to ride out earthquakes. */
function stone(s: Sheet): void {
  s.clear(FITTING);
  s.rect(0, 0, S, S, '#4a4139');
  const rows = 14;
  for (let r = 0; r < rows; r++) {
    const [y, h] = [(r * S) / rows, S / rows];
    if (r % 4 === 3) {
      s.rect(0, y + 2, S, h - 4, '#6b4a2e');
      for (let k = 0; k < 18; k++) s.rect(random() * S, y + 3 + random() * (h - 8), between(40, 160), 1.6, 'rgb(30 18 8 / 0.5)');
      for (let k = 0; k < 4; k++) s.rect(k * 128 + 52, y + 4, h - 8, h - 8, '#8a6440');
      continue;
    }
    let x = -between(0, 40);
    while (x < S) {
      const w = between(38, 88);
      const v = Math.round(between(118, 172));
      s.rect(x + 2, y + 2, w - 4, h - 4, `rgb(${v} ${Math.round(v * 0.96)} ${Math.round(v * 0.88)})`);
      s.rect(x + 2, y + h - 7, w - 4, 5, 'rgb(0 0 0 / 0.25)');
      x += w;
    }
  }
  s.grit(4000, 0.14);
}

function door(s: Sheet, metal: boolean): void {
  plaster(s);
  const [x, y, w, h] = metal ? [120, 116, 272, S - 116] : [166, 104, 180, S - 104];
  s.rect(x - 14, y - 14, w + 28, h + 14, metal ? '#4a4f52' : '#4c3120', FITTING);
  for (let k = 0; k < 2; k++) {
    const x0 = x + (k * w) / 2 + 3;
    s.rect(x0, y, w / 2 - 6, h, metal ? '#5d7f8c' : '#7b4a28', FITTING);
    for (let r = 0; r < 3; r++) s.rect(x0 + 12, y + 14 + (r * h) / 3, w / 2 - 30, h / 3 - 28, metal ? '#4f6f7b' : '#693d20', FITTING);
  }
  s.rect(x + w / 2 - 14, y + h * 0.52, 8, 26, '#c9a54a', FITTING);
  shadeUnder(s, x, y, w, 60);
}

function shutter(s: Sheet): void {
  plaster(s);
  const [x, y, w, h] = [22, 116, S - 44, S - 116];
  s.rect(x - 8, y - 24, w + 16, 24, '#7a7f82', FITTING);
  // The slats take the colour of the shop.
  for (let r = 0; r < 33; r++) {
    const v = r % 2 ? 214 : 176;
    s.rect(x, y + (r * h) / 33, w, h / 33 + 0.5, `rgb(${v} ${v} ${v})`, WALL);
  }
  s.rect(x + w / 2 - 34, y + h - 40, 68, 14, '#3b3f42', FITTING);
  s.streaks(x, x + w, y, 30, 260, 0.2);
  shadeUnder(s, x, y, w, 44);
}

function shop(s: Sheet): void {
  plaster(s);
  const [x, y, w, h] = [22, 116, S - 44, S - 116];
  s.rect(x - 8, y - 22, w + 16, 22, '#6d7376', FITTING);
  s.rect(x, y, w, h, '#241c14', GLASS);
  // Shelves of goods in the half-light.
  const goods = ['#c9452f', '#e0b13c', '#3f7f5a', '#3a66a8', '#d9d2c2', '#b8622e', '#8a3f6a', '#6fa2b8'];
  for (let r = 0; r < 4; r++) {
    const top = y + 22 + r * 62;
    s.rect(x + 10, top + 46, w - 20, 7, '#6a4e32', FITTING);
    let at = x + 14;
    while (at < x + w - 34) {
      const [gw, gh] = [between(13, 34), between(20, 42)];
      s.rect(at, top + 46 - gh, gw, gh, goods[Math.floor(random() * goods.length)]!, FITTING);
      s.rect(at, top + 46 - gh, gw, 5, 'rgb(255 255 255 / 0.25)');
      at += gw + between(1, 6);
    }
  }
  s.rect(x + 20, y + h - 104, w - 150, 104, '#8a5f38', FITTING);
  s.rect(x + 14, y + h - 112, w - 138, 12, '#b98a55', FITTING);
  shadeUnder(s, x, y, w, 130);
}

/** One flat of a tower: a balcony in front of a window and a door. */
function flat(s: Sheet): void {
  plaster(s);
  s.rect(60, 70, 392, 300, '#5c574f', WALL);
  shadeUnder(s, 60, 70, 392, 150);
  s.rect(92, 120, 150, 250, '#837b6e', FITTING);
  pane(s, 100, 128, 134, 240);
  s.rect(282, 140, 130, 150, '#837b6e', FITTING);
  pane(s, 290, 148, 114, 134);
  s.rect(48, 352, 416, 104, '#ece7dc', WALL);
  s.rect(48, 346, 416, 12, '#b9b2a5', FITTING);
  if (random() < 2) for (const [x, c] of [[110, '#b5483a'], [150, '#d8cfb8'], [196, '#3f6f9a'], [330, '#c9a13f']] as const) s.rect(x, 330, 34, 60, c, FITTING);
  s.streaks(48, 464, 456, 22, 56, 0.3);
}

function concrete(s: Sheet): void {
  s.clear(WALL);
  s.rect(0, 0, S, S, '#c4bfb6');
  s.blots(30, 30, 140, (a) => `rgb(70 64 56 / ${a})`, 0.2);
  for (let i = 0; i < 4; i++) s.rect(0, i * 128, S, 2, 'rgb(60 54 46 / 0.4)');
  s.streaks(0, S, 0, 30, 380, 0.16);
  s.grit(5200, 0.1);
}

function tin(s: Sheet): void {
  s.clear(WALL);
  // Corrugations run down the roof.
  for (let i = 0; i < S; i++) {
    const v = Math.round(188 + Math.sin((i / S) * Math.PI * 2 * 26) * 46);
    s.rect(i, 0, 1, S, `rgb(${v} ${v} ${v})`);
  }
  for (const y of [0, 256]) s.rect(0, y, S, 5, 'rgb(0 0 0 / 0.35)');
  s.blots(22, 14, 70, (a) => `rgb(120 66 34 / ${a})`, 0.42);
  s.streaks(0, S, 8, 24, 220, 0.22);
}

function slate(s: Sheet): void {
  s.clear(FITTING);
  s.rect(0, 0, S, S, '#2f3338');
  const rows = 14;
  for (let r = 0; r < rows; r++) {
    let x = -between(0, 30);
    while (x < S) {
      const w = between(24, 52);
      const v = Math.round(between(78, 128));
      const [y, h] = [(r * S) / rows, S / rows + between(-3, 6)];
      s.rect(x + 1, y, w - 2, h, `rgb(${v} ${Math.round(v * 1.04)} ${Math.round(v * 1.1)})`);
      s.rect(x + 1, y + h - 5, w - 2, 5, 'rgb(0 0 0 / 0.45)');
      x += w;
    }
  }
  s.blots(20, 14, 46, (a) => `rgb(120 122 60 / ${a})`, 0.4);
  s.grit(3000, 0.12);
}

function railIron(s: Sheet): void {
  s.clear(0);
  s.rect(0, 0, S, S, '#54606a');
  const bar = (x: number, y: number, w: number, h: number): void => s.rect(x, y, w, h, '#6e7b86', 255);
  bar(0, 6, S, 26);
  bar(0, S - 30, S, 20);
  bar(0, S * 0.3, S, 12);
  for (let i = 0; i < 16; i++) bar(i * 32 + 10, 0, 11, S);
}

function railWood(s: Sheet): void {
  s.clear(255);
  s.rect(0, 0, S, S, '#8a5a32');
  for (let i = 0; i < 8; i++) {
    const x = i * 64;
    s.rect(x, 0, 14, S, '#6b4322');
    // Openings between carved boards.
    s.mark(x + 24, 96, 9, 300, 0);
    s.mark(x + 45, 96, 9, 300, 0);
    s.mark(x + 28, 196, 22, 60, 0);
    s.rect(x + 18, 420, 42, 40, '#a8743f');
  }
  s.rect(0, 0, S, 44, '#a8743f');
  s.rect(0, 40, S, 7, '#4d2f17');
  s.rect(0, S - 34, S, 34, '#a8743f');
  s.grit(2400, 0.14);
}

/** Firewood and brush stacked around the edge of a roof in Spiti. */
function brush(s: Sheet): void {
  s.clear(0);
  s.rect(0, 0, S, S, '#4d3826');
  for (let i = 0; i < 900; i++) {
    const [x, y, l, w] = [random() * S, 90 + random() * (S - 90), between(24, 90), between(4, 9)];
    const v = between(46, 118);
    s.c.strokeStyle = `rgb(${v} ${v * 0.74} ${v * 0.5})`;
    s.m.strokeStyle = '#fff';
    const a = between(-0.45, 0.45) + (random() < 0.18 ? Math.PI / 2 : 0);
    for (const c of [s.c, s.m]) {
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  }
  s.mark(0, 190, S, S - 190, 255);
}

function roof(s: Sheet): void {
  concrete(s);
  s.blots(26, 30, 130, (a) => `rgb(60 50 40 / ${a})`, 0.3);
  s.blots(8, 20, 60, (a) => `rgb(190 180 160 / ${a})`, 0.4);
}

/** Bands of paint that warn of the drop beside a hill road. The light ones take a colour. */
function bands(s: Sheet): void {
  s.clear(WALL);
  s.rect(0, 0, S, S, '#efece4');
  // Six bands to a repeat, three of them black.
  for (let i = 0; i < 3; i++) s.rect(((i * 2) * S) / 6, 0, S / 6, S, '#26241f', FITTING);
  s.blots(40, 14, 70, (a) => `rgb(122 108 88 / ${a})`, 0.4);
  // Paint has come off where the edges were knocked.
  for (let i = 0; i < 90; i++) {
    const [x, y, w, h] = [random() * S, random() < 0.6 ? random() * 60 : random() * S, between(4, 26), between(3, 16)];
    s.rect(x, y, w, h, 'rgb(132 122 106 / 0.85)', FITTING);
  }
  s.streaks(0, S, 0, 26, 420, 0.3);
  s.grit(3600, 0.14);
}

/** Rough stones set in mortar, as in the walls that hold up hill roads. */
function rubble(s: Sheet): void {
  s.clear(FITTING);
  s.rect(0, 0, S, S, '#8d857a');
  const rows = 10;
  for (let r = 0; r < rows; r++) {
    let x = -between(0, 60);
    while (x < S) {
      const [w, h] = [between(40, 92), S / rows];
      const v = Math.round(between(104, 166));
      s.c.fillStyle = `rgb(${v} ${Math.round(v * between(0.92, 0.98))} ${Math.round(v * between(0.8, 0.9))})`;
      const [y, j] = [r * h, () => between(2, 9)];
      s.c.beginPath();
      s.c.moveTo(x + j(), y + j());
      s.c.lineTo(x + w * 0.5, y + j() * 0.6);
      s.c.lineTo(x + w - j(), y + j());
      s.c.lineTo(x + w - j() * 0.5, y + h - j());
      s.c.lineTo(x + w * 0.45, y + h - j() * 0.5);
      s.c.lineTo(x + j(), y + h - j());
      s.c.fill();
      x += w;
    }
  }
  s.blots(26, 20, 70, (a) => `rgb(74 82 44 / ${a})`, 0.34);
  s.grit(5200, 0.16);
}

const FONT = '"Kohinoor Devanagari", "Nirmala UI", "Noto Sans Devanagari", "Mangal", sans-serif';
/** Sign boards: what they say in Hindi and English, and their colours. The names are made up. */
export const BOARDS = [
  ['किराना स्टोर', 'GENERAL STORE', '#b3241c', '#fff3c4', '#ffd23c'], ['चाय • समोसा', 'TEA & SNACKS', '#1d6b3a', '#ffffff', '#ffe14a'],
  ['दवाई की दुकान', 'MEDICAL STORE', '#ffffff', '#1a7f3c', '#c3271d'], ['शुद्ध शाकाहारी', 'PURE VEG FOOD', '#f0a51c', '#7d1410', '#ffffff'],
  ['मोबाइल रिपेयर', 'MOBILE REPAIR', '#153f8f', '#ffffff', '#ffd23c'], ['फल एवं सब्ज़ी', 'FRUIT & VEG', '#e8e2cf', '#1d6b3a', '#b3241c'],
  ['टायर पंचर', 'TYRE PUNCTURE', '#17181a', '#ffd23c', '#ffffff'], ['कपड़े वाला', 'CLOTH HOUSE', '#7b1f55', '#ffe9b0', '#ffffff'],
  ['होटल देवदार', 'HOTEL DEODAR', '#0f4f5c', '#ffffff', '#ffd58a'], ['ऊनी शॉल', 'WOOLLEN SHAWLS', '#8c2130', '#ffe9b0', '#ffffff'],
  ['सेब मंडी', 'APPLE TRADERS', '#c3271d', '#ffffff', '#d8f0a0'], ['गेस्ट हाउस', 'GUEST HOUSE', '#24477f', '#ffffff', '#ffd23c'],
  ['हार्डवेयर', 'HARDWARE & PAINT', '#d9d2c2', '#17346b', '#c3271d'], ['मिठाई भंडार', 'SWEET HOUSE', '#e25a86', '#ffffff', '#fff1a0'],
  ['ऑटो पार्ट्स', 'AUTO SPARES', '#274a2f', '#ffe14a', '#ffffff'], ['पुस्तक भंडार', 'BOOK DEPOT', '#f3e9c8', '#7d1410', '#153f8f'],
] as const;

/** Eight boards to a picture, two across and four down. */
function signs(s: Sheet, from: number): void {
  s.clear(FITTING);
  const { c } = s;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (let k = 0; k < 8; k++) {
    const [hindi, english, back, front, accent] = BOARDS[(from + k) % BOARDS.length]!;
    const [x, y, w, h] = [(k % 2) * 256, Math.floor(k / 2) * 128, 256, 128];
    s.rect(x, y, w, h, back);
    s.rect(x + 4, y + 4, w - 8, 5, accent);
    s.rect(x + 4, y + h - 9, w - 8, 5, accent);
    c.fillStyle = front;
    c.font = `700 46px ${FONT}`;
    c.fillText(hindi, x + w / 2, y + 48, w - 24);
    c.fillStyle = accent;
    c.font = `700 25px ${FONT}`;
    c.fillText(english, x + w / 2, y + 95, w - 26);
  }
  s.grit(1500, 0.12);
}

/** Every skin, one after another: red, green, blue in sRGB and what the place is made of. */
export function paintSkins(): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(SKINS * S * S * 4);
  const s = new Sheet();
  const painters: Record<number, () => void> = {
    [Skin.Plaster]: () => plaster(s), [Skin.Brick]: () => brick(s), [Skin.Stone]: () => stone(s), [Skin.Concrete]: () => concrete(s), [Skin.Tin]: () => tin(s), [Skin.Slate]: () => slate(s),
    [Skin.Planks]: () => planks(s), [Skin.Mud]: () => mud(s), [Skin.WindowModern]: () => windowModern(s), [Skin.WindowWood]: () => windowWood(s), [Skin.WindowSpiti]: () => windowSpiti(s),
    [Skin.WindowKullu]: () => windowKullu(s), [Skin.Door]: () => door(s, false), [Skin.DoorMetal]: () => door(s, true), [Skin.Shutter]: () => shutter(s), [Skin.Shop]: () => shop(s), [Skin.Flat]: () => flat(s),
    [Skin.WindowBrick]: () => windowBrick(s), [Skin.RailIron]: () => railIron(s), [Skin.RailWood]: () => railWood(s), [Skin.Brush]: () => brush(s), [Skin.Signs]: () => signs(s, 0), [Skin.SignsTwo]: () => signs(s, 8), [Skin.Roof]: () => roof(s), [Skin.Bands]: () => bands(s), [Skin.Rubble]: () => rubble(s),
  };
  for (let k = 0; k < SKINS; k++) {
    seed = 101 + k * 977;
    painters[k]!();
    const [colour, mask] = [s.c.getImageData(0, 0, S, S).data, s.m.getImageData(0, 0, S, S).data];
    const first = k * S * S * 4;
    for (let i = 0; i < S * S * 4; i += 4) {
      out[first + i] = colour[i]!;
      out[first + i + 1] = colour[i + 1]!;
      out[first + i + 2] = colour[i + 2]!;
      out[first + i + 3] = mask[i]!;
    }
  }
  return out;
}
