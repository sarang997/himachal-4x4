import { between, Filter, filterLoop, level, noise, normal, pinkLoop, random, ring } from './dsp.ts';

/** What makes one engine sound unlike another. */
export interface EngineSpec {
  readonly cylinders: number;
  /** Engine speeds to make loops at. The player blends between neighbours. */
  readonly speeds: readonly number[];
  /** Complete engine cycles in each loop. It is the same at every speed, so that loops played together stay in step. */
  readonly cycles: number;
  /** Quarter-wave pipe resonance in Hz, how strongly it rings, and where the silencer cuts off. */
  readonly pipe: number;
  readonly ringing: number;
  readonly silencer: number;
  /** Length of each pulse compared with a two-litre diesel. Big cylinders take longer to empty. */
  readonly pulse: number;
  /** How much of the noise of the gas itself gets out. */
  readonly rasp: number;
  /** Loudness of the hammering of combustion and valves, and the pitch of the block compared with a two-litre diesel. */
  readonly knock: number;
  readonly block: number;
  /** Loudness of the intake and the fan. */
  readonly breath: number;
  /** How uneven the cylinders are. */
  readonly lope: number;
}

/** A turbo-diesel that has seen some mountains. */
export const TRUCK_ENGINE: EngineSpec = {
  cylinders: 4, speeds: [720, 1000, 1400, 1900, 2600, 3500, 4500], cycles: 30, pipe: 33, ringing: 0.5, silencer: 620, pulse: 1, rasp: 0.5, knock: 1, block: 1, breath: 0.5, lope: 0.12,
};
export const LORRY_ENGINE: EngineSpec = {
  cylinders: 6, speeds: [560, 950, 1500, 2200], cycles: 20, pipe: 24, ringing: 0.55, silencer: 480, pulse: 1.35, rasp: 0.6, knock: 1.25, block: 0.68, breath: 0.6, lope: 0.08,
};
export const JEEP_ENGINE: EngineSpec = {
  cylinders: 4, speeds: [760, 1400, 2300, 3400], cycles: 20, pipe: 37, ringing: 0.45, silencer: 700, pulse: 0.95, rasp: 0.5, knock: 1.1, block: 1.08, breath: 0.4, lope: 0.14,
};
export const CAR_ENGINE: EngineSpec = {
  cylinders: 4, speeds: [850, 1700, 2900, 4300], cycles: 20, pipe: 46, ringing: 0.4, silencer: 760, pulse: 1.05, rasp: 0.3, knock: 0.22, block: 1.7, breath: 0.6, lope: 0.03,
};
/** One big cylinder that fires every other turn, for the slow thump that carries across a valley. */
export const BIKE_ENGINE: EngineSpec = {
  cylinders: 1, speeds: [950, 1700, 2700, 4000], cycles: 16, pipe: 62, ringing: 0.42, silencer: 1300, pulse: 1.7, rasp: 0.9, knock: 0.3, block: 1.5, breath: 0.25, lope: 0.08,
};

/** Resonances of a two-litre block: Hz, seconds to fade and strength. */
const BLOCK: readonly (readonly [number, number, number])[] = [
  [410, 0.0075, 0.8], [760, 0.006, 0.9], [1180, 0.0042, 1], [1690, 0.0034, 0.95], [2350, 0.0026, 0.8], [3150, 0.002, 0.6], [4400, 0.0015, 0.38], [6100, 0.0011, 0.22],
];

export interface EngineLoop {
  readonly samples: Float32Array;
  /** Engine speed at which the loop plays at its natural rate. */
  readonly rpm: number;
}

/**
 * One loop of an engine at a steady speed. Each firing sends a pulse of gas down the exhaust and a hammer blow through the
 * block. The pipe and the block then colour them, which is where the character comes from. `load` runs from 0, on the
 * overrun, to 1, flat out.
 */
