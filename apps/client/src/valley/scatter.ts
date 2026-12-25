import type { Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, normalGeometry, normalize, positionGeometry, step, vec3, vec4 } from 'three/tsl';
import { uniform } from '../render/shared.ts';

/** One planted object: where it stands, how big it is and how it differs from its neighbours. */
export interface Placement {
  readonly position: Vec3;
  readonly yaw: number;
  /** Metres that the unit shape grows to, across and upwards. */
  readonly spread: number;
  readonly height: number;
  /** 0 to 1. */
  readonly tint: number;
}

/** Eye position, shared by every scattered material so that each object picks its own level of detail. */
export const eye = uniform(new THREE.Vector3());

/** Shader inputs of a scattered object. Objects outside `near` to `far` metres collapse to nothing. */
export function scattered(near: number, far: number, sway?: (raised: THREE.Node<'vec3'>, spot: THREE.Node<'vec4'>) => THREE.Node<'vec3'>) {
  const spot = attribute<'vec4'>('spot', 'vec4');
  const form = attribute<'vec4'>('form', 'vec4');
  const turn = (v: THREE.Node<'vec3'>): THREE.Node<'vec3'> => vec3(v.x.mul(form.y).add(v.z.mul(form.x)), v.y, v.z.mul(form.y).sub(v.x.mul(form.x)));
  const away = spot.xyz.sub(eye).length();
  const present = step(near, away).mul(step(away, far - 1e-3));
  const sized = turn(positionGeometry.mul(vec3(form.z, spot.w, form.z)));
  const moved = sway ? sized.add(sway(sized, spot)) : sized;
  const normal = turn(normalGeometry);
  return { spot, form, normal, position: moved.mul(present).add(spot.xyz), view: normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz) };
}

interface Patch {
  readonly mesh: THREE.Mesh;
  readonly box: THREE.Box3;
  readonly near: number;
  readonly far: number;
}

/** Plants grouped into square patches, so that whole patches can be skipped. */
export class Scatter {
  readonly group = new THREE.Group();
  private readonly patches: Patch[] = [];

  /** Adds one level of detail for a set of objects. Levels may share `placements` with different patch sizes. */
  plant(shape: THREE.BufferGeometry, material: THREE.Material, placements: readonly Placement[], patchSize: number, near: number, far: number, castShadow: boolean): void {
    const patches = new Map<string, Placement[]>();
    for (const p of placements) {
      const key = `${Math.floor(p.position.x / patchSize)},${Math.floor(p.position.z / patchSize)}`;
      const list = patches.get(key);
      if (list) list.push(p);
      else patches.set(key, [p]);
    }
    for (const list of patches.values()) {
      const spot = new Float32Array(list.length * 4);
      const form = new Float32Array(list.length * 4);
      const box = new THREE.Box3();
      list.forEach((p, i) => {
        spot.set([p.position.x, p.position.y, p.position.z, p.height], i * 4);
        form.set([Math.sin(p.yaw), Math.cos(p.yaw), p.spread, p.tint], i * 4);
        box.expandByPoint(TOP.set(p.position.x + p.spread, p.position.y + p.height, p.position.z + p.spread));
        box.expandByPoint(TOP.set(p.position.x - p.spread, p.position.y - 0.5, p.position.z - p.spread));
      });
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.index = shape.index;
      for (const name of Object.keys(shape.attributes)) geometry.setAttribute(name, shape.getAttribute(name));
      geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(spot, 4));
      geometry.setAttribute('form', new THREE.InstancedBufferAttribute(form, 4));
      geometry.instanceCount = list.length;
      geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.patches.push({ mesh, box, near, far });
    }
  }

  /** Hides patches that have nothing to draw from here. */
  update(camera: THREE.Vector3): void {
    for (const { mesh, box, near, far } of this.patches) {
      const nearest = box.distanceToPoint(camera);
      const reach = Math.hypot(
        Math.max(camera.x - box.min.x, box.max.x - camera.x), Math.max(camera.y - box.min.y, box.max.y - camera.y), Math.max(camera.z - box.min.z, box.max.z - camera.z),
      );
      mesh.visible = nearest < far && reach > near;
    }
  }

  dispose(): void {
    for (const { mesh } of this.patches) mesh.geometry.dispose();
  }
}

const TOP = new THREE.Vector3();
