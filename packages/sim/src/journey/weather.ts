import { drynessAt, hash2, REAL_HEIGHT, smoothstep, snowiness, Surface, valueNoise, type SurfaceId } from '@switchback/world';

/** What the sky is doing at one place. All values run from 0 to 1 unless they say otherwise. */
export interface Weather {
  cloud: number;
  rain: number;
  snow: number;
  /** Dust and smoke that always hang over the plains. */
  haze: number;
  /** Mist on the ground, which hides everything beyond a few dozen metres. */
  fog: number;
  /** A dust storm on the plains. */
  dust: number;
  wind: number;
  /** How near a thunderstorm is. */
  thunder: number;
  /** Degrees Celsius. */
  warmth: number;
  /** Middle of the layer of cloud that clings to the hills, in real metres above the sea, and how thick it is. */
  deck: number;
  veil: number;
}

export const fairWeather = (): Weather => ({ cloud: 0.1, rain: 0, snow: 0, haze: 0.4, fog: 0, dust: 0, wind: 0.3, thunder: 0, warmth: 20, deck: 2200, veil: 0 });

/** Degrees that the air cools for each real metre of height. */
const LAPSE = 0.0063;
/** Spring at the level of the sea, as the average of day and night. */
const SPRING = 26;

const bump = (from: number, up: number, down: number, to: number, x: number): number => smoothstep(from, up, x) * smoothstep(to, down, x);

/**
 * The weather at a place and time. It depends on nothing else, so that everyone on the same journey has the same sky.
 * `hours` counts from the first midnight. Showers drift east with the wind, build up over the hills in the afternoon, and
 * hardly ever reach the high desert behind the mountains.
 */
export function forecast(seed: number, x: number, y: number, z: number, hours: number, out: Weather): Weather {
  const real = y * REAL_HEIGHT;
  const hour = ((hours % 24) + 24) % 24;
  const plains = 1 - smoothstep(330, 720, real);
  const high = smoothstep(2700, 3500, real);
  const dry = drynessAt(x, z);
  const afternoon = bump(11, 14.5, 18.5, 21.5, hour);
  const front = valueNoise(x / 8200 - hours * 0.2, z / 8200 + hours * 0.06, seed) * 0.6 + valueNoise(x / 3300 - hours * 0.46, z / 3300 + hours * 0.12, seed + 1) * 0.4;
  // Spread evenly from 0 to 1, so that the shares below are shares of the time.
  const u = smoothstep(0.17, 0.83, front);
  const share = (0.1 + (1 - plains) * (0.15 + 0.13 * afternoon) + high * 0.08) * (1 - dry * 0.62);
  const falling = smoothstep(1 - share, 1 - share * 0.4, u);
  out.cloud = Math.max(0.05 + 0.13 * valueNoise(hours * 0.7, x / 5000, seed + 4), smoothstep(1 - share * 2.7, 1 - share * 0.9, u));

  out.warmth = SPRING - real * LAPSE + 5.5 * Math.cos(((hour - 14.5) / 12) * Math.PI) * (1 - 0.45 * out.cloud) - 5.5 * falling - 2 * out.cloud;
  const cold = smoothstep(2.8, 0.2, out.warmth);
  out.rain = falling * (1 - cold);
  out.snow = falling * cold;
  out.thunder = out.rain * smoothstep(0.35, 0.8, out.rain) * (0.35 + 0.65 * afternoon);

  const gale = valueNoise(x / 5200 - hours * 0.42, z / 5200, seed + 2);
  out.dust = plains * smoothstep(0.62, 0.8, gale) * bump(10, 12.5, 18, 20.5, hour) * (1 - falling);
  out.wind = Math.min(1, 0.12 + 0.24 * valueNoise(hours * 1.3, z / 3000, seed + 3) + 0.26 * high + 0.6 * out.dust + falling * (0.25 + 0.3 * high));
  const morning = bump(1.5, 4, 7.2, 9.6, hour) * smoothstep(0.28, 0.55, valueNoise(Math.floor(hours / 24) * 7.3, z / 6500, seed + 5));
  out.haze = Math.min(1, plains * (0.5 + 0.18 * valueNoise(hours * 0.4, x / 6000, seed + 6)) + (1 - plains) * (1 - high) * 0.2 + out.dust * 0.4);

  // Cloud lies along the hillsides after rain, and roads that climb go into it and out of the top.
  out.deck = 1750 + 1050 * valueNoise(x / 5200 - hours * 0.12, z / 5200, seed + 7) + high * 900;
  out.veil = (1 - plains) * (1 - dry) * smoothstep(0.32, 0.8, out.cloud) * smoothstep(0.3, 0.62, valueNoise(x / 2600, z / 2600 - hours * 0.3, seed + 8));
  out.fog = Math.max(plains * morning * (1 - falling), 0.72 * out.veil * smoothstep(260, 90, Math.abs(real - out.deck)));
  return out;
}

