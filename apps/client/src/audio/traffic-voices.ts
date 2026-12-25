import type { VehicleName } from '@switchback/sim';
import type { GameMap, Vec3 } from '@switchback/world';
import type { Motion } from '../render/traffic.ts';
import type { EngineName } from './bank.ts';
import { EngineVoice } from './engine-voice.ts';
import { Spot, type Loop, type Mixer } from './mixer.ts';
import { shelter } from './shelter.ts';

interface Kind {
  readonly engine: EngineName;
  /** Lowest and highest engine speed, and the road speed in m/s at which each gear reaches the highest. */
  readonly idle: number;
  readonly top: number;
  readonly gears: readonly number[];
  readonly loud: number;
  readonly pitch: number;
  /** Metres within which it is at its loudest. */
  readonly near: number;
  readonly tyres: number;
}

const KINDS: Readonly<Record<VehicleName, Kind>> = {
  bus: { engine: 'lorry', idle: 560, top: 2050, gears: [2.9, 5.4, 8.8, 13.5, 20], loud: 0.95, pitch: 0.92, near: 7, tyres: 0.34 },
  lorry: { engine: 'lorry', idle: 580, top: 2200, gears: [2.3, 4.4, 7.4, 11.6, 18], loud: 1, pitch: 1, near: 7, tyres: 0.34 },
  jeep: { engine: 'jeep', idle: 780, top: 3200, gears: [4.4, 8, 12.6, 19, 27], loud: 0.62, pitch: 1, near: 5, tyres: 0.24 },
  pickup: { engine: 'jeep', idle: 760, top: 3000, gears: [4.4, 8.2, 13, 19.5, 28], loud: 0.66, pitch: 0.93, near: 5, tyres: 0.25 },
  car: { engine: 'car', idle: 860, top: 4000, gears: [5.6, 10.4, 16, 23, 31], loud: 0.36, pitch: 1, near: 5, tyres: 0.24 },
  bike: { engine: 'bike', idle: 980, top: 3700, gears: [5, 9, 13.6, 19, 26], loud: 0.6, pitch: 1, near: 4.5, tyres: 0.08 },
};
const HORNS: Readonly<Record<VehicleName, readonly string[]>> = {
  bus: ['hornBus'], lorry: ['hornLorry0', 'hornLorry1'], jeep: ['hornCar'], pickup: ['hornCar'], car: ['hornCar'], bike: ['hornBike'],
};

/** Vehicles heard at once. The nearest ones win. */
const VOICES = 5;
const REACH = 150;
/** How far a horn carries. */
const HORN_REACH = 420;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/** What is remembered about each vehicle, heard or not. */
class Driver {
  gear = 0;
  rpm = 700;
  load = 0.3;
  shifted = 0;
  moving = false;
  struck = false;
  groaned = false;
  /** Times in seconds before which it will not honk again, and at which it loses patience. */
  hornAfter = 0;
  patience = 1.4 + Math.random() * 2;
  hidden = 0;
  /** Horns that its driver has sounded so far. */
  honks = 0;
  voice: Voice | null = null;
}

class Voice {
  readonly spot: Spot;
  readonly engine: EngineVoice;
  readonly tyres: Loop;

  constructor(mixer: Mixer, kind: Kind, rpm: number) {
    this.spot = new Spot(mixer, mixer.world, kind.near, 0.4);
    this.engine = new EngineVoice(mixer, kind.engine, this.spot.input, rpm);
    this.tyres = mixer.loop('tarmacRoar', this.spot.input);
  }

  stop(): void {
    this.engine.stop(0.4);
    this.tyres.stop(0.4);
    window.setTimeout(() => this.spot.dispose(), 900);
  }
}

/** Everyone else on the road: engines that change gear, tyres, air brakes, and horns before blind bends. */
export class TrafficVoices {
  private readonly mixer: Mixer;
  private readonly map: GameMap;
  private readonly drivers: Driver[] = [];
  private readonly signs: readonly { x: number; z: number; fx: number; fz: number }[];
  private sorted = 0;
  private turn = 0;

  constructor(mixer: Mixer, map: GameMap) {
    this.mixer = mixer;
    this.map = map;
    this.signs = (map.roadside ?? []).filter((p) => p.model === 'sign_horn');
  }

