import { fairWeather, type Weather } from '@switchback/sim';
import type { Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { abs, exp, float, floor, fog, fract, int, max, mix, normalize, positionLocal, positionWorld, smoothstep, step, vec3 } from 'three/tsl';
import { SHADOW_LAYER } from '../render/detailed-truck.ts';
import { DETAIL } from '../valley/detail.ts';
import { eye } from '../valley/scatter.ts';
import { Daylight } from './daylight.ts';
import { Lamplight } from './lamplight.ts';
import { texture, uniform } from '../render/shared.ts';

type Float = THREE.Node<'float'>;
type Color = THREE.Node<'vec3'>;

const SHADOW_SPAN = 38;
const SHADOW_SIZE = 2048;
/** Metres of height over which haze thins to about a third. */
const HAZE_HEIGHT = 95;

/** Sun, moon, sky, clouds and haze for a world where hours pass and weather comes and goes. */
export class Sky {
  readonly light = new Daylight();
  /** Everything that street lamps and other vehicles light up. */
  readonly lamps = new Lamplight();
  readonly weather: Weather = fairWeather();
  /** Hour of the day, from 0 to 24. */
  hour = 8;
  readonly toSun = uniform(new THREE.Vector3(0, 1, 0));
  readonly sunlight = uniform(new THREE.Color());
  readonly night = uniform(0);
  /** Direction toward the sun or moon, and the light of the sun, the sky and sunlit ground on a white surface. */
  readonly toCaster = uniform(new THREE.Vector3(0, 1, 0));
  private readonly sunPower = uniform(new THREE.Color());
  private readonly above = uniform(new THREE.Color());
  private readonly below = uniform(new THREE.Color());
  private readonly top = uniform(new THREE.Color());
  private readonly edge = uniform(new THREE.Color());
  private readonly glow = uniform(new THREE.Color());
  private readonly cover = uniform(0.1);
  private readonly drift = uniform(new THREE.Vector2());
  /** Haze per metre at sea level, and the least there is anywhere. */
  private readonly haze = uniform(1 / 2600);
  private readonly mist = uniform(1 / 40000);
  /** The layer of cloud along the hills: its middle, half its depth, and how thick it is per metre. */
  private readonly deck = uniform(new THREE.Vector3(440, 26, 0));
  /** Where the scene starts in the world, so that wisps of cloud stay where they are. */
  readonly offset = uniform(new THREE.Vector2());
  private readonly bow = uniform(0);
  /** How brightly lightning shows at this moment. */
  flash = 0;
  private readonly detail: THREE.DataArrayTexture;
  /** The player's headlamps: where they are, which way they point, and how bright they are. */
  private readonly lampAt = uniform(new THREE.Vector3());
  private readonly lampTo = uniform(new THREE.Vector3(0, 0, 1));
  private readonly lampPower = uniform(0);
  private readonly sun: THREE.DirectionalLight;
  private readonly ambient = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  private readonly dome: THREE.Mesh;
  private readonly basis = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  private readonly scratch = new THREE.Vector3();

  constructor(scene: THREE.Scene, detail: THREE.DataArrayTexture) {
    this.detail = detail;
    scene.fogNode = this.fog();
    this.sun = new THREE.DirectionalLight(0xffffff, 4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    Object.assign(this.sun.shadow.camera, { left: -SHADOW_SPAN, right: SHADOW_SPAN, top: SHADOW_SPAN, bottom: -SHADOW_SPAN, near: 1, far: 260 });
    this.sun.shadow.camera.layers.enable(SHADOW_LAYER);
    this.dome = this.createDome(detail);
    scene.add(this.sun, this.sun.target, this.ambient, this.dome);
    this.apply();
  }

  /** Shows the sky as it is at an hour of the day, after its clouds have drifted for some seconds. */
  advance(hour: number, weather: Weather, seconds: number): void {
    this.hour = hour;
    Object.assign(this.weather, weather);
    const speed = (0.004 + this.weather.wind * 0.016) * seconds;
    this.drift.value.x += speed;
    this.drift.value.y += speed * 0.4;
    this.apply();
  }

  follow(focus: Vec3, camera: THREE.Vector3): void {
    eye.value.copy(camera);
    this.dome.position.copy(camera);
    // Snap to shadow texels in light space so that edges do not shimmer while driving.
    const { caster } = this.light;
    this.basis.lookAt(caster, ZERO, UP);
    this.inverse.copy(this.basis).transpose();
    const texel = (SHADOW_SPAN * 2) / SHADOW_SIZE;
    const p = this.scratch.copy(focus).applyMatrix4(this.inverse);
    p.x = Math.round(p.x / texel) * texel;
    p.y = Math.round(p.y / texel) * texel;
    p.applyMatrix4(this.basis);
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(caster, 130);
  }

  /**
   * Colour of something lit by the sun and sky, for whatever is too far, too small or too many for the full set of lights.
   * `sun` and `sky` are the shares of each that reach it. It matches what the lights in the scene would do.
   */
  shine(albedo: Color, normal: Color, sun: Float, sky: Float): Color {
    const direct = this.sunPower.mul(max(normal.dot(this.toCaster), float(0)).mul(sun));
    return albedo.mul(direct.add(mix(this.below, this.above, normal.y.mul(0.5).add(0.5)).mul(sky))) as unknown as Color;
  }

  /** Points the headlamps from a place in the scene. `power` is 0 when they are off. */
  headlamps(at: THREE.Vector3, to: THREE.Vector3, power: number): void {
    this.lampAt.value.copy(at);
    this.lampTo.value.copy(to);
    this.lampPower.value = power;
  }

  /** Light of lamps on a surface. The player's own beams are wide and low, with a sharp top edge, as dipped beams are. */
  beam(normal: Color, at: Color = positionWorld as unknown as Color): Color {
    const v = at.sub(this.lampAt);
    const far = max(v.length(), float(0.5));
    const ahead = v.dot(this.lampTo);
    const side = v.x.mul(this.lampTo.z).sub(v.z.mul(this.lampTo.x)).div(max(ahead, float(0.3)));
    const rise = v.y.sub(ahead.mul(this.lampTo.y)).div(max(ahead, float(0.3)));
    const spread = exp(side.mul(side).mul(-4.2)).mul(smoothstep(0.1, -0.035, rise).mul(0.94).add(smoothstep(0.5, 0, rise).mul(0.06))).mul(smoothstep(0.4, 2.2, ahead));
    const met = max(normal.dot(v.div(far)).negate(), float(0)).mul(0.75).add(0.25);
    return vec3(1, 0.87, 0.68).mul(this.lampPower.mul(spread).mul(met).div(far.mul(far).mul(0.0042).add(1))).add(this.lamps.on(normal, at)) as unknown as Color;
  }

  /** Light that reflective sheeting sends back to whoever sits behind the headlamps, even from far off and from above the beam. */
  thrownBack(normal: Color, at: Color = positionWorld as unknown as Color): Color {
    const v = at.sub(this.lampAt);
    const far = max(v.length(), float(0.5));
    const met = smoothstep(0.05, 0.4, normal.dot(v.div(far)).negate());
    const within = smoothstep(0.86, 0.985, v.dot(this.lampTo).div(far));
    return vec3(1, 0.95, 0.85).mul(this.lampPower.mul(0.42).mul(within).mul(met).div(far.mul(far).mul(0.00022).add(1))) as unknown as Color;
  }

  /** Light on something small that hangs in the air, from all sides and from the headlamps. */
  glimmer(colour: Color, at: Color): Color {
    return colour.mul(this.above.mul(0.62).add(this.below.mul(0.3)).add(this.sunPower.mul(0.12)).add(this.beam(vec3(0, 0, 0) as unknown as Color, at).mul(2.2))) as unknown as Color;
  }

  /** What still water or glass shows of the sky, with the sun in it. `sun` is the share of sunlight that reaches the surface. */
  mirror(toEye: Color, normal: Color, sun: Float): Color {
    const back = normal.mul(normal.dot(toEye).mul(2)).sub(toEye);
    const glint = max(back.dot(this.toCaster), float(0)).pow(260).mul(14).add(max(back.dot(this.toCaster), float(0)).pow(24).mul(0.25));
    return mix(this.edge, this.top, smoothstep(0.02, 0.6, back.y)).mul(0.82).add(this.sunPower.mul(glint).mul(sun)) as unknown as Color;
  }

  /** Sunlight that glows through leaves when looking toward the sun. */
  get through(): Color {
    const toward = max(normalize(positionWorld.sub(eye)).dot(this.toCaster), float(0));
    return this.sunPower.mul(toward.pow(3).mul(0.62)) as unknown as Color;
  }

  private apply(): void {
    const { light, weather } = this;
    light.update(this.hour, weather, this.flash);
    this.toSun.value.copy(light.sun);
    this.sun.color.copy(light.sunColour);
    this.sun.intensity = light.sunStrength;
    this.sunlight.value.copy(light.sunColour).multiplyScalar(light.sunStrength / 4.5);
    this.ambient.color.copy(light.shade);
    this.ambient.groundColor.copy(light.bounce);
    this.ambient.intensity = light.shadeStrength;
    this.toCaster.value.copy(light.caster);
    this.sunPower.value.copy(light.sunColour).multiplyScalar(light.sunStrength / Math.PI);
    this.above.value.copy(light.shade).multiplyScalar(light.shadeStrength / Math.PI);
    this.below.value.copy(light.bounce).multiplyScalar(light.shadeStrength / Math.PI);
    this.top.value.copy(light.top);
    this.edge.value.copy(light.edge);
    this.glow.value.copy(light.sunColour).multiplyScalar(light.sun.y > -0.1 ? (1 - weather.cloud * 0.85) * (1 - Math.min(1, weather.fog * 1.2 + weather.dust * 0.7)) * Math.min(1, (light.sun.y + 0.1) * 6) : 0);
    this.night.value = light.night;
    this.cover.value = weather.cloud;
    this.haze.value = 1 / (900 + 5200 * (1 - weather.haze) ** 2);
    this.mist.value = 1 / 60000 + thickness(weather.rain ** 0.8, 520) + thickness(weather.snow ** 0.8, 105) + thickness(weather.fog ** 0.6, 36) + thickness(weather.dust ** 0.7, 80);
    this.deck.value.set(weather.deck / 5, 30, weather.veil * 0.022);
    // The sun has to come in under the clouds while there is still rain about.
    this.bow.value = Math.min(1, weather.rain * 6 + 0.25 * weather.cloud) * Math.max(0, 1 - weather.cloud * 0.92) * (1 - weather.fog) * Math.min(1, Math.max(0, light.sun.y * 9)) * 1.9;
  }

  /** Light scattered by the air on the way to the eye: thick over the plains, thin in the mountains, bright toward the sun. */
  private fog(): THREE.Node {
    const gaze = positionWorld.sub(eye);
    const far = gaze.length();
    const [from, to] = [eye.y.div(HAZE_HEIGHT), positionWorld.y.div(HAZE_HEIGHT)];
    const rise = to.sub(from);
    // Haze gathered along a ray that climbs or falls through thinner and thicker air.
    const level = exp(from.negate());
    const average = abs(rise).lessThan(0.02).select(level, level.sub(exp(to.negate())).div(rise.equal(0).select(float(1), rise)));
    // Cloud lies in a layer along the hillsides, ragged at its edges.
    const wisp = texture(this.detail, positionWorld.xz.add(this.offset).div(512)).depth(int(DETAIL.Mud)).w.sub(0.5).mul(58);
    const [floor_, roof] = [this.deck.x.sub(this.deck.y).add(wisp), this.deck.x.add(this.deck.y).add(wisp)];
    const drop = abs(positionWorld.y.sub(eye.y));
    const within = abs(positionWorld.y.clamp(floor_, roof).sub(eye.y.clamp(floor_, roof)));
    const share = drop.lessThan(1.5).select(step(floor_, eye.y).mul(step(eye.y, roof)), within.div(max(drop, float(1.5))));
    // It thickens from its edges inward, so hillsides fade into it.
    const inside = smoothstep(0, 34, max(within, this.deck.y.sub(abs(eye.y.sub(this.deck.x)))));
    const depth = far.mul(average.mul(this.haze).add(this.mist).add(share.mul(inside).mul(this.deck.z)));
    const toward = max(gaze.div(far).dot(this.toSun), float(0)) as Float;
    return fog(this.air(toward, gaze.y.div(far) as Float), exp(depth.negate()).oneMinus().mul(0.985));
  }

  /** Colour of the air near the horizon. */
  private air(toward: Float, height: Float): Color {
    const warm = toward.pow(5).mul(0.42).add(toward.pow(2).mul(0.12));
    return mix(this.edge, this.top, smoothstep(0.02, 0.6, height).mul(0.7)).add(this.glow.mul(warm)) as unknown as Color;
  }

  private createDome(detail: THREE.DataArrayTexture): THREE.Mesh {
    const direction = normalize(positionLocal);
    const height = max(direction.y, float(0));
    const toward = max(direction.dot(this.toSun), float(0)) as Float;
    const gradient = mix(this.edge, this.top, smoothstep(0, 0.5, height.pow(0.72))).add(this.glow.mul(toward.pow(5).mul(0.42).add(toward.pow(2).mul(0.12)).mul(smoothstep(0.75, 0, height).mul(0.8).add(0.2))));
    const disc = this.glow.mul(smoothstep(0.99985, 0.99994, toward).mul(26).add(toward.pow(1400).mul(3)));
    // Stars, each in its own cell of a grid around the sky.
    const cells = direction.mul(130);
    const cell = floor(cells);
    const luck = fract(cell.dot(vec3(12.9898, 78.233, 37.719)).sin().mul(43758.5453));
    const star = step(0.9965, luck).mul(smoothstep(0.42, 0.1, fract(cells).sub(0.5).length())).mul(luck.sub(0.9965).mul(420)).mul(smoothstep(0.02, 0.3, direction.y));
    const stars = vec3(0.8, 0.88, 1).mul(star).mul(smoothstep(0.75, 1, this.night)).mul(0.9);
    // Clouds are a sheet far overhead. Two sizes of lumps move against each other.
    const sheet = direction.xz.div(height.add(0.16));
    const lump = (scale: number, pace: number) => texture(detail, sheet.mul(scale).add(this.drift.mul(pace))).depth(int(DETAIL.Mud)).w;
    const dense = lump(0.11, 1).mul(0.62).add(lump(0.37, 1.7).mul(0.28)).add(lump(1.3, 2.4).mul(0.1));
    const least = mix(float(0.66), float(0.12), this.cover);
    const cloud = smoothstep(least, least.add(mix(float(0.16), float(0.3), this.cover)), dense).mul(smoothstep(0.015, 0.16, direction.y));
    const lit = mix(this.edge.mul(0.75).add(this.top.mul(0.5)), vec3(1, 1, 1).mul(this.edge.x.add(this.edge.y).add(this.edge.z)).mul(0.42).add(this.glow.mul(0.45)), smoothstep(least.add(0.45), least, dense));
    const colour = mix(gradient.add(stars), lit.add(this.glow.mul(toward.pow(12)).mul(0.6)), cloud.mul(0.94)).add(disc.mul(cloud.oneMinus()));
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
    // A rainbow stands opposite the sun, red outside and violet inside.
    const away = direction.dot(this.toSun).negate();
    const ring = (middle: number, wide: number): Float => smoothstep(wide, 0, abs(away.sub(middle))) as Float;
    const arc = vec3(ring(0.7405, 0.0075), ring(0.7475, 0.007).mul(0.85), ring(0.7555, 0.0075)).add(vec3(1, 1, 1).mul(smoothstep(0.75, 0.8, away).mul(0.05)));
    const second = vec3(ring(0.634, 0.012), ring(0.625, 0.011).mul(0.85), ring(0.6155, 0.012)).mul(0.22);
    // Below the horizon the sky meets the haze.
    const seen = colour.add(arc.add(second).mul(this.bow.mul(0.2)));
    material.colorNode = mix(this.air(toward, float(0) as Float), seen, smoothstep(-0.015, 0.03, direction.y));
    const dome = new THREE.Mesh(new THREE.SphereGeometry(5000, 40, 24), material);
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    return dome;
  }
}

/** Haze per metre when something fills the air by a share of 0 to 1, where `least` metres are all that can be seen at the worst. */
const thickness = (share: number, least: number): number => (share <= 0 ? 0 : 1 / (60000 * (least / 60000) ** share) - 1 / 60000);

const ZERO = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
