import type { CreatureName } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { asin, attribute, cameraViewMatrix, cos, float, fract, max, mix, mx_noise_float, normalGeometry, normalize, positionGeometry, sin, smoothstep, step, time, varying, vec3, vec4 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Surroundings } from '../flora/foliage.ts';

export type CreatureAsset = Readonly<Record<CreatureName, { readonly high: THREE.BufferGeometry; readonly low: THREE.BufferGeometry }>>;

const NAMES: readonly CreatureName[] = ['sheep', 'goat', 'cow_walk', 'yak', 'mule', 'dog', 'monkey', 'monkey_sit', 'man', 'woman', 'woman_load', 'shepherd', 'child'];
/** Numbers for each one that is drawn: place and heading, step, colour, and size, tilt and seed. */
export const STRIDE = 16;

/** Loads the animals and people of the roads. */
export async function loadCreatures(base = '/models/'): Promise<CreatureAsset> {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${base}creatures.glb`);
  const found = new Map<string, THREE.BufferGeometry>();
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) found.set(o.name, pack(o.geometry as THREE.BufferGeometry));
  });
  return Object.fromEntries(NAMES.map((name) => {
    const [high, low] = [found.get(name), found.get(`${name}_low`)];
    if (!high || !low) throw new Error(`There is no "${name}" model`);
    return [name, { high, low }];
  })) as unknown as CreatureAsset;
}

const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

function pack(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const [p, n, c, s, j, a] = ['position', 'normal', 'color', '_surface', '_joint', '_gait'].map((name) => g.getAttribute(name)) as THREE.BufferAttribute[] as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  const { count } = p;
  const position = new Float32Array(count * 3);
  const normal = new Int16Array(count * 4);
  const tone = new Uint8Array(count * 4);
  const limb = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    position.set([p.getX(i), p.getY(i), p.getZ(i)], i * 3);
    normal.set([n.getX(i) * 32767, n.getY(i) * 32767, n.getZ(i) * 32767, 0], i * 4);
    // The last number is the roughness, with parts in the colour of the individual in the upper half.
    tone.set([byte(Math.sqrt(c.getX(i)) * 255), byte(Math.sqrt(c.getY(i)) * 255), byte(Math.sqrt(c.getZ(i)) * 255), byte(s.getX(i) * 120) + (Math.round(s.getZ(i)) === 1 ? 128 : 0)], i * 4);
    limb.set([j.getX(i), j.getY(i), j.getZ(i), j.getW(i), a.getX(i), a.getY(i), a.getZ(i), a.getW(i)], i * 8);
  }
  const out = new THREE.BufferGeometry();
  out.setIndex(new THREE.BufferAttribute(Uint16Array.from(g.index!.array), 1));
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  out.setAttribute('tone', new THREE.BufferAttribute(tone, 4, true));
  const both = new THREE.InterleavedBuffer(limb, 8);
  out.setAttribute('joint', new THREE.InterleavedBufferAttribute(both, 4, 0));
  out.setAttribute('gait', new THREE.InterleavedBufferAttribute(both, 4, 4));
  return out;
}

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** Coats, clothes and skin of everyone. Legs, necks and tails are moved here, so that nothing but one step a creature is sent. */
export function createCreatureMaterial(around: Surroundings): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const joint = attribute<'vec4'>('joint', 'vec4');
  const gait = attribute<'vec4'>('gait', 'vec4');
  const spot = attribute<'vec4'>('spot', 'vec4');
  // Where it is in its step, how long the steps are, how low the head is, and how much it hurries.
  const beat = attribute<'vec4'>('beat', 'vec4');
  const coat = attribute<'vec4'>('coat', 'vec4');
  // Size, tilt of the ground along it, seed, and whether it has patches.
  const form = attribute<'vec4'>('form', 'vec4');
  const seed = form.z;

  const cycle = beat.x.add(joint.w);
  const wave = sin(cycle);
  // A foot on the ground moves back evenly, as the ground does. One in the air swings forward and is lifted.
  const lifted = step(0, cos(cycle));
  const reach = mix(asin(wave.clamp(-0.9999, 0.9999)).mul(2 / Math.PI), wave, lifted).mul(gait.x).mul(beat.y);
  const fold = max(cos(cycle), float(0)).mul(gait.y).mul(beat.y).mul(beat.w.mul(0.5).add(1));
  const shin = smoothstep(joint.z.add(0.035), joint.z.sub(0.035), positionGeometry.y).mul(step(0.001, gait.x)).mul(fold);
  const [below, behind] = [positionGeometry.y.sub(joint.z), positionGeometry.z.sub(joint.y)];
  const bentY = joint.z.add(below.mul(cos(shin))).add(behind.mul(sin(shin)));
  const bentZ = joint.y.add(behind.mul(cos(shin))).add(below.mul(sin(shin)));
  const isLeg = step(0.001, gait.x);
  const legY = mix(positionGeometry.y, bentY, isLeg);
  const legZ = mix(positionGeometry.z, bentZ, isLeg).add(joint.x.sub(legY).mul(reach).mul(isLeg));

  // Necks bend along their length, and heads look around.
  const [up, on] = [positionGeometry.y.sub(joint.x), positionGeometry.z.sub(joint.y)];
  const share = up.mul(up).add(on.mul(on)).sqrt().div(max(joint.z, float(0.05))).clamp(0, 1).mul(gait.z);
  const idle = sin(time.mul(0.7).add(seed.mul(40))).mul(0.05).add(sin(beat.x.mul(2)).mul(beat.y).mul(0.05));
  const nod = share.mul(beat.z.mul(1.32).add(idle).add(beat.w.mul(-0.16)));
  const gaze = share.mul(sin(time.mul(0.33).add(seed.mul(71))).mul(0.3).mul(beat.z.oneMinus()));
  const headY = joint.x.add(up.mul(cos(nod))).sub(on.mul(sin(nod)));
  const headZ = joint.y.add(on.mul(cos(nod))).add(up.mul(sin(nod)));
  const isHead = step(0.5, gait.z);
  const isTail = step(0.5, gait.w);
  const flick = sin(time.mul(2.1).add(seed.mul(53))).mul(0.24).add(sin(time.mul(0.6).add(seed.mul(31))).mul(0.14)).mul(positionGeometry.y.sub(joint.x).abs().add(positionGeometry.z.sub(joint.y).abs())).mul(isTail);
  const bob = sin(beat.x.mul(2)).mul(0.011).mul(beat.y).add(sin(beat.x).abs().mul(beat.w).mul(0.05)).mul(isLeg.oneMinus());

  const y = mix(legY, headY, isHead).add(bob);
  const z = mix(legZ, headZ, isHead);
  const x = positionGeometry.x.add(flick).add(headZ.sub(joint.y).mul(sin(gaze)).mul(isHead));
  const [s, c] = [sin(spot.w), cos(spot.w)];
  const turned = (v: Vec3): Vec3 => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))) as unknown as Vec3;
  const tall = vec3(x, y.add(z.mul(form.y)), z).mul(form.x) as unknown as Vec3;
  material.positionNode = turned(tall).add(spot.xyz);

  const facing = mix(normalGeometry as unknown as Vec3, vec3(normalGeometry.x, normalGeometry.y.mul(cos(nod)).sub(normalGeometry.z.mul(sin(nod))), normalGeometry.z.mul(cos(nod)).add(normalGeometry.y.mul(sin(nod)))) as unknown as Vec3, isHead);
  const normal = normalize(varying(turned(facing as unknown as Vec3))) as unknown as Vec3;
  const tone = attribute<'vec4'>('tone', 'vec4');
  const painted = varying(step(0.5, tone.w)) as unknown as Float;
  const base = varying(tone.xyz.mul(tone.xyz)) as unknown as Vec3;
  const own = varying(coat.xyz) as unknown as Vec3;
  const at = varying(positionGeometry.mul(2.7).add(vec3(seed.mul(37), seed.mul(19), seed.mul(53)))) as unknown as Vec3;
  const patch = smoothstep(0.02, 0.1, mx_noise_float(at)).mul(varying(form.w));
  // Coats are never quite even.
  const worn = mx_noise_float(at.mul(5.3)).mul(0.13).add(1);
  const hue = mix(own, vec3(0.62, 0.58, 0.5), patch).mul(worn);
  const colour = base.mul(mix(vec3(1, 1, 1), hue, painted)) as unknown as Vec3;
  material.colorNode = colour;
  material.roughnessNode = varying(fract(tone.w.mul(255 / 128)).mul(128 / 120)).clamp(0.3, 1) as unknown as Float;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
  // Headlamps and lamps beside the road find them in the dark.
  material.emissiveNode = colour.mul(around.sky.beam(normal)) as unknown as Vec3;
  around.shade.shade(material, true);
  return material;
}
