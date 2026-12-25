import type { JourneyDrive } from '@switchback/netcode';
import { REAL_HEIGHT, ROAD_STEP, type PlaceData } from '@switchback/world';
import type { Game } from '../../game.ts';
import { altitudeOf, Chart, drawTraveller, type View } from './chart.ts';
import { Inset } from './inset.ts';
import type { ReliefJob } from './relief.ts';
import type { ReliefReply } from './relief-worker.ts';
import { distance, findWay, Guide, lasting, type Fix, type Way } from './way.ts';

/** Seconds between looks at where the truck is on its way. */
const EVERY = 0.25;
/** Metres to a pixel: the closest look, and the one that the map opens with. */
const CLOSEST = 2.6;
const OPENING = 13;
const STORED = 'switchback.destination';

const KINDS: readonly (readonly [PlaceData['kind'], string])[] = [['city', 'Cities'], ['town', 'Towns'], ['pass', 'Passes'], ['sight', 'Sights'], ['village', 'Villages']];

/** What the map needs from the card that starts journeys. */
export interface Travel { travel(place: PlaceData): Promise<void> }

/** The map of the whole journey, the way to a destination, and the small map beside the instruments. */
export class RouteMap {
  readonly guide: Guide;
  /** Milliseconds that the relief took in its worker, that handing it over took here, and that the last picture took. */
  readonly cost = { relief: 0, handed: 0, draw: 0 };
  private readonly game: Game;
  private readonly drive: JourneyDrive;
  private readonly start: Travel;
  private readonly say: (text: string) => void;
  private readonly sheet: HTMLDialogElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly brush: CanvasRenderingContext2D;
  private readonly list: HTMLSelectElement;
  private readonly facts: HTMLElement;
  private readonly buttons: HTMLElement;
  private readonly chart: Chart;
  private readonly inset: Inset;
  private readonly root: HTMLElement;
  private readonly view: View = { x: 0, z: 0, scale: OPENING };
  private readonly size = { w: 1, h: 1, dots: 1 };
  /** Whether the picture no longer shows what it should. */
  private stale = true;
  private due = 0;
  private last = 0;
  private told = '';
  /** Arrow keys that are held. */
  private readonly keys = new Set<string>();
  private glide = 0;

