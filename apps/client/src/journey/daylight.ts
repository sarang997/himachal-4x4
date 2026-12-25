import type { Weather } from '@switchback/sim';
import * as THREE from 'three/webgpu';

const LATITUDE = (31.4 * Math.PI) / 180;
/** The sun stands a little north of the equator in early spring. */
const TILT = (7 * Math.PI) / 180;
/** Clocks in India run ahead of the sun in Himachal. */
const NOON = 12.4;

/** Direction toward the sun at an hour of the day. East is +X and north is -Z. */
export function sunAt(hour: number, out = new THREE.Vector3()): THREE.Vector3 {
  const h = ((hour - NOON) / 12) * Math.PI;
  const east = -Math.cos(TILT) * Math.sin(h);
  const north = Math.cos(LATITUDE) * Math.sin(TILT) - Math.sin(LATITUDE) * Math.cos(TILT) * Math.cos(h);
  const up = Math.sin(LATITUDE) * Math.sin(TILT) + Math.cos(LATITUDE) * Math.cos(TILT) * Math.cos(h);
  return out.set(east, up, -north);
}

type Key = readonly [height: number, ...values: number[]];

/** Light by the height of the sun, as its sine. Colours are linear. */
const SUN: readonly Key[] = [[-0.02, 1, 0.3, 0.1, 0], [0.02, 1, 0.38, 0.14, 0.7], [0.08, 1, 0.55, 0.27, 2.1], [0.2, 1, 0.74, 0.47, 3.6], [0.45, 1, 0.87, 0.69, 4.5], [0.9, 1, 0.93, 0.82, 4.9]];
const TOP: readonly Key[] = [[-0.3, 0.0035, 0.006, 0.016], [-0.12, 0.012, 0.022, 0.058], [0, 0.07, 0.115, 0.24], [0.1, 0.11, 0.2, 0.38], [0.35, 0.1, 0.235, 0.48], [0.9, 0.085, 0.235, 0.55]];
const EDGE: readonly Key[] = [[-0.3, 0.007, 0.011, 0.022], [-0.12, 0.045, 0.045, 0.075], [-0.03, 0.27, 0.16, 0.13], [0.05, 0.62, 0.4, 0.25], [0.18, 0.72, 0.58, 0.42], [0.45, 0.6, 0.64, 0.63], [0.9, 0.52, 0.64, 0.72]];
/** Colour that the sky lends to shaded ground, and its strength. */
const SHADE: readonly Key[] = [[-0.3, 0.2, 0.3, 0.6, 0.135], [-0.1, 0.24, 0.33, 0.6, 0.24], [0, 0.42, 0.45, 0.62, 0.62], [0.12, 0.52, 0.58, 0.72, 1.25], [0.45, 0.47, 0.6, 0.8, 1.75], [0.9, 0.46, 0.6, 0.82, 1.95]];
/** How far the eye opens up. */
const EXPOSURE: readonly Key[] = [[-0.3, 2.3], [-0.08, 1.9], [0.05, 1.3], [0.25, 1.05], [0.9, 0.95]];

function look(keys: readonly Key[], at: number, out: number[]): number[] {
  let k = 0;
  while (k < keys.length - 2 && at > keys[k + 1]![0]) k++;
  const [a, b] = [keys[k]!, keys[k + 1]!];
  const f = Math.min(1, Math.max(0, (at - a[0]) / (b[0] - a[0])));
  for (let i = 1; i < a.length; i++) out[i - 1] = a[i]! + (b[i]! - a[i]!) * f;
  return out;
}

/** The colours and strengths of everything that shines, for one moment. */
export class Daylight {
  /** Direction toward the sun. */
  readonly sun = new THREE.Vector3(0, 1, 0);
  /** Direction toward whatever casts shadows: the sun, or the moon at night. */
  readonly caster = new THREE.Vector3(0, 1, 0);
  readonly sunColour = new THREE.Color();
  sunStrength = 0;
  readonly top = new THREE.Color();
  readonly edge = new THREE.Color();
  readonly shade = new THREE.Color();
  shadeStrength = 0;
  readonly bounce = new THREE.Color();
  exposure = 1;
  /** 1 in the dark, when lamps and windows are lit. */
  night = 0;
  private readonly v = [0, 0, 0, 0];

  /** `flash` is how brightly lightning shows at this moment. */
  update(hour: number, weather: Weather, flash = 0): void {
    sunAt(hour, this.sun);
    const h = this.sun.y;
    const { v } = this;
    // Thick air hides the sun as well as any cloud.
    const thick = Math.min(1, weather.fog * 1.1 + weather.dust * 0.75 + weather.snow * 0.5);
    const grey = Math.max(weather.cloud, thick);
    look(SUN, h, v);
    this.sunColour.setRGB(v[0]!, v[1]!, v[2]!);
    this.sunStrength = v[3]! * (1 - grey * 0.94);
    look(TOP, h, v);
    const overcast = 0.2 + 0.8 * Math.min(1, Math.max(0, h + 0.1) * 2.2);
    this.top.setRGB(v[0]!, v[1]!, v[2]!).lerp(GREY.setRGB(0.36, 0.4, 0.45).multiplyScalar(overcast * (h > -0.05 ? 1 : 0.04)), grey * 0.88);
    look(EDGE, h, v);
    this.edge.setRGB(v[0]!, v[1]!, v[2]!).lerp(GREY.setRGB(0.5, 0.53, 0.56).multiplyScalar(overcast * (h > -0.05 ? 1 : 0.04)), grey * 0.8);
    look(SHADE, h, v);
    this.shade.setRGB(v[0]!, v[1]!, v[2]!).lerp(GREY.setRGB(0.62, 0.66, 0.72), grey * 0.7);
    this.shadeStrength = v[3]! * (1 + grey * 0.35);
    // Light that comes back up from sunlit land is warm.
    this.bounce.copy(this.sunColour).multiplyScalar(0.5).lerp(this.shade, 0.35).multiplyScalar(0.62);
    look(EXPOSURE, h, v);
    this.exposure = v[0]!;
    const lit = h > -0.05 ? overcast : 0.04 * overcast;
    // Inside fog or dust there is one colour wherever one looks.
    this.top.lerp(this.edge, Math.min(1, thick * 1.05));
    if (weather.dust > 0) {
      GREY.setRGB(0.62, 0.4, 0.2).multiplyScalar(lit);
      const brown = Math.min(1, weather.dust * 1.15);
      this.top.lerp(GREY, brown);
      this.edge.lerp(GREY, brown);
      this.shade.lerp(GREY.setRGB(0.8, 0.6, 0.38), brown * 0.7);
      this.sunColour.lerp(GREY.setRGB(1, 0.5, 0.2), brown);
    }
    this.night = Math.min(1, Math.max(0, (0.1 - h) / 0.16));
    this.caster.copy(this.sun);
    if (h < 0.01) {
      // The moon stands high in the south through the night.
      this.caster.set(0.35, 0.78, 0.52).normalize();
      this.sunColour.setRGB(0.5, 0.66, 1);
      this.sunStrength = 0.21 * Math.min(1, Math.max(0, (0.01 - h) / 0.12)) * (1 - grey * 0.9);
    }
    if (flash > 0) {
      this.shade.lerp(GREY.setRGB(0.75, 0.82, 1), Math.min(1, flash));
      this.shadeStrength += flash * 2.2;
      GREY.setRGB(0.5, 0.56, 0.72);
      this.top.add(GREY.clone().multiplyScalar(flash * 0.55));
      this.edge.add(GREY.multiplyScalar(flash * 0.7));
    }
  }
}

const GREY = new THREE.Color();
