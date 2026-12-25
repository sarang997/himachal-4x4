import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraViewMatrix, float, int, ivec2, max, mix, normalize, positionGeometry, positionView, positionWorld, smoothstep, step, time, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { DETAIL } from '../valley/detail.ts';
import { eye } from '../valley/scatter.ts';
import type { JourneyWeather } from '@switchback/sim';
import type { TilePool } from './ground.ts';
import { SNOW_RANGE } from './painter.ts';
import type { Bores } from './bores.ts';
import { paintRoad } from './road-paint.ts';
import type { Sky } from './sky.ts';
import type { ShadeMap } from './shade-map.ts';
import { GRID, SQUARE, TEXELS } from './tile-maker.ts';
import { TILE } from '@switchback/world';
import { patchy, ripples } from './weather/wetness.ts';
import { texture, textureLoad, uniform } from '../render/shared.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec4 = THREE.Node<'vec4'>;

/** Everything about the land that changes with weather and season. */
export class LandState {
  /** Where the scene starts in the world, within a kilometre, so that textures stay put when the scene is moved. */
  readonly offset = uniform(new THREE.Vector2());
  /** Real metres above which snow lies. */
  readonly snowLine = uniform(3350);
  /** Fresh snow, from 0 to 1, and the real height above which it lies. */
  private readonly fresh = uniform(0);
  private readonly freeze = uniform(4000);
  /** Rain on the ground, from 0 to 1, and how hard it is falling now. */
  readonly wet = uniform(0);
  readonly rain = uniform(0);
  /** Meltwater on roads between banks of snow, and how much of it has frozen. */
  readonly melt = uniform(0);
  readonly ice = uniform(0);
  /** How hard the wind blows, from 0 to 1, and how much snow it carries along the ground. */
  readonly wind = uniform(0.3);
  readonly spindrift = uniform(0);
  /** Fresh snow on whatever is being drawn. */
  readonly lying = this.fresh.mul(smoothstep(this.freeze.sub(140), this.freeze.add(140), positionWorld.y.mul(5))) as unknown as Float;

  follow(weather: JourneyWeather): void {
    this.fresh.value = weather.fresh;
    this.freeze.value = weather.freeze;
    this.wet.value = weather.wet;
    this.rain.value = weather.now.rain;
    this.melt.value = weather.melt;
    this.ice.value = weather.ice;
    this.wind.value = weather.now.wind;
    // Only dry, cold snow blows about.
    const gusty = Math.min(1, Math.max(0, (weather.now.wind - 0.36) / 0.3));
    this.spindrift.value = weather.sheltered || weather.now.warmth > 1 ? 0 : gusty * Math.min(1, Math.max(weather.fresh, weather.now.snow, (weather.altitude - 3500) / 900));
  }
}

/** Every texture repeats a whole number of times in this many metres. */
export const REPEAT = 1024;

