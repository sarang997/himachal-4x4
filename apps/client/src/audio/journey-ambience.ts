import type { JourneyDrive } from '@switchback/netcode';
import { Cover, drynessAt, lineOf, REAL_HEIGHT, sampleOf, sitesOf, smoothstep, Surface, type Land, type PlaceData, type SiteBook, type Vec3 } from '@switchback/world';
import type { Climate } from '../render/scenery.ts';
import { ease, Spot, type Loop, type Mixer } from './mixer.ts';

const between = (a: number, b: number): number => a + (b - a) * Math.random();
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
/** 1 between two hours of the day, with soft edges. */
const during = (hour: number, from: number, to: number, soft = 1): number => smoothstep(from - soft, from + soft * 0.5, hour) * smoothstep(to + soft, to - soft * 0.5, hour);

/** Metres that rivers, places and buildings are looked for. */
const WATER_REACH = 230;
const SITE_REACH = 420;
/** Half the width in metres from which a stream counts as a river. */
const RIVER = 5;

/** A loop that only runs while it can be heard. */
class Bed {
  private readonly mixer: Mixer;
  private readonly name: string;
  private readonly out: AudioNode;
  private loop: Loop | null = null;
  private idle = 0;

  constructor(mixer: Mixer, name: string, out: AudioNode) {
    this.mixer = mixer;
    this.name = name;
    this.out = out;
  }

  set(gain: number, rate = 1, time = 0.5): void {
    if (gain > 0.004) {
      this.idle = 0;
      this.loop ??= this.mixer.loop(this.name, this.out);
    }
    this.loop?.set(gain > 0.004 ? gain : 0, rate, time);
    // It has long faded out by the time that it stops.
    if (this.loop && gain <= 0.004 && ++this.idle > 300) this.stop();
  }

  stop(): void {
    this.loop?.stop(0.2);
    this.loop = null;
    this.idle = 0;
  }
}

/** A loop with a place, which slides to wherever it is wanted next. World coordinates. */
interface Source { readonly spot: Spot; readonly bed: Bed; x: number; y: number; z: number; gain: number }

/** What can be heard of the country around, wherever the journey has got to: wind, rain, rivers, insects, birds, towns and temples. */
export class JourneyAmbience {
  private readonly mixer: Mixer;
  private readonly drive: JourneyDrive;
  private readonly land: Land;
  private readonly sites: SiteBook;
  private readonly sides: readonly AudioNode[];
  private readonly wind: readonly Bed[];
  private readonly gale: readonly Bed[];
  private readonly rain: readonly Bed[];
  private readonly roof: Bed;
  private readonly hiss: Bed;
  private readonly insects: { readonly night: Bed; readonly fields: Bed; readonly day: Bed };
  private readonly town: Bed;
  private readonly river: Source;
  private readonly stream: Source;
  private readonly bazaar: Source;
  private readonly hearth: Source;
  private readonly pieces: number[] = [];
  private looked = 0;
  private turn = 0;
  private time = Math.random() * 100;
  // What it is like here, each easing towards what was last found.
  private readonly here = { forest: 0, settled: 0, fields: 0, plains: 0, dry: 0, real: 0, size: 0 };
  private readonly found = { forest: 0, settled: 0, fields: 0, plains: 0, dry: 0, real: 0, size: 0 };
  private nearest: PlaceData | null = null;
  private away = Infinity;
  private temple: Vec3 | null = null;
  private monastery: Vec3 | null = null;
  private first = true;
  private readonly due = { bird: 0, rooster: 0, bell: 0, horn: 0, puja: 0, dog: 0, cow: 0, cooker: 0 };

