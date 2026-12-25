import * as THREE from 'three/webgpu';
import type { Surroundings } from '../flora/foliage.ts';
import { PATCH, type Ball, type Stand } from '../stand-maker.ts';
import { waterGeometry, waterMaterial } from '../water/water-view.ts';
import type { BuiltMesh } from './mesh.ts';
import { deckMaterial, farMaterial, nearMaterial, skinTexture, SWAP } from './town-material.ts';
import type { DeckMesh } from './works.ts';

/** Metres within which buildings throw live shadows. */
const SHADOWS = 60;

interface Held {
  readonly x: number;
  readonly z: number;
  readonly size: number;
  readonly near: boolean;
  /** Buildings, which are only drawn within a range of distances. */
  readonly built: readonly THREE.Mesh[];
  /** Everything else of the patch. */
  readonly rest: readonly THREE.Mesh[];
  readonly geometries: readonly THREE.BufferGeometry[];
}

/** Houses, bridges, tunnels, barriers and water: whatever was made as one mesh for each patch of land. */
export class TownView {
  readonly group = new THREE.Group();
  private readonly held = new Map<Stand, Held>();
  private readonly solid: THREE.Material;
  private readonly cut: THREE.Material;
  private readonly far: THREE.Material;
  private readonly deck: THREE.Material;
  private readonly water: THREE.Material;
  private moves = NaN;

  constructor(skins: Uint8Array<ArrayBuffer>, detail: THREE.DataArrayTexture, around: Surroundings) {
    const map = skinTexture(skins);
    this.solid = nearMaterial(map, detail, around, false);
    this.cut = nearMaterial(map, detail, around, true);
    this.far = farMaterial(map, detail, around);
    this.deck = deckMaterial(detail, around);
    this.water = waterMaterial(detail, around);
  }

  add(stand: Stand): void {
    this.remove(stand);
    const { built, deck, water } = stand;
    if (!built && !deck && !water) return;
    const { size } = PATCH[stand.reach];
    const near = stand.reach === 'near';
    const geometries: THREE.BufferGeometry[] = [];
    const make = (geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
      geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      return mesh;
    };
    const houses: THREE.Mesh[] = [];
    if (built) {
      const [solid, cut] = builtGeometry(built, stand.balls.built);
      if (solid) houses.push(make(solid, near ? this.solid : this.far));
      if (cut) houses.push(make(cut, near ? this.cut : this.far));
      if (near) for (const mesh of houses) mesh.receiveShadow = true;
    }
    const rest: THREE.Mesh[] = [];
    if (deck) {
      const mesh = make(deckGeometry(deck, stand.balls.deck), this.deck);
      mesh.receiveShadow = true;
      rest.push(mesh);
    }
    if (water) {
      const mesh = make(waterGeometry(water, stand.balls.water), this.water);
      mesh.renderOrder = 1;
      rest.push(mesh);
    }
    this.held.set(stand, { x: stand.px * size, z: stand.pz * size, size, near, built: houses, rest, geometries });
    this.moves = NaN;
  }

  remove(stand: Stand): void {
    const old = this.held.get(stand);
    if (!old) return;
    for (const mesh of [...old.built, ...old.rest]) this.group.remove(mesh);
    for (const g of old.geometries) g.dispose();
    this.held.delete(stand);
  }

  update(camera: THREE.Vector3, origin: { readonly x: number; readonly z: number }, moves: number): void {
    for (const { x, z, size, near, built, rest } of this.held.values()) {
      const [ox, oz] = [x - origin.x, z - origin.z];
      if (moves !== this.moves) {
        for (const list of [built, rest]) {
          for (const mesh of list) {
            mesh.position.set(ox, 0, oz);
            mesh.updateMatrix();
            mesh.updateMatrixWorld(true);
          }
        }
      }
      if (built.length === 0) continue;
      const dx = Math.max(ox - camera.x, 0, camera.x - ox - size);
      const dz = Math.max(oz - camera.z, 0, camera.z - oz - size);
      const nearest = Math.hypot(dx, dz);
      const farthest = Math.hypot(Math.max(Math.abs(ox - camera.x), Math.abs(ox + size - camera.x)), Math.max(Math.abs(oz - camera.z), Math.abs(oz + size - camera.z)));
      for (const mesh of built) {
        mesh.visible = near ? nearest < SWAP + 8 : farthest > SWAP - 8;
        mesh.castShadow = near && nearest < SHADOWS;
      }
    }
    this.moves = moves;
  }
}

const sphereOf = ([x, y, z, radius]: Ball, more = 0): THREE.Sphere => new THREE.Sphere(new THREE.Vector3(x, y, z), radius + more);

function builtGeometry(mesh: BuiltMesh, ball: Ball): [THREE.BufferGeometry | null, THREE.BufferGeometry | null] {
  const attributes = {
    position: new THREE.BufferAttribute(mesh.position, 3), normal: new THREE.BufferAttribute(mesh.normal, 4, true), uv: new THREE.BufferAttribute(mesh.uv, 2, true),
    skin: new THREE.BufferAttribute(mesh.skin, 4, true), home: new THREE.BufferAttribute(mesh.home, 2, true), quirk: new THREE.BufferAttribute(mesh.trait, 4, true),
  };
  const bounds = sphereOf(ball, 2);
  const part = (from: number, to: number): THREE.BufferGeometry | null => {
    if (from === to) return null;
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(attributes)) g.setAttribute(name, a);
    g.setIndex(new THREE.BufferAttribute(mesh.index.subarray(from, to), 1));
    g.boundingSphere = bounds;
    return g;
  };
  return [part(0, mesh.solid), part(mesh.solid, mesh.index.length)];
}

function deckGeometry(mesh: DeckMesh, ball: Ball): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  g.setAttribute('road', new THREE.BufferAttribute(mesh.road, 4));
  g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  g.boundingSphere = sphereOf(ball);
  return g;
}
