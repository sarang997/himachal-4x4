import type { GroundTile, OpenTunnels } from '@switchback/world';
import type { ShadeJob } from './hill-shade.ts';
import type { Reach, Stand } from './stand-maker.ts';
import type { TileImage } from './tile-maker.ts';
import type { Job, Reply, SolidTile } from './tile-worker.ts';

type Ask = Job extends infer J ? (J extends { id: number } ? Omit<J, 'id'> : never) : never;
type Answer = Extract<Reply, { id: number }>;
export type LookedAt = GroundTile & Pick<SolidTile, 'look'>;

/** Metres over which distant plants thin out. */
export const FADES = { least: 620, most: 1750 } as const;

interface Hand { readonly worker: Worker; busy: number }
interface Waiting { readonly job: Ask; readonly rank: number; readonly hand: Hand | null; readonly resolve: (answer: Answer) => void }

/** Which jobs go first: ground that wheels are about to need, then what is seen close by, then what is far away. */
const RANK = { solid: 0, image: 1, shade: 1, near: 2, far: 3 } as const;
/** Jobs that a worker holds at once: the one it does, and one more so that it need not wait for the next. */
const DEEP = 2;

/** A few workers that each hold the whole world and make pieces of it on request. */
export class TileSource {
  private readonly hands: Hand[] = [];
  private readonly waiting = new Map<number, { resolve: (answer: Answer) => void; hand: Hand }>();
  /** Jobs that no worker has yet, the most urgent first. */
  private readonly line: Waiting[] = [];
  private nextId = 0;

  /** Every worker gets its own copy of the unpacked world file. */
  static async open(bytes: Uint8Array, count: number): Promise<TileSource> {
    const source = new TileSource();
    await Promise.all(Array.from({ length: count }, () => new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./tile-worker.ts', import.meta.url), { type: 'module', name: 'himachal' });
      const hand: Hand = { worker, busy: 0 };
      worker.addEventListener('error', (event) => reject(new Error(event.message || 'A terrain worker could not start')), { once: true });
      worker.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
        if ('ready' in data) return resolve();
        const wait = source.waiting.get(data.id);
        source.waiting.delete(data.id);
        hand.busy--;
        source.deal();
        wait?.resolve(data);
      });
      source.hands.push(hand);
      const copy = bytes.slice().buffer;
      worker.postMessage(copy, [copy]);
    })));
    return source;
  }

  /** Jobs that have been handed out and not answered yet. */
  get pending(): number {
    return this.waiting.size + this.line.length;
  }

  get size(): number {
    return this.hands.length;
  }

  image(level: number, tx: number, tz: number): Promise<TileImage> {
    return this.ask({ kind: 'image', level, tx, tz }, RANK.image).then((a) => (a as { image: TileImage }).image);
  }

  solid(tx: number, tz: number, open: OpenTunnels): Promise<LookedAt> {
    return this.ask({ kind: 'solid', tx, tz, open }, RANK.solid).then((a) => ({ ...(a as { solid: SolidTile }).solid, tx, tz }));
  }

  /** Whatever stands on a patch of land. `fades` is the range in metres over which distant plants thin out. */
  stand(reach: Reach, px: number, pz: number): Promise<Stand> {
    return this.ask({ kind: 'stand', reach, px, pz, fades: FADES }, RANK[reach]).then((a) => (a as { stand: Stand }).stand);
  }

  /** Hill shadows always go to the same worker, which remembers the shape of the land around. */
  shade(job: ShadeJob): Promise<Uint8Array<ArrayBuffer>> {
    return this.ask({ kind: 'shade', job }, RANK.shade, this.hands[0]).then((a) => (a as { shade: Uint8Array<ArrayBuffer> }).shade);
  }

  dispose(): void {
    for (const { worker } of this.hands) worker.terminate();
    this.waiting.clear();
    this.line.length = 0;
  }

  private ask(job: Ask, rank: number, hand: Hand | null = null): Promise<Answer> {
    return new Promise((resolve) => {
      let i = this.line.length;
      while (i > 0 && this.line[i - 1]!.rank > rank) i--;
      this.line.splice(i, 0, { job, rank, hand, resolve });
      this.deal();
    });
  }

  /** Hands out jobs to whoever has room for them. */
  private deal(): void {
    for (let i = 0; i < this.line.length;) {
      const { job, hand, resolve } = this.line[i]!;
      const to = hand ?? this.hands.reduce((a, b) => (b.busy < a.busy ? b : a));
      if (to.busy >= DEEP) {
        if (!hand) return;
        i++;
        continue;
      }
      this.line.splice(i, 1);
      const id = this.nextId++;
      to.busy++;
      this.waiting.set(id, { resolve, hand: to });
      to.worker.postMessage({ ...job, id });
    }
  }
}