  constructor(mixer: Mixer, drive: JourneyDrive) {
    this.mixer = mixer;
    this.drive = drive;
    this.land = drive.net.land;
    this.sites = sitesOf(this.land);
    // The same wind or rain reaches each ear at a different moment, which makes it surround the listener.
    this.sides = [-0.75, 0.75].map((pan) => {
      const side = new StereoPannerNode(mixer.context, { pan });
      side.connect(mixer.nature);
      return side;
    });
    const pair = (name: string): Bed[] => this.sides.map((side) => new Bed(mixer, name, side));
    this.wind = pair('pineWind');
    this.gale = pair('gale');
    this.rain = pair('rainGround');
    this.roof = new Bed(mixer, 'rainRoof', mixer.world);
    this.hiss = new Bed(mixer, 'wetRoad', mixer.own);
    this.insects = { night: new Bed(mixer, 'nightInsects', mixer.nature), fields: new Bed(mixer, 'fieldCrickets', mixer.nature), day: new Bed(mixer, 'crickets', mixer.nature) };
    this.town = new Bed(mixer, 'townMurmur', mixer.nature);
    const source = (name: string, near: number): Source => {
      const spot = new Spot(mixer, mixer.nature, near, 0.12);
      return { spot, bed: new Bed(mixer, name, spot.input), x: 0, y: 0, z: 0, gain: 0 };
    };
    this.river = source('bigRiver', 16);
    this.stream = source('creek', 7);
    this.bazaar = source('bazaar', 16);
    this.hearth = source('kitchen', 5);
    for (const key of Object.keys(this.due) as (keyof typeof this.due)[]) this.due[key] = mixer.now + between(1, 9);
  }

  update(climate: Climate, inside: number, dt: number): void {
    const { here, found, drive: { weather } } = this;
    this.time += dt;
    if ((this.looked -= dt) < 0) {
      // One kind of thing at a time, so that no single frame has to find them all.
      this.looked = 0.15;
      if (this.first) for (let k = 0; k < 4; k++) this.look(k);
      else this.look(this.turn = (this.turn + 1) % 4);
    }
    const k = this.first ? 1 : 1 - Math.exp(-dt / 1.6);
    this.first = false;
    for (const key of KEYS) here[key] += (found[key] - here[key]) * k;

    const { hour, now: sky } = weather;
    const open = 1 - inside;
    const night = 1 - during(hour, 5.8, 19.2, 0.8);
    const { rain } = climate;
    // Two slow swells that never quite repeat, on top of what the weather asks for.
    const swell = 0.72 + 0.2 * Math.sin(this.time * 0.21) + 0.16 * Math.sin(this.time * 0.073 + 2);
    const blow = sky.wind * swell;
    const high = smoothstep(2300, 3900, here.real);
    this.wind.forEach((bed, i) => bed.set((0.05 + blow * (0.16 + 0.34 * here.forest + 0.12 * high)) * (i === 0 ? 1 : 0.94), 0.86 + 0.2 * sky.wind + i * 0.03));
    const howl = smoothstep(0.34, 0.95, sky.wind * (0.72 + 0.45 * high)) * swell;
    this.gale.forEach((bed, i) => bed.set(0.42 * howl * (i === 0 ? 1 : 0.92), 0.9 + 0.22 * blow + i * 0.02));
    this.rain.forEach((bed, i) => bed.set(rain > 0.01 ? 0.05 + 0.4 * rain ** 0.8 : 0, 0.94 + 0.1 * rain + i * 0.015));
    this.roof.set(rain > 0.02 ? (0.03 + 0.3 * rain) * open : 0, 0.95 + 0.1 * rain);

    // Tyres tear water off a wet road, the faster the louder.
    const { truck, roaming } = this.drive;
    const p = truck.body.translation();
    const pace = Math.abs(truck.forwardSpeed);
    const surface = climate.wet > 0.05 && pace > 1 ? roaming.map.surfaceAt(p.x, p.z) : Surface.Tarmac;
    this.hiss.set(surface === Surface.WetTarmac || surface === Surface.Slush ? 0.45 * climate.wet * smoothstep(1, 18, pace) : 0, 0.8 + 0.014 * pace, 0.12);

    // Insects need warmth, and stop for rain. At night they are everywhere but in the high desert.
    const warm = smoothstep(9, 18, sky.warmth) * (1 - smoothstep(0.05, 0.4, rain)) * (1 - smoothstep(0.5, 0.9, sky.wind));
    this.insects.night.set(0.34 * night * warm * (1 - here.plains * 0.75) * (0.45 + 0.55 * here.forest) * (1 - here.settled * 0.5));
    this.insects.fields.set(0.32 * Math.max(night, 0.5 * during(hour, 17.8, 21)) * warm * here.plains * (0.35 + 0.65 * here.fields) * (1 - here.settled * 0.7));
    this.insects.day.set(0.1 * (1 - night) * warm * (1 - here.plains) * (1 - here.forest * 0.6) * (1 - here.settled));

    const busy = during(hour, 7.5, 21, 1.6);
    this.town.set(smoothstep(0.02, 0.5, here.settled) * here.size * (0.04 + 0.2 * busy) * (1 - 0.35 * rain), 1, 0.8);
    this.follow(this.river, 1);
    this.follow(this.stream, 1);
    this.follow(this.bazaar, during(hour, 9, 20.5, 1.2) * (1 - 0.6 * rain));
    this.follow(this.hearth, during(hour, 6, 23));
    this.call(hour, night, warm, rain, inside);
  }

