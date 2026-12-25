import type { Happening, HappeningKind } from '@switchback/sim';
import type { Vec3 } from '@switchback/world';
import type { Sounding } from '../render/scenery.ts';
import { ease, Spot, type Loop, type Mixer } from './mixer.ts';

const SPEED_OF_SOUND = 340;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const between = (a: number, b: number): number => a + (b - a) * Math.random();

interface Event {
  /** Any of these, but never the same one twice in a row. */
  readonly names: readonly string[];
  readonly near: number;
  /** Metres beyond which nobody would hear it. */
  readonly reach: number;
  readonly gain: number;
  /** How far the pitch may stray, as a share. */
  readonly spread: number;
  /** How many may sound at once, and seconds that must pass between two. */
  readonly most: number;
  readonly gap: number;
}

const takes = (name: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${name}${i}`);

const EVENTS: Readonly<Record<Exclude<HappeningKind, 'thunder'>, Event>> = {
  rockfall: { names: takes('rockfall', 2), near: 30, reach: 600, gain: 0.95, spread: 0.12, most: 2, gap: 1.2 },
  rock: { names: takes('rockHit', 3), near: 9, reach: 240, gain: 0.9, spread: 0.22, most: 4, gap: 0.05 },
  splash: { names: takes('splash', 2), near: 6, reach: 130, gain: 0.6, spread: 0.2, most: 3, gap: 0.08 },
  sheep: { names: takes('sheep', 4), near: 5, reach: 150, gain: 0.42, spread: 0.11, most: 4, gap: 0.16 },
  goat: { names: takes('goat', 3), near: 5, reach: 150, gain: 0.38, spread: 0.1, most: 3, gap: 0.2 },
  cow: { names: takes('cow', 2), near: 7, reach: 200, gain: 0.5, spread: 0.12, most: 2, gap: 1.4 },
  yak: { names: takes('yak', 2), near: 5, reach: 120, gain: 0.5, spread: 0.12, most: 2, gap: 0.9 },
  mule: { names: ['mule0'], near: 8, reach: 260, gain: 0.5, spread: 0.1, most: 1, gap: 6 },
  dog: { names: [...takes('streetDog', 2), ...takes('shepherdDog', 2)], near: 8, reach: 260, gain: 0.52, spread: 0.1, most: 3, gap: 0.4 },
  monkey: { names: takes('monkey', 2), near: 6, reach: 160, gain: 0.4, spread: 0.12, most: 3, gap: 0.3 },
  bell: { names: ['cowBell0', 'cowBell1', 'muleBell0', 'muleBell1'], near: 5, reach: 120, gain: 0.32, spread: 0.12, most: 3, gap: 0.35 },
  hooves: { names: takes('hooves', 4), near: 4, reach: 70, gain: 0.36, spread: 0.12, most: 4, gap: 0.18 },
  shout: { names: takes('shout', 3), near: 8, reach: 220, gain: 0.5, spread: 0.07, most: 2, gap: 0.8 },
  whistle: { names: takes('whistle', 2), near: 10, reach: 320, gain: 0.36, spread: 0.06, most: 1, gap: 1.6 },
};
/** Everything that is heard once shares this many voices. */
const VOICES = 14;

/** Loops of things that sound for as long as they are near. */
const LASTING: Readonly<Record<Sounding['kind'], { readonly name: string; readonly near: number; readonly reach: number; readonly gain: number }>> = {
  train: { name: 'metro', near: 16, reach: 420, gain: 0.85 },
  fire: { name: 'fire', near: 4, reach: 90, gain: 0.55 },
  prayer: { name: 'prayerFlags', near: 5, reach: 80, gain: 0.5 },
  bells: { name: 'flockBells', near: 8, reach: 170, gain: 0.6 },
  birds: { name: 'sparrows', near: 8, reach: 110, gain: 0.4 },
};
const MOST_LASTING = 8;

interface Lasting { readonly spot: Spot; readonly loop: Loop; readonly at: Vec3; pace: number; seen: number }

/** Plays what happens on and beside the road, and what goes on sounding there. */
export class HappeningVoices {
  private readonly mixer: Mixer;
  /** When each voice falls silent. */
  private readonly busy = new Map<HappeningKind, number[]>();
  private readonly latest = new Map<HappeningKind, { at: number; name: string }>();
  private readonly lasting = new Map<Sounding, Lasting>();
  private voices: number[] = [];
  private frame = 0;

  constructor(mixer: Mixer) {
    this.mixer = mixer;
  }

  update(happenings: readonly Happening[], soundings: readonly Sounding[], dt: number): void {
    this.frame++;
    for (const happening of happenings) {
      if (happening.kind === 'thunder') this.thunder(happening);
      else this.play(happening, EVENTS[happening.kind]);
    }
    if (soundings.length > 0 || this.lasting.size > 0) this.sustain(soundings, dt);
  }

  /** Everything has been given new coordinates. */
  shift(dx: number, dz: number): void {
    for (const { at } of this.lasting.values()) {
      at.x += dx;
      at.z += dz;
    }
  }

  dispose(): void {
    for (const [sounding, voice] of this.lasting) this.drop(sounding, voice);
  }

  private play({ kind, x, y, z, strength }: Happening, event: Event): void {
    const { mixer } = this;
    const { now, ears } = mixer;
    const far = Math.hypot(x - ears.x, y - ears.y, z - ears.z);
    if (far > event.reach || strength <= 0.02) return;
    const latest = this.latest.get(kind);
    if (latest && now < latest.at + event.gap) return;
    const busy = (this.busy.get(kind) ?? []).filter((until) => until > now);
    this.voices = this.voices.filter((until) => until > now);
    if (busy.length >= event.most || this.voices.length >= VOICES) return;
    let name = event.names[Math.floor(Math.random() * event.names.length)]!;
    if (name === latest?.name && event.names.length > 1) name = event.names[(event.names.indexOf(name) + 1) % event.names.length]!;
    // Bigger rocks and louder animals sound lower as well as louder.
    const rate = between(1 - event.spread, 1 + event.spread) * (kind === 'rock' || kind === 'rockfall' ? 1.22 - 0.34 * strength : 1);
    const delay = far > 25 ? far / SPEED_OF_SOUND : 0;
    const fade = clamp01((event.reach - far) / (event.reach * 0.3));
    mixer.onceAt(name, mixer.world, { x, y, z }, event.near, { gain: event.gain * (0.35 + 0.65 * clamp01(strength)) * fade * between(0.8, 1), rate, delay, wet: kind === 'rockfall' ? 0.9 : 0.55 });
    const until = now + delay + mixer.library.get(name).duration / rate;
    busy.push(until);
    this.voices.push(until);
    this.busy.set(kind, busy);
    this.latest.set(kind, { at: now, name });
  }

  /** Light is there at once, but the sound of it needs three seconds for every kilometre, and loses its edge on the way. */
  private thunder({ x, y, z, strength }: Happening): void {
    const { mixer } = this;
    const { ears } = mixer;
    const [dx, dy, dz] = [x - ears.x, y - ears.y, z - ears.z];
    const far = Math.max(1, Math.hypot(dx, dy, dz));
    const close = far < 1300;
    const name = `${close ? 'thunderNear' : 'thunderFar'}${Math.floor(Math.random() * 3)}`;
    // It is placed closer than it is, so that the browser's own fading does not swallow it, and set to the loudness that it should have.
    const at = 45 + far * 0.09;
    const place = { x: ears.x + (dx / far) * at, y: ears.y + Math.max(12, at * 0.35), z: ears.z + (dz / far) * at };
    // Rolling is denser than a crack, so for the same loudness it needs less.
    const gain = Math.min(1, 0.2 + 0.75 / (1 + (far / 750) ** 1.5)) * (close ? 1 : 0.5) * (0.5 + 0.5 * strength);
    mixer.onceAt(name, mixer.world, place, at * 1.2, { gain, rate: between(0.9, 1.06) * (1.04 - Math.min(0.16, far / 26000)), delay: far / SPEED_OF_SOUND, wet: 0.6, dull: clamp01((far - 350) / 2600) * 0.55 });
  }

  private sustain(soundings: readonly Sounding[], dt: number): void {
    const { mixer, lasting, frame } = this;
    const { ears } = mixer;
    for (const s of soundings) {
      const kind = LASTING[s.kind];
      const far = Math.hypot(s.x - ears.x, s.y - ears.y, s.z - ears.z);
      const loud = kind.gain * clamp01(s.strength) * clamp01((kind.reach - far) / (kind.reach * 0.35));
      let voice = lasting.get(s);
      if (!voice) {
        if (loud < 0.01 || lasting.size >= MOST_LASTING) continue;
        const spot = new Spot(mixer, mixer.world, kind.near, 0.3);
        spot.move(s, 0, true);
        lasting.set(s, voice = { spot, loop: mixer.loop(kind.name, spot.input, { rate: 1 }), at: { x: s.x, y: s.y, z: s.z }, pace: between(0.95, 1.05), seen: frame });
      }
      voice.seen = frame;
      const { at, spot, loop, pace } = voice;
      let rate = pace;
      if (s.kind === 'train' && dt > 1e-3) {
        const [vx, vz] = [(s.x - at.x) / dt, (s.z - at.z) / dt];
        if (Math.hypot(vx, vz) < 45) rate *= mixer.doppler(s, vx, 0, vz);
      } else if (s.kind === 'prayer') rate *= 0.86 + 0.3 * s.strength;
      const moved = s.x !== at.x || s.z !== at.z;
      at.x = s.x;
      at.y = s.y;
      at.z = s.z;
      // What stands still needs moving only now and then, for the sake of the listener.
      if (moved || (frame & 3) === 0) spot.move(s);
      loop.set(loud, rate, 0.12);
    }
    for (const [sounding, voice] of lasting) if (voice.seen !== frame) this.drop(sounding, voice);
  }

  private drop(sounding: Sounding, { spot, loop }: Lasting): void {
    this.lasting.delete(sounding);
    ease(spot.input.gain, 0, this.mixer.now, 0.08);
    loop.stop(0.3);
    window.setTimeout(() => spot.dispose(), 700);
  }
}
