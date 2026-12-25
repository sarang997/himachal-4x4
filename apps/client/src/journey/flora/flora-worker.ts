import { bakeImpostors, type Impostors } from './impostors.ts';
import { CELLS, paintSheet, SHEET_SIDE, shrink, type Level } from './sheet.ts';

/** Everything painted for plants: the sheet that leaves are cut from, and pictures of whole plants for the distance. */
export interface FloraPictures { readonly sheet: Level[]; readonly pictures: Impostors; readonly tookMs: number }

/** The part of the worker scope used here. The DOM and worker type libraries cannot be loaded together. */
interface Scope { postMessage(message: FloraPictures, transfer: Transferable[]): void }

const began = performance.now();
const sheet = shrink(paintSheet(), SHEET_SIDE, SHEET_SIDE, Object.values(CELLS));
const pictures = bakeImpostors(sheet);
(self as unknown as Scope).postMessage({ sheet, pictures, tookMs: performance.now() - began }, [...sheet, ...pictures.colour, ...pictures.shape].map((l) => l.data.buffer));
