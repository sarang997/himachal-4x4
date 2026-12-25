import * as THREE from 'three/webgpu';
import { abs, attribute, dFdx, dFdy, float, fract, int, max, mix, normalize, positionWorld, smoothstep, step, time, varying, vec2, vec3, vec4 } from 'three/tsl';
import { DETAIL } from '../../valley/detail.ts';
import { eye } from '../../valley/scatter.ts';
import type { Surroundings } from '../flora/foliage.ts';
import type { Ball } from '../stand-maker.ts';
import { STONE_AT, type WaterMesh } from './water-maker.ts';
import { texture } from '../../render/shared.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;

/** Seconds that the pattern on the water travels before it starts again. Two of them take turns, so that nobody sees it. */
const CYCLE = 1.9;

export function waterMaterial(detail: THREE.DataArrayTexture, around: Surroundings): THREE.MeshBasicNodeMaterial {
  const { sky, state } = around;
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const flow = varying(attribute<'vec4'>('flow', 'vec4')) as unknown as Vec4;
  const run = varying(attribute<'vec4'>('run', 'vec4')) as unknown as Vec4;
  const at = positionWorld.xz.add(state.offset);
  const [depth, white] = [flow.z, flow.w];
  const pace = flow.xy.length();
  const phase = fract(time.div(CYCLE));
  const other = fract(time.div(CYCLE).add(0.5));
  const turn = phase.mul(2).sub(1).abs();
  const ripple = (scale: number): Vec4 => {
    const one = texture(detail, at.sub(flow.xy.mul(phase.mul(CYCLE))).div(scale)).depth(int(DETAIL.Mud));
    const two = texture(detail, at.sub(flow.xy.mul(other.mul(CYCLE))).div(scale).add(0.37)).depth(int(DETAIL.Mud));
    return mix(one, two, turn) as unknown as Vec4;
  };
  // Laid along the river and drawn out down the stream, the same pattern is the streaks that a current makes.
  const streak = (across: number, long: number): Float => {
    const lay = (part: Float, aside: number): Float => texture(detail, vec2(run.x.div(across).add(aside), run.y.sub(pace.mul(part.mul(CYCLE))).div(long).add(aside))).depth(int(DETAIL.Mud)).w as Float;
    return mix(lay(phase as Float, 0), lay(other as Float, 0.37), turn) as Float;
  };
  const broad = ripple(7.3);
  const fine = ripple(2.1);
  // Wind alone moves still water.
  const breeze = texture(detail, at.add(time.mul(0.5)).div(4.4)).depth(int(DETAIL.Mud));
  const still = smoothstep(0.5, 0.05, pace);
  const chop = broad.yz.add(fine.yz).sub(1).mul(mix(float(0.5), float(1.5), white)).mul(still.oneMinus()).add(breeze.yz.sub(0.5).mul(still.mul(0.2).add(0.05)).mul(state.wind.add(0.4)));
  const gaze = eye.sub(positionWorld);
  const far = gaze.length();
  const toEye = gaze.div(far) as unknown as Vec3;
  const calm = smoothstep(260, 20, far).mul(0.85).add(0.15);
  const normal = normalize(vec3(chop.x.mul(calm), 1, chop.y.mul(calm))) as unknown as Vec3;

  // Where two rivers meet, the metres along them jump from one to the other. Real ones never change faster than the ground does.
  const stretch = (d: typeof dFdx): Float => (d(run.xy) as unknown as Vec2).length().div((d(at) as unknown as Vec2).length().max(1e-5)) as Float;
  const whole = smoothstep(2.6, 1.5, max(stretch(dFdx), stretch(dFdy))) as Float;
  // Rapids stand where the bed is rough, with smooth tongues of water between them.
  const rough = texture(detail, vec2(run.x.div(32), run.y.div(64))).depth(int(DETAIL.Mud)).w as Float;
  const rapid = white.mul(mix(float(0.42), smoothstep(0.43, 0.66, rough.add(white.mul(0.12))), whole)) as Float;

  // Melted ice keeps mountain rivers milky, and silt keeps the ones of the plains brown.
  const high = smoothstep(70, 210, positionWorld.y);
  const pale = mix(vec3(0.1, 0.095, 0.05), vec3(0.1, 0.17, 0.15), high);
  const dark = mix(vec3(0.05, 0.055, 0.032), vec3(0.02, 0.066, 0.062), high);
  // Air beaten into the water makes rapids pale all through.
  const churned = mix(pale, vec3(0.2, 0.31, 0.29), rapid.mul(0.8));
  const body = mix(churned, dark, smoothstep(0.15, 2.2, depth).mul(rapid.mul(-0.7).add(1)));
  const lap = depth.add(fine.w.sub(0.5).mul(0.34));
  const edge = smoothstep(0.2, 0.02, lap).mul(smoothstep(0.42, 0.66, broad.w)).mul(white.mul(0.6).add(0.25)).mul(still.mul(-0.75).add(1));

  // Broken water around a boulder: a cushion in front, and two arms with froth between them behind.
  const stone = step(abs(run.z), 1.5) as Float;
  const [u, v] = [abs(run.z), run.w.sub(STONE_AT)];
  const round = vec2(u.div(0.56), v.div(0.17)).length();
  const cushion = smoothstep(1.55, 0.95, round).mul(smoothstep(0.1, -0.06, v));
  const arms = smoothstep(0.24, 0.02, abs(u.sub(v.mul(0.42).add(0.42)))).mul(smoothstep(-0.05, 0.05, v)).mul(smoothstep(0.74, 0.1, v));
  const froth = smoothstep(0.52, 0.1, u).mul(smoothstep(0.02, 0.16, v)).mul(smoothstep(0.62, 0.16, v));
  const wake = max(max(cushion, arms), froth.mul(0.85)).mul(smoothstep(0.5, 2, pace).mul(0.45).add(0.5)).mul(smoothstep(1, 0.8, u)) as Float;

  // Foam is torn into streaks. Seen from afar they run together into pale water.
  const torn = streak(8, 51.2).mul(0.42).add(streak(2.56, 12.8).mul(0.34)).add(streak(1.28, 4).mul(0.24)) as Float;
  const amount = mix(rapid.mul(0.82).mul(whole.mul(0.8).add(0.2)), wake, stone) as Float;
  const least = mix(float(0.72), float(0.43), amount);
  const foam = smoothstep(least, least.add(0.13), torn).mul(smoothstep(0.02, 0.2, amount)).mul(0.88).add(edge.mul(stone.oneMinus())).clamp(0, 1) as Float;

  const { sun, sky: open } = around.shade.at();
  const facing = max(normal.dot(toEye), float(0.02));
  const fresnel = facing.oneMinus().pow(5).mul(0.94).add(0.03).mul(mix(float(1), float(0.45), rapid)) as Float;
  const lit = sky.shine(mix(body, vec3(0.76, 0.81, 0.81), foam) as unknown as Vec3, mix(normal, vec3(0, 1, 0), 0.6) as unknown as Vec3, sun, open);
  const shown = mix(lit, sky.mirror(toEye, normal, sun).mul(open.mul(0.6).add(0.4)), fresnel.mul(foam.oneMinus()));
  const clear = smoothstep(-0.03, 0.09, depth).mul(mix(smoothstep(0.02, 1.15, depth).mul(0.6).add(0.36), float(1), max(max(foam, fresnel), smoothstep(90, 420, far))));
  material.colorNode = vec4(shown, mix(clear, foam, stone));
  return material;
}

export function waterGeometry(mesh: WaterMesh, [x, y, z, radius]: Ball): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  g.setAttribute('flow', new THREE.BufferAttribute(mesh.flow, 4));
  g.setAttribute('run', new THREE.BufferAttribute(mesh.run, 4));
  g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), radius);
  return g;
}
