import * as THREE from 'three/webgpu';
import { buildRock } from '../../valley/rocks.ts';
import { BOULDER, BOULDER_SHAPES, NEAR_STRIDE, PATCH, type Stand } from '../stand-maker.ts';
import { boulderMaterial, CHANGE, leafMaterial, pictureMaterial, REACH, sheetTexture, type Surroundings } from './foliage.ts';
import type { FloraPictures } from './flora-worker.ts';
import { buildPlant, MODELS, type FloraShape } from './shapes.ts';

/** Metres within which everything is kept, whether or not it is in view, because its shadow may be. */
const SHADOWS = 46;
/** Metres at which boulders turn simple, and at which they are gone. */
const ROCKS = [46, 330] as const;
/** The most of one kind that are drawn at each level of detail. */
const ROOM = [384, 2600] as const;

/** Instances of one shape, chosen anew in every frame. */
class Bunch {
  readonly mesh: THREE.Mesh;
  private readonly spot: THREE.InstancedBufferAttribute;
  private readonly form: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly room: number;
  count = 0;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, room: number, casts: boolean) {
    this.room = room;
    this.geometry.index = shape.index;
    for (const name of Object.keys(shape.attributes)) this.geometry.setAttribute(name, shape.getAttribute(name));
    this.spot = new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.form = new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('spot', this.spot);
    this.geometry.setAttribute('form', this.form);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = casts;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  add(x: number, y: number, z: number, height: number, half: number, sin: number, cos: number, luck: number): void {
    if (this.count === this.room) return;
    const o = this.count++ * 4;
    const [a, b] = [this.spot.array, this.form.array];
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = height;
    b[o] = sin;
    b[o + 1] = cos;
    b[o + 2] = half;
    b[o + 3] = luck;
  }

  finish(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;
    for (const attribute of [this.spot, this.form]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * 4);
      attribute.needsUpdate = true;
    }
  }
}

function geometryOf(shape: FloraShape): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pack = (values: Float32Array, scale: number): Uint8Array => Uint8Array.from(values, (v) => Math.max(0, Math.min(255, Math.round((v * 255) / scale))));
  const normals = new Int8Array((shape.normal.length / 3) * 4);
  for (let i = 0; i < shape.normal.length / 3; i++) for (let k = 0; k < 3; k++) normals[i * 4 + k] = Math.round(shape.normal[i * 3 + k]! * 127);
  g.setIndex(new THREE.BufferAttribute(shape.index, 1));
  g.setAttribute('position', new THREE.BufferAttribute(shape.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(shape.uv, 2));
  // Colours may be up to twice as bright as the sheet.
  const hue = shape.hue.map((v, i) => (i % 4 === 3 ? v * 2 : v));
  g.setAttribute('hue', new THREE.BufferAttribute(pack(hue, 2), 4, true));
  return g;
}

interface Far { readonly mesh: THREE.Mesh; readonly geometry: THREE.InstancedBufferGeometry; readonly stand: Stand; readonly x: number; readonly z: number }

/** Trees, bushes and boulders: built from branches close by, and pictures of themselves far away. */
export class FloraView {
  readonly group = new THREE.Group();
  private readonly bunches: readonly (readonly [Bunch, Bunch])[];
  private readonly near = new Map<string, Stand>();
  private readonly far = new Map<string, Far>();
  private readonly card: THREE.BufferGeometry;
  /** The painted leaves, which crops are cut from as well. */
  readonly sheet: THREE.Texture;
  private readonly pictures: THREE.Material;
  private moves = NaN;

  constructor(painted: FloraPictures, detail: THREE.DataArrayTexture, around: Surroundings) {
    const sheet = this.sheet = sheetTexture(painted.sheet, true);
    const leaves = [leafMaterial(sheet, around, 0), leafMaterial(sheet, around, 1)] as const;
    const stones = [boulderMaterial(detail, around, 0, ROCKS[0]), boulderMaterial(detail, around, ROCKS[0], ROCKS[1])] as const;
    const bunches: [Bunch, Bunch][] = [];
    for (let m = 0; m < MODELS; m++) {
      bunches.push([new Bunch(geometryOf(buildPlant(m, 0)), leaves[0], ROOM[0], true), new Bunch(geometryOf(buildPlant(m, 1)), leaves[1], ROOM[1], false)]);
    }
    for (let s = 0; s < BOULDER_SHAPES; s++) bunches.push([new Bunch(buildRock(s, 5), stones[0], ROOM[0], true), new Bunch(buildRock(s, 2), stones[1], ROOM[1], false)]);
    this.bunches = bunches;
    for (const pair of bunches) this.group.add(pair[0].mesh, pair[1].mesh);

    this.pictures = pictureMaterial(sheetTexture(painted.pictures.colour, true), sheetTexture(painted.pictures.shape, false), around);
    this.card = new THREE.BufferGeometry();
    this.card.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    this.card.setIndex([0, 1, 2, 1, 3, 2]);
  }

