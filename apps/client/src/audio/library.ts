import { JOURNEY_COUNT, SOUND_COUNT, type Sound } from './bank.ts';

/** Finished sounds, ready to play. */
export class Library {
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly speeds = new Map<string, number>();

  get(name: string): AudioBuffer {
    const buffer = this.buffers.get(name);
    if (!buffer) throw new Error(`There is no sound called ${name}`);
    return buffer;
  }

  /** Engine speed at which a loop plays at its natural rate. */
  rpm(name: string): number {
    return this.speeds.get(name) ?? 1000;
  }

  add({ name, rate, channels, rpm }: Sound): void {
    const buffer = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate: rate });
    channels.forEach((samples, i) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, i));
    this.buffers.set(name, buffer);
    if (rpm) this.speeds.set(name, rpm);
  }

  get size(): number {
    return this.buffers.size;
  }
}

/** Has a worker make every sound, and those of the long journey too if it is `far`. The game never waits for this. */
export function loadLibrary(far = false): Promise<Library> {
  const count = SOUND_COUNT + (far ? JOURNEY_COUNT : 0);
  return new Promise((resolve, reject) => {
    const library = new Library();
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: far ? 'sounds-journey' : 'sounds' });
    worker.addEventListener('error', (event) => reject(new Error(event.message || 'The sound worker could not start')), { once: true });
    worker.addEventListener('message', ({ data }: MessageEvent<Sound>) => {
      library.add(data);
      if (library.size < count) return;
      worker.terminate();
      resolve(library);
    });
  });
}
