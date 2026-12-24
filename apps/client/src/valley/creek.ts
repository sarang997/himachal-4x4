import { heightAt, type ValleyMap } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, float, int, mix, normalize, positionWorld, smoothstep, texture, time, vec2, vec3, vec4 } from 'three/tsl';
import { DETAIL } from './detail.ts';
import type { Sunlight } from './sunlight.ts';

const STEP = 2;
const ACROSS = 12;

/** Running water that clears over the shallows and breaks white at the edges. */
export function createCreek(map: ValleyMap, sunlight: Sunlight, detail: THREE.DataArrayTexture, reflections: THREE.Texture): THREE.Mesh {
  const { creek } = map.data;
  const half = map.size / 2;
  const rows = map.size / STEP + 1;
  const positions: number[] = [];
  const depths: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < rows; i++) {
    const ix = i * STEP;
    const reach = creek.half[ix]! + 5.5;
    for (let j = 0; j <= ACROSS; j++) {
      const x = ix - half;
      const z = creek.z[ix]! + ((j / ACROSS) * 2 - 1) * reach;
      positions.push(x, creek.level[ix]!, z);
      depths.push(creek.level[ix]! - heightAt(map, x, z));
      if (i + 1 < rows && j < ACROSS) {
        const a = i * (ACROSS + 1) + j;
        index.push(a, a + 1, a + ACROSS + 1, a + 1, a + ACROSS + 2, a + ACROSS + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('depth', new THREE.Float32BufferAttribute(depths, 1));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setIndex(index);

  const material = new THREE.MeshStandardNodeMaterial({ envMap: reflections, envMapIntensity: 1.1, metalness: 0, transparent: true, depthWrite: false });
  const depth = attribute<'float'>('depth', 'float');
  const xz = positionWorld.xz;
  const ripple = (scale: number, speed: number, drift: number) => texture(detail, xz.add(vec2(time.mul(speed), time.mul(drift))).div(scale)).depth(int(DETAIL.Mud));
  const one = ripple(5.3, 0.9, 0.12);
  const two = ripple(2.9, 1.5, -0.2);
  const chop = one.yz.add(two.yz).sub(1);
  // Shallow water runs faster over stones.
  const lively = mix(float(1.5), float(0.55), smoothstep(0.1, 0.8, depth));
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vec3(chop.x.mul(lively), 0.42, chop.y.mul(lively))), 0)).xyz);
  const foam = smoothstep(0.16, 0.02, depth.add(two.w.sub(0.5).mul(0.16))).mul(smoothstep(0.42, 0.62, one.w)).add(smoothstep(0.74, 0.86, one.w.add(two.w).mul(0.6).add(lively.mul(0.06))).mul(0.35));
  material.colorNode = mix(mix(vec3(0.1, 0.13, 0.095), vec3(0.028, 0.062, 0.06), smoothstep(0.1, 0.8, depth)), vec3(0.72, 0.76, 0.74), foam);
  material.roughnessNode = mix(float(0.07), float(0.7), foam);
  material.opacityNode = smoothstep(0.0, 0.07, depth).mul(mix(mix(float(0.42), float(0.9), smoothstep(0.05, 0.75, depth)), float(0.9), foam));
  sunlight.shade(material, true);
  const water = new THREE.Mesh(geometry, material);
  water.receiveShadow = true;
  water.renderOrder = 1;
  return water;
}
