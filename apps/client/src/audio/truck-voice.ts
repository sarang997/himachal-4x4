import type { Actor } from '@switchback/netcode';
import { stateSpeed, TUNING, WHEEL_STRIDE, X } from '@switchback/sim';
import { Surface, type GameMap, type SurfaceId, type Vec3 } from '@switchback/world';
import { TREAD_SPEED } from './textures.ts';
import { EngineVoice } from './engine-voice.ts';
import { ease, Spot, type Loop, type Mixer } from './mixer.ts';

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
const RPM = 60 / (2 * Math.PI);
const { travel, droopLength } = TUNING.suspension;
const BOTTOM = droopLength - travel;

type Ground = 'gravel' | 'tarmac' | 'grass' | 'mud' | 'water' | 'rock';
const GROUND: Readonly<Record<SurfaceId, Ground>> = {
  [Surface.Gravel]: 'gravel', [Surface.Grass]: 'grass', [Surface.Mud]: 'mud', [Surface.Bog]: 'mud', [Surface.Water]: 'water', [Surface.Timber]: 'rock', [Surface.Rock]: 'rock', [Surface.Tarmac]: 'tarmac',
  [Surface.Soil]: 'grass', [Surface.Sand]: 'gravel', [Surface.Snow]: 'grass', [Surface.Slush]: 'water', [Surface.WetTarmac]: 'tarmac', [Surface.Ice]: 'tarmac',
};
const LOOPS = ['gravelCrunch', 'gravelRoar', 'tarmacRoar', 'treadHum', 'grassSwish', 'mudSquelch', 'waterSplash', 'squeal'] as const;
/** Heard only from the player's own truck. */
const CLOSE = ['stonePings', 'windRush', 'rattle'] as const;
type LoopName = (typeof LOOPS)[number] | (typeof CLOSE)[number];

/** Everything that one truck sounds like: engine, turbo, gears, tyres, springs, knocks and horn. */
export class TruckVoice {
  private readonly mixer: Mixer;
  private readonly map: GameMap;
  private readonly out: AudioNode;
  private readonly spot: Spot | null;
  private readonly tone: BiquadFilterNode;
  private readonly engine: EngineVoice;
  private readonly loops = new Map<LoopName, Loop>();
  private readonly whistle: { source: OscillatorNode; level: GainNode } | null;
  private readonly whine: { source: OscillatorNode; level: GainNode } | null;
  private readonly ground: Record<Ground, number> = { gravel: 0, tarmac: 0, grass: 0, mud: 0, water: 0, rock: 0 };
  private readonly lengths = [0, 0, 0, 0];
  private readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  private horn: Loop | null = null;
  private load = 0;
  private boost = 0;
  private shake = 0;
  private slide = 0;
  private gear = 0;
  private low = 0;
  private direction = 1;
  private pressed = false;
  private held = false;
  private jumps = -1;
  private wet = 0;
  private quietUntil = 0;
  private scraped = 0;
  private hunting = Math.random() * 10;

  /** `own` is the truck that the player drives. Others are heard from where they are. */
  constructor(mixer: Mixer, map: GameMap, own: boolean) {
    const { context } = mixer;
    this.mixer = mixer;
    this.map = map;
    this.spot = own ? null : new Spot(mixer, mixer.world, 6.5, 0.35);
    this.out = this.spot?.input ?? mixer.own;
    this.tone = new BiquadFilterNode(context, { type: 'highshelf', frequency: 1100, gain: 0 });
    this.tone.connect(this.out);
    this.engine = new EngineVoice(mixer, 'truck', this.tone, TUNING.engine.idleRpm);
    for (const name of own ? [...LOOPS, ...CLOSE] : LOOPS) this.loops.set(name, mixer.loop(name, this.out));
    const tonal = (type: OscillatorType, frequency: number): { source: OscillatorNode; level: GainNode } => {
      const source = new OscillatorNode(context, { type, frequency });
      const level = new GainNode(context, { gain: 0 });
      source.connect(level).connect(this.out);
      source.start();
      return { source, level };
    };
    this.whistle = own ? tonal('sine', 3000) : null;
    this.whine = own ? tonal('triangle', 200) : null;
  }

