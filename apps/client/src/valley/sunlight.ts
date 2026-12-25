import * as THREE from 'three/webgpu';
import { GALLERY, type Highway } from '@switchback/world';
import { abs, cos, float, Fn, mix, positionWorld, smoothstep, step, texture, uniform, vec3 } from 'three/tsl';
import type { GroundMaps } from './ground-maps.ts';

/** Metres between the lamps under the tunnel roof, and from the mouth to the first. */
const LAMPS = { every: 4.4, first: 2.6 } as const;

/** Sunlight that is worked out ahead of time, for everything beyond the reach of the live shadow map. */
export class Sunlight {
  /** Middle of the live shadow map. */
  readonly focus = uniform(new THREE.Vector2());
  readonly cover: THREE.DataTexture;
  readonly light: THREE.DataTexture;
  readonly lanes: THREE.DataTexture;
  private readonly size: number;
  /** 0 in the open, rising to 1 deep inside a tunnel mouth. */
  private readonly inside: THREE.Node<'float'>;
  private readonly lamplight: THREE.Node<'vec3'>;

  constructor(maps: GroundMaps, highway: Highway) {
    this.size = maps.size;
    this.lanes = new THREE.DataTexture(maps.lanes, this.size, this.size, THREE.RGFormat, THREE.HalfFloatType);
    this.lanes.magFilter = this.lanes.minFilter = THREE.LinearFilter;
    this.lanes.needsUpdate = true;
    const { road, portals } = highway;
    let inside: THREE.Node<'float'> = float(0);
    let pools: THREE.Node<'float'> = float(0);
    portals.forEach((i, end) => {
      const out = end === 0 ? 1 : -1;
      const depth = float(road.x[i]! + out * GALLERY.length).sub(positionWorld.x).mul(out);
      const within = step(abs(positionWorld.z.sub(road.z[i]!)), float(GALLERY.half + 0.3)).mul(step(positionWorld.y, float(road.y[i]! + GALLERY.height + 0.3))).mul(step(depth, float(GALLERY.length + 3)));
      inside = inside.add(smoothstep(-1.5, 7, depth).mul(within)) as THREE.Node<'float'>;
      const pool = cos(depth.sub(LAMPS.first).mul((2 * Math.PI) / LAMPS.every)).mul(0.3).add(0.7);
      pools = pools.add(pool.mul(smoothstep(-1, 6, depth)).mul(within).mul(smoothstep(GALLERY.length + 1, GALLERY.length - 7, depth))) as THREE.Node<'float'>;
    });
    this.inside = inside;
    this.lamplight = vec3(1, 0.62, 0.27).mul(pools).mul(0.34) as unknown as THREE.Node<'vec3'>;
    this.cover = this.wrap(maps.cover);
    this.light = this.wrap(maps.light);
  }

  /** Texture coordinates of a position on the map. Texel centres sit on terrain vertices. */
  uv(xz: THREE.Node<'vec2'>): THREE.Node<'vec2'> {
    return xz.add(this.size / 2).div(this.size);
  }

  /** 0 beside the truck, where shadows are live, and 1 where only baked ones reach. */
  get distant(): THREE.Node<'float'> {
    return smoothstep(24, 33, positionWorld.xz.sub(this.focus).length());
  }

  /**
   * Makes a material receive hill shadows everywhere, tree and building shadows where the live ones end, and lamplight
   * in the tunnels. Call it once the material's other nodes are set.
   */
  shade(material: THREE.NodeMaterial, trees: boolean): void {
    const baked = texture(this.light, this.uv(positionWorld.xz));
    const sun = (trees ? baked.z.mul(mix(1, baked.w, this.distant)) : baked.z).mul(this.inside.oneMinus());
    if (material instanceof THREE.MeshStandardNodeMaterial) {
      const open = this.inside.mul(-0.93).add(1);
      material.aoNode = material.aoNode ? (material.aoNode as THREE.Node<'float'>).mul(open) : open;
      if (material.colorNode) {
        const lit = (material.colorNode as THREE.Node<'vec3'>).mul(this.lamplight);
        material.emissiveNode = material.emissiveNode ? (material.emissiveNode as THREE.Node<'vec3'>).add(lit) : lit;
      }
    }
    material.receivedShadowNode = Fn(([shadow]: [THREE.Node<'float'>]) => shadow.mul(sun)) as unknown as typeof material.receivedShadowNode;
  }

  dispose(): void {
    this.cover.dispose();
    this.light.dispose();
    this.lanes.dispose();
  }

  private wrap(data: Uint8Array<ArrayBuffer>): THREE.DataTexture {
    const map = new THREE.DataTexture(data, this.size, this.size);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  }
}
