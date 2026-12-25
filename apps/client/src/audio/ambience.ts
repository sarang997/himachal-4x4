import { heightAt, type GameMap, type ModelName, type Vec3 } from '@switchback/world';
import { ease, Spot, type Loop, type Mixer } from './mixer.ts';
import { shelter } from './shelter.ts';

/** Metres along each side of a cell in the count of trees. */
const CELL = 24;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const between = (a: number, b: number): number => a + (b - a) * Math.random();
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

/** Something beside the road that can be heard. */
interface Site {
  readonly models: readonly ModelName[];
  /** Plays all the time while someone is near. */
  readonly loop?: string;
  /** One of these plays now and then, after a wait of so many seconds. */
  readonly once?: readonly string[];
  readonly every?: readonly [number, number];
  /** Furthest distance at which it is worth playing, distance of full loudness, loudness, and height above the ground. */
  readonly reach: number;
  readonly near: number;
  readonly gain: number;
  readonly lift: number;
}

const SITES: readonly Site[] = [
  { models: ['temple'], once: ['templeBell'], every: [16, 42], reach: 320, near: 14, gain: 0.7, lift: 3 },
  { models: ['dhaba'], loop: 'kitchen', reach: 60, near: 5, gain: 0.5, lift: 1 },
  { models: ['dhaba'], once: ['flute'], every: [14, 45], reach: 130, near: 8, gain: 0.2, lift: 1.4 },
  { models: ['dhaba', 'house_b'], once: ['cooker'], every: [28, 80], reach: 90, near: 5, gain: 0.26, lift: 1.2 },
  { models: ['cow', 'cow_lying'], once: ['cowBell0', 'cowBell1'], every: [4, 15], reach: 110, near: 5, gain: 0.32, lift: 0.9 },
  { models: ['house_a', 'house_b', 'house_c'], once: ['crow0', 'crow1', 'crow2'], every: [9, 30], reach: 190, near: 9, gain: 0.34, lift: 9 },
  { models: ['flags', 'temple'], loop: 'flags', reach: 42, near: 4, gain: 0.3, lift: 3 },
];

interface Presence {
  readonly site: Site;
  readonly places: readonly Vec3[];
  spot: Spot | null;
  loop: Loop | null;
  at: Vec3 | null;
  next: number;
}

/** Wind, water, birds and the life of the villages, all worked out from where the listener is. */
export class Ambience {
  private readonly mixer: Mixer;
  private readonly map: GameMap;
  private readonly trees = new Map<number, number>();
  private readonly water: Vec3[] = [];
  private readonly wind: readonly Loop[];
  private readonly insects: Loop;
  private readonly streams: readonly { spot: Spot; loop: Loop; at: Vec3; away: number }[];
  private readonly sites: readonly Presence[];
  private nextBird: number;
  private looked = 0;
  private forest = 0;
  private gust = Math.random() * 100;

  constructor(mixer: Mixer, map: GameMap) {
    this.mixer = mixer;
    this.map = map;
    for (const p of map.props) if (p.kind === 'tree') this.trees.set(cell(p.position.x, p.position.z), (this.trees.get(cell(p.position.x, p.position.z)) ?? 0) + 1);
    const half = map.size / 2;
    for (let x = -half + 4; x < half; x += 8) {
      for (let z = -half + 4; z < half; z += 4) {
        const level = map.waterLevelAt(x, z);
        if (level > -Infinity && heightAt(map, x, z) < level - 0.15) this.water.push({ x, y: level, z });
      }
    }
    // The same wind reaches each ear at a different moment, which makes it surround the listener.
    this.wind = [-0.75, 0.75].map((pan) => {
      const side = new StereoPannerNode(mixer.context, { pan });
      side.connect(mixer.nature);
      return mixer.loop('pineWind', side);
    });
    this.insects = mixer.loop('crickets', mixer.nature);
    this.streams = this.water.length === 0 ? [] : [0, 1].map(() => {
      const spot = new Spot(mixer, mixer.nature, 7, 0.12);
      return { spot, loop: mixer.loop('creek', spot.input), at: { ...this.water[0]! }, away: Infinity };
    });
    const { now } = mixer;
    this.sites = SITES.map((site) => ({
      site, spot: null, loop: null, at: null, next: now + between(1, (site.every?.[1] ?? 8) * 0.6),
      places: (map.roadside ?? []).filter((p) => site.models.includes(p.model)).map((p) => ({ x: p.x, y: p.y + site.lift, z: p.z })),
    }));
    this.nextBird = now + between(1, 3);
  }

  update(dt: number): void {
    const { mixer } = this;
    const { now, ears } = mixer;
    this.gust += dt;
    if ((this.looked -= dt) < 0) {
      this.looked = 0.4;
      this.lookAround();
    }
    // Two slow swells that never quite repeat, and a stronger wind up high.
    const swell = 0.62 + 0.25 * Math.sin(this.gust * 0.21) + 0.2 * Math.sin(this.gust * 0.073 + 2);
    const high = clamp01((ears.y - 20) / 90);
    this.wind.forEach((loop, i) => loop.set(swell * (0.09 + 0.2 * this.forest + 0.2 * high) * (i === 0 ? 1 : 0.94), 0.9 + 0.1 * high + i * 0.03, 0.5));
    this.insects.set(0.12 * (1 - this.forest * 0.7) * (1 - high * 0.6), 1, 0.5);
    for (const stream of this.streams) {
      stream.spot.move(stream.at, 0);
      stream.loop.set(stream.away < 150 ? 0.62 : 0, 1, 0.4);
    }
    if (now > this.nextBird) this.callBird(now);
    for (const presence of this.sites) this.attend(presence, now);
  }

