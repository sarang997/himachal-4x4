import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraViewMatrix, float, int, max, mix, normalize, normalWorldGeometry, positionView, positionWorld, smoothstep, step, texture, vec2, vec3, vec4,
} from 'three/tsl';
import { DETAIL, DETAIL_LAYERS, DETAIL_SIZE } from './detail.ts';
import type { Sunlight } from './sunlight.ts';
import { rgb, tarmac } from './tarmac.ts';

export function createDetailTexture(data: Uint8Array<ArrayBuffer>): THREE.DataArrayTexture {
  const map = new THREE.DataArrayTexture(data, DETAIL_SIZE, DETAIL_SIZE, DETAIL_LAYERS);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

/** Turf, needles, gravel, tarmac, mud and rock, blended by what the map says is there and lit by baked sunlight. */
export function createGroundMaterial(sunlight: Sunlight, detail: THREE.DataArrayTexture, crossing: THREE.Vector2): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const xz = positionWorld.xz;
  const sample = (at: THREE.Node<'vec2'>, layer: number) => texture(detail, at).depth(int(layer));

  const uv = sunlight.uv(xz);
  const light = texture(sunlight.light, uv);
  // Several metres of blur turn tree shadows into a measure of how thick the forest is.
  const canopy = texture(sunlight.light, uv).level(int(4)).w.oneMinus();
  const slope = light.xy.mul(2).sub(1);
  const flat = vec3(slope.x, max(float(1).sub(slope.dot(slope)), float(0.02)).sqrt(), slope.y);

  const broad = sample(xz.div(61), DETAIL.Mud);
  const turf = sample(xz.div(2.3), DETAIL.Turf);
  const pebbles = sample(xz.div(2.7), DETAIL.Gravel);
  const churn = sample(xz.div(4.7), DETAIL.Mud);
  // Rock is projected from the side on cliffs, where a plan view would smear. Four directions keep the stretch
  // under a tenth whichever way a cliff faces, and a ragged border hides the change from one to the next.
  const jitter = broad.yz.sub(0.5).mul(0.12);
  const [sx, sz] = [abs(slope.x.add(jitter.x)), abs(slope.y.add(jitter.y))];
  const contour = sx.greaterThan(sz.mul(2.414)).select(positionWorld.z, sz.greaterThan(sx.mul(2.414)).select(
    positionWorld.x, slope.x.mul(slope.y).greaterThan(0).select(positionWorld.x.sub(positionWorld.z), positionWorld.x.add(positionWorld.z)).mul(0.707),
  ));
  // Lengths along a slope of 45 degrees and more are close to its height times this.
  const side = vec2(contour, positionWorld.y.mul(1.2));
  const stone = sample(side.div(6.1), DETAIL.Rock);
  const crags = sample(side.div(47), DETAIL.Rock);

  // A ragged edge hides the metre grid that the cover map is stored on.
  const ragged = xz.add(vec2(churn.x.sub(0.5), turf.w.sub(0.5)).mul(1.3));
  const cover = texture(sunlight.cover, sunlight.uv(ragged));
  const smooth = texture(sunlight.cover, uv);
  const road = smoothstep(0.3, 0.7, cover.x.add(pebbles.w.sub(0.4).mul(0.5)));
  const mud = smoothstep(0.12, 0.42, cover.y.add(churn.w.sub(0.5).mul(0.25)));
  const bog = smoothstep(0.6, 0.95, cover.y);
  const wet = smooth.z;
  const rock = smoothstep(0.56, 0.7, float(1).sub(flat.y).mul(2.1).add(stone.w.sub(0.5).mul(0.34))).mul(road.oneMinus()).mul(mud.oneMinus());

  // Wheels keep two lines clear, while loose stone gathers between them and at the edges.
  const fromMiddle = smooth.w.mul(8);
  const ruts = smoothstep(0.62, 0.2, abs(fromMiddle.sub(0.86))).mul(road.max(mud));
  // Stones gather in patches, with packed dirt between.
  const stony = smoothstep(0.38, 0.6, sample(xz.div(23), DETAIL.Mud).x).mul(ruts.mul(-0.75).add(1));
  const verge = smoothstep(2.2, 3.6, fromMiddle);

  const lushness = smoothstep(0.35, 0.62, broad.x);
  const grass = mix(mix(rgb(0x8a7d50), rgb(0x59633a), lushness), rgb(0x5a4837), smoothstep(0.32, 0.72, canopy.add(turf.x.sub(0.5).mul(0.3))).mul(0.82));
  const turfColour = grass.mul(turf.x.mul(1.25).add(0.34));
  const gravel = mix(rgb(0xa88f6d), rgb(0x8d7c66), verge.mul(0.6)).mul(pebbles.x.mul(mix(0.45, 1.05, stony)).add(mix(0.76, 0.46, stony)));
  const mudColour = mix(rgb(0x64503b), rgb(0x382b20), bog).mul(churn.x.mul(0.9).add(0.52)).mul(ruts.mul(-0.22).add(1));
  const rockColour = mix(rgb(0x7d7467), rgb(0x968c7b), broad.x).mul(stone.x.mul(1.1).add(0.42)).mul(crags.x.mul(1.5).add(0.3));

  let colour = mix(turfColour, gravel, road);
  colour = mix(colour, mudColour, mud);
  colour = mix(colour, rockColour, rock);
  // The highway is painted over the ground, so it always fits the surface that wheels feel.
  const lane = texture(sunlight.lanes, uv);
  const paved = tarmac(detail, lane.x as unknown as THREE.Node<'float'>, lane.y as unknown as THREE.Node<'float'>, crossing);
  const asphalt = paved.there.mul(step(-1.5, lane.y));
  const puddle = bog.mul(smoothstep(0.56, 0.4, churn.w.add(ruts.mul(-0.12))));
  const earth = colour.mul(wet.mul(-0.45).add(1)).mul(puddle.mul(-0.35).add(1)).mul(broad.x.mul(0.35).add(0.83));
  material.colorNode = mix(earth, paved.colour, asphalt);
  material.roughnessNode = mix(mix(mix(float(0.96), float(0.42), wet.mul(0.8)), float(0.08), puddle), paved.roughness, asphalt);

  // Close-up relief fades with distance, where it would only shimmer.
  const near = smoothstep(70, 12, positionView.z.negate());
  const bump = (texel: typeof turf) => texel.yz.sub(0.5).mul(2);
  let relief = mix(bump(turf).mul(0.55), bump(pebbles).mul(mix(0.22, 0.7, stony)), road);
  relief = mix(relief, bump(churn).mul(1.1), mud);
  relief = mix(relief, bump(stone).mul(1.2), rock).mul(near.mul(0.8).add(0.2)).mul(puddle.oneMinus());
  relief = mix(relief, paved.relief.mul(near), asphalt);
  // Broken faces show from any distance.
  const faces = bump(crags).mul(rock.mul(asphalt.oneMinus())).mul(0.8);
  const normal = normalize(flat.add(vec3(relief.x.add(faces.x), 0, relief.y.add(faces.y))));
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
  material.aoNode = canopy.mul(-0.32).add(1).mul(turf.w.mul(0.25).add(0.8));
  sunlight.shade(material, true);
  return material;
}

/** Mountains past the edge of the map: baked colour, broken up by the rock texture at two large scales. */
export function createFarMaterial(detail: THREE.DataArrayTexture): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
  // Seen from the side on steep faces, so that nothing smears down them.
  const n = abs(normalWorldGeometry);
  const at = mix(positionWorld.xz, mix(positionWorld.xy, positionWorld.zy, smoothstep(0.4, 0.6, n.x.div(n.x.add(n.z).add(0.001)))), smoothstep(0.9, 0.75, n.y));
  const large = texture(detail, at.div(430)).depth(int(DETAIL.Rock));
  const small = texture(detail, at.div(97)).depth(int(DETAIL.Rock));
  material.colorNode = attribute<'vec3'>('color', 'vec3').mul(large.x.mul(1.5).add(0.3)).mul(small.x.mul(1.1).add(0.45));
  const relief = large.yz.add(small.yz).sub(1).mul(1.5);
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(normalWorldGeometry.add(vec3(relief.x, 0, relief.y))), 0)).xyz);
  return material;
}
