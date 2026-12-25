import { between, filterLoop, Filter, finish, noise, normal, random, ratio, ring, soften, type Random } from './dsp.ts';

/** One-off sounds: knocks, clunks, hisses, horns and bells. */

const silence = (seconds: number, rate: number): Float32Array => new Float32Array(Math.round(seconds * rate));

/** Frequency compared with the lowest, seconds to fade and strength. */
type Mode = readonly [number, number, number];

function strike(out: Float32Array, rate: number, r: Random, at: number, base: number, gain: number, modes: readonly Mode[], spread = 0.02): void {
  for (const [k, decay, g] of modes) ring(out, rate, at, base * k * between(r, 1 - spread, 1 + spread), decay * between(r, 0.85, 1.15), gain * g * between(r, 0.7, 1.2), { phase: r() * 1.2, wrap: false });
}

/** A burst of filtered noise that starts at once and dies away. */
function burst(out: Float32Array, rate: number, r: Random, at: number, frequency: number, q: number, decay: number, gain: number, attack = 0.0006): void {
  const filter = new Filter('band', frequency, q, rate);
  const start = Math.round(at * rate);
  const fall = Math.exp(-1 / (decay * rate));
  let a = gain;
  for (let i = start; i < out.length && a > gain * 1e-4; i++, a *= fall) out[i]! += filter.run(r() * 2 - 1) * a * Math.min(1, (i - start) / (attack * rate));
}

/** The body dropping onto its springs or bump stops. Mostly weight, with everything loose joining in. */
export function thump(rate: number, take: number): Float32Array {
  const r = random(100 + take);
  const out = silence(0.55, rate);
  strike(out, rate, r, 0, between(r, 52, 62), 1, [[1, 0.055, 0.8], [1.72, 0.04, 0.75], [2.9, 0.03, 0.7], [5.1, 0.022, 0.6], [8.3, 0.013, 0.45]]);
  ring(out, rate, 0, between(r, 88, 104), 0.03, 0.8, { bend: -14, wrap: false });
  burst(out, rate, r, 0, 420, 0.6, 0.02, 2.6);
  burst(out, rate, r, 0.004, 1700, 0.7, 0.012, 0.35);
  for (let n = 0; n < 7; n++) strike(out, rate, r, between(r, 0.006, 0.12), ratio(r, 620, 2400), 0.05 * r(), [[1, 0.012, 1], [1.63, 0.009, 0.7], [2.71, 0.006, 0.5]]);
  return finish(out, 0.85, rate);
}

/** Metal hitting something that does not give way. */
export function crash(rate: number, take: number): Float32Array {
  const r = random(120 + take);
  const out = silence(1.1, rate);
  strike(out, rate, r, 0, between(r, 74, 92), 1.1, [[1, 0.05, 1], [2.1, 0.035, 0.7]]);
  strike(out, rate, r, 0, between(r, 170, 230), 0.8, [[1, 0.06, 1], [1.41, 0.055, 0.8], [2.17, 0.045, 0.7], [2.93, 0.04, 0.6], [4.4, 0.03, 0.45], [6.3, 0.022, 0.35], [9.1, 0.016, 0.25]]);
  burst(out, rate, r, 0, 900, 0.4, 0.045, 2.2);
  burst(out, rate, r, 0.002, 3100, 0.5, 0.022, 1.1);
  // Panels crumple in a rush of small cracks that thins out.
  for (let n = 0; n < 42; n++) {
    const at = 0.24 * r() ** 2;
    strike(out, rate, r, at, ratio(r, 380, 2900), 0.34 * r() * (1 - at * 3), [[1, 0.013, 1], [1.59, 0.01, 0.6], [2.83, 0.007, 0.4]]);
  }
  // Then glass and trim settle.
  for (let n = 0; n < 16; n++) strike(out, rate, r, between(r, 0.12, 0.75), ratio(r, 2300, 6400), 0.045 * r() ** 2, [[1, 0.02, 1], [1.47, 0.014, 0.6]]);
  for (let i = 0; i < out.length; i++) out[i] = soften(out[i]! * 0.42);
  return finish(out, 0.95, rate, 0.05);
}

