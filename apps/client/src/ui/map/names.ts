/** A name that wants to be written on the map beside a dot. Sizes and positions are in pixels. */
export interface Name {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Room to leave around the dot. */
  readonly dot: number;
}

export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

const meet = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Where a name may stand beside its dot, best first. */
function* choices({ x, y, width: w, height: h, dot }: Name): Generator<Box> {
  const gap = dot + 3;
  const box = (x0: number, y0: number): Box => ({ x0, y0, x1: x0 + w, y1: y0 + h });
  yield box(x + gap, y - h / 2);
  yield box(x - gap - w, y - h / 2);
  yield box(x + gap * 0.6, y - gap * 0.6 - h);
  yield box(x + gap * 0.6, y + gap * 0.6);
  yield box(x - gap * 0.6 - w, y - gap * 0.6 - h);
  yield box(x - gap * 0.6 - w, y + gap * 0.6);
  yield box(x - w / 2, y - gap - h);
  yield box(x - w / 2, y + gap);
}

/**
 * Finds room for names, most important first, so that none lies on another name or on another place's dot.
 * Names without room get null, and their dots leave room for others.
 */
export function placeNames(names: readonly Name[]): (Box | null)[] {
  const taken: Box[] = [];
  return names.map((name) => {
    const { x, y, dot } = name;
    const own: Box = { x0: x - dot, y0: y - dot, x1: x + dot, y1: y + dot };
    if (taken.some((t) => meet(t, own))) return null;
    for (const box of choices(name)) {
      if (taken.some((t) => meet(t, box))) continue;
      taken.push(box, own);
      return box;
    }
    return null;
  });
}
