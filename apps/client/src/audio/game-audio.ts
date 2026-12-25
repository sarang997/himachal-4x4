import { JourneyDrive, type Drive } from '@switchback/netcode';
import type { GameMap, Vec3 } from '@switchback/world';
import type { Happening } from '@switchback/sim';
import type { Climate, Sounding } from '../render/scenery.ts';
import type { Motion } from '../render/traffic.ts';
import { Ambience } from './ambience.ts';
import { HappeningVoices } from './happening-voices.ts';
import { JourneyAmbience } from './journey-ambience.ts';
import type { Library } from './library.ts';
import { Mixer, type Loop } from './mixer.ts';
import { shelter } from './shelter.ts';
import { TrafficVoices } from './traffic-voices.ts';
import { TruckVoice } from './truck-voice.ts';

export interface AudioFrame {
  readonly drive: Drive;
  /** Where the camera is, and the way it looks. */
  readonly eye: Vec3;
  readonly look: Vec3;
  readonly rides: readonly Motion[];
  /** Metres inside a tunnel mouth, or below zero outside. */
  readonly tunnel: number;
  readonly handbrake: boolean;
  readonly dt: number;
  /** What the sky is doing, what has just happened nearby, and what sounds all the time. */
  readonly climate: Climate;
  readonly happenings: readonly Happening[];
  readonly soundings: readonly Sounding[];
}

export interface AudioSettings { volume: number; muted: boolean }

const KEY = 'switchback.sound';
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Reads what the player chose last time. Anything odd in storage counts as nothing. */
function recall(): AudioSettings {
  try {
    const { volume, muted } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AudioSettings>;
    return { volume: typeof volume === 'number' && Number.isFinite(volume) ? clamp01(volume) : 0.8, muted: muted === true };
  } catch {
    return { volume: 0.8, muted: false };
  }
}

/**
 * Opens the sound device, silent until the player presses something. It can hold the page up for a fifth of a second, so
 * this belongs behind the loading screen.
 */
export function openAudio(): AudioContext | null {
  try {
    return new AudioContext({ latencyHint: 'interactive' });
  } catch {
    return null;
  }
}

/**
 * Everything that can be heard. It only listens: nothing in the simulation depends on it, and a browser that cannot play
 * sound simply stays quiet. It starts once the player has pressed something, which is also when browsers allow it.
 */
export class GameAudio {
  readonly settings = recall();
  onChange: ((settings: Readonly<AudioSettings>) => void) | null = null;
  private readonly map: GameMap;
  private readonly context: AudioContext | null;
  private mixer: Mixer | null = null;
  private ambience: Ambience | null = null;
  private country: JourneyAmbience | null = null;
  private happenings: HappeningVoices | null = null;
  private traffic: TrafficVoices | null = null;
  private readonly trucks = new Map<number, TruckVoice>();
  private readonly hidden = new Map<number, number>();
  private drive: Drive | null = null;
  private barrels: { x: number; y: number; z: number; speed: number }[] = [];
  private winch: Loop | null = null;
  private cable = 0;
  private gate = -1;
  private count = -1;
  private finished = false;
  private inside = 0;
  /** Whether the player has pressed anything yet. */
  private woken = false;

