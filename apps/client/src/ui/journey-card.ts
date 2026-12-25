import { JourneyDrive } from '@switchback/netcode';
import { REAL_HEIGHT, type PlaceData } from '@switchback/world';
import type { Game } from '../game.ts';
import { startingPlace, whereFrom } from '../journey/start.ts';
import { DRIVING, listOf, TRAVELLING } from './controls.ts';
import { RouteMap } from './map/route-map.ts';
import { Toast } from './toast.ts';

/** Good places to set off from, by the part of the country they are in. */
export const STARTS: readonly (readonly [region: string, places: readonly string[]])[] = [
  ['The plains', ['Delhi', 'Panipat', 'Ambala', 'Chandigarh']],
  ['The first hills', ['Kiratpur Sahib', 'Shimla', 'Narkanda', 'Mandi', 'Dharamshala']],
  ['Kullu valley', ['Jalori Pass', 'Kullu', 'Kasol', 'Manali']],
  ['High passes', ['Marhi', 'Rohtang La', 'Kunzum La', 'Baralacha La']],
  ['Lahaul, Spiti and Kinnaur', ['Keylong', 'Kaza', 'Key Monastery', 'Nako', 'Kalpa']],
];
export const HOURS: readonly (readonly [hour: number, name: string])[] = [[6, 'Dawn'], [8, 'Morning'], [13, 'Midday'], [17, 'Late afternoon'], [19, 'Dusk'], [22, 'Night']];

/** Who made the maps that this world was built from. The first two notices are worded as their owners ask. */
const CREDITS: readonly string[] = [
  'Roads, rivers and towns © OpenStreetMap contributors, under the Open Database Licence.',
  'Heights © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.',
  'Land cover © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, under CC BY 4.0.',
];

/** Where and when to set off on a journey. */
export class JourneyCard {
  private readonly game: Game;
  private readonly drive: JourneyDrive;
  private readonly card: HTMLElement;
  private readonly open: HTMLButtonElement;
  private readonly place: HTMLSelectElement;
  private readonly hour: HTMLSelectElement;
  private readonly go: HTMLButtonElement;
  private readonly root: HTMLElement;
  readonly map: RouteMap;
  /** What the player last set off from. */
  private from: PlaceData;
  private at: number;

  constructor(game: Game, root: HTMLElement) {
    if (!(game.drive instanceof JourneyDrive)) throw new Error('Only journeys start from a town');
    this.game = game;
    this.drive = game.drive;
    this.root = root;
    const { land } = this.drive.net;
    this.from = whereFrom(land, new URLSearchParams(location.search).get('from'));
    this.at = Math.round(this.drive.weather.hour);
    const option = (p: PlaceData): string => `<option value="${p.name}">${p.name}, ${(Math.round((land.roads[p.road]!.y[p.sample]! * REAL_HEIGHT) / 10) * 10).toLocaleString('en')} m</option>`;
    const known = STARTS.some(([, names]) => names.includes(this.from.name));
    const hours = HOURS.some(([h]) => h === this.at) ? HOURS : [[this.at, 'Now'] as const, ...HOURS];
    root.insertAdjacentHTML('beforeend', `
      <section class="card" data-hud="controls" aria-label="Start">
        <h1>Switchback</h1>
        ${listOf([...DRIVING, ...TRAVELLING])}
        <form>
          <label for="from">Set off from</label>
          <select id="from">${known ? '' : option(this.from)}${STARTS.map(([region, names]) => `<optgroup label="${region}">${names.map((n) => option(whereFrom(land, n))).join('')}</optgroup>`).join('')}</select>
          <label for="hour">Time of day</label>
          <select id="hour">${hours.map(([h, name]) => `<option value="${h}">${name}, ${h}:00</option>`).join('')}</select>
          <button></button>
        </form>
        <details><summary>Map credits</summary>${CREDITS.map((c) => `<p>${c}</p>`).join('')}</details>
      </section>`);
    const toast = new Toast(root);
    root.querySelector('.side')!.insertAdjacentHTML('afterbegin', '<button class="open" data-journey="map">Route map <kbd>N</kbd></button><button class="open quiet" data-journey="open" hidden>Start somewhere else</button>');
    this.card = root.querySelector<HTMLElement>('.card')!;
    this.open = root.querySelector<HTMLButtonElement>('[data-journey="open"]')!;
    this.place = root.querySelector<HTMLSelectElement>('#from')!;
    this.hour = root.querySelector<HTMLSelectElement>('#hour')!;
    this.go = this.card.querySelector<HTMLButtonElement>('form button')!;
    this.place.value = this.from.name;
    this.hour.value = String(this.at);
    for (const list of [this.place, this.hour]) list.addEventListener('change', () => this.label());
    this.card.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.setOff();
    });
    this.open.addEventListener('click', () => this.show());
    game.onHint = (text) => toast.say(text);
    this.card.tabIndex = -1;
    this.card.addEventListener('keydown', (e) => { if (e.code === 'Escape') this.dismiss(); });
    this.map = new RouteMap(game, this.drive, root, { travel: (place) => this.travel(place, this.drive.weather.hours) }, (text) => toast.say(text));
    root.querySelector('[data-journey="map"]')!.addEventListener('click', () => this.map.open());
    game.whenDriving(() => this.dismiss());
    this.label();
  }

  /** True once the player has asked to be somewhere else, or at another time of day. */
  private get elsewhere(): boolean {
    return this.moved || this.place.value !== this.from.name || Number(this.hour.value) !== this.at;
  }

  /** Whether the truck has left the place where it was set down. */
  private moved = false;

  private label(): void {
    this.go.textContent = this.elsewhere ? `Go to ${this.place.value}` : 'Drive';
  }

  private async setOff(): Promise<void> {
    if (this.elsewhere) {
      this.at = Number(this.hour.value);
      await this.travel(whereFrom(this.drive.net.land, this.place.value), this.at);
    }
    this.dismiss();
    (document.activeElement as HTMLElement | null)?.blur();
  }

  /** Sets the truck down beside a place, behind a curtain. */
  private async travel(place: PlaceData, hours: number): Promise<void> {
    if (this.go.disabled) return;
    const { land } = this.drive.net;
    this.from = place;
    this.go.disabled = true;
    const curtain = document.createElement('div');
    curtain.id = 'loading';
    curtain.setAttribute('role', 'status');
    curtain.textContent = `On the way to ${place.name}`;
    this.root.before(curtain);
    // One frame for the browser to draw the curtain before the work behind it begins.
    await new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));
    try {
      await this.game.move(() => this.drive.travel(startingPlace(land, place.name), hours));
    } finally {
      curtain.remove();
      this.go.disabled = false;
    }
    const query = new URLSearchParams(location.search);
    query.set('from', place.name);
    query.set('hour', String(Math.round(this.drive.weather.hour) % 24));
    history.replaceState(null, '', `?${query}`);
    this.map.moved();
    this.dismiss();
  }

  private dismiss(): void {
    this.card.classList.add('gone');
    this.card.inert = true;
    this.open.hidden = false;
    this.moved = true;
  }

  private show(): void {
    this.label();
    this.card.classList.remove('gone');
    this.card.inert = false;
    this.open.hidden = true;
    // Not the first list itself, because lists take letters for themselves, and W must still drive.
    this.card.focus();
    if (document.pointerLockElement) document.exitPointerLock();
    this.game.whenDriving(() => this.dismiss());
  }
}
