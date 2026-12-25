import { TARMAC, type Highway } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { abs, cameraViewMatrix, clamp, cos, float, fwidth, int, max, mix, normalize, positionWorld, smoothstep, step, texture, vec2, vec3, vec4 } from 'three/tsl';
import { DETAIL } from './detail.ts';
import { DASH } from './lanes.ts';
import type { Sunlight } from './sunlight.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec4 = THREE.Node<'vec4'>;

export const rgb = (hex: number) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/**
 * Worn hill-road tarmac: broken edges, dust drifting in from the verge, cracks, patches and faded paint.
 * `aside` is metres left of the middle and `dash` runs from -1 to 1 along the centre line.
 */
export function tarmac(detail: THREE.DataArrayTexture, aside: Float, dash: Float, crossing: THREE.Vector2) {
  const xz = positionWorld.xz;
  const sample = (at: Vec2, layer: number): Vec4 => texture(detail, at).depth(int(layer)) as unknown as Vec4;
  const grain = sample(xz.div(3.3), DETAIL.Tarmac);
  const drift = sample(xz.div(7.9), DETAIL.Mud);
  const patchy = sample(xz.div(37), DETAIL.Mud);
  const a = abs(aside);
  const crumble = drift.w.sub(0.5).mul(0.9).add(grain.x.sub(0.5).mul(0.35));
  const there = smoothstep(TARMAC + 0.1, TARMAC - 0.08, a.add(crumble.mul(0.55)));

  const aged = smoothstep(0.3, 0.7, patchy.x);
  // Tyres polish two lines in each lane, and engines drip between them.
  const fromLane = abs(a.sub(1.8));
  const wheels = smoothstep(0.55, 0.12, abs(fromLane.sub(0.76)));
  const oil = smoothstep(0.42, 0.05, fromLane).mul(smoothstep(0.35, 0.65, drift.x));
  const repaired = smoothstep(0.62, 0.74, patchy.w.add(drift.w.mul(0.05)));
  let colour = mix(rgb(0x64625f), rgb(0x857f75), aged).mul(grain.x.mul(0.95).add(0.52));
  colour = mix(colour, rgb(0x504f50).mul(grain.x.mul(0.6).add(0.7)), repaired.mul(0.34));
  colour = colour.mul(wheels.mul(-0.13).add(1)).mul(oil.mul(-0.16).add(1));
  const cracked = smoothstep(0.34, 0.14, grain.w).mul(smoothstep(0.42, 0.62, drift.x.add(aged.mul(0.18)))).mul(repaired.oneMinus());
  colour = colour.mul(cracked.mul(-0.62).add(1));

  // Lines are as wide as the brush, and no thinner than a pixel.
  const soft = max(fwidth(aside), float(0.012));
  const line = (from: Float, width: number): Float => smoothstep(float(width / 2).add(soft), float(width / 2).sub(soft.mul(0.5)), abs(from)).mul(clamp(float(width).div(soft.mul(1.6)), 0, 1));
  const worn = smoothstep(0.7, 0.42, grain.x.mul(0.55).add(drift.x.mul(0.62)));
  const paint = max(line(a, 0.13).mul(smoothstep(0.42, 0.5, dash)), line(a.sub(3.22), 0.11).mul(0.8)).mul(worn.mul(0.75).add(0.2)).mul(wheels.mul(-0.3).add(1));
  colour = mix(colour, rgb(0xd9d4c4), paint);

  // Dust lies along the edges, down the middle, and where the trail from camp crosses.
  const muddied = smoothstep(9, 2.5, xz.sub(vec2(crossing.x, crossing.y)).length());
  const dust = clamp(smoothstep(2.5, 3.75, a.add(crumble)).mul(0.8).add(smoothstep(0.5, 0, a).mul(0.12)).add(muddied.mul(drift.x.mul(0.9).add(0.25))), 0, 0.92);
  colour = mix(colour, rgb(0xa08a6a).mul(grain.x.mul(0.5).add(0.62)), dust);
  const roughness = mix(mix(float(0.88), float(0.68), wheels.mul(0.6).add(oil.mul(0.5)).add(repaired.mul(0.2))), float(0.97), dust);
  const relief = grain.yz.sub(0.5).mul(dust.mul(-0.4).add(0.85));
  return { colour, roughness, relief, there };
}

/** The running surface of the bridge, laid over its steel bays. */
export function createDeck({ road, bridge }: Highway, detail: THREE.DataArrayTexture, sunlight: Sunlight): THREE.Mesh {
  const [a, b] = [road.z[bridge[0]]! - 1, road.z[bridge[1]]! + 1];
  const x = road.x[bridge[0]]!;
  const y = road.y[bridge[0]]! + 0.004;
  const w = 3.8;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([x - w, y, a, x + w, y, a, x - w, y, b, x + w, y, b], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 2, 1, 1, 2, 3]);
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  // Metres along the deck line up with road samples, because the bridge is straight.
  const along = positionWorld.z.sub(road.z[bridge[0]]!).add(bridge[0]);
  const aside = positionWorld.x.sub(x).mul(road.z[bridge[1]]! > road.z[bridge[0]]! ? 1 : -1);
  const look = tarmac(detail, aside as unknown as Float, cos(along.mul((2 * Math.PI) / DASH)) as unknown as Float, new THREE.Vector2(1e4, 1e4));
  // Expansion joints every three bays.
  const joint = smoothstep(0.05, 0.02, abs(positionWorld.z.sub(a).div(10.5).fract().sub(0.5)).mul(10.5));
  material.colorNode = look.colour.mul(joint.mul(-0.6).add(1)).mul(step(3.78, abs(positionWorld.x.sub(x))).mul(-0.3).add(1));
  material.roughnessNode = look.roughness;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vec3(look.relief.x, 1, look.relief.y)), 0)).xyz);
  sunlight.shade(material, false);
  const deck = new THREE.Mesh(geometry, material);
  deck.receiveShadow = true;
  return deck;
}