  /** `facing` is 1 when seen from in front of the truck and -1 from behind it. `hidden` is how far hills are in the way. */
  update(actor: Actor, facing: number, hidden: number, dt: number): void {
    const { state: s, pose } = actor;
    const { mixer } = this;
    const { now } = mixer;
    const { position } = pose;
    const speed = stateSpeed(s);
    const pace = Math.hypot(s[7]!, s[9]!);
    const moved = actor.jumps !== this.jumps;
    this.jumps = actor.jumps;

    let pitch = 1;
    let level = 1;
    if (this.spot) {
      this.spot.move(position, hidden, moved);
      pitch = mixer.doppler(position, s[7]!, s[8]!, s[9]!);
      level = 1 - 0.55 * hidden;
    }

    // Engine.
    const throttle = s[X.direction] === -1 ? s[X.brake]! : s[X.throttle]!;
    const rpm = Math.max(500, s[X.engine]! * RPM);
    const shifting = s[X.shiftTimer]! > 0;
    this.load += ((shifting ? 0.15 : throttle) - this.load) * damp(shifting ? 26 : 13, dt);
    this.boost += (throttle * clamp01((rpm - 1250) / 1500) - this.boost) * damp(throttle > this.boost ? 2.6 : 4.5, dt);
    this.hunting += dt;
    // An idling diesel is never perfectly steady.
    const idle = clamp01(1 - (rpm - 800) / 500);
    const hunt = 1 + (0.006 * idle + 0.0015) * (Math.sin(this.hunting * 5.3) + Math.sin(this.hunting * 8.9 + 1));
    const revs = clamp01((rpm - 750) / 3600);
    this.engine.set(rpm * hunt, this.load, level * (0.21 + 0.2 * revs + 0.42 * this.load * (0.5 + 0.5 * revs)), pitch);
    ease(this.tone.gain, facing * 3.5 - 0.5, now, 0.08);
    if (this.whistle) {
      ease(this.whistle.source.frequency, 2700 + 5200 * this.boost + rpm * 0.35, now, 0.05);
      ease(this.whistle.level.gain, 0.011 * this.boost ** 1.6, now, 0.05);
    }
    if (this.whine) {
      // The transfer case sings in low range, and the axles hum along with the wheels.
      const lowRange = s[X.lowRange]! > 0.5;
      const turns = Math.abs(speed) / (2 * Math.PI * TUNING.tyreRadius);
      ease(this.whine.source.frequency, Math.min(1900, Math.max(30, turns * (lowRange ? 118 : 41))), now, 0.04);
      ease(this.whine.level.gain, clamp01(Math.abs(speed) / 2.5) * (0.3 + 0.7 * this.load) * (lowRange ? 0.034 : 0.012), now, 0.06);
    }

    this.roll(actor, pace, speed, level, dt);
    if (moved) this.quietUntil = now + 0.25;
    else if (now > this.quietUntil) this.knocks(actor, position, pace, dt);
    this.controls(s, throttle);
    this.sound(actor.horn, level);
    this.velocity.x = s[7]!;
    this.velocity.y = s[8]!;
    this.velocity.z = s[9]!;
  }

  dispose(): void {
    this.engine.stop();
    this.horn?.stop();
    for (const loop of this.loops.values()) loop.stop();
    const { now } = this.mixer;
    for (const part of [this.whistle, this.whine]) part?.source.stop(now + 0.2);
    window.setTimeout(() => {
      this.tone.disconnect();
      this.whistle?.level.disconnect();
      this.whine?.level.disconnect();
      this.spot?.dispose();
    }, 400);
  }