  /** `player` is the player's own truck, whom other drivers may want to warn. */
  update(rides: readonly Motion[], player: { position: Vec3; velocity: Vec3 } | null, dt: number): void {
    const { mixer, drivers } = this;
    const { now, ears } = mixer;
    while (drivers.length < rides.length) drivers.push(new Driver());
    if ((this.sorted -= dt) < 0) {
      this.sorted = 0.25;
      this.assign(rides);
    }
    this.turn = (this.turn + 1) % Math.max(1, rides.length);
    rides.forEach((ride, i) => {
      const driver = drivers[i]!;
      const kind = KINDS[ride.name];
      this.shift(driver, ride, kind, now, dt);
      const { voice } = driver;
      if (voice) {
        // Looking for hills in the way takes a few height checks, so each vehicle takes its turn.
        if (i % 3 === this.turn % 3) driver.hidden += (shelter(this.map, ears, ride.position) - driver.hidden) * 0.25;
        voice.spot.move(ride.position, driver.hidden, ride.jumped);
        const { velocity: v } = ride;
        const doppler = mixer.doppler(ride.position, v.x, v.y, v.z);
        const open = 1 - 0.6 * driver.hidden;
        voice.engine.set(driver.rpm, 1, open * kind.loud * (0.42 + 0.58 * driver.load), kind.pitch * doppler, 0.05);
        voice.tyres.set(open * kind.tyres * clamp01(Math.abs(ride.speed) / 13), (0.72 + 0.02 * Math.abs(ride.speed)) * doppler, 0.06);
      }
      this.habits(driver, ride, kind, now);
      if (player) this.honk(driver, ride, player, now);
    });
  }

  dispose(): void {
    for (const driver of this.drivers) driver.voice?.stop();
    this.drivers.length = 0;
  }

  /** Gives the voices to whoever is loudest here. Those already heard keep theirs in a close contest. */
  private assign(rides: readonly Motion[]): void {
    const { ears } = this.mixer;
    const order = rides.map((ride, i) => {
      const { voice } = this.drivers[i]!;
      const far = Math.hypot(ride.position.x - ears.x, ride.position.y - ears.y, ride.position.z - ears.z);
      return { i, far, rank: (far / Math.sqrt(KINDS[ride.name].loud)) * (voice ? 0.85 : 1) };
    }).sort((a, b) => a.rank - b.rank);
    order.forEach(({ i, far }, place) => {
      const driver = this.drivers[i]!;
      const heard = place < VOICES && far < REACH;
      if (heard && !driver.voice) {
        driver.voice = new Voice(this.mixer, KINDS[rides[i]!.name], driver.rpm);
        driver.hidden = shelter(this.map, ears, rides[i]!.position);
        driver.voice.spot.move(rides[i]!.position, driver.hidden, true);
      } else if (!heard && driver.voice) {
        driver.voice.stop();
        driver.voice = null;
      }
    });
  }

  /** Picks a gear as a driver would, holding on to lower ones uphill. */
  private shift(driver: Driver, ride: Motion, kind: Kind, now: number, dt: number): void {
    const v = Math.abs(ride.speed);
    const climb = v > 1 ? ride.velocity.y / v : 0;
    const wanted = clamp01(0.3 + ride.acceleration * 0.55 + climb * 7);
    if (now - driver.shifted > 0.9) {
      const share = v / kind.gears[driver.gear]!;
      const next = share > 0.74 + 0.2 * wanted && driver.gear < kind.gears.length - 1 ? 1 : share < 0.36 + 0.1 * wanted && driver.gear > 0 ? -1 : 0;
      if (next !== 0) {
        driver.gear += next;
        driver.shifted = now;
      }
    }
    const changing = now - driver.shifted < 0.3;
    const rpm = Math.max(kind.idle, (v / kind.gears[driver.gear]!) * kind.top);
    driver.rpm += (rpm - driver.rpm) * damp(changing ? 5 : 9, dt);
    driver.load += ((ride.struck ? 0 : changing ? 0.05 : wanted) - driver.load) * damp(changing ? 14 : 4, dt);
  }