  dispose(): void {
    const { insects } = this;
    for (const bed of [...this.wind, ...this.gale, ...this.rain, this.roof, this.hiss, insects.night, insects.fields, insects.day, this.town]) bed.stop();
    for (const { spot, bed } of [this.river, this.stream, this.bazaar, this.hearth]) {
      ease(spot.input.gain, 0, this.mixer.now, 0.05);
      bed.stop();
      window.setTimeout(() => spot.dispose(), 500);
    }
    window.setTimeout(() => this.sides.forEach((side) => side.disconnect()), 500);
  }

  private follow(source: Source, share: number): void {
    const { origin } = this.drive.roaming;
    const gain = source.gain * share;
    source.bed.set(gain, 1, 0.45);
    if (gain <= 0.004) return;
    AT.x = source.x - origin.x;
    AT.y = source.y;
    AT.z = source.z - origin.z;
    source.spot.move(AT);
  }

  /** Slides a source to where it is wanted, or puts it there at once if that is far off. */
  private place(source: Source, x: number, y: number, z: number, gain: number): void {
    const far = Math.hypot(x - source.x, z - source.z);
    const k = far > 70 || source.gain === 0 ? 1 : 0.45;
    source.x += (x - source.x) * k;
    source.y += (y - source.y) * k;
    source.z += (z - source.z) * k;
    source.gain = gain;
  }

  /** Finds out about one side of the place: 0 the land, 1 water, 2 towns, 3 buildings. */
  private look(what: number): void {
    const { land, found, mixer: { ears }, drive: { roaming } } = this;
    const { x, z } = roaming.toWorld(ears);
    if (what === 0) {
      let [trees, fields] = [0, 0];
      for (let n = 0; n < 9; n++) {
        const far = n === 0 ? 0 : n % 2 ? 26 : 58;
        const cover = land.coverAt(x + Math.sin(n * 0.785) * far, z + Math.cos(n * 0.785) * far);
        if (cover === Cover.Trees) trees++;
        else if (cover === Cover.Crops || cover === Cover.Grass) fields++;
      }
      found.real = ears.y * REAL_HEIGHT;
      found.dry = drynessAt(x, z);
      found.plains = 1 - smoothstep(330, 720, found.real);
      found.forest = (trees / 9) * (1 - found.dry * 0.8);
      found.fields = fields / 9;
    } else if (what === 1) this.lookForWater(x, ears.y, z);
    else if (what === 2) this.lookForTown(x, z);
    else this.lookForSites(x, ears.y, z);
  }

