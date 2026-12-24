import * as THREE from 'three/webgpu';
import { Fn, mix, positionWorld, smoothstep, texture, uniform } from 'three/tsl';
import type { GroundMaps } from './ground-maps.ts';

/** Sunlight that is worked out ahead of time, for everything beyond the reach of the live shadow map. */
export class Sunlight {
  /** Middle of the live shadow map. */
  readonly focus = uniform(new THREE.Vector2());
  readonly cover: THREE.DataTexture;
  readonly light: THREE.DataTexture;
  private readonly size: number;

  constructor(maps: GroundMaps) {
    this.size = maps.size;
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

  /** Makes a material receive hill shadows everywhere, and tree shadows where the live ones end. */
  shade(material: THREE.NodeMaterial, trees: boolean): void {
    const baked = texture(this.light, this.uv(positionWorld.xz));
    const sun = trees ? baked.z.mul(mix(1, baked.w, this.distant)) : baked.z;
    material.receivedShadowNode = Fn(([shadow]: [THREE.Node<'float'>]) => shadow.mul(sun)) as unknown as typeof material.receivedShadowNode;
  }

  dispose(): void {
    this.cover.dispose();
    this.light.dispose();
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
