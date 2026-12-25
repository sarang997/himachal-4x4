import * as THREE from 'three/webgpu';
import { abs, clamp, dFdx, dFdy, float, fract, fwidth, int, max, mix, smoothstep, step, vec3 } from 'three/tsl';
import { DETAIL } from '../valley/detail.ts';
import { ripples } from './weather/wetness.ts';
import { texture } from '../render/shared.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;

export const rgb = (hex: number): Vec3 => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3;
};

export interface RoadLook {
  readonly colour: Vec3;
  readonly roughness: Float;
  readonly relief: Vec2;
  /** 1 on sealed road and 0 beside it. */
  readonly there: Float;
  /** 1 in the lines that wheels keep, on any kind of road. */
  readonly wheels: Float;
  /** 1 on dirt roads and tracks. */
  readonly dirt: Float;
}

/**
 * Paints every kind of road from the same four numbers. `road` holds metres left of the middle, metres along, metres
 * outside the paved edge, and the kind of road, with a quarter added where no lines are painted. `at` is the position in metres that textures are laid out by. `wet` is
 * how much water lies on it, and `rain` how much falls.
 */
export function paintRoad(detail: THREE.DataArrayTexture, at: Vec2, road: Vec4, wet: Float, rain: Float): RoadLook {
  const sample = (scale: number, layer: number): Vec4 => texture(detail, at.div(scale)).depth(int(layer)) as unknown as Vec4;
  const grain = sample(3.2, DETAIL.Tarmac);
  const drift = sample(8, DETAIL.Mud);
  const patchy = sample(32, DETAIL.Mud);
  const [aside, along, gap, kind] = [road.x, road.y, road.z, road.w];
  const a = abs(aside);
  const divided = step(kind, float(1.5));
  const expressway = step(kind, float(0.5));
  const hill = step(float(2.5), kind).mul(step(kind, float(3.5)));
  const dirt = step(float(3.5), kind) as Float;

  // Where two roads meet, the numbers jump from one to the other. Real distances never change faster than the ground does.
  const pace = (d: (v: THREE.Node) => THREE.Node): Float => abs(d(aside) as Float).div((d(at) as Vec2).length().max(1e-5)) as Float;
  const whole = smoothstep(1.9, 1.35, max(pace(dFdx as unknown as (v: THREE.Node) => THREE.Node), pace(dFdy as unknown as (v: THREE.Node) => THREE.Node)));

  // Small roads crumble at the edges, and highways keep them straight.
  const crumble = drift.w.sub(0.5).mul(0.9).add(grain.x.sub(0.5).mul(0.35));
  const frayed = mix(mix(float(0.25), float(0.06), divided), float(0.62), hill);
  const there = smoothstep(0.1, -0.08, gap.add(crumble.mul(frayed))).mul(dirt.oneMinus()) as Float;

  // Metres from the middle of the lane, on roads with one lane each way and with several.
  const first = mix(float(3.3), float(4.9), expressway);
  const many = fract(a.sub(first).div(3.5).add(0.5)).sub(0.5).mul(3.5);
  const one = a.sub(mix(float(1.85), float(1.5), hill));
  const fromLane = abs(mix(one, many, divided));
  const wheels = smoothstep(0.55, 0.12, abs(fromLane.sub(0.78))) as Float;
  const oil = smoothstep(0.42, 0.05, fromLane).mul(smoothstep(0.35, 0.65, drift.x));

  const aged = smoothstep(0.3, 0.7, patchy.x).mul(mix(float(0.55), float(1), hill));
  const repaired = smoothstep(0.62, 0.74, patchy.w.add(drift.w.mul(0.05)));
  const tone = mix(mix(rgb(0x5a5958), rgb(0x68645e), hill), rgb(0x84807a), aged);
  let colour = tone.mul(grain.x.mul(0.95).add(0.52));
  colour = mix(colour, rgb(0x4a494b).mul(grain.x.mul(0.6).add(0.7)), repaired.mul(0.34));
  colour = colour.mul(wheels.mul(-0.12).add(1)).mul(oil.mul(-0.16).add(1));
  const cracked = smoothstep(0.34, 0.14, grain.w).mul(smoothstep(0.42, 0.62, drift.x.add(aged.mul(0.18)))).mul(repaired.oneMinus()).mul(divided.mul(-0.75).add(1));
  colour = colour.mul(cracked.mul(-0.62).add(1));

  // Lines are as wide as the brush, and no thinner than a pixel.
  const soft = max(fwidth(aside), float(0.012));
  const line = (from: Float, width: number): Float =>
    smoothstep(float(width / 2).add(soft), float(width / 2).sub(soft.mul(0.5)), abs(from)).mul(clamp(float(width).div(soft.mul(1.6)), 0, 1)) as Float;
  // Three metres of paint and six of gap.
  const beat = fract(along.div(9));
  const blur = max(fwidth(along).div(9), float(0.004));
  const dash = smoothstep(blur.negate(), blur, beat.sub(0.02)).mul(smoothstep(blur, blur.negate(), beat.sub(0.353))) as Float;
  // Each kind has its own edges: beside the middle strip, between lanes and at the shoulder.
  const between = a.sub(first).sub(1.75);
  const lanes = line(mix(between, between.sub(3.5), step(1.75, between)) as Float, 0.15).mul(step(between, mix(float(1), float(5), expressway))).mul(dash);
  const outer = line(a.sub(mix(float(8.62), float(13.72), expressway)) as Float, 0.17);
  const inner = line(a.sub(mix(float(1.55), float(3.02), expressway)) as Float, 0.17);
  const middle = line(a as Float, 0.13).mul(dash);
  const edges = line(gap.add(0.24) as Float, 0.11);
  const worn = smoothstep(0.72, 0.42, grain.x.mul(0.55).add(drift.x.mul(0.62)));
  const fade = mix(worn.mul(0.75).add(0.2), worn.mul(0.4).add(0.58), divided).mul(wheels.mul(-0.3).add(1));
  const white = mix(mix(middle.add(edges.mul(0.85)), middle.mul(0.7), hill), lanes.add(outer), divided).mul(fade).mul(whole).mul(step(fract(kind.add(0.04)), float(0.16)));
  colour = mix(colour, rgb(0xdad6ca), clamp(white, 0, 1));
  colour = mix(colour, rgb(0xd6a231), inner.mul(divided).mul(fade).mul(whole));

  // Dust lies along the edges and thinly down the middle of quiet roads.
  const dust = clamp(smoothstep(-0.9, 0.25, gap.add(crumble.mul(0.8))).mul(mix(float(0.75), float(0.4), divided)).add(smoothstep(0.5, 0, a).mul(0.1).mul(divided.oneMinus())), 0, 0.9).mul(wet.mul(-0.8).add(1));
  colour = mix(colour, rgb(0x8f8370).mul(grain.x.mul(0.5).add(0.62)), dust);
  const roughness = mix(mix(float(0.88), float(0.7), wheels.mul(0.5).add(oil.mul(0.5)).add(repaired.mul(0.2))), float(0.97), dust);
  // Rain fills the hollows first. Far off, where a pixel covers metres of road, puddles run together into an even shine.
  const span = max((dFdx(at) as unknown as Vec2).length(), (dFdy(at) as unknown as Vec2).length());
  const pooled = wet.mul(mix(smoothstep(0.57, 0.38, drift.w.add(grain.w.mul(0.16)).sub(wet.mul(0.16))), float(0.2), smoothstep(0.1, 0.9, span)));
  colour = colour.mul(wet.mul(-0.42).add(1)).mul(pooled.mul(-0.3).add(1));
  const relief = grain.yz.sub(0.5).mul(dust.mul(-0.4).add(0.85)).mul(pooled.oneMinus()).add(ripples(at, rain).mul(pooled.mul(0.5).add(wet.mul(0.08))).mul(smoothstep(0, 0.1, rain)));
  return {
    colour: colour as Vec3, roughness: mix(mix(roughness, float(0.34), wet.mul(0.85)), float(0.05), pooled) as Float, relief: relief as unknown as Vec2, there, wheels: smoothstep(0.62, 0.2, abs(abs(aside).sub(0.86))).mul(dirt).mul(step(gap, float(0.4))) as Float, dirt: dirt.mul(smoothstep(0.7, -0.5, gap.add(crumble))) as Float,
  };
}
