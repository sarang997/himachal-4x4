import { between, Filter, filterLoop, finish, noise, random, type Random } from './dsp.ts';

/** Voices: the birds of a Himalayan forest, and someone playing a flute. */

/** Time in seconds, pitch in hertz and loudness. A voice glides from each point to the next. */
type Point = readonly [t: number, f: number, a: number];

interface Voice {
  /** Strength of each harmonic, starting with the first. */
  readonly harmonics: readonly number[];
  /** Fast wavering in pitch: hertz and depth as a fraction. */
  readonly shake?: readonly [rate: number, depth: number];
  /** Roughness: how fast and how deeply the loudness flutters. */
  readonly rough?: readonly [rate: number, depth: number];
  readonly breath?: number;
}

/** Sings a line. Pitch moves by ratio and along a smooth curve, as a throat does. */
export function sing(out: Float32Array, rate: number, r: Random, at: number, points: readonly Point[], gain: number, voice: Voice): void {
  const [first, last] = [points[0]!, points.at(-1)!];
  const start = Math.round(at * rate);
  const count = Math.round((last[0] - first[0]) * rate);
  const air = new Filter('band', first[1], 3, rate);
  let k = 0;
  let angle = 0;
  let flutter = r() * 6;
  for (let i = 0; i < count && start + i < out.length; i++) {
    const t = first[0] + i / rate;
    while (k < points.length - 2 && t >= points[k + 1]![0]) k++;
    const [a, b] = [points[k]!, points[k + 1]!];
    const u = Math.min(1, (t - a[0]) / Math.max(1e-6, b[0] - a[0]));
    const s = u * u * (3 - 2 * u);
    let f = a[1] * (b[1] / a[1]) ** s;
    if (voice.shake) f *= 1 + voice.shake[1] * Math.sin(2 * Math.PI * voice.shake[0] * t);
    angle += (2 * Math.PI * f) / rate;
    let loud = a[2] + (b[2] - a[2]) * s;
    if (voice.rough) {
      flutter += (2 * Math.PI * voice.rough[0] * (0.85 + 0.3 * r())) / rate;
      loud *= 1 - voice.rough[1] * (0.5 + 0.5 * Math.sin(flutter));
    }
    let v = 0;
    voice.harmonics.forEach((h, n) => { if (f * (n + 1) < rate * 0.45) v += h * Math.sin(angle * (n + 1) + n); });
    if (voice.breath) v += air.run(r() * 2 - 1) * voice.breath;
    out[start + i]! += v * loud * gain;
  }
}

const quiet = (seconds: number, rate: number): Float32Array => new Float32Array(Math.round(seconds * rate));

/** A great barbet, whose two mournful notes go on and on across the hillside. */
export function barbet(rate: number): Float32Array {
  const r = random(500);
  const out = quiet(6.4, rate);
  for (let n = 0; n < 6; n++) {
    const g = 0.6 + 0.4 * Math.min(1, n / 2);
    sing(out, rate, r, n * 1.02 + r() * 0.03, [[0, 1180, 0], [0.05, 1310, 0.7], [0.2, 1530, 1], [0.33, 1490, 0.8], [0.42, 1240, 0.5], [0.62, 1160, 0.62], [0.74, 1120, 0]], g, { harmonics: [1, 0.2, 0.07], rough: [38, 0.12] });
  }
  return finish(out, 0.6, rate, 0.05);
}

/** The four notes of an Indian cuckoo. */
export function cuckoo(rate: number): Float32Array {
  const r = random(510);
  const out = quiet(5.6, rate);
  for (let n = 0; n < 3; n++) {
    [[0, 910, 0.17], [0.27, 880, 0.17], [0.54, 745, 0.16], [0.86, 655, 0.26]].forEach(([at, f, span]) => {
      sing(out, rate, r, n * 1.85 + at!, [[0, f! * 0.97, 0], [0.03, f!, 1], [span! * 0.7, f! * 0.99, 0.85], [span!, f! * 0.94, 0]], 0.9, { harmonics: [1, 0.12, 0.04] });
    });
  }
  return finish(out, 0.55, rate, 0.05);
}

/** A blue whistling thrush by the stream: clear, wandering and nearly human. */
export function thrush(rate: number, take: number): Float32Array {
  const r = random(520 + take);
  const out = quiet(5.5, rate);
  let at = 0;
  let f = between(r, 2100, 2700);
  while (at < 4.7) {
    const span = between(r, 0.09, 0.36);
    const to = Math.max(1500, Math.min(4300, f * 2 ** ([-7, -5, -3, 2, 3, 5, 7][Math.floor(r() * 7)]! / 12)));
    const trill = r() < 0.28;
    sing(out, rate, r, at, [[0, f, 0], [0.018, f * 1.01, 1], [span * 0.55, (f + to) / 2, 0.85], [span, to, 0]], between(r, 0.5, 1), { harmonics: [1, 0.06, 0.02], shake: trill ? [34, 0.045] : [6, 0.006] });
    at += span + (r() < 0.2 ? between(r, 0.18, 0.5) : between(r, 0.02, 0.09));
    f = to;
  }
  return finish(out, 0.5, rate, 0.05);
}