  add(stand: Stand): void {
    const key = `${stand.px},${stand.pz}`;
    if (stand.reach === 'near') return void this.near.set(key, stand);
    this.drop(key);
    if (stand.spot.length === 0) return;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = this.card.index;
    geometry.setAttribute('position', this.card.getAttribute('position'));
    geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(stand.spot, 4));
    geometry.setAttribute('form', new THREE.InstancedBufferAttribute(stand.form, 4));
    const { size } = PATCH.far;
    const [low, high] = [stand.low - 2, stand.high + 20];
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(size / 2, (low + high) / 2, size / 2), Math.hypot(size * 0.72, (high - low) / 2));
    const mesh = new THREE.Mesh(geometry, this.pictures);
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.far.set(key, { mesh, geometry, stand, x: stand.px * size, z: stand.pz * size });
    this.moves = NaN;
  }

  /** Patches leave a little later than they could, so a new one may have taken the place already. */
  remove(stand: Stand): void {
    const key = `${stand.px},${stand.pz}`;
    if (this.near.get(key) === stand) this.near.delete(key);
    if (this.far.get(key)?.stand === stand) this.drop(key);
  }

  private drop(key: string): void {
    const old = this.far.get(key);
    if (!old) return;
    this.group.remove(old.mesh);
    old.geometry.dispose();
    this.far.delete(key);
  }

  update(camera: THREE.Vector3, frustum: THREE.Frustum, origin: { readonly x: number; readonly z: number }, moves: number): void {
    this.gather(camera, frustum, origin);
    const { size } = PATCH.far;
    for (const { mesh, geometry, stand, x, z } of this.far.values()) {
      const [ox, oz] = [x - origin.x, z - origin.z];
      if (moves !== this.moves) {
        mesh.position.set(ox, 0, oz);
        mesh.updateMatrix();
        mesh.updateMatrixWorld(true);
      }
      // Plants are sorted by how far away they last, so the rest of the list need not be drawn at all.
      const dx = Math.max(ox - camera.x, 0, camera.x - ox - size);
      const dz = Math.max(oz - camera.z, 0, camera.z - oz - size);
      const nearest = Math.sqrt(dx * dx + dz * dz);
      let [from, to] = [0, stand.form.length / 4];
      while (from < to) {
        const middle = (from + to) >> 1;
        if (stand.form[middle * 4 + 3]! > nearest) from = middle + 1;
        else to = middle;
      }
      geometry.instanceCount = from;
      const reach = Math.hypot(Math.max(Math.abs(ox - camera.x), Math.abs(ox + size - camera.x)), Math.max(Math.abs(oz - camera.z), Math.abs(oz + size - camera.z)));
      mesh.visible = from > 0 && reach > CHANGE.far[0];
    }
    this.moves = moves;
  }

  /** Chooses the plants that are built from branches in this frame. */
  private gather(camera: THREE.Vector3, frustum: THREE.Frustum, origin: { readonly x: number; readonly z: number }): void {
    for (const pair of this.bunches) pair[0].count = pair[1].count = 0;
    const { size } = PATCH.near;
    const { planes } = frustum;
    const most = ROCKS[1];
    for (const { px, pz, plants } of this.near.values()) {
      const [ox, oz] = [px * size - origin.x, pz * size - origin.z];
      const dx = Math.max(ox - camera.x, 0, camera.x - ox - size);
      const dz = Math.max(oz - camera.z, 0, camera.z - oz - size);
      if (dx * dx + dz * dz > most * most) continue;
      for (let k = 0; k < plants.length; k += NEAR_STRIDE) {
        const [x, y, z] = [plants[k]! + ox, plants[k + 1]!, plants[k + 2]! + oz];
        const model = plants[k + 8]!;
        const stone = model >= BOULDER;
        const away = Math.sqrt((x - camera.x) ** 2 + (y - camera.y) ** 2 + (z - camera.z) ** 2);
        if (away > (stone ? ROCKS[1] : CHANGE.far[1])) continue;
        const [height, half] = [plants[k + 3]!, plants[k + 4]!];
        if (away > SHADOWS) {
          const [cy, r] = [y + height * 0.5, Math.max(height * 0.55, half * 1.3) + 0.5];
          let seen = true;
          for (let p = 0; p < 4 && seen; p++) {
            const { normal, constant } = planes[p]!;
            seen = normal.x * x + normal.y * cy + normal.z * z + constant > -r;
          }
          if (!seen) continue;
        }
        const pair = this.bunches[model]!;
        const [sin, cos, luck] = [plants[k + 5]!, plants[k + 6]!, plants[k + 7]!];
        if (stone) {
          pair[away < ROCKS[0] ? 0 : 1].add(x, y, z, height, half, sin, cos, luck);
          continue;
        }
        if (away < CHANGE.near[1]) pair[0].add(x, y, z, height, half, sin, cos, luck);
        if (away > CHANGE.near[0]) pair[1].add(x, y, z, height, half, sin, cos, luck);
      }
    }
    for (const pair of this.bunches) {
      pair[0].finish();
      pair[1].finish();
    }
  }

  /** Plants drawn from branches, close and less close, and pictures, for the tests. */
  report(): { close: number; middle: number; pictures: number } {
    let [close, middle, pictures] = [0, 0, 0];
    for (const [a, b] of this.bunches) {
      close += a.count;
      middle += b.count;
    }
    for (const { mesh, geometry } of this.far.values()) if (mesh.visible) pictures += geometry.instanceCount;
    return { close, middle, pictures };
  }
}

/** Metres from the camera at which each kind of patch is needed. Boulders need the near ones farther out than trees do. */
export const NEED = { near: CHANGE.far[1] + 18, far: REACH.most } as const;
