import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, float, floor, fract, int, max, mix, modelWorldMatrix, normalGeometry, normalize, positionGeometry, positionWorld, screenCoordinate, sin, smoothstep, step, time, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { DETAIL } from '../../valley/detail.ts';
import { eye } from '../../valley/scatter.ts';
import type { LandState } from '../ground-material.ts';
import type { ShadeMap } from '../shade-map.ts';
import type { Sky } from '../sky.ts';
import { FADES } from '../tile-source.ts';
import { HEADROOM, MARGIN, PICTURES, RISES } from './impostors.ts';
import type { Level } from './sheet.ts';
import { CUT_OUT } from '../../render/cut-out.ts';
import { texture } from '../../render/shared.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;

/** Metres over which each level of detail gives way to the next, tree by tree. */
export const CHANGE = { near: [43, 47], far: [120, 132] } as const;
/** Metres at which the smallest and the last of the distant trees are gone. */
export const REACH = FADES;

/** What plants need to know about the world around them. */
export interface Surroundings { readonly sky: Sky; readonly shade: ShadeMap; readonly state: LandState }

/** A painted sheet as a texture with its own hand-made smaller copies. */
export function sheetTexture(levels: readonly Level[], coloured: boolean): THREE.DataTexture {
  const map = new THREE.DataTexture(levels[0]!.data, levels[0]!.width, levels[0]!.height);
  map.mipmaps = levels as unknown as typeof map.mipmaps;
  map.generateMipmaps = false;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.colorSpace = coloured ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

/** Even noise over the screen that hides the change from one level of detail to another. */
const grain = (): Float => fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189)) as unknown as Float;

/** Whether a pixel belongs to the farther of two levels that trade places over a stretch of metres. */
const beyond = (away: Float, [from, to]: readonly [number, number]) => smoothstep(from, to, away).greaterThan(grain().mul(0.98).add(0.01));

/** Rain darkens leaves and fresh snow settles on top of them. */
function dressed(colour: Vec3, normal: Vec3, { state }: Surroundings): Vec3 {
  const wet = colour.mul(state.wet.mul(-0.28).add(1));
  return mix(wet, vec3(0.78, 0.83, 0.9), state.lying.mul(smoothstep(0.1, 0.65, normal.y)).mul(0.85)) as unknown as Vec3;
}

/** Turns a direction by a plant's own heading. */
const turned = (v: Vec3, form: Vec4): Vec3 => vec3(v.x.mul(form.y).add(v.z.mul(form.x)), v.y, v.z.mul(form.y).sub(v.x.mul(form.x))) as unknown as Vec3;

/** Leaves and bark of plants near enough to be built from branches. `level` 0 stands closest. */
export function leafMaterial(sheet: THREE.Texture, around: Surroundings, level: 0 | 1): THREE.MeshLambertNodeMaterial {
  // Leaves have no gloss, which would turn every edge white against the sun.
  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.42, ...CUT_OUT });
  const spot = attribute<'vec4'>('spot', 'vec4');
  const form = attribute<'vec4'>('form', 'vec4');
  const hue = attribute<'vec4'>('hue', 'vec4');
  const sized = turned(positionGeometry.mul(vec3(form.z, spot.w, form.z)) as unknown as Vec3, form);
  // Tips move more than the trunk, and neighbours are out of step.
  const blow = around.state.wind;
  const reach = sized.xz.length().mul(0.35).add(sized.y.mul(sized.y).mul(0.0035)).mul(blow.mul(1.8).add(0.45));
  const beat = time.mul(1.25).add(spot.x.mul(0.31)).add(spot.z.mul(0.17));
  const flutter = sin(time.mul(3.7).add(sized.x.mul(1.9)).add(sized.y.mul(1.3)).add(spot.x));
  const sway = vec3(sin(beat).mul(0.05), flutter.mul(0.02), sin(beat.mul(0.83)).mul(0.035)).mul(reach);
  material.positionNode = sized.add(sway).add(spot.xyz);

  const normal = varying(turned(normalGeometry, form)) as unknown as Vec3;
  const away = varying(spot.xyz.sub(eye).length()) as unknown as Float;
  const luck = varying(form.w) as unknown as Float;
  const texel = texture(sheet, uv());
  const colour = dressed(texel.xyz.mul(varying(hue.xyz)).mul(mix(vec3(0.84, 0.95, 0.98), vec3(1.2, 1.1, 0.84), luck)) as unknown as Vec3, normal, around);
  // Branches part when the camera is among them, instead of covering the view.
  const clear = smoothstep(1.4, 4.2, positionWorld.sub(eye).length());
  material.colorNode = vec4(colour, texel.w.mul(clear));
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
  material.aoNode = varying(hue.w) as unknown as Float;
  const { sun } = around.shade.at();
  material.emissiveNode = colour.mul(around.sky.through.mul(sun).add(around.sky.beam(normal))).mul(varying(hue.w)) as unknown as Vec3;
  const later = beyond(away, CHANGE.near);
  material.maskNode = (level === 0 ? later.not() : later.and(beyond(away, CHANGE.far).not())) as unknown as THREE.Node<'bool'>;
  // Shadows keep every tree that casts one.
  material.maskShadowNode = float(1).greaterThan(0) as unknown as THREE.Node<'bool'>;
  around.shade.shade(material);
  return material;
}

