import { createValley, type ValleyMap } from '@switchback/world';
import type { Level } from './chunk-mesh.ts';
import type { ChunkRequest, ValleyBundle, WorkerReply } from './worker.ts';

export interface ValleyAssets extends Omit<ValleyBundle, 'data'> {
  readonly map: ValleyMap;
  readonly tiles: TileBuilder;
}

type TilePositions = Float32Array<ArrayBuffer>;

/** Asks the worker for terrain tiles. */
export class TileBuilder {
  private readonly worker: Worker;
  private readonly waiting = new Map<number, (positions: TilePositions) => void>();
  private nextId = 0;

  constructor(worker: Worker) {
    this.worker = worker;
    worker.addEventListener('message', ({ data }: MessageEvent<WorkerReply>) => {
      if (!('id' in data)) return;
      this.waiting.get(data.id)?.(data.positions);
      this.waiting.delete(data.id);
    });
  }

  get pending(): number {
    return this.waiting.size;
  }

  build(cx: number, cz: number, level: Level): Promise<TilePositions> {
    const request: ChunkRequest = { id: this.nextId++, cx, cz, level };
    return new Promise((resolve) => {
      this.waiting.set(request.id, resolve);
      this.worker.postMessage(request);
    });
  }
}

/** Generates the valley off the main thread, so the page stays responsive while it loads. */
export function loadValley(): Promise<ValleyAssets> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'valley' });
    worker.addEventListener('error', (event) => reject(new Error(event.message || 'The terrain worker could not start')), { once: true });
    worker.addEventListener('message', ({ data }: MessageEvent<WorkerReply>) => {
      if (!('bundle' in data)) return;
      const { data: valley, ...rest } = data.bundle;
      resolve({ ...rest, map: createValley(valley), tiles: new TileBuilder(worker) });
    });
  });
}
