import { engineLoop, ENGINES, LOADS, type EngineName } from './bank.ts';
import { ease, type Mixer } from './mixer.ts';

interface Layer {
  readonly rpm: number;
  readonly load: number;
  readonly speed: number;
  readonly source: AudioBufferSourceNode;
  readonly level: GainNode;
  gain: number;
}

/**
 * A running engine. Every loop covers the same number of engine cycles, so all of them play all the time, in step with each
 * other, and only the ones either side of the present speed are turned up. Their pulses line up and nothing smears.
 */
export class EngineVoice {
  private readonly mixer: Mixer;
  private readonly layers: Layer[] = [];
  private readonly speeds: readonly number[];
  private readonly loads: readonly number[];
  private rpm = 0;

  constructor(mixer: Mixer, engine: EngineName, out: AudioNode, rpm: number) {
    const { context, library } = mixer;
    this.mixer = mixer;
    this.speeds = ENGINES[engine].speeds;
    this.loads = LOADS[engine];
    const start = mixer.now + 0.02;
    // Part-way in, so that two trucks side by side do not fire together. In step means the same share of every loop.
    const share = Math.random();
    this.loads.forEach((_, load) => this.speeds.forEach((speed, i) => {
      const name = engineLoop(engine, this.loads[load]!, speed);
      const buffer = library.get(name);
      const base = library.rpm(name);
      const source = new AudioBufferSourceNode(context, { buffer, loop: true, playbackRate: rpm / base });
      const level = new GainNode(context, { gain: 0 });
      source.connect(level).connect(out);
      source.start(start, share * buffer.duration);
      this.layers.push({ rpm: base, load, speed: i, source, level, gain: 0 });
    }));
    this.rpm = rpm;
  }

  /** `load` runs from 0, on the overrun, to 1. `pitch` shifts everything, for an engine that comes closer or moves away. */
  set(rpm: number, load: number, gain: number, pitch = 1, time = 0.03): void {
    const { speeds, loads } = this;
    const { now } = this.mixer;
    let low = 0;
    while (low < speeds.length - 2 && rpm > speeds[low + 1]!) low++;
    const between = Math.max(0, Math.min(1, Math.log(rpm / speeds[low]!) / Math.log(speeds[low + 1]! / speeds[low]!)));
    const turned = Math.abs(rpm * pitch - this.rpm) > 0.5;
    if (turned) this.rpm = rpm * pitch;
    for (const layer of this.layers) {
      const bySpeed = layer.speed === low ? blend(1 - between) : layer.speed === low + 1 ? blend(between) : 0;
      const byLoad = loads.length === 1 ? 1 : blend(layer.load === 0 ? 1 - load : load);
      const wanted = gain * bySpeed * byLoad;
      if (Math.abs(wanted - layer.gain) > 0.0015 || (wanted === 0 && layer.gain !== 0)) {
        layer.gain = wanted;
        ease(layer.level.gain, wanted, now, time);
      }
      // All of them turn together, even the silent ones, or they would fall out of step.
      if (turned) ease(layer.source.playbackRate, this.rpm / layer.rpm, now, time);
    }
  }

  stop(fade = 0.15): void {
    const { now } = this.mixer;
    for (const { source, level } of this.layers) {
      ease(level.gain, 0, now, fade / 3);
      source.stop(now + fade * 1.5);
      source.addEventListener('ended', () => level.disconnect(), { once: true });
    }
  }
}

/** Between adding levels and adding powers, because neighbouring loops share their low notes but not their noise. */
const blend = (t: number): number => Math.sin((Math.max(0, Math.min(1, t)) * Math.PI) / 2) ** 1.35;