  private lookForWater(x: number, y: number, z: number): void {
    const { land, river, stream } = this;
    let [bigGap, smallGap] = [WATER_REACH, 120];
    let [big, small] = [-1, -1];
    for (const piece of land.riverIndex.within(x - WATER_REACH, z - WATER_REACH, x + WATER_REACH, z + WATER_REACH, this.pieces)) {
      const line = land.rivers[lineOf(piece)]!;
      const i = sampleOf(piece);
      const half = line.half[i]!;
      const gap = Math.hypot(line.x[i]! - x, (line.level[i]! - y) * 1.2, line.z[i]! - z) - half;
      if (half >= RIVER) { if (gap < bigGap) [big, bigGap] = [piece, gap]; } else if (gap < smallGap) [small, smallGap] = [piece, gap];
    }
    for (const [source, piece, gap, reach] of [[river, big, bigGap, WATER_REACH], [stream, small, smallGap, 120]] as const) {
      if (piece < 0) {
        source.gain = 0;
        continue;
      }
      const line = land.rivers[lineOf(piece)]!;
      const i = sampleOf(piece);
      const half = line.half[i]!;
      // It is heard from its nearer bank, and steep water is louder than flat water.
      const [dx, dz] = [x - line.x[i]!, z - line.z[i]!];
      const out = Math.min(1, half / Math.max(1, Math.hypot(dx, dz)));
      const j = Math.min(line.x.length - 1, i + 4);
      const fall = Math.abs(line.level[i]! - line.level[j]!) / Math.max(1, (j - i) * 16);
      const force = source === river ? (0.3 + 0.7 * Math.min(1, half / 16)) * (0.3 + 0.7 * smoothstep(0.002, 0.03, fall)) : 0.35 + 0.65 * smoothstep(0.004, 0.05, fall);
      this.place(source, line.x[i]! + dx * out, line.level[i]!, line.z[i]! + dz * out, (source === river ? 0.8 : 0.6) * force * smoothstep(reach, reach * 0.6, gap));
    }
  }

  private lookForTown(x: number, z: number): void {
    const { land, found, bazaar } = this;
    this.nearest = null;
    this.away = 1400;
    for (const place of land.data.places) {
      if (place.kind === 'pass' || place.kind === 'sight') continue;
      const d = Math.hypot(place.x - x, place.z - z);
      if (d < this.away) [this.nearest, this.away] = [place, d];
    }
    const { kind } = this.nearest ?? { kind: 'village' };
    found.settled = Math.max(0, land.settled(x, z));
    let built = 0;
    for (let n = 0; n < 4; n++) if (land.coverAt(x + Math.sin(n * 1.57) * 45, z + Math.cos(n * 1.57) * 45) === Cover.Built) built += 0.25;
    if (found.plains > 0.5) found.settled = Math.max(found.settled, built * 0.6);
    found.size = kind === 'city' ? 1 : kind === 'town' ? 0.75 : 0.32;
    const { nearest } = this;
    if (nearest && kind !== 'village' && this.away < 260) this.place(bazaar, nearest.x, land.smoothAt(nearest.x, nearest.z) + 2, nearest.z, (kind === 'city' ? 0.34 : 0.27) * smoothstep(260, 150, this.away));
    else bazaar.gain = 0;
  }

  private lookForSites(x: number, y: number, z: number): void {
    this.temple = this.monastery = null;
    let [temple, monastery, hearth] = [SITE_REACH, SITE_REACH, 75];
    let kitchen: Vec3 | null = null;
    for (const site of this.sites.within(x - SITE_REACH, z - SITE_REACH, x + SITE_REACH, z + SITE_REACH)) {
      const d = Math.hypot(site.x - x, site.y - y, site.z - z);
      if (site.kind === 'monastery') { if (d < monastery) [this.monastery, monastery] = [site, d]; } else if (site.kind === 'pagoda' || site.kind === 'shrine') { if (d < temple) [this.temple, temple] = [site, d]; } else if ((site.kind === 'dhaba' || site.kind === 'highway-dhaba' || site.kind === 'stall') && d < hearth) [kitchen, hearth] = [site, d];
    }
    if (kitchen) this.place(this.hearth, kitchen.x, kitchen.y + 1, kitchen.z, 0.5 * smoothstep(75, 45, hearth));
    else this.hearth.gain = 0;
  }

