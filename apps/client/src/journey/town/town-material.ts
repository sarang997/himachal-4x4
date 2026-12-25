import * as THREE from 'three/webgpu';
import { abs, attribute, cameraViewMatrix, cos, float, floor, Fn, fract, int, max, mix, modelWorldMatrix, normalize, positionGeometry, positionWorld, sin, smoothstep, step, varying, vec2, vec3, vec4 } from 'three/tsl';
import { DETAIL } from '../../valley/detail.ts';
import { eye } from '../../valley/scatter.ts';
import type { Surroundings } from '../flora/foliage.ts';
import { paintRoad } from '../road-paint.ts';
import { UV_RANGE } from './mesh.ts';
import { Skin, SKIN_SIDE, SKINS } from './skins.ts';
import { LAMPS } from './works.ts';
import { CUT_OUT } from '../../render/cut-out.ts';
import { texture } from '../../render/shared.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;

/** Metres at which a building changes from the detailed mesh to the simple one. */
export const SWAP = 138;
/** Metres at which the smallest and the last buildings are gone. */
const GONE = [1250, 1750] as const;
/** Metres at which poles and other slender things are gone. */
const SLENDER = [330, 430] as const;

export function skinTexture(data: Uint8Array<ArrayBuffer>): THREE.DataArrayTexture {
  const map = new THREE.DataArrayTexture(data, SKIN_SIDE, SKIN_SIDE, SKINS);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

/** Pools of light under the lamps of a tunnel. */
const lampLight = (along: Float): Float => cos(along.mul((2 * Math.PI) / LAMPS)).mul(0.5).add(0.5).pow(1.6).mul(0.62).add(0.16) as Float;
const LAMP = [1.0, 0.74, 0.42] as const;

/** What a building is made of at one pixel. */
function surface(skins: THREE.DataArrayTexture, detail: THREE.DataArrayTexture, { state, sky }: Surroundings, cut: boolean) {
  const skin = attribute<'vec4'>('skin', 'vec4');
  const facing = attribute<'vec4'>('normal', 'vec4');
  const quirk = varying(attribute<'vec4'>('quirk', 'vec4')) as unknown as Vec4;
  const at = varying(attribute<'vec2'>('uv', 'vec2').mul(UV_RANGE)) as unknown as Vec2;
  const normal = varying(facing.xyz) as unknown as Vec3;
  const open = varying(facing.w) as unknown as Float;
  const texel = texture(skins, at).depth(int(varying(skin.w).mul(255).add(0.5))) as unknown as Vec4;
  const mask = texel.w;
  const tint = varying(skin.xyz.pow(vec3(2.2)));
  const glass = cut ? float(0) : smoothstep(0.36, 0.12, mask);
  let colour = texel.xyz.mul(cut ? tint : mix(vec3(1), tint, smoothstep(0.72, 0.95, mask)));
  // Dust and damp that no two walls share.
  const wall = positionWorld.xz.add(state.offset);
  const stain = texture(detail, vec2(wall.x.add(wall.y), positionWorld.y.mul(1.2)).div(13)).depth(int(DETAIL.Mud));
  colour = colour.mul(stain.x.mul(0.42).add(0.77));
  colour = colour.mul(state.wet.mul(-0.26).add(1));
  const inside = quirk.z;
  const snow = state.lying.max(smoothstep(state.snowLine.add(250), state.snowLine.add(700), positionWorld.y.mul(5))).mul(smoothstep(0.5, 0.8, normal.y.add(stain.w.sub(0.5).mul(0.4)))).mul(inside.oneMinus());
  colour = mix(colour, vec3(0.86, 0.9, 0.95), snow);
  // After dark some of the windows are lit, and each has its own shade of yellow.
  const pane = floor(at.mul(vec2(1, 1))).add(quirk.x.mul(255));
  const luck = fract(sin(pane.dot(vec2(12.9898, 78.233))).mul(43758.5453));
  const evening = smoothstep(0.35, 0.8, sky.night);
  // Curtains and glass keep some of their own pattern, and open shops are lit all over.
  const shop = skin.w.mul(255).sub(Skin.Shop).abs().lessThan(0.5).select(float(1), float(0));
  const lamps = vec3(1, 0.6, 0.25).mul(glass).mul(step(luck, float(0.46))).mul(luck.mul(0.9).add(0.12)).mul(texel.y.mul(9).add(0.45)).add(texel.xyz.mul(vec3(1, 0.74, 0.44)).mul(varying(shop)).mul(1.1)).mul(evening);
  const burning = vec3(...LAMP).mul(step(0.25, quirk.w)).mul(evening.max(step(0.75, quirk.w))).mul(2.6);
  const pools = colour.mul(vec3(...LAMP)).mul(lampLight(at.x.mul(3))).mul(inside).mul(1.15);
  return { colour: colour as unknown as Vec3, normal, open, mask, glass: glass as Float, inside, gloss: quirk.y, glow: lamps.add(burning).add(pools) as unknown as Vec3 };
}

/** Collapses every building that the other mesh is showing. */
function placed(near: boolean): Vec3 {
  const home = attribute<'vec2'>('home', 'vec2').mul(65535 / 128).sub(64);
  const middle = modelWorldMatrix.mul(vec4(home.x, 0, home.y, 1)).xz;
  const away = middle.sub(eye.xz).length();
  const slender = floor(attribute<'vec2'>('home', 'vec2').x.mul(65535).add(0.5)).mod(2);
  const last = mix(mix(float(GONE[0]), float(SLENDER[0]), slender), mix(float(GONE[1]), float(SLENDER[1]), slender), fract(home.x.mul(0.37).add(home.y.mul(0.71))));
  const shown = near ? step(away, float(SWAP)) : step(float(SWAP), away).mul(step(away, last));
  return vec3(mix(home.x, positionGeometry.x, shown), positionGeometry.y, mix(home.y, positionGeometry.z, shown)) as unknown as Vec3;
}

/** Buildings close by. `cut` is for the railings and brushwood, which have holes. */
export function nearMaterial(skins: THREE.DataArrayTexture, detail: THREE.DataArrayTexture, around: Surroundings, cut: boolean): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, ...(cut ? { alphaTest: 0.5, ...CUT_OUT } : {}) });
  const s = surface(skins, detail, around, cut);
  material.positionNode = placed(true);
  material.colorNode = cut ? vec4(s.colour, s.mask) : s.colour;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(s.normal, 0)).xyz);
  material.roughnessNode = mix(mix(float(0.93), float(0.36), s.gloss), float(0.12), s.glass);
  const toEye = normalize(eye.sub(positionWorld)) as unknown as Vec3;
  const fresnel = max(s.normal.dot(toEye), float(0)).oneMinus().pow(4).mul(0.7).add(0.08);
  const { sun, sky } = around.shade.at();
  material.emissiveNode = s.glow.add(around.sky.mirror(toEye, s.normal, sun).mul(fresnel).mul(s.glass).mul(sky).mul(s.inside.oneMinus())).add(s.colour.mul(around.sky.beam(s.normal))) as unknown as Vec3;
  material.aoNode = s.open.mul(sky).mul(s.inside.oneMinus()) as Float;
  material.receivedShadowNode = Fn(([shadow]: [Float]) => shadow.mul(sun).mul(s.inside.oneMinus())) as unknown as typeof material.receivedShadowNode;
  return material;
}