/** Bodywork dragged along rock. */
export function scrape(rate: number, take: number): Float32Array {
  const r = random(140 + take);
  const out = silence(0.8, rate);
  const grind = noise(out.length, r);
  filterLoop(grind, rate, ['band', between(r, 900, 1500), 0.7]);
  let catches = 0;
  for (let i = 0; i < out.length; i++) {
    if (r() < 130 / rate) catches = 0.4 + r();
    catches *= 0.9985;
    const t = i / out.length;
    out[i] = grind[i]! * catches * Math.sin(Math.PI * t ** 0.6) ** 1.3 * 1.8;
  }
  for (let n = 0; n < 46; n++) strike(out, rate, r, between(r, 0, 0.62), ratio(r, 290, 1900), 0.13 * r(), [[1, 0.018, 1], [2.3, 0.01, 0.6], [3.9, 0.006, 0.4]]);
  return finish(out, 0.7, rate, 0.06);
}

/** An empty steel barrel. */
export function barrel(rate: number, take: number): Float32Array {
  const r = random(160 + take);
  const out = silence(1.3, rate);
  strike(out, rate, r, 0, between(r, 118, 136), 1, [[1, 0.17, 0.8], [1.67, 0.2, 1], [2.31, 0.15, 0.85], [3.12, 0.13, 0.7], [4.26, 0.1, 0.55], [5.83, 0.07, 0.4], [8.1, 0.045, 0.3], [11.7, 0.03, 0.2]], 0.03);
  burst(out, rate, r, 0, 1500, 0.5, 0.007, 1.1);
  return finish(out, 0.85, rate, 0.08);
}

/** A stone kicked against the floor, or a wheel dropping off a ledge. */
export function knock(rate: number, take: number): Float32Array {
  const r = random(180 + take);
  const out = silence(0.22, rate);
  strike(out, rate, r, 0, between(r, 180, 330), 1, [[1, 0.018, 1], [1.8, 0.014, 0.8], [3.4, 0.009, 0.6], [6.1, 0.005, 0.4]]);
  burst(out, rate, r, 0, 2300, 0.7, 0.004, 0.9);
  return finish(out, 0.7, rate);
}

/** A truck dropping into water. */
export function plunge(rate: number): Float32Array {
  const r = random(200);
  const out = silence(1.7, rate);
  burst(out, rate, r, 0, 330, 0.5, 0.12, 2.4, 0.01);
  burst(out, rate, r, 0.02, 1500, 0.35, 0.26, 1.7, 0.03);
  burst(out, rate, r, 0.09, 4200, 0.4, 0.34, 0.5, 0.08);
  for (let n = 0; n < 240; n++) {
    const at = 0.05 + 1.3 * r() ** 1.7;
    ring(out, rate, at, ratio(r, 380, 3200), between(r, 0.003, 0.012), 0.24 * r() ** 2 * (1.4 - at), { bend: between(r, 2, 9), attack: 0.001, wrap: false });
  }
  return finish(out, 0.8, rate, 0.15);
}

/** The gearbox taking up the next ratio. */
export function shift(rate: number, take: number): Float32Array {
  const r = random(210 + take);
  const out = silence(0.26, rate);
  strike(out, rate, r, 0, between(r, 92, 112), 0.9, [[1, 0.022, 1], [2.4, 0.014, 0.6], [5.3, 0.007, 0.4]]);
  strike(out, rate, r, between(r, 0.026, 0.04), between(r, 390, 520), 0.3, [[1, 0.01, 1], [2.1, 0.007, 0.7], [3.7, 0.004, 0.5]]);
  return finish(out, 0.55, rate);
}

