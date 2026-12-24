import type { Actor, TowState } from '@switchback/netcode';
import { anchorPoint } from '@switchback/sim';
import { heightAt, type GameMap } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SEGMENTS = 28;
const SIDES = 6;
const RADIUS = 0.017;
/** Newtons per metre of rope. */
const WEIGHT = 6;

/** The winch rope between two bumpers. Its sag is worked out here from the slack, and only for show. */
export class Cable {
  readonly group = new THREE.Group();
  private readonly map: GameMap;
  private readonly rope: THREE.Mesh;
  private readonly hooks: readonly THREE.Mesh[];
  private readonly points = Array.from({ length: SEGMENTS + 1 }, () => new THREE.Vector3());
  private readonly along = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private sag = 0;
  private shown = false;

  constructor(map: GameMap) {
    this.map = map;
    const count = (SEGMENTS + 1) * SIDES;
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal']) {
      const attribute = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    const index: number[] = [];
    for (let i = 0; i < SEGMENTS; i++) {
      for (let k = 0; k < SIDES; k++) {
        const a = i * SIDES + k;
        const b = i * SIDES + ((k + 1) % SIDES);
        index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
      }
    }
    geometry.setIndex(index);
    this.rope = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xd4622a, roughness: 0.75 }));
    this.rope.castShadow = true;
    this.rope.frustumCulled = false;

    const steel = new THREE.MeshStandardMaterial({ color: 0x4a4c4f, roughness: 0.42, metalness: 0.85 });
    const hook = mergeGeometries([
      new THREE.TorusGeometry(0.05, 0.014, 8, 18, Math.PI * 1.6).rotateY(Math.PI / 2),
      new THREE.CylinderGeometry(0.02, 0.026, 0.09, 10).rotateX(Math.PI / 2).translate(0, 0, 0.085),
    ]);
    this.hooks = [0, 1].map(() => new THREE.Mesh(hook, steel));
    for (const h of this.hooks) h.castShadow = true;
    this.group.add(this.rope, ...this.hooks);
    this.hide();
  }

  update(tow: TowState | null, actors: ReadonlyMap<number, Actor>, dt: number): void {
    const puller = tow?.attached ? actors.get(tow.puller) : undefined;
    const towed = tow?.attached ? actors.get(tow.towed) : undefined;
    if (!tow || !puller || !towed) {
      if (this.shown) this.hide();
      return;
    }
    const a = anchorPoint(puller.pose, tow.ends[0]);
    const b = anchorPoint(towed.pose, tow.ends[1]);
    const distance = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    // A shallow hanging line of length L across a gap d dips by about sqrt(3 d (L - d) / 8).
    const slack = Math.sqrt((3 * distance * Math.max(0, tow.length - distance)) / 8);
    const heavy = (WEIGHT * distance * distance) / (8 * Math.max(120, tow.tension));
    const target = Math.min(1.2, slack + heavy);
    this.sag = this.shown ? this.sag + (target - this.sag) * (1 - Math.exp(-10 * dt)) : target;
    this.shown = true;

    this.points.forEach((p, i) => {
      const t = i / SEGMENTS;
      p.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - 4 * this.sag * t * (1 - t), a.z + (b.z - a.z) * t);
      p.y = Math.max(p.y, heightAt(this.map, p.x, p.z) + RADIUS);
    });
    this.sweep();
    this.hooks.forEach((hook, i) => {
      const [end, next] = i === 0 ? [this.points[0]!, this.points[1]!] : [this.points[SEGMENTS]!, this.points[SEGMENTS - 1]!];
      hook.scale.setScalar(1);
      hook.position.copy(end);
      hook.lookAt(next);
    });
  }

  /** Collapsed rather than invisible, so that its pipeline is built with everything else before the drive starts. */
  private hide(): void {
    this.shown = false;
    const position = this.rope.geometry.getAttribute('position') as THREE.BufferAttribute;
    (position.array as Float32Array).fill(0);
    position.needsUpdate = true;
    for (const hook of this.hooks) hook.scale.setScalar(1e-4);
  }

  private sweep(): void {
    const position = this.rope.geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = this.rope.geometry.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i <= SEGMENTS; i++) {
      const p = this.points[i]!;
      this.along.copy(this.points[Math.min(SEGMENTS, i + 1)]!).sub(this.points[Math.max(0, i - 1)]!).normalize();
      this.side.set(this.along.z, 0, -this.along.x).normalize();
      this.up.crossVectors(this.along, this.side);
      for (let k = 0; k < SIDES; k++) {
        const angle = (k / SIDES) * Math.PI * 2;
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        const x = this.side.x * c + this.up.x * s;
        const y = this.side.y * c + this.up.y * s;
        const z = this.side.z * c + this.up.z * s;
        normal.setXYZ(i * SIDES + k, x, y, z);
        position.setXYZ(i * SIDES + k, p.x + x * RADIUS, p.y + y * RADIUS, p.z + z * RADIUS);
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }
}
