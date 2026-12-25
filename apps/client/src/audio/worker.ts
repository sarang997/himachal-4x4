import { bakeAll, type Sound } from './bank.ts';

/** Makes every sound away from the main thread and hands each one over as it is finished. The worker's name says which. */
for (const sound of bakeAll(self.name === 'sounds-journey')) {
  const copy: Sound = sound;
  postMessage(copy, { transfer: sound.channels.map((c) => c.buffer) });
}
