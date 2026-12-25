import { COARSE, REAL_HEIGHT, ROAD_STEP, RIVER_STEP, RoadKind, type Land, type PlaceData } from '@switchback/world';
import { placeNames, type Box } from './names.ts';
import type { Way } from './way.ts';

/** The middle of the picture in world coordinates, and the metres that one pixel stands for. */
export interface View { x: number; z: number; scale: number }

export interface Traveller { readonly x: number; readonly z: number; readonly yaw: number }

/** Part of a road or river that is drawn as one line, with the rectangle around it. */
interface Piece {
  readonly line: { readonly x: Float64Array; readonly z: Float64Array };
  readonly from: number;
  readonly to: number;
  readonly kind: number;
  readonly step: number;
  readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number;
}

interface Written { readonly place: PlaceData; readonly box: Box | null; readonly note: string }

/** Samples of road in a piece. */
const PIECE = 72;
const INK = '#2b2a26';
const PAPER = '#f4e9d4';
const RUST = '#c8452c';
const RIVER = '#5f97ab';
const FACE = '"DIN Alternate", Bahnschrift, "Roboto Condensed", "Arial Narrow", sans-serif';

/** Width in pixels at a middling scale, and colour, of each kind of road. */
const ROADS: readonly { readonly wide: number; readonly fill: string; readonly edge: string; readonly dash?: readonly number[] }[] = [
  { wide: 5, fill: '#e2873a', edge: '#6b3a1c' },
  { wide: 4.2, fill: '#eca746', edge: '#6b4420' },
  { wide: 3.2, fill: '#f3c667', edge: '#6e5128' },
  { wide: 2.5, fill: '#fbeab4', edge: '#6e5a34' },
  { wide: 2.2, fill: '#fdf8ea', edge: '#7c6344' },
  { wide: 1.3, fill: '#7a4f2c', edge: '#7a4f2c', dash: [4, 3] },
];
/** How the names of each kind of place are written, and the scale at which they first appear. */
const STYLES: Readonly<Record<PlaceData['kind'], { readonly font: string; readonly size: number; readonly dot: number; readonly from: number; readonly rank: number; readonly ink: string }>> = {
  city: { font: `700 17px ${FACE}`, size: 17, dot: 5, from: 999, rank: 0, ink: INK },
  pass: { font: `600 13px ${FACE}`, size: 13, dot: 5, from: 70, rank: 1, ink: '#7a2f1c' },
  town: { font: `600 14px ${FACE}`, size: 14, dot: 4, from: 70, rank: 2, ink: INK },
  sight: { font: `italic 500 13px ${FACE}`, size: 13, dot: 3.5, from: 30, rank: 3, ink: '#3f5034' },
  village: { font: `500 13px ${FACE}`, size: 13, dot: 3, from: 24, rank: 4, ink: '#45423a' },
};
/** The ends and corners of the journey, which come before all others. */
const FIRST = new Set(['Delhi', 'Chandigarh', 'Shimla', 'Manali']);
/** Towns that everyone looks for, which keep their names at any scale. */
const KNOWN = new Set(['Manali', 'Kaza', 'Kullu', 'Mandi', 'Dharamshala', 'Keylong', 'Rohtang La', 'Kunzum La', 'Baralacha La', 'Jalori Pass', 'Rampur', 'Kasol']);

function cut(line: Piece['line'], from: number, to: number, kind: number, step: number): Piece {
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = from; i <= to; i++) {
    x0 = Math.min(x0, line.x[i]!);
    x1 = Math.max(x1, line.x[i]!);
    z0 = Math.min(z0, line.z[i]!);
    z1 = Math.max(z1, line.z[i]!);
  }
  return { line, from, to, kind, step, x0, z0, x1, z1 };
}

/** Real altitude of a place, as a map would give it. */
export const altitudeOf = (land: Land, p: PlaceData): number => Math.round((land.roads[p.road]!.y[p.sample]! * REAL_HEIGHT) / 10) * 10;

/** Draws the land, its roads and its names on a canvas. */
export class Chart {
  relief: ImageBitmap | null = null;
  private readonly land: Land;
  private readonly roads: Piece[][] = ROADS.map(() => []);
  private readonly rivers: { piece: Piece; half: number }[] = [];
  /** Names as they fit at one scale, in pixels from the corner of the world. */
  private written: { scale: number; key: string; names: Written[] } = { scale: 0, key: '', names: [] };
  /** Pixels that each name needs. */
  private readonly widths = new Map<string, number>();

