import type { JourneyDrive } from '@switchback/netcode';
import { heightAt, sitesOf, smoothstep, Surface, type Land, type Quat, type Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { normalWorld } from 'three/tsl';
import type { Shining } from '../render/beams.ts';
import type { Climate, Scenery, Sounding } from '../render/scenery.ts';
import { createDetailTexture } from '../valley/ground-material.ts';
import type { FloraPictures } from './flora/flora-worker.ts';
import { Bores } from './bores.ts';
import { FloraView, NEED } from './flora/flora-view.ts';
import { Meadow } from './flora/meadow.ts';
import { createLandMaterial, LandState, REPEAT } from './ground-material.ts';
import { createTilePool, Ground, type GroundReport, type TilePool } from './ground.ts';
import { Life } from './life/life.ts';
import { ShadeMap } from './shade-map.ts';
import { SignsView } from './signs/signs-view.ts';
import { Sky } from './sky.ts';
import { Stands } from './stands.ts';
import type { TileSource } from './tile-source.ts';
import type { PropAsset } from '../render/props.ts';
import { PropsView } from './town/props-view.ts';
import { TownView } from './town/town-view.ts';
import { loadCreatures } from './life/creatures.ts';
import { WayfarersView } from './life/wayfarers-view.ts';
import { Fall } from './weather/fall.ts';
import { Lightning } from './weather/lightning.ts';
import { Splashes } from './weather/splashes.ts';
import { Streaks } from './weather/streaks.ts';

export interface JourneyAssets {
  readonly source: TileSource;
  readonly detail: Uint8Array<ArrayBuffer>;
  readonly flora: FloraPictures;
  readonly skins: Uint8Array<ArrayBuffer>;
  /** Tiles that the graphics card can hold at once. */
  readonly layers: number;
  readonly land: Land;
  readonly props: PropAsset;
}

/** Himachal and the plains below it, drawn around wherever the player has got to. */
export class JourneyScenery implements Scenery {
  readonly group = new THREE.Group();
  readonly haze = 1 / 8000;
  readonly needsBackdrop = false;
  private ground: Ground | null = null;
  private readonly pool: TilePool;
  private readonly bores: Bores;
  /** The ground as it is anywhere, and with tunnel mouths cut into it. */
  private hill: readonly [THREE.Material, THREE.Material] | null = null;
  /** How far the player's eyes have opened. */
  private pupil = 1;
  readonly shade: ShadeMap;
  readonly state = new LandState();
  private readonly source: TileSource;
  private readonly detail: THREE.DataArrayTexture;
  private drive: JourneyDrive | null = null;
  private sky: Sky | null = null;
  private flora: FloraView | null = null;
  private town: TownView | null = null;
  private meadow: Meadow | null = null;
  private props: PropsView | null = null;
  private wayfarers: WayfarersView | null = null;
  private signs: SignsView | null = null;
  private fall: Fall | null = null;
  private splashes: Splashes | null = null;
  private streaks: Streaks | null = null;
  private lights: Shining | null = null;
  private life: Life | null = null;
  readonly climate: Climate = { rain: 0, snow: 0, wet: 0, cold: 0, dark: 0, dim: 0 };
  readonly lightning = new Lightning();
  private readonly models: PropAsset;
  private stands: Stands | null = null;
  private readonly painted: FloraPictures;
  private readonly skins: Uint8Array<ArrayBuffer>;
  private readonly frustum = new THREE.Frustum();
  private readonly view = new THREE.Matrix4();
  private last = -1;

  constructor({ source, detail, flora, skins, layers, land, props }: JourneyAssets) {
    this.models = props;
    this.painted = flora;
    this.skins = skins;
    this.source = source;
    this.detail = createDetailTexture(detail);
    this.shade = new ShadeMap(source);
    this.pool = createTilePool(layers);
    this.bores = new Bores(land);
  }

  /** The sky belongs to the scene as a whole, because its light falls on everything. */
  atmosphere(scene: THREE.Scene): Sky {
    this.sky = new Sky(scene, this.detail);
    const { pool, detail, shade, state, sky } = this;
    this.hill = [createLandMaterial(pool, detail, shade, state, sky, null), createLandMaterial(pool, detail, shade, state, sky, this.bores)];
    this.ground = new Ground(this.source, pool, this.hill[0]);
    this.group.add(this.ground.mesh);
    const around = { sky: this.sky, shade: this.shade, state: this.state };
    this.flora = new FloraView(this.painted, this.detail, around);
    this.town = new TownView(this.skins, this.detail, around);
    this.props = new PropsView(this.models, around);
    this.signs = new SignsView(around);
    this.group.add(this.flora.group, this.town.group, this.props.group, this.signs.group);
    this.stands = new Stands(this.source, NEED, [this.flora, this.town, this.props, this.sky.lamps, this.signs]);
    this.meadow = new Meadow(this.drive!.roaming, this.source, this.flora.sheet, this.detail, around);
    this.fall = new Fall(this.sky);
    this.splashes = new Splashes(this.sky);
    this.streaks = new Streaks(this.detail, this.state.offset);
    this.group.add(this.meadow.group, this.fall.group, this.splashes.mesh, this.streaks.mesh, this.lightning.mesh);
    this.life = new Life(this.drive!, this.detail, around);
    this.group.add(this.life.group);
    return this.sky;
  }

  /** Trains and birds that can be heard. */
  get soundings(): readonly Sounding[] {
    return this.life?.soundings ?? [];
  }

  /** Follows a drive, whose physics asks the same workers for its ground. */
  watch(drive: JourneyDrive): void {
    this.drive = drive;
    drive.roaming.supplier = (tx, tz, open) => this.source.solid(tx, tz, open);
    // Looked up while the loading screen is still there, because the sounds of temples and dhabas need it later.
    sitesOf(drive.net.land);
    this.lightning.onStroke = (far, x, z) => drive.happenings.add('thunder', x, this.floor(0, 0) + 150, z, Math.min(1, 0.4 + 900 / far));
  }

  async prepare(focus: Vec3): Promise<void> {
    const at = this.world(focus);
    const life = this.populate();
    await Promise.all([this.ground?.prepare(at.x, at.z), this.shade.prepare(at.x, at.z, this.sky?.hour ?? 9), this.stands?.prepare(at.x, at.z)]);
    this.signs?.prepare(at.x, at.z);
    await life;
  }

  /** Brings the animals and people of the roads. The journey goes on without them if they cannot be loaded. */
  private async populate(): Promise<void> {
    if (this.wayfarers || !this.sky) return;
    try {
      const view = new WayfarersView(await loadCreatures(), { sky: this.sky, shade: this.shade, state: this.state });
      this.wayfarers = view;
      this.group.add(view.group);
    } catch (error) {
      console.warn('Nobody will be walking along the roads:', error);
    }
  }

  update(focus: Vec3, velocity: Vec3, camera: THREE.Camera, now: number): void {
    const { origin } = this.drive!.roaming;
    const dt = this.last < 0 ? 0 : Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    this.state.offset.value.set(((origin.x % REPEAT) + REPEAT) % REPEAT, ((origin.z % REPEAT) + REPEAT) % REPEAT);
    this.shade.focus.value.set(focus.x, focus.z);
    if (this.sky) {
      const { weather } = this.drive!;
      this.sky.offset.value.copy(this.state.offset.value);
      this.lightning.update(weather.now, camera.position, (x, z) => this.drive!.net.land.smoothAt(x + origin.x, z + origin.z), dt);
      this.sky.flash = this.lightning.flash;
      this.sky.advance(weather.hour, weather.now, dt);
      this.state.follow(weather);
      this.shade.update(focus.x + origin.x, focus.z + origin.z, this.sky.hour, origin);
    }
    this.bores.update({ x: camera.position.x + origin.x, z: camera.position.z + origin.z }, { x: focus.x + origin.x, y: focus.y, z: focus.z + origin.z }, origin);
    if (this.ground && this.hill) {
      this.ground.mesh.material = this.hill[this.bores.open ? 1 : 0]!;
      this.ground.update(camera as THREE.PerspectiveCamera, origin, velocity);
    }
    this.shade.dark.value = smoothstep(-2, 9, this.bores.depth);
    this.adapt(focus, dt);
    this.stands?.update(focus.x + origin.x, focus.z + origin.z, velocity.x, velocity.z);
    this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    this.flora?.update(camera.position, this.frustum, origin, this.drive!.roaming.moves);
    this.town?.update(camera.position, origin, this.drive!.roaming.moves);
    this.props?.update(camera.position, this.frustum, origin, this.drive!.roaming.moves);
    this.signs?.update(camera.position, this.frustum, origin);
    this.meadow?.update(camera, focus);
    this.wayfarers?.update(this.drive!.wayfarers, camera.position, this.frustum, this.drive!.clock.alpha, dt);
    const { now: sky } = this.drive!.weather;
    const open = 1 - smoothstep(-4, 2, this.bores.depth);
    this.fall?.update(sky, camera.position, open, dt);
    this.splashes?.update(sky.rain * open, camera.position, camera.getWorldDirection(AHEAD), this.floor, now, dt);
    const { climate } = this;
    this.feel(open);
    this.sky?.lamps.update(focus, origin, climate.dark, this.lights);
    this.life?.update(focus, climate, this.sky?.light.night ?? 0, this.floor, now, dt);
    if (this.sky) this.streaks?.update(camera.position, climate.wet * open, climate.dark, this.lights, this.sky.lamps, origin, this.floor, this.sealed);
  }

  /** Lamps of other vehicles, which light up the road and are mirrored in it. */
  shine(lamps: Shining): void {
    this.lights = lamps;
  }

  /** Works out what the sky does to everyone on the road. */
  private feel(open: number): void {
    const { climate, drive, sky } = this;
    const { now, wet } = drive!.weather;
    climate.rain = now.rain * open;
    climate.snow = now.snow * open;
    climate.wet = drive!.weather.sheltered ? 0 : wet;
    climate.cold = 1 - smoothstep(0, 3, now.warmth);
    climate.dark = sky ? Math.max(smoothstep(0.3, 0.75, sky.light.night), this.shade.dark.value * 0.7) : 0;
    // Drivers switch their lamps on when they can see little, too.
    climate.dim = Math.max(climate.dark, 0.7 * smoothstep(0.2, 0.5, Math.max(now.fog, now.dust * 0.9, now.snow, now.rain * 0.8)));
  }

  /** Whether a place close to the player is a paved road. */
  private readonly sealed = (x: number, z: number): boolean => {
    const surface = this.drive!.roaming.map.surfaceAt(x, z);
    return surface === Surface.WetTarmac || surface === Surface.Tarmac || surface === Surface.Slush;
  };

  /** Height of the ground at a place in the scene, close to the player. */
  private readonly floor = (x: number, z: number): number => heightAt(this.drive!.roaming.map, x, z);

  light(material: THREE.Material): void {
    if (!(material instanceof THREE.NodeMaterial)) return;
    this.shade.shade(material, true);
    if (!(material instanceof THREE.MeshStandardNodeMaterial) || !material.colorNode || !this.sky) return;
    // Lamps beside the road light up whatever drives past them.
    const lit = (material.colorNode as THREE.Node<'vec3'>).mul(this.sky.lamps.on(normalWorld as unknown as THREE.Node<'vec3'>));
    material.emissiveNode = (material.emissiveNode ? (material.emissiveNode as THREE.Node<'vec3'>).add(lit) : lit) as unknown as THREE.Node<'vec3'>;
  }

  /** Metres that the player is inside a tunnel, or below zero in the open. */
  get enclosed(): number {
    return this.bores.depth;
  }

  /** How far the eye opens: wider at night, in the shade of a mountain and inside tunnels. */
  get exposure(): number {
    return this.pupil;
  }

  /** Headlamps come on by themselves in the dark. */
  ride(position: Vec3, rotation: Quat): void {
    const { sky } = this;
    if (!sky) return;
    AHEAD.set(0, -0.045, 1).normalize().applyQuaternion(rotation as THREE.Quaternion);
    LAMP.set(0, 0.35, 1.7).applyQuaternion(rotation as THREE.Quaternion).add(position as THREE.Vector3);
    sky.headlamps(LAMP, AHEAD, 2.6 * Math.max(this.climate.dark, this.climate.dim * 0.35));
  }

  /** Eyes get used to the light wherever the player is. */
  private adapt(focus: Vec3, dt: number): void {
    const { sky } = this;
    if (!sky) return;
    const { dark } = this.shade;
    const shaded = 1 - this.shade.glance(focus.x, focus.z).sun;
    const wanted = sky.light.exposure * (1 + shaded * 0.34 * (1 - sky.light.night)) * (1 + dark.value * 0.12);
    this.pupil += (wanted - this.pupil) * (dt === 0 ? 1 : 1 - Math.exp(-1.6 * dt));
  }

  /** Has both kinds of ground compiled before anyone gets near a tunnel. */
  reveal(): void {
    this.wayfarers?.reveal();
    this.fall?.reveal();
    this.lightning.reveal();
    this.signs?.reveal();
    if (this.splashes) this.splashes.mesh.visible = true;
    this.streaks?.reveal();
    this.life?.reveal();
    if (!this.ground || !this.hill) return;
    const twin = new THREE.Mesh(this.ground.mesh.geometry, this.hill[1]);
    twin.frustumCulled = false;
    twin.receiveShadow = true;
    this.group.add(twin);
    requestAnimationFrame(() => requestAnimationFrame(() => this.group.remove(twin)));
  }

  report(): null {
    return null;
  }

  get land(): GroundReport | null {
    return this.ground?.report() ?? null;
  }

  /** What is drawn on top of the ground, and how many patches are still to come. */
  get standing(): { missing: number; close: number; middle: number; pictures: number } {
    return { missing: this.stands?.missing ?? 0, ...(this.flora?.report() ?? { close: 0, middle: 0, pictures: 0 }) };
  }

  private world(p: Vec3): { x: number; z: number } {
    return this.drive!.roaming.toWorld(p);
  }
}

const AHEAD = new THREE.Vector3();
const LAMP = new THREE.Vector3();
