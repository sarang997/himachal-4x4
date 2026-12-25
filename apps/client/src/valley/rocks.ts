import { hash2, valueNoise, type RockProp } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { abs, int, mix, positionWorld, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { DETAIL } from './detail.ts';
import { Scatter, scattered, type Placement } from './scatter.ts';
import type { Sunlight } from './sunlight.ts';

const FAR = 58;
const GONE = 420;
const SHAPES = 3;

/** Weathered boulders with moss on top. */
export function createRocks(props: readonly RockProp[], sunlight: Sunlight, detail: THREE.DataArrayTexture): Scatter {
  const rocks = new Scatter();
  const near = rockMaterial(sunlight, detail, 0, FAR);
  const far = rockMaterial(sunlight, detail, FAR, GONE);
  for (let shape = 0; shape < SHAPES; shape++) {
    const placements: Placement[] = props.filter((p) => Math.floor(hash2(Math.round(p.position.x * 8), Math.round(p.position.z * 8), 9) * SHAPES) === shape).map((p) => ({
      position: p.position, yaw: p.yaw, spread: p.radius * 1.06, height: p.radius, tint: hash2(Math.round(p.position.x * 8), Math.round(p.position.z * 8), 10),
    }));
    rocks.plant(buildRock(shape, 5), near, placements, 64, 0, FAR, true);
    rocks.plant(buildRock(shape, 2), far, placements, 128, FAR, GONE, false);
  }
  return rocks;
}

function rockMaterial(sunlight: Sunlight, detail: THREE.DataArrayTexture, from: number, to: number): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0 });
  const { form, position, normal, view } = scattered(from, to);
  const sideways = abs(normal.x).greaterThan(abs(normal.z)).select(positionWorld.zy, positionWorld.xy);
  const at = mix(sideways, positionWorld.xz, smoothstep(0.6, 0.8, normal.y)).div(2.6);
  const stone = texture(detail, vec2(at)).depth(int(DETAIL.Rock));
  const moss = smoothstep(0.55, 0.9, normal.y.add(stone.w.sub(0.5).mul(0.7))).mul(form.w.mul(0.8));
  material.positionNode = position;
  material.normalNode = view;
  material.colorNode = mix(mix(vec3(0.2, 0.185, 0.165), vec3(0.29, 0.262, 0.222), form.w), vec3(0.105, 0.115, 0.045), moss).mul(stone.x.mul(1.3).add(0.4));
  material.aoNode = smoothstep(-0.4, 0.5, normal.y).mul(0.5).add(0.5);
  sunlight.shade(material, true);
  return material;
}

/** A sphere cut by random planes, which leaves flat faces and blunt edges. */
export function buildRock(shape: number, detail: number): THREE.BufferGeometry {
  const rock = mergeVertices(new THREE.IcosahedronGeometry(1, detail).deleteAttribute('uv').deleteAttribute('normal'));
  const p = rock.getAttribute('position');
  const planes = Array.from({ length: 13 }, (_, i) => {
    const z = 1 - (2 * (i + 0.5)) / 13;
    const a = i * 2.4 + hash2(i, shape, 501);
    const r = Math.sqrt(1 - z * z);
    return { n: new THREE.Vector3(Math.cos(a) * r, z, Math.sin(a) * r), d: 0.7 + hash2(i, shape, 502) * 0.28 };
  });
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let reach = 1.08;
    for (const { n, d } of planes) {
      const facing = v.dot(n);
      if (facing > 0.05) reach = Math.min(reach, d / facing);
    }
    reach += (valueNoise(v.x * 3 + 9, v.z * 3 + v.y * 4 + 9, 503 + shape) - 0.5) * 0.12;
    v.multiplyScalar(reach);
    p.setXYZ(i, v.x, v.y * 0.94, v.z * (0.84 + shape * 0.09));
  }
  rock.computeVertexNormals();
  return rock;
}