  /** Tyres on whatever is under them, and air over the roof. */
  private roll(actor: Actor, pace: number, speed: number, level: number, dt: number): void {
    const { ground, loops } = this;
    for (const key of Object.keys(ground) as Ground[]) ground[key] = 0;
    let slide = 0;
    let scrub = 0;
    let quick = 0;
    actor.pose.wheels.forEach((_, i) => {
      const k = X.wheels + i * WHEEL_STRIDE;
      const wheel = actor.truck?.wheels[i];
      const length = actor.state[k]!;
      const contact = wheel ? wheel.contact : length < droopLength - 0.004;
      quick += Math.min(9, actor.state[k + 1]! ** 2);
      if (!contact) return;
      const { position: p } = actor.pose;
      ground[GROUND[wheel ? wheel.surface : this.map.surfaceAt(p.x, p.z)]] += 0.25;
      const spin = Math.abs(actor.state[k + 2]! * TUNING.tyreRadius - speed);
      slide += Math.min(12, spin) / 4;
      // Slip above 1 is a tyre past its best, sideways as well as along.
      if (wheel) scrub += clamp01((wheel.slip - 1.05) / 1.6) / 4;
      else scrub += clamp01((spin - 1.5) / 4) / 4;
    });
    this.slide += (slide - this.slide) * damp(14, dt);
    this.shake += (Math.sqrt(quick / 4) - this.shake) * damp(9, dt);
    const { slide: s, shake } = this;
    const loose = ground.gravel + ground.rock * 0.35;
    const spun = clamp01((s - 0.4) / 6);
    const set = (name: LoopName, gain: number, rate: number): void => loops.get(name)?.set(gain * level, rate);
    set('gravelCrunch', loose * clamp01(pace / 2.2) * clamp01(1.25 - pace / 15) * 0.42, 0.72 + 0.045 * pace);
    set('gravelRoar', loose * clamp01(clamp01((pace - 2.5) / 17) * 0.52 + spun * 0.5), 0.7 + 0.021 * Math.min(26, pace + s * 0.7));
    set('tarmacRoar', (ground.tarmac + ground.rock * 0.7) * clamp01(pace / 23) ** 1.2 * 0.58, 0.74 + 0.016 * pace);
    set('treadHum', (ground.tarmac + ground.rock * 0.6 + loose * 0.1) * clamp01(pace / 17) * 0.3, Math.max(0.08, Math.min(2.6, pace / TREAD_SPEED)));
    set('grassSwish', ground.grass * (clamp01(pace / 11) * 0.5 + spun * 0.3), 0.7 + 0.022 * (pace + s * 0.5));
    set('mudSquelch', ground.mud * (clamp01(pace / 4) * 0.5 + spun * 0.6), 0.66 + 0.035 * Math.min(18, pace + s * 0.7));
    set('waterSplash', ground.water * (clamp01(pace / 5) * 0.75 + spun * 0.3), 0.72 + 0.026 * pace);
    set('squeal', ground.tarmac * clamp01(pace / 3.5 + s / 6) * clamp01(scrub * 1.7) * 0.42, 0.88 + 0.12 * clamp01(pace / 20) + 0.08 * clamp01(scrub));
    set('stonePings', ground.gravel * clamp01((pace - 4) / 14 + spun * 0.8) * 0.55, 0.85 + 0.012 * pace);
    set('windRush', clamp01(pace / 27) ** 1.9 * 0.85, 0.7 + 0.018 * pace);
    set('rattle', clamp01((shake - 0.09) / 1.1) ** 0.85 * 0.62, 0.9 + 0.12 * clamp01(shake));

    const wet = ground.water;
    if (wet > 0 && this.wet === 0 && pace > 2.2) this.mixer.once('plunge', this.out, { gain: level * clamp01(pace / 11) * 0.8, rate: 1.1 - pace * 0.012 });
    this.wet = wet;
  }