/** Tits and warblers up in the branches. */
export function chirps(rate: number, take: number): Float32Array {
  const r = random(540 + take);
  const out = quiet(2.6, rate);
  const [high, low, pace, falling] = [between(r, 4600, 6200), between(r, 3300, 4300), between(r, 0.085, 0.17), r() < 0.5];
  const count = 4 + Math.floor(r() * 7);
  for (let n = 0; n < count; n++) {
    const [a, b] = falling ? [high, low] : [low, high];
    const g = 0.55 + 0.45 * Math.sin((Math.PI * (n + 1)) / (count + 1));
    sing(out, rate, r, n * pace * (1 + (n % 2) * 0.35), [[0, a, 0], [0.008, a, 1], [0.035, b, 0.8], [0.055, b * 0.96, 0]], g, { harmonics: [1, 0.08] });
  }
  return finish(out, 0.4, rate, 0.03);
}

/** Crows round the village. A caw is a buzz through a hard, nasal throat. */
export function crow(rate: number, take: number): Float32Array {
  const r = random(560 + take);
  const caws = 2 + (take % 3);
  const out = quiet(caws * 0.52 + 0.3, rate);
  for (let n = 0; n < caws; n++) {
    const f = between(r, 440, 500);
    const span = between(r, 0.24, 0.34);
    sing(out, rate, r, n * between(r, 0.44, 0.52), [[0, f * 0.86, 0], [0.03, f, 1], [span * 0.7, f * 0.97, 0.85], [span, f * 0.8, 0]], 1, {
      harmonics: [0.25, 0.5, 1, 0.95, 0.6, 0.42, 0.3, 0.2, 0.14, 0.09], shake: [71, 0.035], rough: [88, 0.55], breath: 1.6,
    });
  }
  const throat = [new Filter('band', 1450, 1.1, rate), new Filter('band', 2600, 1.6, rate)];
  for (let i = 0; i < out.length; i++) out[i] = throat[0]!.run(out[i]!) + 0.6 * throat[1]!.run(out[i]!);
  return finish(out, 0.6, rate, 0.03);
}

/** A black kite overhead: one falling whistle that breaks into a whinny. */
export function kite(rate: number, take: number): Float32Array {
  const r = random(580 + take);
  const out = quiet(2.2, rate);
  const f = between(r, 2500, 2850);
  sing(out, rate, r, 0, [[0, f * 0.85, 0], [0.07, f * 1.08, 1], [0.42, f * 0.98, 0.9], [0.72, f * 0.86, 0]], 1, { harmonics: [1, 0.22, 0.08], shake: [9, 0.008] });
  sing(out, rate, r, 0.64, [[0, f * 0.86, 0], [0.08, f * 0.87, 0.6], [0.3, f * 0.9, 0.85], [0.9, f * 0.76, 0.5], [1.25, f * 0.66, 0]], 1, { harmonics: [1, 0.22, 0.08], shake: [13, 0.055], rough: [13, 0.5] });
  return finish(out, 0.5, rate, 0.05);
}

/** Semitones above the drone, and beats. A made-up air on the five notes that hill tunes favour. */
const AIR: readonly (readonly [number | null, number])[] = [
  [7, 1.5], [9, 0.5], [12, 2], [9, 0.5], [7, 0.5], [4, 1], [7, 2.5], [null, 0.5],
  [4, 1], [2, 0.5], [4, 0.5], [7, 1.5], [4, 0.5], [2, 1], [0, 2.5], [null, 1],
  [12, 1.5], [14, 0.5], [16, 2], [14, 0.5], [12, 0.5], [9, 1], [12, 2.5], [null, 0.5],
  [9, 0.75], [7, 0.75], [4, 0.5], [7, 1], [2, 1], [4, 0.5], [2, 0.5], [0, 3.5], [null, 2],
];

/** Somebody at the dhaba with a bamboo flute. Notes slide into each other, and the breath can be heard. */
export function flute(rate: number): Float32Array {
  const r = random(600);
  const beat = 0.62;
  const total = AIR.reduce((sum, [, beats]) => sum + beats, 0) * beat;
  const out = quiet(total, rate);
  const breath = filterLoop(noise(out.length, r), rate, ['band', 1500, 0.8]);
  const home = 392;
  let from: number | null = null;
  let at = 0;
  for (const [note, beats] of AIR) {
    const span = beats * beat;
    if (note !== null) {
      const f = home * 2 ** (note / 12);
      const slide = from === null ? f * 0.94 : from;
      const start = Math.round(at * rate);
      const count = Math.round((span + 0.02) * rate);
      let angle = 0;
      for (let i = 0; i < count && start + i < out.length; i++) {
        const t = i / rate;
        const glide = 1 - Math.exp(-t / 0.045);
        // Vibrato arrives late in a long note, and mostly as a swell of breath.
        const settle = Math.min(1, Math.max(0, (t - 0.35) / 0.6));
        const wave = Math.sin(2 * Math.PI * 4.9 * t);
        angle += (2 * Math.PI * slide * (f / slide) ** glide * (1 + 0.0045 * settle * wave)) / rate;
        const shape = Math.min(1, t / 0.07) * Math.min(1, (span + 0.02 - t) / 0.06) * (0.82 + 0.18 * Math.sin((Math.PI * t) / span)) * (1 + 0.12 * settle * wave);
        const chiff = Math.exp(-t / 0.04);
        out[start + i]! += shape * (Math.sin(angle) + 0.34 * Math.sin(2 * angle + 0.5) + 0.13 * Math.sin(3 * angle) + 0.05 * Math.sin(4 * angle) + breath[start + i]! * (0.16 + 0.5 * chiff));
      }
      from = f;
    } else from = null;
    at += span;
  }
  return finish(out, 0.5, rate, 0.1);
}