  /** Everything that speaks up now and then. */
  private call(hour: number, night: number, warm: number, rain: number, inside: number): void {
    const { due, here, mixer, nearest, away } = this;
    const { now } = mixer;
    if (inside > 0.5) return;
    const dawn = during(hour, 4.8, 7.6, 0.7);
    const dusk = during(hour, 17.4, 19.8, 0.7);
    if (now > due.bird) {
      // They sing most at dawn, and hardly at all in the rain or on a frozen pass.
      const lively = Math.max(0.05, (1 - night) * (0.55 + 0.45 * dawn) * (1 - 0.85 * rain) * smoothstep(-6, 6, this.drive.weather.now.warmth) + night * 0.16 * warm);
      due.bird = now + between(1.2, 5.5) / lively ** 0.8;
      this.bird(night > 0.6);
    }
    const village = nearest !== null && away < 420;
    if (now > due.rooster) {
      due.rooster = now + between(4, 15);
      if (village && dawn > 0.3 && here.real < 3900) this.around(pick(['rooster0', 'rooster1']), 40, 190, 1.5, 16, 0.34, between(0.93, 1.07));
    }
    if (now > due.dog) {
      due.dog = now + between(7, 32);
      if ((village || here.settled > 0.1) && night > 0.4) this.around(here.real > 2600 || Math.random() < 0.25 ? pick(['shepherdDog0', 'shepherdDog1']) : pick(['streetDog0', 'streetDog1']), 50, 220, 1, 16, 0.36, between(0.92, 1.08));
    }
    if (now > due.cow) {
      due.cow = now + between(12, 50);
      if (village && night < 0.5 && here.real < 3400) this.around(Math.random() < 0.45 ? pick(['cow0', 'cow1']) : pick(['cowBell0', 'cowBell1']), 30, 110, 1, 8, 0.3, between(0.93, 1.07));
    }
    if (now > due.cooker) {
      due.cooker = now + between(16, 60);
      if (here.settled > 0.1 && Math.max(during(hour, 7, 9.5), during(hour, 12, 14), during(hour, 18.5, 21)) > 0.3) this.around('cooker', 18, 60, 2, 6, 0.26, between(0.94, 1.06));
    }
    const prayer = Math.max(dawn, dusk);
    if (now > due.bell) {
      due.bell = now + between(9, 34) / (0.35 + prayer);
      if (this.temple && night < 0.95) this.at(Math.random() < 0.6 ? 'shrineBell' : 'templeBell', this.temple, 3, 14, 0.5);
      else if (village && here.dry < 0.5 && here.plains < 0.5 && prayer > 0.35) this.around('templeBell', 70, 200, 4, 20, 0.4, between(0.94, 1.06));
    }
    if (now > due.horn) {
      due.horn = now + between(16, 38);
      if (this.monastery && prayer > 0.3) this.at('longHorns', this.monastery, 9, 40, 0.75);
    }
    if (now > due.puja) {
      due.puja = now + between(11, 30);
      if (this.monastery && night < 0.7) this.at('puja', this.monastery, 4, 18, 0.4);
    }
  }

