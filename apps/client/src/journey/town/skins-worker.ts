import { paintSkins } from './skins.ts';

export type SkinsReply = Uint8Array<ArrayBuffer>;

/** The part of the worker scope used here. The DOM and worker type libraries cannot be loaded together. */
interface Scope { postMessage(message: SkinsReply, transfer: Transferable[]): void }

const skins = paintSkins();
(self as unknown as Scope).postMessage(skins, [skins.buffer]);