/** Plants in the distance: one upright card each, with a picture that suits where it is seen from. */
export function pictureMaterial(colours: THREE.Texture, shapes: THREE.Texture, around: Surroundings): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.38, ...CUT_OUT });
  const spot = attribute<'vec4'>('spot', 'vec4');
  // Half the width, picture, luck, and metres at which this plant is gone.
  const form = attribute<'vec4'>('form', 'vec4');
  const base = modelWorldMatrix.mul(vec4(spot.xyz, 1)).xyz;
  const gaze = eye.sub(base);
  const flat = max(gaze.xz.length(), float(0.01));
  const away = gaze.length();
  const ahead = gaze.xz.div(flat);

  // Neighbours change pictures at slightly different angles, so that no line runs through a forest.
  const climb = gaze.y.sub(spot.w.mul(0.5)).div(flat).add(form.z.sub(0.5).mul(0.16));
  const row = step(0.3, climb).add(step(0.98, climb));
  const pick = (f: (angle: number) => number): Float => mix(mix(float(f(RISES[0])), float(f(RISES[1])), step(0.5, row)), float(f(RISES[2])), step(1.5, row)) as Float;
  const [rise, run] = [pick(Math.sin), pick(Math.cos)];
  const right = vec3(ahead.y, 0, ahead.x.negate());
  const up = vec3(ahead.x.mul(rise).negate(), run, ahead.y.mul(rise).negate());

  // The last trees shrink into the ground as they leave, and those that stay spread to close the gaps.
  const present = step(CHANGE.far[0], away).mul(smoothstep(form.w, form.w.mul(0.88), away));
  const tall = spot.w.mul(present);
  const wide = form.x.mul(MARGIN).mul(present).mul(smoothstep(REACH.least * 0.8, REACH.most, away).mul(0.55).add(1));
  const low = wide.mul(rise).negate();
  const high = tall.mul(run).mul(HEADROOM).add(wide.mul(rise));
  const corner = positionGeometry.xy;
  material.positionNode = spot.xyz.add(right.mul(corner.x.mul(wide))).add(up.mul(mix(low, high, corner.y)));

  // Half of them are mirrored.
  const mirror = step(0.5, fract(form.z.mul(13))).mul(2).sub(1);
  const where = vec2(form.y.add(corner.x.mul(mirror).mul(0.5).add(0.5).mul(0.97).add(0.015)).mul(PICTURES.wide / PICTURES.across), row.add(corner.y.oneMinus().mul(0.99).add(0.005)).mul(PICTURES.tall / PICTURES.down));
  const at = varying(where) as unknown as THREE.Node<'vec2'>;
  const texel = texture(colours, at);
  const shape = texture(shapes, at);
  const lean = shape.xy.mul(2).sub(1.004);
  const [vr, vu, vd] = [varying(right.mul(mirror)), varying(up), varying(vec3(ahead.x.mul(run), rise, ahead.y.mul(run)))];
  const normal = normalize(vr.mul(lean.x).add(vu.mul(lean.y)).add(vd.mul(max(float(1).sub(lean.dot(lean)), float(0.03)).sqrt()))) as unknown as Vec3;
  const luck = varying(form.z) as unknown as Float;
  const colour = dressed(texel.xyz.mul(mix(vec3(0.84, 0.95, 0.98), vec3(1.2, 1.1, 0.84), luck)) as unknown as Vec3, normal, around);
  const { sun, sky } = around.shade.at();
  const open = shape.z;
  material.colorNode = vec4(around.sky.shine(colour, normal, sun, sky.mul(open) as Float).add(colour.mul(around.sky.through.mul(sun).add(around.sky.beam(normal))).mul(open)), texel.w);
  material.maskNode = beyond(varying(away) as unknown as Float, CHANGE.far) as unknown as THREE.Node<'bool'>;
  return material;
}

/** Weathered boulders: grey and mossy on the green side, ochre and bare in the high desert. */
export function boulderMaterial(detail: THREE.DataArrayTexture, around: Surroundings, near: number, far: number): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0 });
  const spot = attribute<'vec4'>('spot', 'vec4');
  const form = attribute<'vec4'>('form', 'vec4');
  const away = spot.xyz.sub(eye).length();
  const present = step(near, away).mul(step(away, far));
  material.positionNode = turned(positionGeometry.mul(vec3(form.z, spot.w, form.z)) as unknown as Vec3, form).mul(present).add(spot.xyz);
  const normal = varying(turned(normalGeometry, form)) as unknown as Vec3;
  const [dry, luck] = [varying(floor(form.w).div(7)) as unknown as Float, varying(fract(form.w)) as unknown as Float];
  const sideways = normal.x.abs().greaterThan(normal.z.abs()).select(positionWorld.zy, positionWorld.xy);
  const at = mix(sideways, positionWorld.xz, smoothstep(0.6, 0.8, normal.y)).div(2.6);
  const stone = texture(detail, vec2(at)).depth(int(DETAIL.Rock));
  const moss = smoothstep(0.55, 0.9, normal.y.add(stone.w.sub(0.5).mul(0.7))).mul(luck.mul(0.8)).mul(dry.oneMinus());
  const grey = mix(vec3(0.21, 0.2, 0.185), vec3(0.34, 0.325, 0.3), luck);
  const ochre = mix(vec3(0.3, 0.225, 0.15), vec3(0.4, 0.33, 0.24), luck);
  const colour = mix(mix(grey, ochre, dry), vec3(0.105, 0.115, 0.045), moss).mul(stone.x.mul(1.3).add(0.4)).mul(around.state.wet.mul(-0.4).add(1));
  material.colorNode = mix(colour, vec3(0.86, 0.9, 0.95), around.state.lying.max(smoothstep(around.state.snowLine.add(500), around.state.snowLine.add(1300), positionWorld.y.mul(5)).mul(dry.oneMinus())).mul(smoothstep(0.35, 0.75, normal.y)));
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
  material.aoNode = smoothstep(-0.4, 0.5, normal.y).mul(0.5).add(0.5);
  material.emissiveNode = colour.mul(around.sky.beam(normal)) as unknown as Vec3;
  around.shade.shade(material);
  return material;
}
