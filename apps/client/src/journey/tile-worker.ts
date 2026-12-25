import { decodeWorld, Land, makeGroundTile, TILE, type OpenTunnels, type TileThings } from '@switchback/world';
import { HillShade, type ShadeJob } from './hill-shade.ts';
import { paint } from './painter.ts';
import { buffersOf, makeStand, type Reach, type Stand } from './stand-maker.ts';
import { makeTile, type TileImage } from './tile-maker.ts';

export type Job =
  | { readonly kind: 'image'; readonly id: number; readonly level: number; readonly tx: number; readonly tz: number }
  | { readonly kind: 'solid'; readonly id: number; readonly tx: number; readonly tz: number; readonly open: OpenTunnels }
  | { readonly kind: 'stand'; readonly id: number; readonly reach: Reach; readonly px: number; readonly pz: number; readonly fades: { readonly least: number; readonly most: number } }
  | { readonly kind: 'shade'; readonly id: number; readonly job: ShadeJob };

/** Ground for the wheels, with what is needed to grow plants on it. */
export interface SolidTile {
  readonly heights: Float32Array<ArrayBuffer>;
  readonly surfaces: Uint8Array<ArrayBuffer>;
  readonly water: Float32Array<ArrayBuffer>;
  readonly things: TileThings;
  /** Red, green and blue of every square metre, and what grows there, as the painter packs it. */
  readonly look: Uint8Array<ArrayBuffer>;
}

export type Reply = { readonly ready: true; readonly tookMs: number } | { readonly id: number; readonly image: TileImage } | { readonly id: number; readonly solid: SolidTile } | { readonly id: number; readonly stand: Stand } | { readonly id: number; readonly shade: Uint8Array<ArrayBuffer> };

/** The part of the worker scope used here. The DOM and worker type libraries cannot be loaded together. */
interface Scope {
  onmessage: ((event: MessageEvent<ArrayBuffer | Job>) => void) | null;
  postMessage(message: Reply, transfer: Transferable[]): void;
}
const scope = self as unknown as Scope;
let land: Land | null = null;
let hills: HillShade | null = null;

function solid(tx: number, tz: number, open: OpenTunnels): SolidTile {
  const { heights, surfaces, water, things } = makeGroundTile(land!, tx, tz, open);
  const { colour, growth } = paint(land!, land!.survey(tx * TILE - 1, tz * TILE - 1, 1, TILE + 2, 1, open), 0, false, true);
  for (let k = 0; k < growth!.length; k++) colour[k * 4 + 3] = growth![k]!;
  return { heights: heights as Float32Array<ArrayBuffer>, surfaces: surfaces as Uint8Array<ArrayBuffer>, water: water as Float32Array<ArrayBuffer>, things, look: colour as Uint8Array<ArrayBuffer> };
}

scope.onmessage = ({ data }) => {
  if (data instanceof ArrayBuffer) {
    const began = performance.now();
    land = new Land(decodeWorld(new Uint8Array(data)));
    return scope.postMessage({ ready: true, tookMs: performance.now() - began }, []);
  }
  if (data.kind === 'image') {
    const image = makeTile(land!, data.level, data.tx, data.tz);
    return scope.postMessage({ id: data.id, image }, [image.heights.buffer, image.colour.buffer, image.ground.buffer, image.shape.buffer, ...(image.road ? [image.road.buffer] : [])]);
  }
  if (data.kind === 'stand') {
    const stand = makeStand(land!, data.reach, data.px, data.pz, data.fades);
    return scope.postMessage({ id: data.id, stand }, buffersOf(stand));
  }
  if (data.kind === 'shade') {
    hills ??= new HillShade(land!);
    const shade = hills.cast(data.job);
    return scope.postMessage({ id: data.id, shade }, [shade.buffer]);
  }
  const tile = solid(data.tx, data.tz, data.open);
  scope.postMessage({ id: data.id, solid: tile }, [tile.heights.buffer, tile.surfaces.buffer, tile.water.buffer, tile.look.buffer]);
};