  /** Which birds there are depends on the country: woods, plains or the high desert. */
  private bird(night: boolean): void {
    const { here } = this;
    const roll = Math.random();
    if (night) {
      if (here.forest > 0.25 && here.real < 3300) this.around('owl', 40, 140, 9, 20, 0.3, between(0.92, 1.08));
      return;
    }
    if (here.dry > 0.45 || here.real > 3500) {
      if (roll < 0.62) this.around(pick(['chough0', 'chough1']), 30, 150, 28, 22, 0.32, between(0.92, 1.08));
      return;
    }
    if (here.plains > 0.5) {
      if (roll < 0.3) this.around(pick(['crow0', 'crow1', 'crow2']), 20, 110, 9, 12, 0.34, between(0.94, 1.06));
      else if (roll < 0.44) this.around('koel', 50, 170, 10, 26, 0.32, between(0.96, 1.04));
      else if (roll < 0.66) this.around(pick(['parakeet0', 'parakeet1']), 15, 90, 14, 14, 0.24, between(0.94, 1.06));
      else if (roll < 0.94) this.around(`chirps${Math.floor(Math.random() * 5)}`, 8, 32, 5, 13, 0.24, between(0.84, 0.98));
      else this.around(pick(['kite0', 'kite1']), 40, 120, 50, 28, 0.32, between(0.95, 1.05));
      return;
    }
    // Small birds stay in the woods.
    if (roll < 0.68 && Math.random() > 0.3 + here.forest) return;
    if (roll < 0.52) this.around(`chirps${Math.floor(Math.random() * 5)}`, 9, 34, 7, 14, 0.26, between(0.94, 1.06));
    else if (roll < 0.68) this.around(pick(['thrush0', 'thrush1']), 18, 60, 6, 14, 0.2, between(0.94, 1.06));
    else if (roll < 0.8 && here.real < 2700) this.around('barbet', 60, 190, 12, 14, 0.42, between(0.94, 1.06));
    else if (roll < 0.89 && here.real < 3100) this.around('cuckoo', 60, 210, 12, 14, 0.36, between(0.94, 1.06));
    else this.around(pick(['kite0', 'kite1', 'crow0', 'crow2']), 45, 130, 45, 14, 0.32, between(0.94, 1.06));
  }

  /** Plays something from anywhere around the listener, a little above the ground. */
  private around(name: string, least: number, most: number, lift: number, near: number, gain: number, rate: number): void {
    const { mixer, land, drive: { roaming } } = this;
    const { ears } = mixer;
    const [angle, reach] = [Math.random() * Math.PI * 2, between(least, most)];
    const [x, z] = [ears.x + Math.sin(angle) * reach, ears.z + Math.cos(angle) * reach];
    const w = roaming.toWorld({ x, z });
    const y = Math.max(land.smoothAt(w.x, w.z) + lift, ears.y - 40);
    mixer.onceAt(name, mixer.nature, { x, y, z }, near, { gain: gain * between(0.75, 1), rate, wet: 0.7, dull: this.hidden(w.x, y, w.z) * 0.7 });
  }

  private at(name: string, place: Vec3, lift: number, near: number, gain: number): void {
    const { x, z } = this.drive.roaming.toLocal(place);
    this.mixer.onceAt(name, this.mixer.nature, { x, y: place.y + lift, z }, near, { gain, rate: between(0.985, 1.015), wet: 0.6, dull: this.hidden(place.x, place.y + lift, place.z) * 0.6 });
  }

  /** How far hills stand between the listener and a place in the world, from 0 to 1. */
  private hidden(x: number, y: number, z: number): number {
    const { ears } = this.mixer;
    const from = this.drive.roaming.toWorld(ears);
    let deepest = 0;
    for (let t = 0.2; t < 0.9; t += 0.2) deepest = Math.max(deepest, this.land.smoothAt(from.x + (x - from.x) * t, from.z + (z - from.z) * t) - (ears.y + (y - ears.y) * t));
    return Math.min(1, deepest / 9);
  }
}

const KEYS = ['forest', 'settled', 'fields', 'plains', 'dry', 'real', 'size'] as const;
const AT: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };
