/** Things on and beside the road that can be heard once, as they happen. */
export type HappeningKind = 'thunder' | 'rockfall' | 'rock' | 'splash' | 'sheep' | 'goat' | 'cow' | 'yak' | 'mule' | 'dog' | 'monkey' | 'bell' | 'hooves' | 'shout' | 'whistle';

export interface Happening {
  readonly kind: HappeningKind;
  /** Where it happens, in the coordinates that physics uses at that moment. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** From 0, hardly there, to 1. */
  readonly strength: number;
}

/** More than this in one frame would only be noise. */
const MOST = 24;

/** What has happened since somebody last asked. The simulation adds to it, and the client plays it. */
export class Happenings {
  private list: Happening[] = [];

  add(kind: HappeningKind, x: number, y: number, z: number, strength = 1): void {
    if (this.list.length < MOST) this.list.push({ kind, x, y, z, strength });
  }

  take(): readonly Happening[] {
    const { list } = this;
    if (list.length > 0) this.list = [];
    return list;
  }
}
