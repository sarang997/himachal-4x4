import { decodeWorld, Land } from '@switchback/world';
import type { JourneyAssets } from './journey-scenery.ts';
import { TileSource } from './tile-source.ts';
import type { DetailReply } from './detail-worker.ts';
import type { FloraPictures } from './flora/flora-worker.ts';
import type { SkinsReply } from './town/skins-worker.ts';

export type Journey = Omit<JourneyAssets, 'props'>;

/** More copies of the world than this would only fill up memory. */
const MOST_WORKERS = 3;

/** Fetches the world, unpacks it here and in every worker, and paints the close-up textures. */
export async function loadJourney(layers: number): Promise<Journey> {
  const response = await fetch(`${import.meta.env.BASE_URL}worlds/himachal.world`);
  if (!response.ok || !response.body) throw new Error(`The world could not be fetched (${response.status})`);
  const bytes = new Uint8Array(await new Response(await unpacked(response)).arrayBuffer());
  const workers = Math.min(MOST_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
  const [source, detail, flora, skins] = await Promise.all([TileSource.open(bytes, workers), paintDetail(), paintFlora(), paintSkins()]);
  return { source, detail, flora, skins, layers, land: new Land(decodeWorld(bytes)) };
}

/** Some servers unpack the file on the way because of its name, and others send it as it is. */
async function unpacked(response: Response): Promise<ReadableStream> {
  const [peek, rest] = response.body!.tee();
  const reader = peek.getReader();
  const { value } = await reader.read();
  void reader.cancel();
  return value?.[0] === 0x1f && value[1] === 0x8b ? rest.pipeThrough(new DecompressionStream('gzip')) : rest;
}

/** Runs a worker that makes one thing and stops. */
function made<T>(worker: Worker): Promise<T> {
  return new Promise((resolve, reject) => {
    worker.addEventListener('error', (event) => reject(new Error(event.message || 'Textures could not be painted')), { once: true });
    worker.addEventListener('message', ({ data }: MessageEvent<T>) => {
      worker.terminate();
      resolve(data);
    }, { once: true });
  });
}

const paintDetail = (): Promise<DetailReply> => made(new Worker(new URL('./detail-worker.ts', import.meta.url), { type: 'module', name: 'detail' }));
const paintFlora = (): Promise<FloraPictures> => made(new Worker(new URL('./flora/flora-worker.ts', import.meta.url), { type: 'module', name: 'flora' }));
const paintSkins = (): Promise<SkinsReply> => made(new Worker(new URL('./town/skins-worker.ts', import.meta.url), { type: 'module', name: 'skins' }));