  /** Moves whatever is being heard along with the world. */
  shift(dx: number, dz: number): void {
    for (const at of [...this.streams.map((s) => s.at), ...this.sites.flatMap((s) => (s.at ? [s.at] : []))]) {
      at.x += dx;
      at.z += dz;
    }
  }

  dispose(): void {
    for (const loop of [...this.wind, this.insects, ...this.streams.map((s) => s.loop)]) loop.stop();
    for (const { spot } of this.streams) spot.dispose();
    for (const presence of this.sites) this.leave(presence);
  }

  /** Counts the trees around, and finds the two nearest pieces of the creek that are well apart. */
  private lookAround(): void {
    const { ears } = this.mixer;
    let count = 0;
    for (const dx of [-CELL, 0, CELL]) for (const dz of [-CELL, 0, CELL]) count += this.trees.get(cell(ears.x + dx, ears.z + dz)) ?? 0;
    this.forest += (clamp01(count / 70) - this.forest) * 0.3;
    const gap = (p: Vec3): number => Math.hypot(p.x - ears.x, p.y - ears.y, p.z - ears.z);
    let first: Vec3 | null = null;
    this.streams.forEach((stream) => {
      let best: Vec3 | null = null;
      let least = Infinity;
      for (const p of this.water) {
        const d = gap(p);
        if (d < least && (!first || Math.hypot(p.x - first.x, p.z - first.z) > 15)) [best, least] = [p, d];
      }
      if (!best) return;
      // Slides along the bank rather than jumping from place to place.
      const far = Math.hypot(best.x - stream.at.x, best.z - stream.at.z);
      const k = far > 60 ? 1 : 0.4;
      stream.at.x += (best.x - stream.at.x) * k;
      stream.at.y += (best.y - stream.at.y) * k;
      stream.at.z += (best.z - stream.at.z) * k;
      stream.away = least;
      first ??= best;
    });
  }

  /** Birds call from the trees around, some close by and some right across the valley. */
  private callBird(now: number): void {
    const { mixer, map, forest } = this;
    const { ears } = mixer;
    this.nextBird = now + between(1.4, 6.5) * (1.7 - forest);
    const angle = Math.random() * Math.PI * 2;
    const roll = Math.random();
    const [name, near, far, lift, gain] = roll < 0.52 ? [`chirps${Math.floor(Math.random() * 5)}`, 9, 34, 7, 0.26] as const
      : roll < 0.68 ? [pick(['thrush0', 'thrush1']), 18, 60, 6, 0.2] as const
        : roll < 0.8 ? ['barbet', 60, 190, 12, 0.42] as const
          : roll < 0.9 ? ['cuckoo', 60, 210, 12, 0.36] as const
            : [pick(['kite0', 'kite1']), 45, 130, 55, 0.34] as const;
    // Small birds stay in the woods.
    if (roll < 0.68 && Math.random() > 0.25 + forest) return;
    const reach = between(near, far);
    const [x, z] = [ears.x + Math.sin(angle) * reach, ears.z + Math.cos(angle) * reach];
    const position = { x, y: Math.max(heightAt(map, x, z) + lift, ears.y - 30), z };
    mixer.onceAt(name, mixer.nature, position, 14, { gain, rate: between(0.94, 1.06), wet: 0.8, dull: shelter(map, ears, position) * 0.7 });
  }

  private attend(presence: Presence, now: number): void {
    const { site, places } = presence;
    const { mixer, map } = this;
    const { ears } = mixer;
    let at: Vec3 | null = null;
    let away = site.reach;
    for (const p of places) {
      const d = Math.hypot(p.x - ears.x, p.y - ears.y, p.z - ears.z);
      if (d < away) [at, away] = [p, d];
    }
    if (site.loop) {
      if (!at) return this.leave(presence);
      if (!presence.spot || presence.at !== at) {
        this.leave(presence);
        presence.spot = new Spot(mixer, mixer.nature, site.near, 0.15);
        presence.spot.move(at, 0, true);
        presence.loop = mixer.loop(site.loop, presence.spot.input);
        presence.at = at;
      }
      // Fades to nothing at the edge of its reach, so that starting and stopping go unnoticed.
      presence.loop!.set(site.gain * clamp01((1 - away / site.reach) * 4), 1, 0.2);
      presence.spot.move(at, 0);
      return;
    }
    if (now < presence.next || !site.once || !site.every) return;
    presence.next = now + between(...site.every);
    if (!at) return;
    // Any of them may speak up, not only the nearest.
    const heard = places.filter((p) => Math.hypot(p.x - ears.x, p.z - ears.z) < site.reach);
    const from = pick(heard.length > 0 ? heard : [at]);
    mixer.onceAt(pick(site.once), mixer.nature, from, site.near, { gain: site.gain * between(0.75, 1), rate: between(0.97, 1.03), wet: 0.6, dull: shelter(map, ears, from) * 0.8 });
  }

  private leave(presence: Presence): void {
    const { spot } = presence;
    if (!spot) return;
    ease(spot.input.gain, 0, this.mixer.now, 0.05);
    presence.loop?.stop(0.2);
    window.setTimeout(() => spot.dispose(), 500);
    presence.spot = presence.loop = presence.at = null;
  }
}

const cell = (x: number, z: number): number => Math.round(x / CELL) * 1000 + Math.round(z / CELL);