  constructor(game: Game, drive: JourneyDrive, root: HTMLElement, start: Travel, say: (text: string) => void) {
    this.game = game;
    this.drive = drive;
    this.root = root;
    this.start = start;
    this.say = say;
    const { land } = drive.net;
    this.guide = new Guide(drive.net);
    this.chart = new Chart(land);
    this.inset = new Inset(root, drive, this.chart);
    if (game.trip) game.trip.guide = this.guide;
    const options = KINDS.map(([kind, title]) => `<optgroup label="${title}">${land.data.places.filter((p) => p.kind === kind).sort((a, b) => a.name.localeCompare(b.name)).map((p) => `<option>${p.name}</option>`).join('')}</optgroup>`).join('');
    root.insertAdjacentHTML('beforeend', `
      <dialog class="atlas" aria-label="Route map">
        <div class="folio">
          <header><h2>Route map</h2><button class="quiet" data-map="close" aria-label="Close the map">Close <kbd>N</kbd></button></header>
          <label for="to">Destination</label>
          <select id="to"><option value="">Choose a town</option>${options}</select>
          <div data-map="facts" role="status"></div>
          <div class="acts" data-map="acts" hidden>
            <button data-map="go">Drive there</button><button class="quiet" data-map="here">Start here</button><button class="quiet" data-map="clear">Clear the route</button>
          </div>
          <ul class="legend" aria-label="Roads">
            <li><i style="--c:#e2873a;--w:6px"></i>Expressway</li><li><i style="--c:#eca746;--w:5px"></i>Four lanes</li><li><i style="--c:#f3c667;--w:4px"></i>Highway</li>
            <li><i style="--c:#fbeab4;--w:3px"></i>Hill road</li><li><i style="--c:#fdf8ea;--w:3px"></i>Rough road</li><li><i class="dashed"></i>Track</li>
          </ul>
        </div>
        <div class="plate">
          <canvas tabindex="0" role="img" aria-label="Map of the roads from Delhi to the high Himalaya. Arrow keys move it, plus and minus zoom."></canvas>
          <svg class="north" viewBox="0 0 40 56" width="40" height="56" aria-hidden="true"><path d="M20 16 30 50 20 43z" fill="#2b2a26" /><path d="M20 16 10 50 20 43z" fill="#fffaf0" stroke="#2b2a26" /><text x="20" y="12" text-anchor="middle">N</text></svg>
          <div class="tools" role="group" aria-label="View">
            <button data-map="in" aria-label="Zoom in">+</button><button data-map="out" aria-label="Zoom out">−</button>
            <button data-map="me">My truck</button><button data-map="all">Whole journey</button>
          </div>
        </div>
      </dialog>`);
    this.sheet = root.querySelector<HTMLDialogElement>('.atlas')!;
    this.canvas = this.sheet.querySelector('canvas')!;
    this.brush = this.canvas.getContext('2d', { alpha: false })!;
    this.list = this.sheet.querySelector('select')!;
    const get = (name: string): HTMLElement => this.sheet.querySelector<HTMLElement>(`[data-map="${name}"]`)!;
    this.facts = get('facts');
    this.buttons = get('acts');
    get('close').addEventListener('click', () => this.close());
    get('go').addEventListener('click', () => this.close());
    get('here').addEventListener('click', () => void this.startHere());
    get('clear').addEventListener('click', () => { this.choose(null); this.list.focus(); });
    get('in').addEventListener('click', () => this.zoom(1 / 1.6));
    get('out').addEventListener('click', () => this.zoom(1.6));
    get('me').addEventListener('click', () => this.centre());
    get('all').addEventListener('click', () => this.whole());
    this.list.addEventListener('change', () => {
      const place = land.data.places.find((p) => p.name === this.list.value) ?? null;
      this.choose(place);
      if (place) this.showWay();
    });
    this.sheet.addEventListener('close', () => this.closed());
    // The truck must not hear keys that are meant for the map.
    this.sheet.addEventListener('keydown', (e) => this.key(e));
    this.sheet.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || (e.target instanceof Element && e.target.closest('input, select'))) return;
      if (e.code === 'KeyN') this.open();
      if (e.code === 'KeyV') this.say(this.inset.toggle() ? 'Small map on' : 'Small map off');
    });
    this.pointer();
    new ResizeObserver(() => this.resize()).observe(this.canvas);
    this.recall();
    this.paint();
    if (import.meta.env.DEV) Object.assign(window, { __map: this });
    const { onDrawn } = game;
    game.onDrawn = () => {
      onDrawn?.();
      this.update(performance.now() / 1000);
    };
  }

  get shown(): boolean {
    return this.sheet.open;
  }

  open(): void {
    if (this.shown) return;
    if (document.pointerLockElement) document.exitPointerLock();
    this.game.resting = true;
    this.sheet.showModal();
    this.canvas.focus();
    this.resize();
    this.view.scale = OPENING;
    this.centre();
    this.describe();
  }

  close(): void {
    this.sheet.close();
  }

  /** The truck was set down somewhere else, so the way there starts anew. */
  moved(): void {
    this.choose(this.guide.destination);
    this.inset.redraw();
  }

  /** Makes a place the destination, or gives up the one there is. */
  choose(place: PlaceData | null): void {
    this.guide.choose(place);
    if (place && this.guide.follow(this.fix(), 0) === 'arrived') {
      this.say(`You are in ${place.name}`);
      place = null;
    }
    this.stale = true;
    this.list.value = place?.name ?? '';
    this.root.classList.toggle('guided', place !== null);
    try {
      if (place) sessionStorage.setItem(STORED, place.name);
      else sessionStorage.removeItem(STORED);
    } catch {
      // Without storage a reload forgets the destination, and nothing else changes.
    }
    this.inset.way = this.guide.way;
    this.describe();
  }

  private recall(): void {
    let name: string | null = null;
    try {
      name = sessionStorage.getItem(STORED);
    } catch {
      return;
    }
    const place = this.drive.net.land.data.places.find((p) => p.name === name);
    if (place) this.choose(place);
  }

  private closed(): void {
    this.game.resting = false;
    this.keys.clear();
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private async startHere(): Promise<void> {
    const place = this.guide.destination;
    if (!place) return;
    this.close();
    this.choose(null);
    await this.start.travel(place);
  }

  /** Where the truck is, and which way along the road it faces. */
  private fix(): Fix & { x: number; z: number; yaw: number } {
    const { net, roaming, truck } = this.drive;
    const p = truck.body.translation();
    const q = truck.body.rotation();
    const { x, z } = roaming.toWorld(p);
    const [hx, hz] = [2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)];
    const on = net.nearest(x, z, 45, p.y) ?? net.nearest(x, z, 220);
    const line = on && net.land.roads[on.road]!;
    const i = on && line ? Math.min(line.count - 1, Math.round(on.s / ROAD_STEP)) : 0;
    return { on, up: !line || hx * line.hx[i]! + hz * line.hz[i]! >= 0, x, z, yaw: Math.atan2(hx, hz) };
  }

  private update(now: number): void {
    const dt = Math.min(0.1, now - this.last);
    this.last = now;
    if (now >= this.due) {
      this.due = now + EVERY;
      const { destination } = this.guide;
      const fix = this.fix();
      const event = this.guide.follow(fix, EVERY);
      if (event === 'arrived' && destination) {
        this.choose(null);
        this.say(`You have arrived in ${destination.name}`);
      } else if (event === 'new way') this.say('New route');
      this.inset.way = this.guide.way;
      this.inset.at = this.guide.at;
      if (this.shown) {
        this.stale = true;
        this.describe();
      }
    }
    if (this.shown) {
      this.pan(dt);
      if (this.stale) this.draw();
    } else this.inset.update(now);
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (w === 0) return;
    const dots = Math.min(2, window.devicePixelRatio || 1);
    Object.assign(this.size, { w, h, dots });
    this.canvas.width = Math.round(w * dots);
    this.canvas.height = Math.round(h * dots);
    this.stale = true;
    if (this.shown) this.draw();
  }

  private draw(): void {
    const began = performance.now();
    const { brush: g, size: { w, h, dots }, view, guide } = this;
    g.setTransform(dots, 0, 0, dots, 0, 0);
    this.chart.draw(g, view, w, h, guide.way, guide.at, guide.destination);
    const { x, z, yaw } = this.fix();
    const [px, py] = [(x - view.x) / view.scale + w / 2, (z - view.z) / view.scale + h / 2];
    g.beginPath();
    g.arc(px, py, 19, 0, 7);
    g.fillStyle = 'rgb(200 69 44 / .2)';
    g.fill();
    drawTraveller(g, px, py, yaw, 11);
    this.stale = false;
    this.cost.draw = performance.now() - began;
  }

  /** Keeps the middle of the picture on the land, and the scale within reason. */
  private settle(): void {
    const { bounds } = this.drive.net.land;
    const { view, size } = this;
    view.scale = Math.min(this.chart.whole(size.w, size.h).scale * 1.04, Math.max(CLOSEST, view.scale));
    view.x = Math.min(bounds.x1, Math.max(bounds.x0, view.x));
    view.z = Math.min(bounds.z1, Math.max(bounds.z0, view.z));
    this.stale = true;
  }

  /** Zooms about a point of the canvas, or its middle. */
  private zoom(by: number, px = this.size.w / 2, py = this.size.h / 2): void {
    const { view, size } = this;
    const [x, z] = [view.x + (px - size.w / 2) * view.scale, view.z + (py - size.h / 2) * view.scale];
    view.scale *= by;
    this.settle();
    view.x = x - (px - size.w / 2) * view.scale;
    view.z = z - (py - size.h / 2) * view.scale;
    this.settle();
  }

  private centre(): void {
    const { x, z } = this.fix();
    Object.assign(this.view, { x, z, scale: Math.min(this.view.scale, OPENING) });
    this.settle();
  }

  private whole(): void {
    Object.assign(this.view, this.chart.whole(this.size.w, this.size.h));
    this.settle();
  }

  /** Fits the way to the destination into the picture. */
  private showWay(): void {
    const { way } = this.guide;
    const { land } = this.drive.net;
    const { x, z } = this.fix();
    let [x0, x1, z0, z1] = [x, x, z, z];
    for (const leg of way?.legs ?? []) {
      const line = land.roads[leg.road]!;
      for (let i = Math.min(leg.from, leg.to); i <= Math.max(leg.from, leg.to); i += 8) {
        x0 = Math.min(x0, line.x[i]!);
        x1 = Math.max(x1, line.x[i]!);
        z0 = Math.min(z0, line.z[i]!);
        z1 = Math.max(z1, line.z[i]!);
      }
    }
    Object.assign(this.view, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, scale: Math.max(4, (x1 - x0) / (this.size.w - 140), (z1 - z0) / (this.size.h - 120)) });
    this.settle();
  }

  /** Writes what the chosen way is like. */
  private describe(): void {
    const { destination: to, way, at } = this.guide;
    this.buttons.hidden = to === null;
    const { land } = this.drive.net;
    let html = '<p>Drag to move the map and scroll to zoom.</p>';
    if (to) {
      const lines = [`<b>${to.name}</b><span>${altitudeOf(land, to).toLocaleString('en')} m above the sea</span>`];
      if (way) {
        const left = way.left(at);
        lines.push(`<b>${distance(left.km)}</b><span>about ${lasting(left.seconds)} at the wheel</span>`);
        lines.push(`<b>${highest(way, at, land.roads).toLocaleString('en')} m</b><span>highest point</span>`);
        const towns = way.passes.filter((p) => p.at > at + 200 && p.place !== to && p.place.kind !== 'village');
        if (towns.length > 0) lines.push(`<span class="by">By ${shortened(towns.map((t) => t.place)).join(', ')}</span>`);
      } else lines.push('<span>No road leads there from here.</span>');
      html = `<p>${lines.join('</p><p>')}</p>`;
    }
    if (html === this.told) return;
    this.told = html;
    this.facts.innerHTML = html;
  }

  private key(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof Element && e.target.closest('select'))) return;
    if (e.code === 'KeyN') {
      e.preventDefault();
      if (!e.repeat) this.close();
    } else if (e.key === '+' || e.key === '=') this.zoom(1 / 1.35);
    else if (e.key === '-' || e.key === '_') this.zoom(1.35);
    else if (e.code === 'Home') this.centre();
    else if (e.code === 'End' || e.key === '0') this.whole();
    else if (e.code.startsWith('Arrow')) {
      e.preventDefault();
      this.keys.add(e.code);
    }
  }

  /** Moves the picture while arrow keys are held. */
  private pan(dt: number): void {
    const { keys, view } = this;
    if (keys.size === 0) {
      this.glide = 0;
      return;
    }
    this.glide = Math.min(1, this.glide + dt * 4);
    const by = (260 + 620 * this.glide) * dt * view.scale;
    view.x += (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'))) * by;
    view.z += (Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp'))) * by;
    this.settle();
  }

  private pointer(): void {
    const { canvas, view } = this;
    let held: { x: number; y: number; vx: number; vz: number; moved: boolean } | null = null;
    const at = (e: MouseEvent): [number, number] => {
      const box = canvas.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      const [x, y] = at(e);
      held = { x, y, vx: view.x, vz: view.z, moved: false };
    });
    canvas.addEventListener('pointermove', (e) => {
      const [x, y] = at(e);
      if (held) {
        if (!held.moved && Math.hypot(x - held.x, y - held.y) < 4) return;
        held.moved = true;
        view.x = held.vx - (x - held.x) * view.scale;
        view.z = held.vz - (y - held.y) * view.scale;
        canvas.style.cursor = 'grabbing';
        this.settle();
      } else canvas.style.cursor = this.chart.placeAt(view, this.size.w, this.size.h, x, y) ? 'pointer' : 'grab';
    });
    const drop = (e: PointerEvent): void => {
      const was = held;
      held = null;
      canvas.style.cursor = 'grab';
      if (!was || was.moved || e.type === 'pointercancel') return;
      const place = this.chart.placeAt(view, this.size.w, this.size.h, ...at(e));
      if (place) this.choose(place);
    };
    canvas.addEventListener('pointerup', drop);
    canvas.addEventListener('pointercancel', drop);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const notch = e.deltaMode === 1 ? 24 : 1;
      this.zoom(Math.exp(Math.min(80, Math.max(-80, e.deltaY * notch)) * (e.ctrlKey ? 0.012 : 0.0032)), ...at(e));
    }, { passive: false });
    canvas.addEventListener('dblclick', (e) => this.zoom(0.5, ...at(e)));
  }

  /** Has the relief painted by a worker, once. The roads and names can be read without it. */
  private paint(): void {
    const { data } = this.drive.net.land;
    const worker = new Worker(new URL('./relief-worker.ts', import.meta.url), { type: 'module', name: 'relief' });
    worker.addEventListener('error', (e) => {
      console.warn('The relief of the map could not be painted, so the map stays plain.', e.message);
      worker.terminate();
    }, { once: true });
    worker.addEventListener('message', ({ data: { picture, took } }: MessageEvent<ReliefReply>) => {
      this.chart.relief = picture;
      this.cost.relief = took;
      this.stale = true;
      this.inset.redraw();
      worker.terminate();
    }, { once: true });
    const began = performance.now();
    const { x0, z0, width, height, heights, land, lakes } = data;
    worker.postMessage({ x0, z0, width, height, heights, land, lakes } satisfies ReliefJob);
    this.cost.handed = performance.now() - began;
  }

  /** The way that would be driven to a place, for checks. */
  wayTo(name: string): Way | null {
    const { net } = this.drive;
    const { on } = this.fix();
    const to = net.land.data.places.find((p) => p.name === name);
    return on && to ? findWay(net, { road: on.road, sample: Math.round(on.s / ROAD_STEP) }, to) : null;
  }
}

/** Real altitude of the highest point that is still ahead. */
function highest(way: Way, at: number, roads: readonly { readonly y: Float64Array }[]): number {
  let top = 0;
  let metres = 0;
  for (const leg of way.legs) {
    const w = Math.sign(leg.to - leg.from);
    for (let i = leg.from; i !== leg.to; i += w, metres += ROAD_STEP) if (metres >= at) top = Math.max(top, roads[leg.road]!.y[i]!);
  }
  return Math.round((top * REAL_HEIGHT) / 10) * 10;
}

/** At most six names, spread over the whole way. */
function shortened(places: readonly PlaceData[]): string[] {
  const most = 6;
  if (places.length <= most) return places.map((p) => p.name);
  return Array.from({ length: most }, (_, i) => places[Math.round((i * (places.length - 1)) / (most - 1))]!.name);
}