  constructor(map: GameMap, library: Promise<Library>, context: AudioContext | null) {
    this.map = map;
    this.context = context;
    if (!context) return;
    library.then((sounds) => {
      const mixer = new Mixer(context, sounds);
      // A map with a moving window has no list of what stands where, so its surroundings are worked out along the way.
      if (!map.roaming) this.ambience = new Ambience(mixer, map);
      this.traffic = new TrafficVoices(mixer, map);
      this.mixer = mixer;
      this.apply(0.5);
    }).catch((error: unknown) => console.warn('Sound could not be prepared, so the game is silent.', error));
    // A browser that trusts this page would play at once, but nothing is to be heard before the player does something.
    context.suspend().then(() => { if (this.woken) this.start(); }, () => undefined);
    const wake = (): void => this.start();
    for (const type of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(type, wake, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) context.suspend().catch(() => undefined);
      else if (this.woken) this.start();
    });
  }

  /** True once sound is running. */
  get playing(): boolean {
    return this.mixer !== null && this.context?.state === 'running';
  }

  /** The mixer, for tests that listen in. */
  get output(): Mixer | null {
    return this.mixer;
  }

  /** Lets the sound be heard. Browsers only allow that after a key press or a click. */
  start(): void {
    this.woken = true;
    if (this.context?.state === 'suspended' && !document.hidden) this.context.resume().catch(() => undefined);
  }

  setVolume(volume: number): void {
    this.settings.volume = clamp01(volume);
    this.settings.muted = this.settings.volume === 0;
    this.changed();
  }

  toggleMute(): void {
    this.settings.muted = !this.settings.muted;
    if (!this.settings.muted && this.settings.volume === 0) this.settings.volume = 0.5;
    this.changed();
  }

  update(frame: AudioFrame): void {
    const { mixer } = this;
    if (!mixer || this.context?.state !== 'running') return;
    const { drive, eye, look, rides, dt } = frame;
    if (drive !== this.drive) this.follow(drive);
    this.inside += (clamp01((frame.tunnel + 1) / 5) - this.inside) * (1 - Math.exp(-7 * dt));
    mixer.setPlace(this.inside < 0.004 ? 0 : this.inside);
    const own = drive.actors.get(drive.slot);
    const speed = own ? { x: own.state[7]!, y: own.state[8]!, z: own.state[9]! } : { x: 0, y: 0, z: 0 };
    mixer.listen(eye, look, speed);

    for (const [slot, voice] of this.trucks) {
      if (drive.actors.has(slot)) continue;
      voice.dispose();
      this.trucks.delete(slot);
    }
    for (const actor of drive.actors.values()) {
      const mine = actor === own;
      let voice = this.trucks.get(actor.slot);
      if (!voice) this.trucks.set(actor.slot, voice = new TruckVoice(mixer, this.map, mine));
      const { position: p, rotation: q } = actor.pose;
      let hidden = 0;
      if (!mine) {
        hidden = this.hidden.get(actor.slot) ?? 0;
        hidden += (shelter(this.map, eye, p) - hidden) * (1 - Math.exp(-5 * dt));
        this.hidden.set(actor.slot, hidden);
      }
      const [fx, fz] = [2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)];
      const [dx, dz] = [eye.x - p.x, eye.z - p.z];
      voice.update(actor, (dx * fx + dz * fz) / Math.max(1, Math.hypot(dx, dz)), hidden, dt);
      if (mine) voice.handbrake(frame.handbrake);
    }
    this.traffic!.update(rides, own ? { position: own.pose.position, velocity: speed } : null, dt);
    this.ambience?.update(dt);
    this.country?.update(frame.climate, this.inside, dt);
    this.happenings?.update(frame.happenings, frame.soundings, dt);
    this.knockBarrels(drive, dt);
    this.haul(drive, dt);
    this.announce(drive);
  }

  /** The world has been given a new middle, and everything in it new coordinates. */
  shift(dx: number, dz: number): void {
    this.mixer?.shift(dx, dz);
    this.ambience?.shift(dx, dz);
    this.happenings?.shift(dx, dz);
    for (const b of this.barrels) {
      b.x += dx;
      b.z += dz;
    }
  }

  /** Forgets one drive and takes up another. */
  private follow(drive: Drive): void {
    this.drive = drive;
    for (const voice of this.trucks.values()) voice.dispose();
    this.trucks.clear();
    this.hidden.clear();
    this.country?.dispose();
    this.happenings?.dispose();
    this.country = drive instanceof JourneyDrive ? new JourneyAmbience(this.mixer!, drive) : null;
    this.happenings = drive instanceof JourneyDrive ? new HappeningVoices(this.mixer!) : null;
    this.barrels = [];
    this.gate = this.count = -1;
    this.finished = drive.expedition.result !== null;
  }

  /** Barrels ring when something sends them flying, or when they land. */
  private knockBarrels(drive: Drive, dt: number): void {
    const { mixer } = this;
    drive.barrels.forEach(({ position: p }, i) => {
      const last = this.barrels[i];
      if (!last) {
        this.barrels[i] = { x: p.x, y: p.y, z: p.z, speed: 0 };
        return;
      }
      const moved = Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z);
      const speed = dt > 1e-3 && moved < 3 ? moved / dt : 0;
      const jolt = Math.abs(speed - last.speed);
      if (jolt > 1.1 && moved < 3 && dt < 0.1) mixer!.onceAt(`barrel${i % 2}`, mixer!.world, p, 5, { gain: Math.min(0.9, 0.12 + jolt * 0.12), rate: 0.92 + Math.random() * 0.16 });
      Object.assign(last, { x: p.x, y: p.y, z: p.z, speed });
    });
  }

  /** The winch whirrs as it takes in rope, and labours when the rope is tight. */
  private haul({ tow, actors }: Drive, dt: number): void {
    const puller = tow?.attached ? actors.get(tow.puller) : undefined;
    if (!tow || !puller) {
      this.winch?.stop();
      this.winch = null;
      this.cable = 0;
      return;
    }
    const taking = this.cable > 0 && dt > 1e-3 ? (this.cable - tow.length) / dt : 0;
    this.cable = tow.length;
    this.winch ??= this.mixer!.loop('winch', this.mixer!.world);
    const strain = clamp01(tow.tension / 16000);
    const { position: p } = puller.pose;
    const near = 6 / Math.max(6, Math.hypot(p.x - this.mixer!.ears.x, p.y - this.mixer!.ears.y, p.z - this.mixer!.ears.z));
    this.winch.set(taking > 0.02 ? (0.2 + 0.22 * strain) * near : 0, 1.12 - 0.34 * strain, 0.07);
  }

  /** Small signals for the timed run: the countdown, each gate, and the finish. */
  private announce(drive: Drive): void {
    const { mixer } = this;
    const { expedition: run, truck, tick } = drive;
    const play = (name: string, gain = 0.5): void => mixer!.once(name, mixer!.interface, { gain });
    if (run.phase === 'countdown') {
      const left = Math.ceil((run.start - tick) / 60);
      if (left !== this.count && left > 0) play('tick');
      this.count = left;
    } else {
      if (this.count > 0 && run.phase === 'running') play('go');
      this.count = -1;
    }
    const gate = truck?.progress.checkpoint ?? -1;
    if (this.gate >= 0 && gate > this.gate) play('gate', 0.4);
    this.gate = gate;
    if (run.result && !this.finished) play('finish', 0.55);
    this.finished = run.result !== null;
  }

  private changed(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.settings));
    } catch {
      // Private windows may refuse to store anything. The setting still holds for this visit.
    }
    this.apply(0.06);
    this.onChange?.(this.settings);
  }

  private apply(time: number): void {
    this.mixer?.setVolume(this.settings.muted ? 0 : this.settings.volume, time);
  }
}

