import type { Sign, SignMark, SignTone } from '@switchback/world';
import { hindi } from './hindi.ts';

/** Pixels of one picture. */
export const PICTURE = { wide: 512, tall: 256 } as const;

/** Colours of the boards, as they are painted. */
export const TONES: Readonly<Record<SignTone, string>> = { green: '#0b6b3c', blue: '#12499a', white: '#eceae2', yellow: '#f4bd16', orange: '#e8741c' };
const FONT = '"Helvetica Neue", Arial, "Kohinoor Devanagari", "Noto Sans Devanagari", sans-serif';
const INK = '#15161a';
const RED = '#c4161c';

/** Whether a sign is cut to a shape, so that nothing but its picture tells where it ends. */
export const isCut = ({ look }: Sign): boolean => look === 'warning' || look === 'limit';

/** Paints what a sign shows. Pictures are stretched over the board, so everything is measured in hundredths of its height. */
export class Painter {
  private readonly ctx: CanvasRenderingContext2D;
  private wide = 200;

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = PICTURE.wide;
    canvas.height = PICTURE.tall;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  }

  paint(sign: Sign): Uint8ClampedArray {
    const { ctx } = this;
    this.wide = (100 * sign.wide) / sign.tall;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, PICTURE.wide, PICTURE.tall);
    ctx.setTransform(PICTURE.wide / this.wide, 0, 0, PICTURE.tall / 100, 0, 0);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.textBaseline = 'alphabetic';
    switch (sign.look) {
      case 'route': this.route(sign); break;
      case 'place': this.place(sign); break;
      case 'summit': this.summit(sign); break;
      case 'stone': this.stone(sign); break;
      case 'tunnel': this.tunnel(sign); break;
      case 'notice': this.notice(sign); break;
      case 'hairpin': this.hairpin(sign); break;
      case 'warning': this.warning(sign); break;
      case 'limit': this.limit(sign); break;
    }
    const { data } = ctx.getImageData(0, 0, PICTURE.wide, PICTURE.tall);
    // Smaller copies of the picture mix in what lies beyond its edge.
    if (isCut(sign)) for (let k = 0; k < data.length; k += 4) if (data[k + 3] === 0) [data[k], data[k + 1], data[k + 2]] = [196, 22, 28];
    return data;
  }

  /** Words of a given height that never grow wider than `most`. */
  private text(words: string, x: number, y: number, size: number, most: number, colour: string, align: CanvasTextAlign = 'left', weight = 700): number {
    const { ctx } = this;
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.font = `${weight} ${size}px ${FONT}`;
    const width = ctx.measureText(words).width;
    if (width > most) ctx.font = `${weight} ${(size * most) / width}px ${FONT}`;
    ctx.fillText(words, x, y);
    return Math.min(width, most);
  }

  private board(tone: SignTone, line: string, thick = 1.7): void {
    const { ctx, wide } = this;
    ctx.fillStyle = TONES[tone];
    ctx.fillRect(0, 0, wide, 100);
    ctx.strokeStyle = line;
    ctx.lineWidth = thick;
    ctx.beginPath();
    ctx.roundRect(2.6, 2.6, wide - 5.2, 94.8, 5);
    ctx.stroke();
  }

  /** An arrow around (x, y), turned by eighths to the left. Turns keep a stem that comes from below. */
  private arrow(x: number, y: number, size: number, eighths: number, colour: string): void {
    const { ctx } = this;
    const angle = (eighths * Math.PI) / 4;
    const [sn, cs] = [Math.sin(angle), Math.cos(angle)];
    const reach = size * 0.48;
    const [cx, cy] = eighths === 0 ? [x, y] : [x + sn * reach * 0.32, y + reach * 0.12];
    // Left of the reader is a smaller x.
    const [tx, ty] = [cx - sn * reach, cy - cs * reach];
    ctx.strokeStyle = ctx.fillStyle = colour;
    ctx.lineWidth = size * 0.17;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(cx, y + reach);
    ctx.lineTo(cx, cy);
    ctx.lineTo(tx + sn * size * 0.12, ty + cs * size * 0.12);
    ctx.stroke();
    ctx.lineCap = 'round';
    const [px, py] = [cs * size * 0.27, -sn * size * 0.27];
    ctx.beginPath();
    ctx.moveTo(tx - sn * size * 0.13, ty - cs * size * 0.13);
    ctx.lineTo(tx + sn * size * 0.26 + px, ty + cs * size * 0.26 + py);
    ctx.lineTo(tx + sn * size * 0.26 - px, ty + cs * size * 0.26 - py);
    ctx.closePath();
    ctx.fill();
  }

  private route({ tone, rows }: Sign): void {
    const ink = tone === 'white' ? INK : '#ffffff';
    this.board(tone, ink);
    const { wide } = this;
    const high = Math.min(40, 88 / rows.length);
    const top = (100 - high * rows.length) / 2;
    const size = high * 0.68;
    rows.forEach(({ text, km, arrow }, n) => {
      const y = top + high * (n + 0.5);
      const right = arrow !== undefined && arrow < 0;
      let [from, to] = [8, wide - 8];
      if (arrow !== undefined) {
        const room = Math.min(size * 1.05, 26);
        this.arrow(right ? to - room / 2 : from + room / 2, y, room, arrow, ink);
        if (right) to -= room + 5;
        else from += room + 5;
      }
      if (km !== undefined) to -= this.text(String(km), to, y + size * 0.36, size, wide * 0.3, ink, 'right') + 6;
      const other = rows.length < 3 ? hindi(text) : '';
      this.text(text, from, y + size * (other ? 0.18 : 0.36), other ? size * 0.86 : size, to - from, ink);
      if (other) this.text(other, from, y + size * 0.62, size * 0.42, to - from, ink, 'left', 500);
      if (n > 0 && rows[n - 1]!.arrow !== arrow) {
        this.ctx.fillStyle = ink;
        this.ctx.fillRect(6, top + high * n - 0.5, wide - 12, 0.9);
      }
    });
  }

  private place({ tone, rows, number }: Sign): void {
    const ink = tone === 'white' ? INK : '#ffffff';
    this.board(tone, ink);
    const { wide } = this;
    const name = rows[0]!.text;
    const other = hindi(name);
    if (other) this.text(other, wide / 2, 37, 31, wide - 18, ink, 'center', 600);
    this.text(name, wide / 2, other ? 70 : 56, other ? 33 : 42, wide - 18, ink, 'center');
    this.text(`ऊँचाई  ${metres(number)} m`, wide / 2, 90, 14, wide - 18, ink, 'center', 600);
  }

  private summit({ tone, rows, number }: Sign): void {
    this.board(tone, INK, 2.4);
    const { wide } = this;
    const name = rows[0]!.text;
    this.text(name, wide / 2, 35, 29, wide - 16, INK, 'center', 800);
    this.text(hindi(name), wide / 2, 60, 21, wide - 16, INK, 'center', 600);
    this.text(`${metres(number)} m  ·  ${metres(Math.round(number * 3.28084))} ft`, wide / 2, 87, 20, wide - 16, INK, 'center');
  }

  private stone({ tone, rows, number }: Sign): void {
    const { ctx, wide } = this;
    ctx.fillStyle = '#efede4';
    ctx.fillRect(0, 0, wide, 100);
    ctx.fillStyle = TONES[tone];
    ctx.fillRect(0, 0, wide, 38);
    const ink = tone === 'green' ? '#ffffff' : INK;
    this.text(String(number), wide / 2, 31, 21, wide - 20, ink, 'center');
    const { text, km } = rows[0]!;
    this.text(hindi(text) || text, wide / 2, 54, 13, wide - 8, INK, 'center', 600);
    this.text(text, wide / 2, 67, 12.5, wide - 8, INK, 'center');
    this.text(String(km), wide / 2, 94, 28, wide - 10, INK, 'center', 800);
  }

  private tunnel({ tone, rows }: Sign): void {
    this.board(tone, '#ffffff');
    const { ctx, wide } = this;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(9, 22, 50, 56, 5);
    ctx.fill();
    ctx.fillStyle = TONES[tone];
    ctx.beginPath();
    ctx.arc(34, 50, 17, Math.PI, 0);
    ctx.lineTo(51, 72);
    ctx.lineTo(17, 72);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(33, 50);
    ctx.lineTo(35, 50);
    ctx.lineTo(39, 72);
    ctx.lineTo(29, 72);
    ctx.fill();
    const { text, km } = rows[0]!;
    this.text(text, 67, 38, 23, wide - 75, '#ffffff');
    this.text(`Length ${km! < 1 ? `${Math.round(km! * 1000)} m` : `${km} km`}`, 67, 62, 18, wide - 75, '#ffffff', 'left', 600);
    this.text('बत्ती जलाएँ · Lamps on', 67, 83, 13.5, wide - 75, '#ffffff', 'left', 500);
  }

  private notice({ tone, rows, mark }: Sign): void {
    this.board(tone, INK, 2.4);
    const { wide } = this;
    const other = hindi(rows[0]!.text);
    if (mark === 'horn') {
      this.text(other, wide / 2, 45, 34, wide - 16, INK, 'center', 700);
      this.text(rows[0]!.text, wide / 2, 82, 30, wide - 16, INK, 'center', 800);
      return;
    }
    if (other) {
      this.text(other, wide / 2, 33, 21, wide - 16, INK, 'center', 600);
      this.text(rows[0]!.text, wide / 2, 62, 27, wide - 16, INK, 'center', 800);
      this.text(rows[1]?.text ?? '', wide / 2, 86, 17, wide - 16, INK, 'center', 600);
      return;
    }
    rows.forEach(({ text }, n) => this.text(text, wide / 2, 43 + n * 35, 25, wide - 18, INK, 'center', 800));
  }

  private hairpin({ tone, rows, mark }: Sign): void {
    this.board(tone, INK, 3);
    const { ctx, wide } = this;
    const numbered = rows.length > 0;
    const [middle, size] = [wide / 2, numbered ? 0.62 : 0.86];
    const way = mark === 'left' ? 1 : -1;
    const at = (x: number, y: number): [number, number] => [middle + x * way * size, (numbered ? 6 : 8) + y * size];
    ctx.strokeStyle = ctx.fillStyle = INK;
    ctx.lineWidth = 12 * size;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(...at(20, 90));
    ctx.lineTo(...at(20, 36));
    ctx.bezierCurveTo(...at(20, 0), ...at(-20, 0), ...at(-20, 36));
    ctx.lineTo(...at(-20, 56));
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(...at(-20, 84));
    ctx.lineTo(...at(-37, 54));
    ctx.lineTo(...at(-3, 54));
    ctx.fill();
    if (numbered) this.text(rows[0]!.text, middle, 91, 26, wide - 12, INK, 'center', 800);
  }

  private warning({ mark, number }: Sign): void {
    const { ctx, wide } = this;
    const [x, top, low] = [wide / 2, 5, 94];
    const edge = (inset: number): void => {
      ctx.beginPath();
      ctx.moveTo(x, top + inset * 2);
      ctx.lineTo(wide - 4 - inset * 1.72, low - inset);
      ctx.lineTo(4 + inset * 1.72, low - inset);
      ctx.closePath();
    };
    edge(4);
    ctx.fillStyle = ctx.strokeStyle = RED;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.fill();
    edge(10.5);
    ctx.fillStyle = '#f6f4ec';
    ctx.fill();
    ctx.fillStyle = ctx.strokeStyle = INK;
    this.symbol(mark, x, number);
  }

  /** Pictures in the middle of a triangle, whose floor is at 80 and whose tip is above (x, 28). */
  private symbol(mark: SignMark, x: number, number: number): void {
    const { ctx } = this;
    const path = (points: readonly (readonly [number, number])[], fill: boolean): void => {
      ctx.beginPath();
      points.forEach(([px, py], n) => (n ? ctx.lineTo(x + px, py) : ctx.moveTo(x + px, py)));
      if (fill) ctx.fill();
      else ctx.stroke();
    };
    switch (mark) {
      case 'left':
      case 'right': {
        const s = mark === 'left' ? 1 : -1;
        ctx.lineWidth = 6.5;
        ctx.lineCap = 'butt';
        path([[8 * s, 79], [8 * s, 60], [-3 * s, 51]], false);
        path([[-14 * s, 42], [2 * s, 43.5], [-8 * s, 57]], true);
        break;
      }
      case 'steepUp':
      case 'steepDown': {
        const s = mark === 'steepUp' ? 1 : -1;
        path([[-24 * s, 79], [24 * s, 79], [24 * s, 60]], true);
        this.text(`${number}%`, x, 60, 15, 30, INK, 'center', 800);
        break;
      }
      case 'rocks':
        path([[-24, 79], [-24, 58], [-15, 56], [-11, 66], [-4, 69], [2, 79]], true);
        for (const [px, py, r] of [[2, 50, 4], [9, 62, 5], [16, 74, 4.4], [-5, 57, 2.8]] as const) {
          ctx.beginPath();
          ctx.arc(x + px, py, r, 0, 7);
          ctx.fill();
        }
        break;
      case 'bridge':
        ctx.lineWidth = 4.5;
        for (const s of [1, -1]) path([[14 * s, 80], [6 * s, 71], [6 * s, 56], [12 * s, 48]], false);
        break;
      case 'school':
        for (const [px, k] of [[-8, 1], [9, 0.86]] as const) {
          ctx.beginPath();
          ctx.arc(x + px, 80 - 31 * k, 4.4 * k, 0, 7);
          ctx.fill();
          path([[px - 5 * k, 80 - 25 * k], [px + 5 * k, 80 - 25 * k], [px + 7 * k, 80 - 11 * k], [px - 7 * k, 80 - 11 * k]], true);
          ctx.lineWidth = 3 * k;
          path([[px - 3 * k, 80 - 11 * k], [px - 4 * k, 80]], false);
          path([[px + 3 * k, 80 - 11 * k], [px + 5 * k, 80]], false);
        }
        break;
      case 'cattle':
        path([[-19, 57], [12, 56], [17, 51], [24, 54], [22, 60], [16, 62], [13, 69], [-17, 69]], true);
        ctx.lineWidth = 3.2;
        for (const px of [-15, -10, 7, 11]) path([[px, 67], [px, 80]], false);
        path([[-19, 58], [-22, 70]], false);
        break;
      default:
    }
  }

  private limit({ number }: Sign): void {
    const { ctx, wide } = this;
    ctx.beginPath();
    ctx.arc(wide / 2, 50, 47, 0, 7);
    ctx.fillStyle = RED;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(wide / 2, 50, 36, 0, 7);
    ctx.fillStyle = '#f6f4ec';
    ctx.fill();
    this.text(String(number), wide / 2, 66, 45, 58, INK, 'center', 800);
  }
}

const metres = (v: number): string => String(v).replace(/\B(?=(\d{3})+$)/, ',');