/** The transfer case lever going home: a long slide of metal, then a solid clunk. */
export function range(rate: number): Float32Array {
  const r = random(220);
  const out = silence(0.5, rate);
  for (let n = 0; n < 9; n++) strike(out, rate, r, n * 0.011 + r() * 0.004, ratio(r, 800, 1700), 0.13 + n * 0.012, [[1, 0.005, 1], [2.3, 0.004, 0.6]]);
  strike(out, rate, r, 0.125, 128, 1, [[1, 0.035, 1], [2.05, 0.026, 0.8], [3.9, 0.016, 0.7], [7.2, 0.009, 0.5]]);
  burst(out, rate, r, 0.125, 1300, 0.7, 0.006, 0.8);
  return finish(out, 0.8, rate);
}

/** The ratchet of a handbrake lever. */
export function handbrake(rate: number): Float32Array {
  const r = random(230);
  const out = silence(0.34, rate);
  for (let n = 0; n < 7; n++) strike(out, rate, r, 0.004 + n * 0.031 + r() * 0.004, 1450 + n * 40, 0.6 + 0.05 * n, [[1, 0.004, 1], [1.9, 0.003, 0.8], [3.3, 0.002, 0.6], [0.3, 0.007, 0.5]]);
  return finish(out, 0.5, rate);
}

/** Boost let go when the throttle shuts. */
export function blowOff(rate: number): Float32Array {
  const r = random(240);
  const out = silence(0.5, rate);
  const hiss = filterLoop(noise(out.length, r), rate, ['band', 3100, 0.7]);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    out[i] = hiss[i]! * Math.min(1, t / 0.012) * Math.exp(-t / 0.085) * (0.72 + 0.28 * Math.sin(2 * Math.PI * (31 - 22 * t) * t));
  }
  return finish(out, 0.5, rate, 0.05);
}

/** Air brakes letting go on a lorry or a bus. */
export function airBrake(rate: number): Float32Array {
  const r = random(250);
  const out = silence(1.15, rate);
  const hiss = filterLoop(noise(out.length, r), rate, ['high', 1500, 0.6], ['low', 8200, 0.6]);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const first = Math.min(1, t / 0.006) * Math.exp(-t / 0.17);
    const second = t > 0.3 ? 0.4 * Math.min(1, (t - 0.3) / 0.01) * Math.exp(-(t - 0.3) / 0.2) : 0;
    out[i] = hiss[i]! * (first + second);
  }
  strike(out, rate, r, 0, 210, 0.24, [[1, 0.015, 1], [2.7, 0.01, 0.6]]);
  return finish(out, 0.7, rate, 0.1);
}

/** Old drum brakes on a heavy vehicle, groaning as it stops. */
export function brakeGroan(rate: number): Float32Array {
  const r = random(260);
  const out = silence(1.5, rate);
  const grit = filterLoop(noise(out.length, r), rate, ['band', 60, 0.8]);
  let angle = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    angle += (2 * Math.PI * (1190 - 170 * t * t + grit[i]! * 260)) / rate;
    out[i] = (Math.sin(angle) + 0.4 * Math.sin(2 * angle + 1) + 0.16 * Math.sin(3 * angle)) * Math.sin(Math.PI * t ** 0.8) ** 1.5 * (0.8 + 0.2 * Math.sin(t * 190));
  }
  return finish(out, 0.5, rate, 0.08);
}

/**
 * Two notes of an electric horn, as a loop that lasts for as long as the button is held. A steel disc buzzes against its
 * stop, which gives a hard edge full of high harmonics, and the trumpet favours those around 2 to 3 kHz.
 */
export function horn(rate: number, notes: readonly number[], bright: number): Float32Array {
  const length = Math.round(rate * 0.5);
  const out = new Float32Array(length);
  notes.forEach((note, which) => {
    const cycles = Math.round((note * length) / rate);
    const top = Math.floor((rate * 0.42) / note);
    for (let h = 1; h <= Math.min(top, 26); h++) {
      const f = h * note;
      const shape = (1 / h ** 0.55) * (0.32 + bright * Math.exp(-(((Math.log2(f / 2500)) / 0.75) ** 2))) / (1 + (f / 6500) ** 4);
      const phase = h * h * 0.7 + which;
      for (let i = 0; i < length; i++) out[i]! += shape * Math.sin((2 * Math.PI * h * cycles * i) / length + phase);
    }
  });
  return finishLoop(out, 0.75);
}

function finishLoop(out: Float32Array, top: number): Float32Array {
  const high = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  for (let i = 0; i < out.length; i++) out[i]! *= top / high;
  return out;
}

/** The pressure horn of a painted lorry, which plays a run of notes rather than one. The tunes are made up. */
export function musicalHorn(rate: number, tune: readonly (readonly [note: number, beats: number])[], beat: number): Float32Array {
  const total = tune.reduce((sum, [, beats]) => sum + beats, 0) * beat + 0.18;
  const out = silence(total, rate);
  let at = 0;
  for (const [semitone, beats] of tune) {
    const f = 392 * 2 ** (semitone / 12);
    const span = beats * beat;
    const start = Math.round(at * rate);
    const count = Math.round((span + 0.03) * rate);
    for (const [mistuned, gain] of [[1, 1], [1.006, 0.6], [1.498, 0.42]] as const) {
      for (let h = 1; h <= 12 && f * h * mistuned < rate * 0.42; h++) {
        const g = (gain / h ** 0.6) * (0.4 + Math.exp(-(((Math.log2((f * h) / 2100)) / 0.8) ** 2)));
        const step = (2 * Math.PI * f * h * mistuned) / rate;
        for (let i = 0; i < count && start + i < out.length; i++) {
          const envelope = Math.min(1, i / (0.012 * rate), (count - i) / (0.022 * rate));
          // Air pressure sags and recovers a little with each note.
          out[start + i]! += Math.sin(step * i * (1 + 0.012 * Math.exp(-i / (0.02 * rate))) + h) * g * envelope;
        }
      }
    }
    at += span;
  }
  return finish(out, 0.75, rate, 0.03);
}

/** A bronze temple bell. Pairs of close partials make it beat slowly as it fades. */
export function templeBell(rate: number): Float32Array {
  const r = random(300);
  const out = silence(7, rate);
  strike(out, rate, r, 0, 432, 1, [
    [0.5, 1.5, 0.5], [0.502, 1.45, 0.35], [1, 1.35, 1], [1.004, 1.3, 0.7], [1.19, 0.85, 0.75], [1.5, 0.6, 0.35], [2, 0.75, 0.75], [2.012, 0.7, 0.4],
    [2.52, 0.4, 0.42], [3.01, 0.34, 0.4], [4.17, 0.22, 0.3], [5.43, 0.14, 0.24], [6.79, 0.09, 0.18], [8.2, 0.05, 0.14],
  ], 0.0008);
  burst(out, rate, r, 0, 3400, 0.6, 0.004, 0.5);
  return finish(out, 0.7, rate, 0.6);
}

/** The flat clonk of a bell beaten out of sheet iron, rung a few times by a grazing cow. */
export function cowBell(rate: number, take: number): Float32Array {
  const r = random(310 + take);
  const out = silence(2.4, rate);
  const base = [560, 690][take % 2]!;
  let at = 0;
  for (let n = 0; n < 5 + take; n++) {
    strike(out, rate, r, at, base, 0.4 + 0.6 * r(), [[1, 0.09, 1], [1.51, 0.075, 0.8], [2.43, 0.045, 0.55], [3.6, 0.03, 0.4], [5.2, 0.016, 0.3]], 0.006);
    at += between(r, 0.14, 0.52);
  }
  return finish(out, 0.55, rate, 0.12);
}

/** A pressure cooker letting off steam behind the counter. */
export function cooker(rate: number): Float32Array {
  const r = random(320);
  const out = silence(2.9, rate);
  const steam = filterLoop(noise(out.length, r), rate, ['band', 3600, 0.7]);
  let angle = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const blow = Math.min(1, t / 0.35) ** 2 * (t < 2.1 ? 1 : Math.exp(-(t - 2.1) / 0.16));
    angle += (2 * Math.PI * (2380 + 190 * Math.min(1, t / 0.5) + 26 * Math.sin(t * 71) + steam[i]! * 260)) / rate;
    out[i] = blow * (Math.sin(angle) * 0.42 + Math.sin(2 * angle) * 0.1 + steam[i]! * 1.1);
  }
  return finish(out, 0.55, rate, 0.1);
}

/** Two plucked notes for a gate passed, three for the finish. Warm and short, so that it sits behind the engine. */
export function chime(rate: number, notes: readonly number[], gap: number): Float32Array {
  const r = random(330 + notes.length);
  const out = silence(notes.length * gap + 1.1, rate);
  notes.forEach((semitone, n) => strike(out, rate, r, n * gap, 523.25 * 2 ** (semitone / 12), 0.7, [[1, 0.24, 1], [2.002, 0.12, 0.32], [3.99, 0.06, 0.26], [9.2, 0.012, 0.12]], 0.0005));
  return finish(out, 0.5, rate, 0.2);
}

/** How a place answers back, as left and right ears. `seconds` is the time to fall by sixty decibels. */
export interface Echo { readonly left: Float32Array; readonly right: Float32Array }

/** A concrete tube: walls close by, long and hollow, and dull at the top. */
export function tunnelEcho(rate: number): Echo {
  const r = random(400);
  const ear = (): Float32Array => {
    const out = silence(2.6, rate);
    const [low, mid, high] = [new Filter('low', 420, 0.6, rate), new Filter('band', 900, 0.5, rate), new Filter('band', 2900, 0.5, rate)];
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      const w = normal(r) * Math.min(1, t / 0.004);
      out[i] = low.run(w) * 1.5 * Math.exp(-t / 0.42) + mid.run(w) * Math.exp(-t / 0.3) + high.run(w) * 0.8 * Math.exp(-t / 0.13);
    }
    // The nearest walls answer first, and the two long ones flutter.
    for (let n = 1; n < 9; n++) out[Math.round((0.0265 * n + r() * 0.002) * rate)]! += 5 * 0.66 ** n * (n % 2 ? 1 : -1);
    return out;
  };
  return even({ left: ear(), right: ear() });
}

/** Open mountains: next to nothing at first, then a few late, soft answers from the far slopes. */
export function valleyEcho(rate: number): Echo {
  const r = random(410);
  const slopes = Array.from({ length: 9 }, () => ({ at: ratio(r, 0.09, 1.5), side: r(), width: between(r, 0.02, 0.09) }));
  const ear = (side: number): Float32Array => {
    const out = silence(3.1, rate);
    const [low, mid] = [new Filter('low', 750, 0.6, rate), new Filter('band', 1700, 0.5, rate)];
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      let a = 0.2 * Math.min(1, t / 0.05) * Math.exp(-t / 0.5);
      for (const s of slopes) {
        const x = (t - s.at) / s.width;
        if (x > 0) a += 1.1 * (0.35 + 0.65 * (side ? s.side : 1 - s.side)) * x * Math.exp(1 - x) * Math.exp(-s.at / 0.75);
      }
      const w = normal(r);
      out[i] = (low.run(w) + mid.run(w) * 0.55 * Math.exp(-t / 0.5)) * a;
    }
    return out;
  };
  return even({ left: ear(0), right: ear(1) });
}

/** Scales both ears together so that the echo of a steady noise is as loud as the noise. */
function even(echo: Echo): Echo {
  let energy = 0;
  for (const ear of [echo.left, echo.right]) for (const v of ear) energy += v * v;
  const k = 1 / Math.sqrt(energy / 2);
  for (const ear of [echo.left, echo.right]) for (let i = 0; i < ear.length; i++) ear[i]! *= k;
  return echo;
}
