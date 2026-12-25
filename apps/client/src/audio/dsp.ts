/**
 * Small tools for making sounds from nothing. Everything here is plain arithmetic on arrays, so it runs in a worker and in tests.
 * Loops are made on a circle: grains wrap round the end, and filters run through once unheard so that they start where they finish.
 */

export type Random = () => number;

/** Repeatable random numbers from 0 to 1. */
export function random(seed: number): Random {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** A number spread around zero in the usual bell shape, with a deviation of one. */
export const normal = (r: Random): number => Math.sqrt(-2 * Math.log(1 - r() * 0.999999)) * Math.cos(2 * Math.PI * r());

export const between = (r: Random, a: number, b: number): number => a + (b - a) * r();
/** Spread evenly by ratio rather than by difference, which is how pitch is heard. */
export const ratio = (r: Random, a: number, b: number): number => a * (b / a) ** r();

type FilterKind = 'low' | 'high' | 'band';

/** Two-pole filter. `band` passes its centre at full strength. */
export class Filter {
  private readonly c: readonly [number, number, number, number, number];
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(kind: FilterKind, frequency: number, q: number, rate: number) {
    const w = (2 * Math.PI * Math.min(frequency, rate * 0.48)) / rate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    const [b0, b1, b2] = kind === 'low' ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : kind === 'high' ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [alpha, 0, -alpha];
    this.c = [b0 / a0, b1 / a0, b2 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
  }

  run(x: number): number {
    const [b0, b1, b2, a1, a2] = this.c;
    const y = b0 * x + b1 * this.x1 + b2 * this.x2 - a1 * this.y1 - a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Filters a loop in place. The unheard first round leaves every filter in the state that the loop ends in. */
export function filterLoop(loop: Float32Array, rate: number, ...stages: readonly (readonly [FilterKind, number, number])[]): Float32Array {
  for (const [kind, frequency, q] of stages) {
    const filter = new Filter(kind, frequency, q, rate);
    for (let i = Math.max(0, loop.length - rate); i < loop.length; i++) filter.run(loop[i]!);
    for (let i = 0; i < loop.length; i++) loop[i] = filter.run(loop[i]!);
  }
  return loop;
}

export function noise(length: number, r: Random): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = r() * 2 - 1;
  return out;
}

/** Noise that loses three decibels an octave, as most natural noise roughly does. It joins up end to end. */
export function pinkLoop(length: number, r: Random): Float32Array {
  const white = noise(length, r);
  const out = new Float32Array(length);
  let [a, b, c] = [0, 0, 0];
  for (let i = -Math.min(length, 48000); i < length; i++) {
    const w = white[(i + length) % length]!;
    a = 0.99765 * a + w * 0.099046;
    b = 0.963 * b + w * 0.2965164;
    c = 0.57 * c + w * 1.0526913;
    if (i >= 0) out[i] = (a + b + c + w * 0.1848) * 0.2;
  }
  return out;
}

/** Slow wandering between about -1 and 1 that joins up end to end. `turns` is how many swings fit in the loop. */
export function wander(turns: number, r: Random): (t: number) => number {
  const parts = Array.from({ length: 5 }, (_, i) => ({ n: Math.max(1, Math.round(turns * (0.35 + i * 0.33))), phase: r() * Math.PI * 2, a: 1 / (1 + i * 0.35) }));
  const total = Math.sqrt(parts.reduce((sum, p) => sum + p.a * p.a, 0));
  return (t) => parts.reduce((sum, p) => sum + p.a * Math.sin(2 * Math.PI * p.n * t + p.phase), 0) / total;
}

/** Adds a ringing tone that dies away. It wraps round the end of a loop, or stops there when `wrap` is false. */
export function ring(out: Float32Array, rate: number, at: number, frequency: number, decay: number, gain: number, options: { phase?: number; bend?: number; attack?: number; wrap?: boolean } = {}): void {
  const { phase = 0, bend = 0, attack = 0, wrap = true } = options;
  const length = Math.min(out.length, Math.ceil(decay * 7 * rate));
  const start = Math.floor(at * rate);
  const fall = Math.exp(-1 / (decay * rate));
  const rise = Math.max(1, attack * rate);
  let level = gain;
  let angle = phase;
  let step = (2 * Math.PI * frequency) / rate;
  const change = Math.exp(bend / rate);
  for (let i = 0; i < length; i++) {
    let k = start + i;
    if (k >= out.length) {
      if (!wrap) return;
      k %= out.length;
    }
    out[k] = out[k]! + Math.sin(angle) * level * (i < rise ? i / rise : 1);
    level *= fall;
    angle += step;
    step *= change;
  }
}

export const rms = (a: Float32Array): number => Math.sqrt(a.reduce((sum, v) => sum + v * v, 0) / Math.max(1, a.length));
export const peak = (a: Float32Array): number => a.reduce((max, v) => Math.max(max, Math.abs(v)), 0);

/** Removes any constant offset, then sets the average level. Rare peaks are rounded off rather than cut. */
export function level(a: Float32Array, target: number): Float32Array {
  const mean = a.reduce((sum, v) => sum + v, 0) / Math.max(1, a.length);
  for (let i = 0; i < a.length; i++) a[i]! -= mean;
  const k = target / Math.max(1e-9, rms(a));
  for (let i = 0; i < a.length; i++) a[i] = soften(a[i]! * k);
  return a;
}

/** Sets the highest peak of a one-off sound, and fades its last few milliseconds. */
export function finish(a: Float32Array, top: number, rate: number, fade = 0.012): Float32Array {
  const k = top / Math.max(1e-9, peak(a));
  const tail = Math.min(a.length, Math.round(fade * rate));
  for (let i = 0; i < a.length; i++) a[i]! *= k * Math.min(1, (a.length - 1 - i) / tail);
  return a;
}

/** Leaves quiet samples alone and never lets a loud one pass 1. */
export const soften = (v: number): number => {
  const m = Math.abs(v);
  return m < 0.6 ? v : Math.sign(v) * (0.6 + 0.4 * Math.tanh((m - 0.6) / 0.4));
};

export function mix(out: Float32Array, other: Float32Array, gain: number): Float32Array {
  for (let i = 0; i < out.length; i++) out[i]! += other[i]! * gain;
  return out;
}