  /** Air brakes hiss when something heavy stops, and old drums groan as it does. A crash is heard from where it happened. */
  private habits(driver: Driver, ride: Motion, kind: Kind, now: number): void {
    const v = Math.abs(ride.speed);
    const { voice } = driver;
    if (v > 2.6) {
      driver.moving = true;
      driver.groaned = false;
    }
    if (kind.engine === 'lorry' && driver.moving) {
      if (voice && !driver.groaned && v < 2.2 && ride.acceleration < -0.5) {
        driver.groaned = true;
        if (Math.random() < 0.4) this.mixer.once('brakeGroan', voice.spot.input, { gain: 0.2, rate: 0.85 + Math.random() * 0.3 });
      }
      if (v < 0.35) {
        driver.moving = false;
        if (voice) this.mixer.once('airBrake', voice.spot.input, { gain: 0.6, rate: 0.92 + Math.random() * 0.16 });
      }
    }
    if (ride.struck && !driver.struck) {
      this.mixer.onceAt(`crash${Math.floor(Math.random() * 3)}`, this.mixer.world, ride.position, 7, { gain: 0.9, rate: ride.name === 'bike' ? 1.25 : 0.95 });
      driver.hornAfter = now + 2 + Math.random() * 2;
    }
    driver.struck = ride.struck;
  }

  /** Mountain manners: sound the horn before a blind bend, at whoever is on the wrong side, and at whoever is in the way. */
  private honk(driver: Driver, ride: Motion, player: { position: Vec3; velocity: Vec3 }, now: number): void {
    const { position: p, velocity: v } = ride;
    const far = Math.hypot(p.x - this.mixer.ears.x, p.z - this.mixer.ears.z);
    if (!this.map.highway) {
      // Drivers of a journey decide for themselves.
      const again = ride.honks > driver.honks && !ride.jumped;
      driver.honks = ride.honks;
      if (again && far < HORN_REACH) this.toot(ride, 1 + Math.floor(Math.random() * 2.6), 0.14 + Math.random() * 0.34);
      return;
    }
    if (now < driver.hornAfter || ride.struck || far > HORN_REACH) return;
    const speed = Math.hypot(v.x, v.z);
    if (ride.waiting > driver.patience) {
      driver.patience = 1.6 + Math.random() * 3;
      driver.hornAfter = now + 2.2 + Math.random() * 6;
      return this.toot(ride, 1 + Math.floor(Math.random() * 3), 0.16 + Math.random() * 0.3);
    }
    if (speed < 3) return;
    const [fx, fz] = [v.x / speed, v.z / speed];
    const [dx, dz] = [player.position.x - p.x, player.position.z - p.z];
    const ahead = dx * fx + dz * fz;
    const beside = Math.abs(dx * fz - dz * fx);
    const closing = speed - (player.velocity.x * fx + player.velocity.z * fz);
    if (ahead > 4 && ahead < 42 && beside < 1.7 && closing > 9) {
      driver.hornAfter = now + 5 + Math.random() * 4;
      return this.toot(ride, 1, 0.9);
    }
    if (this.signs.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 9 && s.fx * fx + s.fz * fz < -0.6)) {
      driver.hornAfter = now + 9 + Math.random() * 7;
      if (Math.random() < 0.6) this.toot(ride, 1 + Math.floor(Math.random() * 2), 0.18 + Math.random() * 0.25);
    }
  }

  private toot(ride: Motion, times: number, seconds: number): void {
    const { mixer } = this;
    const horns = HORNS[ride.name];
    const name = horns[Math.floor(Math.random() * horns.length)]!;
    const hidden = shelter(this.map, mixer.ears, ride.position);
    if (ride.name === 'lorry') return mixer.onceAt(name, mixer.world, ride.position, 9, { gain: 0.6, wet: 0.7, dull: hidden });
    const spot = new Spot(mixer, mixer.world, 9, 0.7);
    spot.move(ride.position, hidden, true);
    const horn = mixer.loop(name, spot.input);
    let at = mixer.now + 0.01;
    for (let n = 0; n < times; n++, at += seconds + 0.13) horn.pulse(0.5, at, seconds);
    window.setTimeout(() => {
      horn.stop();
      window.setTimeout(() => spot.dispose(), 400);
    }, (at - mixer.now) * 1000 + 120);
  }
}
