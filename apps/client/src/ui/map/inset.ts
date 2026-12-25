import type { JourneyDrive } from '@switchback/netcode';
import { ROAD_STEP } from '@switchback/world';
import { drawTraveller, type Chart, type View } from './chart.ts';
import type { Way } from './way.ts';

/** Width of the round window, and of the picture that turns and slides behind it, in pixels. */
const ROUND = 156;
const SHEET = 300;
/** Pixels below the middle at which the truck stands, so that more of the road ahead is seen. */
const LOW = 26;
/** Metres to a pixel on each kind of road, widest first. Bends need a closer look. */
const SCALES: readonly number[] = [6.4, 5.6, 3.6, 2.5, 2.3, 2.1];
/** Seconds between drawings, at the least. */
const EVERY = 0.12;
const STORED = 'switchback.inset';

/** A small round map of the road just ahead. The picture is drawn seldom, and only turned and moved in between. */
export class Inset {
  way: Way | null = null;
  at = 0;
  /** Milliseconds that the last drawing took, how many there were, and what a frame without one costs. */
  readonly cost = { draw: 0, drawings: 0, frame: 0 };
  private readonly drive: JourneyDrive;
  private readonly chart: Chart;
  private readonly box: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly brush: CanvasRenderingContext2D;
  private readonly rose: HTMLElement;
  private readonly view: View = { x: 0, z: 0, scale: 0 };
  private readonly dots = Math.min(2, window.devicePixelRatio || 1);
  private drawn = -1;
  private seen: Way | null = null;
  private seenAt = 0;
  private stale = true;
  private hidden = false;

  constructor(root: HTMLElement, drive: JourneyDrive, chart: Chart) {
    this.drive = drive;
    this.chart = chart;
    root.insertAdjacentHTML('beforeend', `
      <div class="inset" role="img" aria-label="Small map of the road ahead">
        <canvas></canvas><canvas class="self"></canvas>
        <div class="rose" aria-hidden="true"><b>N</b><i>E</i><i>S</i><i>W</i></div>
      </div>`);
    this.box = root.querySelector<HTMLElement>('.inset')!;
    const [sheet, self] = this.box.querySelectorAll('canvas');
    this.canvas = sheet!;
    this.rose = this.box.querySelector<HTMLElement>('.rose')!;
    this.canvas.width = this.canvas.height = SHEET * this.dots;
    this.canvas.style.width = this.canvas.style.height = `${SHEET}px`;
    this.brush = this.canvas.getContext('2d', { alpha: false })!;
    self!.width = self!.height = 32 * this.dots;
    const g = self!.getContext('2d')!;
    g.scale(this.dots, this.dots);
    drawTraveller(g, 16, 16, Math.PI, 9);
    try {
      this.hidden = localStorage.getItem(STORED) === 'off';
    } catch {
      this.hidden = false;
    }
    this.box.hidden = this.hidden;
  }

  /** Shows or hides it, and says which. */
  toggle(): boolean {
    this.hidden = !this.hidden;
    this.box.hidden = this.hidden;
    try {
      localStorage.setItem(STORED, this.hidden ? 'off' : 'on');
    } catch {
      // It is only a convenience to have it remembered.
    }
    return !this.hidden;
  }

  redraw(): void {
    this.stale = true;
  }

  update(now: number): void {
    if (this.hidden) return;
    const began = performance.now();
    const { roaming, net, truck } = this.drive;
    const p = truck.body.translation();
    const q = truck.body.rotation();
    const { x, z } = { x: p.x + roaming.origin.x, z: p.z + roaming.origin.z };
    const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
    const { view } = this;
    const far = Math.hypot(x - view.x, z - view.z) / Math.max(0.1, view.scale);
    if ((far > 22 || this.stale || this.seen !== this.way || Math.abs(this.at - this.seenAt) > 60) && now > this.drawn + EVERY) {
      const on = net.nearest(x, z, 40, p.y);
      const wanted = on ? SCALES[net.land.roads[on.road]!.kind[Math.min(net.land.roads[on.road]!.count - 1, Math.round(on.s / ROAD_STEP))]!]! : view.scale || 3;
      Object.assign(view, { x, z, scale: wanted });
      this.drawn = now;
      this.seen = this.way;
      this.seenAt = this.at;
      this.stale = false;
      this.brush.setTransform(this.dots, 0, 0, this.dots, 0, 0);
      this.chart.draw(this.brush, view, SHEET, SHEET, this.way, this.at, null, false);
      this.cost.draw = performance.now() - began;
      this.cost.drawings++;
    }
    // The truck stays where it is on the glass, facing up, and the sheet turns under it.
    const [dx, dy] = [(x - view.x) / view.scale, (z - view.z) / view.scale];
    const turn = yaw - Math.PI;
    this.canvas.style.transform = `translate(${ROUND / 2 - SHEET / 2}px, ${ROUND / 2 + LOW - SHEET / 2}px) rotate(${turn.toFixed(4)}rad) translate(${(-dx).toFixed(2)}px, ${(-dy).toFixed(2)}px)`;
    this.rose.style.transform = `rotate(${turn.toFixed(4)}rad)`;
    this.cost.frame = this.cost.frame * 0.98 + (performance.now() - began) * 0.02;
  }
}