export function bakeEngine(spec: EngineSpec, wanted: number, load: number, rate: number, seed: number): EngineLoop {
  const { cylinders, cycles } = spec;
  const r = random(seed + Math.round(wanted) * 7 + Math.round(load * 97));
  const length = Math.round((cycles * 120 * rate) / wanted);
  const perCycle = length / cycles;
  const rpm = (cycles * 120 * rate) / length;
  const strength = 0.22 + 0.78 * load;

  // Every cylinder has a slightly different pipe, compression and distance from the ear.
  const own = Array.from({ length: cylinders }, () => ({ gas: 1 + normal(r) * spec.lope, blow: 1 + normal(r) * 0.16, late: between(r, 0, 0.0016), modes: BLOCK.map(() => between(r, 0.65, 1.35)) }));
  const gas = new Float32Array(length);
  const jet = new Float32Array(length);
  const hammer = new Float32Array(length);
  // Seconds that the exhaust valve takes to blow down. It is partly a matter of time and partly of crank angle.
  const blowdown = spec.pulse * (0.0007 + 0.0075 * (120 / rpm));
  const scale = 1 / (blowdown * rate);
  for (let c = 0; c < cycles; c++) {
    for (let k = 0; k < cylinders; k++) {
      const cylinder = own[k]!;
      const fires = ((c + k / cylinders) * perCycle + normal(r) * 0.0022 * perCycle) / rate;
      const vigour = 1 + normal(r) * (0.035 + 0.05 * (1 - load));

      // Exhaust: a fast rise, a slower fall, and a weaker pull back as the slug of gas leaves.
      const opens = (fires + cylinder.late) * rate + perCycle * 0.17;
      const span = Math.min(length, Math.ceil(9 / scale));
      for (let i = 0; i < span; i++) {
        const x = i * scale;
        const push = cylinder.gas * vigour * strength * (x * Math.exp(1 - x) - 0.36 * (x / 2.6) * Math.exp(1 - x / 2.6));
        const at = (Math.floor(opens) + i + length) % length;
        gas[at]! += push;
        jet[at]! += Math.max(0, push);
      }

      // Combustion lights with a crack that rings the block. It is loudest at idle, when a diesel lights late and all at once.
      const crack = spec.knock * cylinder.blow * vigour * (0.62 + 0.5 * load) * between(r, 0.72, 1.28);
      const lit = fires + length / rate;
      BLOCK.forEach(([f, decay, g], m) => {
        const tilt = 1 + (m - 3) * 0.05 * (rpm / 2500);
        ring(hammer, rate, lit + between(r, 0, 0.0002), f * spec.block * between(r, 0.985, 1.015), decay / Math.sqrt(spec.block), crack * g * tilt * cylinder.modes[m]! * between(r, 0.6, 1.4), { phase: r() * 6.28, attack: 0.00015 });
      });
      // The injector and both valves tick as they shut.
      for (const [when, g] of [[-0.022, 0.16], [0.23, 0.13], [0.47, 0.12]] as const) {
        ring(hammer, rate, lit + (when * perCycle) / rate, between(r, 3300, 5200) * Math.sqrt(spec.block), 0.0009, g * between(r, 0.5, 1.3), { phase: r() * 6.28 });
      }
    }
  }

  // Gas rushing past the valve hisses in time with the pulses.
  const hiss = filterLoop(noise(length, r), rate, ['band', 1500, 0.5]);
  for (let i = 0; i < length; i++) gas[i]! += hiss[i]! * jet[i]! * spec.rasp * 0.55;

  const pipe = tailpipe(gas, rate, spec, load);
  const intake = filterLoop(pinkLoop(length, r), rate, ['band', 340, 0.8]);
  const fan = filterLoop(pinkLoop(length, r), rate, ['band', 900 + rpm * 0.12, 0.5]);

  const out = new Float32Array(length);
  const air = spec.breath * (rpm / 4500);
  for (let i = 0; i < length; i++) {
    const breathing = 0.55 + 0.45 * Math.sin((2 * Math.PI * cylinders * cycles * i) / length);
    out[i] = pipe[i]! * 2.1 + hammer[i]! * 0.2 * (0.75 + 0.25 * load) + intake[i]! * air * breathing * (0.35 + 1.1 * load) + fan[i]! * air * 0.5;
  }
  filterLoop(out, rate, ['high', 26, 0.7]);
  return { samples: level(out, 0.16), rpm };
}

/** Sends the pulses down the pipe. The open end throws each one back upside down, and the silencer takes off the edge. */
function tailpipe(gas: Float32Array, rate: number, spec: EngineSpec, load: number): Float32Array {
  const { length } = gas;
  const out = new Float32Array(length);
  // A quarter wave fits the pipe, so an echo returns after half a wave.
  const main = Math.max(8, Math.round(rate / (spec.pipe * 2)));
  const box = Math.max(4, Math.round(main * 0.137));
  const line = new Float32Array(main);
  const chamber = new Float32Array(box);
  const soft = new Filter('low', 1500, 0.6, rate);
  const dull = new Filter('low', spec.silencer * (0.75 + 0.55 * load), 0.75, rate);
  const duller = new Filter('low', spec.silencer * 3.4, 0.6, rate);
  // An open pipe is a poor radiator of low notes, which is why an exhaust growls rather than hums.
  const lean = Math.exp((-2 * Math.PI * 230) / rate / spec.pulse);
  let [was, thin] = [0, 0];
  // Starts well before the loop does, so that the pipe has settled.
  for (let i = -Math.min(length, Math.round(rate * 0.6)); i < length; i++) {
    const at = (i + length * 2) % main;
    const x = gas[(i + length) % length]!;
    const echo = soft.run(line[at]!);
    const wave = x - echo * spec.ringing;
    line[at] = wave;
    const b = (i + length * 2) % box;
    const boxed = wave + chamber[b]! * 0.42;
    chamber[b] = wave - chamber[b]! * 0.3;
    // What gets past the silencer, plus a little that leaks straight through.
    const y = dull.run(boxed) + duller.run(boxed) * 0.16;
    thin = lean * (thin + y - was);
    was = y;
    if (i >= 0) out[i] = thin + y * 0.12;
  }
  return out;
}
