import { bakeDetail } from '../valley/detail.ts';

export type DetailReply = Uint8Array<ArrayBuffer>;

/** The part of the worker scope used here. The DOM and worker type libraries cannot be loaded together. */
interface Scope { postMessage(message: DetailReply, transfer: Transferable[]): void }

const detail = bakeDetail();
(self as unknown as Scope).postMessage(detail, [detail.buffer]);