/** Buildings in the distance, without live shadows. */
export function farMaterial(skins: THREE.DataArrayTexture, detail: THREE.DataArrayTexture, around: Surroundings): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  const s = surface(skins, detail, around, false);
  material.positionNode = placed(false);
  const { sun, sky } = around.shade.at();
  const out = s.inside.oneMinus();
  const toEye = normalize(eye.sub(positionWorld)) as unknown as Vec3;
  const reflected = around.sky.mirror(toEye, s.normal, sun).mul(s.glass).mul(0.22).mul(sky).mul(out);
  material.colorNode = around.sky.shine(s.colour, s.normal, sun.mul(out) as Float, sky.mul(s.open).mul(out) as Float).add(s.glow).add(reflected).add(s.colour.mul(around.sky.beam(s.normal)));
  return material;
}

/** Decks of bridges and floors of tunnels, painted like the road that they carry. */
export function deckMaterial(detail: THREE.DataArrayTexture, around: Surroundings): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const road = varying(attribute<'vec4'>('road', 'vec4')) as unknown as Vec4;
  const inside = step(7.5, road.w);
  const kind = road.w.sub(inside.mul(8)).add(0.001);
  const at = positionWorld.xz.add(around.state.offset) as unknown as Vec2;
  const wet = (around.state.wet as unknown as Float).mul(inside.oneMinus()) as Float;
  const look = paintRoad(detail, at, vec4(road.x, road.y, abs(road.x).sub(road.z), kind) as unknown as Vec4, wet, (around.state.rain as unknown as Float).mul(inside.oneMinus()) as Float);
  const grain = texture(detail, at.div(2.4)).depth(int(DETAIL.Tarmac));
  const kerb = vec3(0.4, 0.385, 0.355).mul(grain.x.mul(0.6).add(0.6));
  const snow = around.state.lying.mul(inside.oneMinus()).mul(0.8);
  const colour = mix(mix(kerb, look.colour, look.there), vec3(0.86, 0.9, 0.95), snow) as unknown as Vec3;
  material.colorNode = colour;
  material.roughnessNode = mix(float(0.92), look.roughness, look.there);
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vec3(look.relief.x.mul(0.8), 1, look.relief.y.mul(0.8))), 0)).xyz);
  const { sun, sky } = around.shade.at();
  material.emissiveNode = colour.mul(vec3(...LAMP).mul(lampLight(road.y)).mul(inside).mul(1.15).add(around.sky.beam(vec3(0, 1, 0) as unknown as Vec3))) as unknown as Vec3;
  material.aoNode = sky.mul(inside.oneMinus()) as Float;
  material.receivedShadowNode = Fn(([shadow]: [Float]) => shadow.mul(sun).mul(inside.oneMinus())) as unknown as typeof material.receivedShadowNode;
  return material;
}