/** Pattern of ice and mud on the roads. It repeats every 1,024 m, and shaders can work it out too. */
const HARMONIC = (2 * Math.PI) / 1024;
export function patches(x: number, z: number): number {
  const k = HARMONIC;
  return Math.sin(x * k * 23 + Math.sin(z * k * 11) * 2) * Math.sin(z * k * 29 + Math.sin(x * k * 9) * 2);
}
/** Value of the pattern above which a patch begins, for a share of 0 to 1 of the road. */
export const patchEdge = (share: number): number => 1 - share * 1.15;

/** Hours that pass on the journey for each hour at the wheel. */
export const PACE = 12;

/** The hour, the weather around the truck, and what it has done to the roads. */
export class JourneyWeather {
  readonly now = fairWeather();
  /** Hours since the first midnight. */
  hours: number;
  readonly seed: number;
  /** Water on the roads, and snow that has fallen lately, from 0 to 1. */
  wet = 0;
  fresh = 0;
  /** Real metres above which it lies. */
  freeze = 4000;
  /** Meltwater running off the snow beside the road by day, and how much of it has frozen by night. */
  melt = 0;
  ice = 0;
  /** True while the truck is inside a tunnel. */
  sheltered = false;
  /** Weather that is held as it is, for photographs and tests. */
  held: Partial<Weather> | null = null;
  private began = false;

  constructor(seed: number, hour: number) {
    this.seed = seed;
    this.hours = hour;
  }

  get hour(): number {
    return ((this.hours % 24) + 24) % 24;
  }

  /** Forgets the state of the roads, for a start somewhere else. */
  reset(): void {
    this.began = false;
  }

  /** Lets time pass for a truck at a place in the world. */
  advance(dt: number, x: number, y: number, z: number): void {
    this.hours += (dt * PACE) / 3600;
    const { now } = this;
    forecast(this.seed, x, y, z, this.hours, now);
    if (this.held) Object.assign(now, this.held);
    const real = y * REAL_HEIGHT;
    const day = bump(5.5, 9, 16, 19.5, this.hour);
    const lying = real + (now.warmth - 1.4) / LAPSE;
    const [wet, fresh] = [smoothstep(0.02, 0.3, now.rain), smoothstep(0.05, 0.5, now.snow)];
    if (!this.began) {
      this.began = true;
      [this.wet, this.fresh, this.freeze] = [wet, fresh, lying];
    }
    const toward = (from: number, to: number, seconds: number): number => from + (to - from) * (1 - Math.exp(-dt / seconds));
    // Showers wet a road within a minute. It takes far longer to dry, and longest without the sun.
    this.wet = toward(this.wet, wet, wet > this.wet ? 14 : 190 - 110 * day * (1 - now.cloud));
    this.fresh = toward(this.fresh, fresh, fresh > this.fresh ? 38 : now.warmth > 2 ? 60 : 420);
    this.freeze = toward(this.freeze, lying, 50);
    const thaw = smoothstep(-1.5, 2.5, now.warmth);
    this.melt = toward(this.melt, thaw * 0.75, 60);
    this.ice = toward(this.ice, (1 - smoothstep(-2.4, 0.4, now.warmth)) * (1 - 0.7 * day), 60);
  }

  /** Grip that drivers reckon with, as a share of a dry road. */
  get grip(): number {
    return 1 - 0.2 * this.wet - 0.34 * this.fresh * (this.now.warmth < 3 ? 1 : 0) - 0.16 * this.ice * smoothstep(2900, 3500, this.freeze > 0 ? this.altitude : 0);
  }

  /** Real height of the truck, kept for whoever needs it. */
  altitude = 0;

  /** What the wheels feel where a surface has been rained or snowed on. */
  readonly feel = (surface: SurfaceId, x: number, z: number, y: number): SurfaceId => {
    if (this.sheltered) return surface;
    const real = y * REAL_HEIGHT;
    const white = this.fresh * smoothstep(this.freeze - 140, this.freeze + 140, real);
    const sealed = surface === Surface.Tarmac;
    const road = sealed || surface === Surface.Gravel || surface === Surface.Soil;
    if (road) {
      if (white > 0.62) return Surface.Snow;
      if (white > 0.24) return Surface.Slush;
      // Snow beside the road melts across it by day and freezes at night.
      const banks = real > 3150 ? smoothstep(3300, 3750, snowiness(y, 0.1, 0, x, z)) : 0;
      if (this.ice * banks > 0.2 && patches(x, z) > patchEdge(this.ice * banks * 0.5)) return Surface.Ice;
      if (this.melt * banks > 0.2 && patches(x + 37, z + 11) > patchEdge(this.melt * banks * 0.34)) return Surface.Slush;
      if (sealed) return Math.max(this.wet, this.melt * banks) > 0.3 ? Surface.WetTarmac : surface;
      return this.wet > 0.35 && patches(x + 71, z) > patchEdge(this.wet * 0.62) ? Surface.Mud : surface;
    }
    if (surface === Surface.Grass || surface === Surface.Rock) return white > 0.4 ? Surface.Snow : surface;
    return surface;
  };
}

/** A different sky for every journey. */
export const seedOf = (n: number): number => Math.floor(hash2(n, 17, 971) * 60000);
