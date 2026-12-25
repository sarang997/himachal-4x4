import { Built, lineOf, sampleOf, tunnelsOf, TUNNEL_HEIGHT, type Land } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { float, positionWorld } from 'three/tsl';
import { uniform } from '../render/shared.ts';

/** Metres from the eye at which the hole in the hill is cut. Farther away the mouth is a few pixels. */
const NEAR = 420;
/** Metres in front of a portal and behind it from which the hill is cleared. */
const CLEAR = { before: 7, behind: 34 } as const;

interface Mouth { readonly x: number; readonly y: number; readonly z: number; readonly hx: number; readonly hz: number; readonly half: number }

/** The tunnels of the world. The drawn hill is solid, so its mouths are cut open where someone might look in. */
export class Bores {
  private readonly land: Land;
  private readonly mouths: readonly Mouth[];
  /** For each of the two nearest mouths: position with half the width, and the way out. */
  private readonly place = [uniform(new THREE.Vector4()), uniform(new THREE.Vector4())] as const;
  private readonly way = [uniform(new THREE.Vector2(0, 1)), uniform(new THREE.Vector2(0, 1))] as const;
  private readonly pieces: number[] = [];
  /** Whether a mouth is close enough to need its hole. */
  open = false;
  /** Metres that the player is inside a tunnel, or below zero outside. */
  depth = -Infinity;

  constructor(land: Land) {
    this.land = land;
    const mouths: Mouth[] = [];
    for (const { road, from, to } of tunnelsOf(land.roads)) {
      const r = land.roads[road]!;
      for (const [i, way] of [[from - 1, -1], [to, 1]] as const) {
        if (i < 0 || i + 1 >= r.count) continue;
        const [dx, dz] = [r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!];
        const l = Math.hypot(dx, dz) || 1;
        const [hx, hz] = [(dx / l) * way, (dz / l) * way];
        mouths.push({ x: (r.x[i]! + r.x[i + 1]!) / 2 + hx * 2, y: (r.y[i]! + r.y[i + 1]!) / 2, z: (r.z[i]! + r.z[i + 1]!) / 2 + hz * 2, hx, hz, half: r.paved[i]! + 0.75 });
      }
    }
    this.mouths = mouths;
  }

  /** `eye` and `player` are in world coordinates. */
  update(eye: { x: number; z: number }, player: { x: number; y: number; z: number }, origin: { readonly x: number; readonly z: number }): void {
    const near = this.mouths.map((m) => ({ m, d: Math.hypot(m.x - eye.x, m.z - eye.z) })).filter(({ d }) => d < NEAR).sort((a, b) => a.d - b.d);
    this.open = near.length > 0;
    for (let k = 0; k < 2; k++) {
      const found = near[k]?.m;
      if (found) {
        this.place[k]!.value.set(found.x - origin.x, found.y, found.z - origin.z, found.half);
        this.way[k]!.value.set(found.hx, found.hz);
      } else this.place[k]!.value.set(0, -1e5, 0, 0);
    }
    this.depth = this.inside(player.x, player.y, player.z);
  }

  /** Whether a pixel of the hill stands in the way of a tunnel. */
  blocked(): THREE.Node<'bool'> {
    const test = (k: 0 | 1) => {
      const [p, w] = [this.place[k], this.way[k]];
      const d = positionWorld.sub(p.xyz);
      const along = d.xz.dot(w);
      const aside = d.x.mul(w.y).sub(d.z.mul(w.x)).abs();
      // The arch is close enough to an ellipse above its straight walls.
      const wide = aside.div(p.w.add(0.35));
      const tall = d.y.sub(3.1).max(0).div(TUNNEL_HEIGHT - 2.8);
      // Behind the mouth the floor has a surface of its own.
      const floor = along.lessThan(-1.6).select(float(-1.5), float(0.3));
      return along.lessThan(CLEAR.before).and(along.greaterThan(-CLEAR.behind)).and(wide.mul(wide).add(tall.mul(tall)).lessThan(1)).and(d.y.greaterThan(floor));
    };
    return test(0).or(test(1)) as unknown as THREE.Node<'bool'>;
  }

  /** Metres from a place in a tunnel to the nearer of its ends, or a negative number outside. */
  private inside(x: number, y: number, z: number): number {
    if (!this.mouths.some((m) => Math.hypot(m.x - x, m.z - z) < 900)) return -Infinity;
    for (const piece of this.land.roadIndex.within(x - 9, z - 9, x + 9, z + 9, this.pieces)) {
      const r = this.land.roads[lineOf(piece)]!;
      const i = sampleOf(piece);
      if (r.built[i] !== Built.Tunnel || Math.abs(r.y[i]! - y) > 6) continue;
      if (Math.hypot(r.x[i]! - x, r.z[i]! - z) > 9) continue;
      let k = 0;
      while (k < 30 && r.built[i - k] === Built.Tunnel && r.built[i + k] === Built.Tunnel) k++;
      return k * 4 - 2;
    }
    return -1;
  }
}
