import { hash2 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { abs, attribute, cos, float, mix, positionGeometry, sin, smoothstep, time, vec3 } from 'three/tsl';

/** Kites that ride the warm air over the village and the gorge. x, y, z of the middle of the circle. */
const HAUNTS = [[368, 96, 60], [330, 78, -210], [60, 70, -330], [430, 140, 150], [-120, 120, 60], [-190, 150, 200]] as const;
const EACH = 4;

/** Large birds circling on held wings, with a few beats now and then. They move on the GPU and cost nothing else. */
export function createBirds(): THREE.Mesh {
  // One wing is two triangles past the elbow; the body is a thin diamond. x is across, z forward.
  const wing = (s: number): number[] => [0.05 * s, 0, 0.16, 0.05 * s, 0, -0.14, 0.42 * s, 0, 0.2, 0.42 * s, 0, 0.2, 0.05 * s, 0, -0.14, 0.4 * s, 0, -0.08, 0.42 * s, 0, 0.2, 0.4 * s, 0, -0.08, 0.86 * s, 0, 0.02];
  const body = [0.06, 0, 0.1, 0, 0, 0.36, -0.06, 0, 0.1, 0.06, 0, 0.1, -0.06, 0, 0.1, 0, 0, -0.32, 0, 0, -0.2, 0.13, 0, -0.46, -0.13, 0, -0.46];
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...wing(1), ...wing(-1), ...body], 3));
  const count = HAUNTS.length * EACH;
  const round = new Float32Array(count * 4);
  const pace = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const [x, y, z] = HAUNTS[Math.floor(i / EACH)]!;
    const r = (k: number): number => hash2(i, k, 811);
    round.set([x + (r(0) - 0.5) * 40, y + (r(1) - 0.5) * 26, z + (r(2) - 0.5) * 40, 16 + r(3) * 26], i * 4);
    // Radians per second, starting angle, size and beat offset.
    pace.set([(0.17 + r(4) * 0.12) * (r(5) < 0.35 ? -1 : 1), r(6) * 6.283, 0.95 + r(7) * 0.5, r(8) * 40], i * 4);
  }
  geometry.setAttribute('round', new THREE.InstancedBufferAttribute(round, 4));
  geometry.setAttribute('pace', new THREE.InstancedBufferAttribute(pace, 4));
  geometry.instanceCount = count;
  const ring = attribute<'vec4'>('round', 'vec4');
  const way = attribute<'vec4'>('pace', 'vec4');
  const a = time.mul(way.x).add(way.y);
  const turn = way.x.sign();
  const p = positionGeometry.mul(way.z);
  const beating = smoothstep(0.8, 0.95, sin(time.mul(0.43).add(way.w)));
  const lift = abs(p.x).mul(mix(float(0.16), sin(time.mul(13).add(way.w)).mul(0.62), beating)).add(p.x.mul(turn).mul(-0.42));
  const heading = vec3(cos(a).mul(turn), 0, sin(a).mul(turn).negate());
  const left = vec3(heading.z, 0, heading.x.negate());
  const spot = ring.xyz.add(vec3(sin(a).mul(ring.w), sin(time.mul(0.13).add(way.w)).mul(6), cos(a).mul(ring.w)));
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  material.positionNode = spot.add(left.mul(p.x)).add(heading.mul(p.z)).add(vec3(0, 1, 0).mul(lift));
  material.colorNode = vec3(0.045, 0.034, 0.026);
  const birds = new THREE.Mesh(geometry, material);
  birds.frustumCulled = false;
  return birds;
}