/** With `bores`, tunnels are cut out of the hill. That costs a little everywhere, so it is only used close to one. */
export function createLandMaterial(pool: TilePool, detail: THREE.DataArrayTexture, shade: ShadeMap, state: LandState, sky: Sky, bores: Bores | null): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const tile = attribute<'vec4'>('tile', 'vec4');
  const more = attribute<'vec4'>('more', 'vec4');

  // The grid is bent into shape here, and eases into the coarser level around it.
  const corner = positionGeometry.xz;
  const cell = tile.z.div(SQUARE);
  const flat = tile.xy.add(corner.mul(cell));
  // Each layer holds four squares, by row and then column.
  const quarter = vec2(more.w.mod(2), more.w.div(2).floor()).mul(SQUARE);
  const heights = textureLoad(pool.heights, ivec2(corner.add(quarter).add(0.5))).depth(int(tile.w.add(0.5)));
  const away = flat.sub(eye.xz).length();
  const height = mix(heights.x, heights.y, smoothstep(more.x, more.y, away));
  material.positionNode = vec3(flat.x, height.sub(positionGeometry.y.mul(cell.mul(1.2).add(0.4))), flat.y);

  const on = varying(corner.add(quarter).div(GRID)) as unknown as Vec2;
  const layer = int(varying(tile.w).add(0.5));
  const roadLayer = varying(more.z);
  // Close squares show the floor of a forest, and coarse ones the tops of its trees.
  const floors = varying(step(tile.z, float(TILE * 5))) as unknown as Float;
  const uvOf = (side: number): Vec2 => on.mul((side - 1) / side).add(0.5 / side) as unknown as Vec2;
  const [fine, rough] = [uvOf(TEXELS), uvOf(GRID + 1)];
  const macro = texture(pool.colour, fine).depth(layer);
  const shape = texture(pool.shape, fine).depth(layer);
  const shares = texture(pool.ground, rough).depth(layer);
  const road = texture(pool.road, fine).depth(int(max(roadLayer, float(0)).add(0.5))) as unknown as Vec4;
  const hasRoad = step(-0.5, roadLayer);

  const slope = shape.xy.mul(2).sub(1.0039);
  const normal = vec3(slope.x, max(float(1).sub(slope.dot(slope)), float(0.02)).sqrt(), slope.y);
  const at = positionWorld.xz.add(state.offset) as unknown as Vec2;
  const sample = (where: Vec2, scale: number, l: number): Vec4 => texture(detail, where.div(scale)).depth(int(l)) as unknown as Vec4;

  const broad = sample(at, 64, DETAIL.Mud);
  // Steep ground is projected from the side, where a plan view would smear. Four directions keep the stretch
  // under a tenth whichever way a slope faces, and a ragged border hides the change from one to the next.
  const jitter = broad.yz.sub(0.5).mul(0.12);
  const [sx, sz] = [abs(slope.x.add(jitter.x)), abs(slope.y.add(jitter.y))];
  const contour = sx.greaterThan(sz.mul(2.414)).select(at.y, sz.greaterThan(sx.mul(2.414)).select(at.x, slope.x.mul(slope.y).greaterThan(0).select(at.x.sub(at.y), at.x.add(at.y)).mul(0.75)));
  const side = vec2(contour, positionWorld.y.mul(1.2)) as unknown as Vec2;
  const lie = slope.length().add(jitter.x.mul(1.5)).greaterThan(0.6).select(side, at) as unknown as Vec2;
  const turf = sample(lie, 2.56, DETAIL.Turf);
  const pebbles = sample(lie, 3.2, DETAIL.Gravel);
  const churn = sample(lie, 5.12, DETAIL.Mud);
  const stone = sample(side, 6.4, DETAIL.Rock);
  const crags = sample(side, 51.2, DETAIL.Rock);

  // Materials meet along their own relief: stones stand out of the grass and earth lies between them.
  const edge = (share: Float, relief: Float, sharp: number): Float => smoothstep(0.5 - sharp, 0.5 + sharp, share.add(relief.sub(0.5).mul(0.6)).sub(share.oneMinus().mul(share.lessThan(0.02).select(float(1), float(0))))) as Float;
  const rock = edge(shares.x as Float, stone.w as Float, 0.16);
  const stones = edge(shares.y as Float, pebbles.w as Float, 0.2).mul(rock.oneMinus());
  const soil = edge(shares.z as Float, churn.w as Float, 0.3).mul(rock.oneMinus()).mul(stones.oneMinus());
  const grass = rock.oneMinus().mul(stones.oneMinus()).mul(soil.oneMinus());

  // The painted colour sets the tone and close-up textures break it up around their own average.
  // From further off the small cracks of a cliff would look like fur, and its large faces are enough.
  const cracks = mix(stone.x, float(0.565), smoothstep(22, 110, positionView.z.negate()).mul(0.68));
  const close = turf.x.mul(1.45).add(0.22).mul(grass).add(pebbles.x.mul(1.5).add(0.26).mul(stones)).add(churn.x.mul(1.15).add(0.34).mul(soil)).add(cracks.mul(1.35).add(0.3).mul(crags.x.mul(1.1).add(0.42)).mul(rock));
  const near = smoothstep(90, 14, positionView.z.negate());
  // Small patterns would show as a grid from far away, so larger and softer ones take their place there.
  const wide = sample(at, 32, DETAIL.Mud);
  const texel = mix(close, wide.x.mul(0.5).add(0.76).mul(rock.oneMinus()).add(close.mul(rock)), smoothstep(28, 130, positionView.z.negate()).mul(0.85));
  let colour = macro.xyz.mul(texel).mul(broad.x.mul(0.3).add(0.84));

  // How snowy this place is. Beside high roads the snow melts across them by day, and freezes there at night.
  const snowy = macro.w.mul(SNOW_RANGE.to - SNOW_RANGE.from).add(SNOW_RANGE.from).add(churn.w.sub(0.5).mul(150)).add(turf.w.sub(0.5).mul(60));
  const banks = smoothstep(3300, 3750, snowy);
  const water = max(state.wet as unknown as Float, state.melt.mul(banks) as unknown as Float) as Float;

  // Roads lie over the land they were cut into.
  const look = paintRoad(detail, at, road, water, state.rain as unknown as Float);
  const dirt = look.dirt.mul(hasRoad);
  colour = mix(colour, macro.xyz.mul(pebbles.x.mul(1.1).add(0.5)).mul(look.wheels.mul(0.2).add(0.94)), dirt.mul(0.8));
  const sealed = look.there.mul(hasRoad);

  const bump = (t: Vec4): Vec2 => t.yz.sub(0.5).mul(2) as unknown as Vec2;
  let relief = bump(turf).mul(0.5).mul(grass).add(bump(pebbles).mul(0.62).mul(stones)).add(bump(churn).mul(0.95).mul(soil)).add(bump(stone).mul(1.2).mul(rock));
  relief = relief.mul(near.mul(0.8).add(0.2));
  relief = mix(relief, look.relief.mul(near), sealed);
  const faces = bump(crags).mul(rock.mul(sealed.oneMinus())).mul(0.85);

  // Rain darkens earth, gathers in its hollows, and creeps up the shores of rivers.
  const deep = shape.w.mul(255).sub(100).div(80);
  const damp = max(water, smoothstep(-0.55, 0.05, deep));
  const mud = patchy(at.add(vec2(71, 0)) as unknown as Vec2, state.wet.mul(0.62) as unknown as Float).mul(dirt);
  const puddle = max(damp.mul(smoothstep(0.52, 0.36, churn.w)).mul(soil.max(dirt)), mud.mul(smoothstep(0.66, 0.44, churn.w)).mul(0.9)).mul(sealed.oneMinus());
  colour = colour.mul(damp.mul(mix(float(0.42), float(0.2), rock)).oneMinus()).mul(max(puddle.mul(0.4), mud.mul(0.3)).oneMinus());
  let roughness = mix(mix(float(0.96), float(0.55), damp.mul(0.7)), float(0.06), puddle);
  colour = mix(colour, look.colour, sealed);
  roughness = mix(roughness, look.roughness, sealed);

  // Snow drifts deepest on level ground, and ploughs keep the roads open until high up.
  const lying = smoothstep(state.snowLine.sub(110), state.snowLine.add(170), snowy).max(state.lying.mul(smoothstep(0.42, 0.7, normal.y.add(churn.w.mul(0.2)))));
  const cleared = max(sealed, dirt.mul(0.9));
  const ploughed = smoothstep(state.snowLine.add(700), state.snowLine.add(1300), snowy.add(drifts(broad, churn))).mul(0.55).max(state.lying.mul(0.9)).mul(look.wheels.max(tyreLines(road, cleared as Float)).mul(-0.85).add(1));
  // Slush lies in patches, and the wind drives loose snow across the road in snaking lines.
  const slush = patchy(at.add(vec2(37, 11)) as unknown as Vec2, state.melt.mul(banks).mul(0.34) as unknown as Float).mul(cleared);
  const blown = texture(detail, vec2(at.dot(vec2(0.93, -0.37)).div(32).sub(time.mul(0.34)), at.dot(vec2(0.37, 0.93)).div(4.2).add(broad.w.mul(1.4)))).depth(int(DETAIL.Mud)).w;
  const spindrift = smoothstep(0.5, 0.78, blown).mul(state.spindrift).mul(cleared).mul(smoothstep(90, 40, positionView.z.negate()));
  const snow = max(max(mix(lying, ploughed, cleared), slush.mul(smoothstep(0.7, 0.45, churn.w)).mul(0.72)), spindrift.mul(0.8)).mul(deep.greaterThan(0).select(float(0.15), float(1)));
  // Black ice is hard to see: a dark shine, and nothing else.
  const glaze = patchy(at, state.ice.mul(banks).mul(0.5) as unknown as Float).mul(cleared).mul(snow.oneMinus());
  colour = mix(colour, vec3(0.86, 0.9, 0.95).mul(churn.x.mul(0.14).add(0.93)).mul(slush.mul(-0.22).add(1)), snow).mul(glaze.mul(-0.22).add(1)).add(vec3(0.02, 0.028, 0.036).mul(glaze));
  roughness = mix(mix(roughness, float(0.72), snow), float(0.05), glaze);
  relief = mix(relief.add(faces), bump(churn).mul(0.24).mul(near).add(faces.mul(0.25)), snow);
  relief = relief.mul(puddle.oneMinus()).mul(glaze.oneMinus()).add(ripples(at, state.rain as unknown as Float).mul(puddle.mul(0.55)).mul(near));

  // Lakes and rivers have a surface of their own only as far as trees are drawn. Beyond that the ground plays it.
  const gaze = eye.sub(positionWorld);
  const reach = gaze.length();
  const open = smoothstep(-0.05, 0.3, deep).mul(smoothstep(1050, 1400, reach)) as Float;
  const swell = normalize(vec3(broad.y.sub(0.5).mul(0.1), 1, broad.z.sub(0.5).mul(0.1))) as unknown as THREE.Node<'vec3'>;
  const toEye = gaze.div(reach) as unknown as THREE.Node<'vec3'>;
  const body = mix(vec3(0.052, 0.06, 0.036), vec3(0.024, 0.075, 0.07), smoothstep(70, 210, positionWorld.y));
  colour = mix(colour, body, open);
  roughness = mix(roughness, float(0.3), open);
  const mirrored = sky.mirror(toEye, swell, float(1)).mul(max(swell.dot(toEye), float(0.02)).oneMinus().pow(5).mul(0.9).add(0.04)).mul(open);

  material.colorNode = colour;
  material.roughnessNode = roughness;
  const face = normalize(mix(normal.add(vec3(relief.x, 0, relief.y)), swell, open));
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(face, 0)).xyz);
  material.emissiveNode = colour.mul(sky.beam(face as unknown as THREE.Node<'vec3'>)).add(mirrored) as unknown as THREE.Node<'vec3'>;
  if (bores) material.maskNode = bores.blocked().not() as unknown as THREE.Node<'bool'>;
  // Sunlight reaches a forest floor in flecks. Close to the truck the trees throw their own shadows.
  const under = shares.w.mul(1.15).min(1).mul(floors).mul(shade.distant) as Float;
  const flecks = smoothstep(0.43, 0.76, sample(at, 12.8, DETAIL.Mud).w.mul(0.62).add(wide.w.mul(0.38)));
  material.aoNode = shape.z.mul(1.09).min(1).mul(turf.w.mul(0.2).add(0.86)).mul(under.mul(-0.34).add(1));
  shade.shade(material, false, mix(float(1), flecks.mul(0.9).add(0.06), under) as Float);
  return material;
}

/** Snow is thinner where the wind reaches. */
const drifts = (broad: Vec4, churn: Vec4): Float => broad.w.sub(0.5).mul(500).add(churn.w.sub(0.5).mul(260)) as Float;

/** Where traffic has worn through the snow on a sealed road. */
function tyreLines(road: Vec4, cleared: Float): Float {
  const a = abs(road.x);
  return smoothstep(0.62, 0.25, abs(abs(a.sub(1.7)).sub(0.76))).mul(cleared) as Float;
}
