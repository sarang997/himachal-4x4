import { CHUNK_SIZE, generateValley, type ValleyData } from '@switchback/world';
import { buildChunkPositions, type Level } from './chunk-mesh.ts';
import { bakeDetail } from './detail.ts';
import { bakeGroundMaps, buildFarLand, type FarLand, type GroundMaps } from './ground-maps.ts';

export interface ValleyBundle {
  readonly data: ValleyData;
  readonly maps: GroundMaps;
  readonly detail: Uint8Array<ArrayBuffer>;
  readonly far: FarLand;
  /** Milliseconds spent in the worker. */
  readonly tookMs: number;
}
export interface ChunkRequest { readonly id: number; readonly cx: number; readonly cz: number; readonly level: Level }
export type WorkerReply = { readonly bundle: ValleyBundle } | { readonly id: number; readonly positions: Float32Array<ArrayBuffer> };

/** The part of the worker scope used here. The DOM and worker type libraries cannot be loaded together. */
interface Scope {
  onmessage: ((event: MessageEvent<ChunkRequest>) => void) | null;
  postMessage(message: WorkerReply, transfer: Transferable[]): void;
}
const scope = self as unknown as Scope;

const began = performance.now();
const data = generateValley();
const cells = Math.sqrt(data.heights.length) - 1;
if (cells % CHUNK_SIZE !== 0) throw new Error('The map does not divide into whole tiles');
// This copy stays here to build tiles from. The rest moves to the page.
const heights = data.heights.slice();
const maps = bakeGroundMaps(data, cells + 1);
const detail = bakeDetail();
const far = buildFarLand(cells);
scope.postMessage({ bundle: { data, maps, detail, far, tookMs: performance.now() - began } }, [
  data.heights.buffer, data.surfaces.buffer, data.trailDistance.buffer, maps.cover.buffer, maps.light.buffer, maps.lanes.buffer, detail.buffer,
  far.positions.buffer, far.normals.buffer, far.colours.buffer, far.index.buffer,
]);

scope.onmessage = ({ data: { id, cx, cz, level } }) => {
  const positions = buildChunkPositions(heights, cells, cx, cz, level) as Float32Array<ArrayBuffer>;
  scope.postMessage({ id, positions }, [positions.buffer]);
};
