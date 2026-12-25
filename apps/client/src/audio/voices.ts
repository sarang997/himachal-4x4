import { Filter, type Random } from './dsp.ts';

/** A throat: something that buzzes, and hollows above it that favour certain pitches. Animals and people differ only in the numbers. */

/** Seconds, pitch in hertz, loudness, and how far the mouth is open from 0 to 1. */
export type Say = readonly [t: number, f: number, a: number, open?: number];
/** Pitch that a hollow favours, how sharply, and its strength. */
export type Formant = readonly [frequency: number, q: number, gain: number];

export interface Throat {
  readonly open: readonly Formant[];
  /** The same throat with its mouth closed. Without it the mouth stays as it is. */
  readonly shut?: readonly Formant[];
  /** Trembling of a bleat: times a second, depth of loudness and depth of pitch. */
  readonly tremble?: readonly [rate: number, depth: number, bend: number];
  /** How unevenly one buzz follows another, which is heard as a growl. */
  readonly grit?: number;
  readonly breath?: number;
}

/** Speaks a line. It wraps round the end of a loop when `wrap` is set. */
export function speak(out: Float32Array, rate: number, r: Random, at: number, line: readonly Say[], gain: number, throat: Throat, wrap = false): void {
  const { open, shut = open, tremble, grit = 0, breath = 0 } = throat;
  const start = Math.floor(at * rate);
  const count = Math.floor((line.at(-1)![0] - line[0]![0]) * rate);
  const wide = open.map(([f, q]) => new Filter('band', f, q, rate));
  const narrow = open === shut ? null : shut.map(([f, q]) => new Filter('band', f, q, rate));
  let k = 0;
  let phase = 0;
  let push = 1;
  let odd = 1;
  let smooth = 0;
  const shake = r() * 6.28;
  for (let i = 0; i < count; i++) {
    let place = start + i;
    if (place >= out.length) {
      if (!wrap) return;
      place %= out.length;
    }
    const t = line[0]![0] + i / rate;
    while (k < line.length - 2 && t >= line[k + 1]![0]) k++;
    const [a, b] = [line[k]!, line[k + 1]!];
    const u = Math.min(1, (t - a[0]) / Math.max(1e-6, b[0] - a[0]));
    const s = u * u * (3 - 2 * u);
    let f = a[1] * (b[1] / a[1]) ** s;
    let loud = a[2] + (b[2] - a[2]) * s;
    if (tremble) {
      const wave = Math.sin(2 * Math.PI * tremble[0] * t + shake);
      f *= 1 + tremble[2] * wave;
      loud *= 1 - tremble[1] * (0.5 - 0.5 * wave);
    }
    const step = f / rate;
    phase += step * (1 + (odd - 1) * 0.12);
    if (phase >= 1) {
      phase -= 1;
      push = 1 + (r() - 0.5) * grit * 1.6;
      odd = odd === 1 ? 1 - grit * 0.7 : 1;
    }
    // The vocal folds open slowly and snap shut, so the buzz is a slope with a sudden drop, rounded off to keep it clean.
    let buzz = 1 - 2 * phase;
    if (phase < step) buzz -= (1 - phase / step) ** 2;
    else if (phase > 1 - step) buzz += (1 - (1 - phase) / step) ** 2;
    buzz *= push * odd;
    smooth += (buzz - smooth) * 0.55;
    const source = smooth + (r() * 2 - 1) * breath * (0.35 + 0.65 * phase);
    let v = 0;
    const mouth = narrow ? (a[3] ?? 1) + ((b[3] ?? 1) - (a[3] ?? 1)) * s : 1;
    for (let n = 0; n < wide.length; n++) v += wide[n]!.run(source) * open[n]![2] * mouth * (n % 2 ? -1 : 1);
    if (narrow) for (let n = 0; n < narrow.length; n++) v += narrow[n]!.run(source) * shut[n]![2] * (1 - mouth) * (n % 2 ? -1 : 1);
    out[place]! += v * loud * gain;
  }
}