  /** Sudden changes in how the truck moves, which must have made a noise. */
  private knocks(actor: Actor, position: Vec3, pace: number, dt: number): void {
    const { state: s } = actor;
    const { mixer } = this;
    const { now } = mixer;
    const any = (name: string, count: number): string => `${name}${Math.floor(Math.random() * count)}`;
    // Tyres can only change the speed so fast. Anything beyond that was the bodywork.
    const blow = Math.hypot(s[7]! - this.velocity.x, s[9]! - this.velocity.z) - 0.45 - 13 * Math.min(dt, 0.05);
    if (blow > 0) {
      const hard = clamp01(blow / 5);
      if (blow > 1.1) mixer.once(any('crash', 3), this.out, { gain: 0.35 + 0.75 * hard, rate: 1.12 - 0.22 * hard });
      else mixer.once(any('thump', 3), this.out, { gain: 0.3 + 0.3 * blow, rate: 1.15 });
      if (pace > 1.5 && now > this.scraped) {
        this.scraped = now + 0.5;
        mixer.once(any('scrape', 2), this.out, { gain: 0.16 + 0.3 * hard, rate: 0.9 + 0.2 * Math.random(), delay: 0.03 });
      }
      this.quietUntil = now + 0.09;
      return;
    }
    let dropped = 0;
    for (let i = 0; i < 4; i++) {
      const k = X.wheels + i * WHEEL_STRIDE;
      const [length, before] = [s[k]!, this.lengths[i]!];
      const closing = -s[k + 1]!;
      if (length < BOTTOM + 0.05 && before >= BOTTOM + 0.05 && closing > 0.5) dropped = Math.max(dropped, clamp01(closing / 2.8));
      else if (closing > 1.25 && before - length > 0.012 && GROUND[this.map.surfaceAt(position.x, position.z)] !== 'water') dropped = Math.max(dropped, clamp01((closing - 1) / 5) * 0.6);
      this.lengths[i] = length;
    }
    if (dropped > 0.04) {
      mixer.once(any('thump', 3), this.out, { gain: 0.18 + 0.75 * dropped, rate: 1.12 - 0.2 * dropped + 0.08 * Math.random() });
      if (dropped > 0.3) mixer.once(any('knock', 3), this.out, { gain: 0.25 * dropped, rate: 0.8 + 0.4 * Math.random(), delay: 0.012 });
      this.quietUntil = now + 0.1;
    }
  }

  /** Clunks that follow from what the driver and the gearbox do. */
  private controls(s: Float32Array, throttle: number): void {
    const { mixer, out } = this;
    const [gear, low, direction] = [s[X.gear]!, s[X.lowRange]!, s[X.direction]!];
    if (this.gear !== 0) {
      if (low !== this.low) mixer.once('range', out, { gain: 0.6 });
      else if (direction !== this.direction) mixer.once('shift0', out, { gain: 0.5, rate: 0.86 });
      else if (gear !== this.gear) mixer.once(gear > this.gear ? 'shift0' : 'shift1', out, { gain: 0.2 + 0.18 * this.load, rate: 0.95 + 0.1 * Math.random() });
      if (this.pressed && throttle < 0.3) {
        this.pressed = false;
        if (this.boost > 0.42) mixer.once('blowOff', out, { gain: 0.24 * this.boost, rate: 0.9 + 0.2 * Math.random() });
      }
    }
    if (throttle > 0.7) this.pressed = true;
    this.gear = gear;
    this.low = low;
    this.direction = direction;
  }

  /** The ratchet of the handbrake, for the driver's own hand only. */
  handbrake(on: boolean): void {
    if (on && !this.held) this.mixer.once('handbrake', this.out, { gain: 0.24 });
    this.held = on;
  }

  private sound(on: boolean, level: number): void {
    if (on && !this.horn) {
      this.horn = this.mixer.loop('hornOwn', this.out);
      this.horn.set(0.42 * level, 1, 0.006);
    } else if (!on && this.horn) {
      this.horn.stop(0.05);
      this.horn = null;
    }
  }
}