  constructor(land: Land) {
    this.land = land;
    for (const road of land.roads) {
      for (let i = 0; i < road.count - 1;) {
        const kind = road.kind[i]!;
        let j = i + 1;
        while (j < road.count - 1 && j - i < PIECE && road.kind[j] === kind) j++;
        this.roads[kind]!.push(cut(road, i, j, kind, ROAD_STEP));
        i = j;
      }
    }
    for (const river of land.rivers) {
      for (let i = 0; i < river.x.length - 1; i += 40) {
        const to = Math.min(river.x.length - 1, i + 40);
        this.rivers.push({ piece: cut(river, i, to, 0, RIVER_STEP), half: river.half[Math.floor((i + to) / 2)]! });
      }
    }
  }

  /** The scale at which the whole land fits a canvas. */
  whole(w: number, h: number): View {
    const { x0, z0, x1, z1 } = this.land.bounds;
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, scale: Math.max((x1 - x0) / w, (z1 - z0) / h) };
  }

  /** Draws the part of the land around a view. `w` and `h` are in CSS pixels, and `at` is how much of the way has been driven. */
  draw(g: CanvasRenderingContext2D, view: View, w: number, h: number, way: Way | null, at: number, chosen: PlaceData | null, names = true): void {
    const { scale } = view;
    const X = (x: number): number => (x - view.x) / scale + w / 2;
    const Y = (z: number): number => (z - view.z) / scale + h / 2;
    g.fillStyle = '#e8dcc0';
    g.fillRect(0, 0, w, h);
    const { data } = this.land;
    if (this.relief) {
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'medium';
      const pixel = (COARSE * data.width) / this.relief.width / scale;
      // Only the part in view is handed over, because very large pictures are cut off by some browsers.
      const [sx, sy] = [Math.max(0, Math.floor(-X(data.x0) / pixel) - 1), Math.max(0, Math.floor(-Y(data.z0) / pixel) - 1)];
      const [sw, sh] = [Math.min(this.relief.width - sx, Math.ceil(w / pixel) + 3), Math.min(this.relief.height - sy, Math.ceil(h / pixel) + 3)];
      // Close up its pixels are large, so the paper shows through.
      g.globalAlpha = 0.35 + 0.65 * Math.min(1, scale / 9);
      if (sw > 0 && sh > 0) g.drawImage(this.relief, sx, sy, sw, sh, X(data.x0) + (sx - 0.5) * pixel, Y(data.z0) + (sy - 0.5) * pixel, sw * pixel, sh * pixel);
      g.globalAlpha = 1;
    }
    const seen = { x0: view.x - (w / 2) * scale, x1: view.x + (w / 2) * scale, z0: view.z - (h / 2) * scale, z1: view.z + (h / 2) * scale };
    const inside = (p: Piece): boolean => p.x1 > seen.x0 && p.x0 < seen.x1 && p.z1 > seen.z0 && p.z0 < seen.z1;
    const trace = ({ line, from, to, step }: Piece): void => {
      const skip = Math.max(1, Math.floor((scale * 1.6) / step));
      g.moveTo(X(line.x[from]!), Y(line.z[from]!));
      for (let i = from + skip; i < to; i += skip) g.lineTo(X(line.x[i]!), Y(line.z[i]!));
      g.lineTo(X(line.x[to]!), Y(line.z[to]!));
    };
    g.lineCap = g.lineJoin = 'round';
    const roads = this.roads.map((list) => list.filter(inside));
    const rivers = this.rivers.filter(({ piece }) => inside(piece));
    // Rivers in a few widths, and streams only from close by.
    g.strokeStyle = RIVER;
    for (const [least, most] of [[0, 4.5], [4.5, 8], [8, 14], [14, 999]] as const) {
      if (least === 0 && scale > 26) continue;
      g.beginPath();
      let sum = 0;
      let n = 0;
      for (const { piece, half } of rivers) {
        if (half < least || half >= most) continue;
        trace(piece);
        sum += half;
        n++;
      }
      if (n === 0) continue;
      g.lineWidth = Math.max(least === 0 ? 0.8 : least < 8 ? 1.1 : least < 14 ? 1.7 : 2.4, ((sum / n) * 2) / scale);
      g.stroke();
    }
    // Close up, roads are as wide as they are. From afar they are as wide as they matter.
    const zoom = Math.min(1.7, Math.max(0.5, 1.45 - Math.log2(scale / 6) * 0.24));
    const wide = (k: number): number => ROADS[k]!.wide * zoom;
    for (const edge of [true, false]) {
      for (let k = ROADS.length - 1; k >= 0; k--) {
        const { fill, edge: dark, dash } = ROADS[k]!;
        if (edge && dash) continue;
        if (roads[k]!.length === 0 || (k === RoadKind.Track && scale > 45)) continue;
        g.beginPath();
        for (const piece of roads[k]!) trace(piece);
        g.strokeStyle = edge ? dark : fill;
        g.lineWidth = wide(k) + (edge ? 1.7 : 0);
        g.setLineDash(dash ? [dash[0]! * zoom, dash[1]! * zoom + 1] : []);
        g.stroke();
      }
    }
    g.setLineDash([]);
    if (way) this.trail(g, way, at, view, w, h, zoom);
    if (names) this.names(g, view, w, h, chosen);
    if (chosen) {
      const [px, py] = [X(chosen.x), Y(chosen.z)];
      g.beginPath();
      g.moveTo(px, py);
      g.bezierCurveTo(px - 4, py - 9, px - 10, py - 12, px - 10, py - 20);
      g.arc(px, py - 20, 10, Math.PI, 0);
      g.bezierCurveTo(px + 10, py - 12, px + 4, py - 9, px, py);
      g.fillStyle = RUST;
      g.strokeStyle = PAPER;
      g.lineWidth = 2;
      g.fill();
      g.stroke();
      g.beginPath();
      g.arc(px, py - 20, 3.6, 0, 7);
      g.fillStyle = PAPER;
      g.fill();
    }
  }

  /** The way ahead in rust, and what has been driven of it in grey. */
  private trail(g: CanvasRenderingContext2D, way: Way, at: number, view: View, w: number, h: number, zoom: number): void {
    const { scale } = view;
    const skip = Math.max(1, Math.floor((scale * 1.4) / ROAD_STEP));
    // Stretches that are nowhere near the picture are passed over.
    const stretch = Math.max(PIECE, skip);
    const reach = (Math.hypot(w, h) / 2) * scale + stretch * ROAD_STEP;
    const here = way.legAt(at);
    for (const ahead of [false, true]) {
      g.beginPath();
      let metres = 0;
      let begun = false;
      way.legs.forEach((leg, k) => {
        const line = this.land.roads[leg.road]!;
        const to = Math.sign(leg.to - leg.from);
        const n = Math.abs(leg.to - leg.from);
        const mark = k < here ? n : k > here ? 0 : Math.min(n, Math.max(0, Math.round((at - metres) / ROAD_STEP)));
        const [a, b] = ahead ? [mark, n] : [0, mark];
        metres += n * ROAD_STEP;
        // Side roads begin at the edge of a wide road, so the line is drawn on from its middle.
        const point = (i: number): void => {
          const [x, y] = [(line.x[leg.from + to * i]! - view.x) / scale + w / 2, (line.z[leg.from + to * i]! - view.z) / scale + h / 2];
          if (begun) g.lineTo(x, y);
          else g.moveTo(x, y);
          begun = true;
        };
        for (let i = a; i < b; i += stretch) {
          const j = leg.from + to * i;
          if (Math.hypot(line.x[j]! - view.x, line.z[j]! - view.z) > reach) {
            begun = false;
            continue;
          }
          const last = Math.min(b, i + stretch);
          for (let q = i; q < last; q += skip) point(q);
          point(last);
        }
      });
      // No wider than this, or the arms of a hairpin would run into one another.
      const wide = Math.min(5.4, 4 * zoom + 1);
      g.strokeStyle = PAPER;
      g.lineWidth = wide + 2.6;
      if (ahead) g.stroke();
      g.strokeStyle = ahead ? RUST : 'rgb(43 42 38 / .4)';
      g.lineWidth = wide;
      g.stroke();
    }
  }

  /** Every place whose dot or name is at a point of the canvas, nearest first. */
  placeAt(view: View, w: number, h: number, px: number, py: number): PlaceData | null {
    const X = (x: number): number => (x - view.x) / view.scale + w / 2;
    const Y = (z: number): number => (z - view.z) / view.scale + h / 2;
    const [ox, oy] = [X(0), Y(0)];
    let best: PlaceData | null = null;
    let least = 14;
    for (const { place, box } of this.written.names) {
      if (!box) continue;
      const d = Math.hypot(X(place.x) - px, Y(place.z) - py);
      if (d < least) [least, best] = [d, place];
    }
    if (best) return best;
    return this.written.names.find(({ box }) => box && px > box.x0 + ox - 3 && px < box.x1 + ox + 3 && py > box.y0 + oy - 2 && py < box.y1 + oy + 2)?.place ?? null;
  }

  /** Writes the names that fit. They are placed for the whole land at once, so that none jumps while the map is dragged. */
  private names(g: CanvasRenderingContext2D, view: View, w: number, h: number, chosen: PlaceData | null): void {
    const { scale } = view;
    const key = chosen?.name ?? '';
    if (this.written.scale !== scale || this.written.key !== key) {
      const wanted = this.land.data.places
        .filter((p) => p === chosen || KNOWN.has(p.name) || scale <= STYLES[p.kind].from)
        .map((place) => ({ place, rank: place === chosen ? -2 : FIRST.has(place.name) ? -1 : KNOWN.has(place.name) ? 0.5 : STYLES[place.kind].rank }))
        .sort((a, b) => a.rank - b.rank);
      const sized = wanted.map(({ place }) => {
        const { font, size, dot } = STYLES[place.kind];
        const note = place.kind === 'pass' ? `${altitudeOf(this.land, place).toLocaleString('en')} m` : '';
        let width = this.widths.get(place.name);
        if (width === undefined) {
          g.font = font;
          this.widths.set(place.name, width = g.measureText(place.name).width);
        }
        return { place, note, name: { x: place.x / scale, y: place.z / scale, width: width + 4, height: size + 3 + (note ? 13 : 0), dot } };
      });
      const boxes = placeNames(sized.map((s) => s.name));
      this.written = { scale, key, names: sized.map(({ place, note }, i) => ({ place, note, box: boxes[i]! })) };
    }
    const [ox, oy] = [w / 2 - view.x / scale, h / 2 - view.z / scale];
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    for (const { place, box, note } of this.written.names) {
      const [x, y] = [place.x / scale + ox, place.z / scale + oy];
      if (x < -160 || y < -40 || x > w + 160 || y > h + 40) continue;
      const style = STYLES[place.kind];
      // Places without room for a name keep a small dot.
      const r = box ? style.dot : 2;
      g.fillStyle = place.kind === 'pass' ? '#7a2f1c' : PAPER;
      g.strokeStyle = INK;
      g.lineWidth = 1.6;
      g.beginPath();
      if (place.kind === 'pass') {
        g.moveTo(x, y - r * 1.1);
        g.lineTo(x + r * 1.15, y + r * 0.85);
        g.lineTo(x - r * 1.15, y + r * 0.85);
        g.closePath();
        g.strokeStyle = PAPER;
      } else if (place.kind === 'city') g.rect(x - r + 0.5, y - r + 0.5, r * 2 - 1, r * 2 - 1);
      else g.arc(x, y, r, 0, 7);
      g.stroke();
      g.fill();
      if (!box) continue;
      const [tx, ty] = [box.x0 + ox + 2, box.y0 + oy + style.size - 1];
      // Names on the left of their dot end beside it.
      const right = box.x1 <= place.x / scale;
      g.textAlign = right ? 'right' : 'left';
      const edge = right ? box.x1 + ox - 2 : tx;
      for (const [text, font, dy] of [[place.name, style.font, 0], [note, `500 12px ${FACE}`, 13]] as const) {
        if (!text) continue;
        g.font = font;
        g.strokeStyle = 'rgb(250 243 226 / .86)';
        g.lineWidth = 3.6;
        g.strokeText(text, edge, ty + dy);
        g.fillStyle = style.ink;
        g.fillText(text, edge, ty + dy);
      }
    }
    g.textAlign = 'left';
  }
}

/** The truck on a map, pointing where it is heading. */
export function drawTraveller(g: CanvasRenderingContext2D, x: number, y: number, yaw: number, size: number): void {
  g.save();
  g.translate(x, y);
  // Yaw 0 looks south, which is down.
  g.rotate(Math.PI - yaw);
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.72, size * 0.8);
  g.lineTo(0, size * 0.42);
  g.lineTo(-size * 0.72, size * 0.8);
  g.closePath();
  g.fillStyle = RUST;
  g.strokeStyle = '#fffaf0';
  g.lineWidth = size * 0.28;
  g.lineJoin = 'round';
  g.stroke();
  g.fill();
  g.restore();
}
