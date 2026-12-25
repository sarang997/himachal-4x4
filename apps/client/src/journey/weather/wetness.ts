import type * as THREE from 'three/webgpu';
import { abs, dot, float, floor, fract, max, sin, smoothstep, step, time, vec2, vec4 } from 'three/tsl';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec4 = THREE.Node<'vec4'>;

/** Rings that raindrops leave on standing water, as the tilt of its surface. */
export function ripples(at: Vec2, rain: Float): Vec2 {
  const layer = (scale: number, shift: number, pace: number): Vec2 => {
    const p = at.mul(scale).add(shift);
    const cell = floor(p);
    const luck = fract(sin(vec4(dot(cell, vec2(12.99, 78.23)), dot(cell, vec2(39.35, 11.14)), dot(cell, vec2(73.16, 52.24)), dot(cell, vec2(27.17, 61.7)))).mul(4375.85)) as unknown as Vec4;
    const age = fract(time.mul(pace).add(luck.x));
    const from = fract(p).sub(0.5).sub(luck.yz.sub(0.5).mul(0.5));
    const far = max(from.length(), float(0.01));
    const edge = far.sub(age.mul(0.42));
    const ring = sin(edge.mul(62)).mul(smoothstep(0.1, 0.01, abs(edge))).mul(age.oneMinus()).mul(step(luck.w, rain.mul(0.9).add(0.12)));
    return from.div(far).mul(ring) as unknown as Vec2;
  };
  return layer(2.9, 0, 1.5).add(layer(4.3, 0.37, 1.9)) as unknown as Vec2;
}

const K = (2 * Math.PI) / 1024;
/** Where ice and mud lie on the roads. It must agree with `patches` in the simulation, which decides what the wheels feel. */
export function patches(at: Vec2): Float {
  return sin(at.x.mul(K * 23).add(sin(at.y.mul(K * 11)).mul(2))).mul(sin(at.y.mul(K * 29).add(sin(at.x.mul(K * 9)).mul(2)))) as Float;
}
/** 1 inside the patches that cover a share of the road. */
export const patchy = (at: Vec2, share: Float): Float => smoothstep(-0.05, 0.08, patches(at).sub(share.mul(-1.15).add(1))).mul(smoothstep(0.02, 0.1, share)) as Float;
