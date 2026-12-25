import { GALLERY, type Highway, type Vec3 } from '@switchback/world';
import { smoothstep } from '@switchback/world';

/** Metres inside a mouth at which the light starts to go, and where it is darkest. A truck changes ends 11 m in. */
const DUSK = 3;
const DARK = 10;

/** The two tunnel mouths, which are really one tunnel. It hides the change of place in the dark between them. */
export class Tunnel {
  private readonly mouths: readonly { x: number; y: number; z: number; out: 1 | -1 }[];
  private readonly last: Vec3 = { x: 0, y: 0, z: 0 };
  private light = 1;

  constructor({ road, portals }: Highway) {
    this.mouths = portals.map((i, end) => ({ x: road.x[i]! + (end === 0 ? 1 : -1) * GALLERY.length, y: road.y[i]!, z: road.z[i]!, out: end === 0 ? 1 : -1 }));
  }

  /** How far the truck was lifted if it has just gone from one mouth to the other, or null if it moved for another reason. */
  carried(position: Vec3): number | null {
    return this.depth(position) > 0 && this.depth(this.last) > 0 && Math.abs(position.x - this.last.x) > GALLERY.length * 2 ? position.y - this.last.y : null;
  }

  /** Eases toward how bright it is where the truck is. Returns a multiplier for the exposure. */
  update(position: Vec3, dt: number): number {
    const wanted = 1 - 0.84 * smoothstep(DUSK, DARK, this.depth(position));
    // Eyes take longer to get used to the dark than to the light.
    this.light += (wanted - this.light) * (1 - Math.exp(-(wanted < this.light ? 14 : 5) * dt));
    Object.assign(this.last, { x: position.x, y: position.y, z: position.z });
    return this.light;
  }

  /** Metres inside the nearest mouth, or a negative number outside. */
  depth(p: Vec3): number {
    let deepest = -Infinity;
    for (const { x, y, z, out } of this.mouths) {
      if (Math.abs(p.z - z) < GALLERY.half + 1 && Math.abs(p.y - y) < GALLERY.height + 2) deepest = Math.max(deepest, (x - p.x) * out > GALLERY.length + 6 ? -Infinity : (x - p.x) * out);
    }
    return deepest;
  }
}
