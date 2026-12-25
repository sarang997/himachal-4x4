import type { Actor } from '@switchback/netcode';
import { rotate, STATIC_LENGTH, stateSpeed, TUNING, WHEEL_POSITIONS, WHEEL_STRIDE, X } from '@switchback/sim';
import { Surface, type GameMap } from '@switchback/world';
import type * as THREE from 'three/webgpu';
import type { TruckAsset } from './detailed-truck.ts';
import type { Particles } from './particles.ts';
import { FAIR, type Climate } from './scenery.ts';
import type { Tracks } from './tracks.ts';
import { createTruckView, type TruckView } from './truck-view.ts';
import { WheelSpray, type SprayWheel } from './wheel-spray.ts';

/** Dust is not worth drawing further away than this. */
const SPRAY_RANGE = 110;
/** Metres between tyre prints. A longer gap means the truck was moved. */
const PRINT = 0.42;
const PRINT_GAP = 2.5;

/** Everything drawn for one truck: the model, the dust on it and the spray from its wheels. */
export class ActorView {
  readonly truck: TruckView;
  private readonly map: GameMap;
  private readonly spray = new WheelSpray();
  private readonly estimated: SprayWheel[] = WHEEL_POSITIONS.map(() => ({ contact: false, surface: Surface.Gravel, slideSpeed: 0, point: { x: 0, y: 0, z: 0 } }));
  private readonly prints = WHEEL_POSITIONS.map(() => ({ x: 0, z: 0, at: 0, rolled: 0, down: false }));
  private dust = 0.3;
  private wet = 0;
  private snow = 0;

  constructor(map: GameMap, asset: TruckAsset | null, colour: number) {
    this.truck = createTruckView(asset, colour);
    this.map = map;
  }

  update(actor: Actor, particles: Particles, tracks: Tracks, camera: THREE.Vector3, now: number, dt: number, sky: Climate = FAIR): void {
    const { position: p } = actor.pose;
    const distance = Math.hypot(p.x - camera.x, p.y - camera.y, p.z - camera.z);
    this.truck.pose(actor.pose);
    this.truck.setDistance(distance);
    if (distance < SPRAY_RANGE) {
      const wheels = actor.truck?.wheels ?? this.estimate(actor);
      const velocity = { x: actor.state[7]!, y: actor.state[8]!, z: actor.state[9]! };
      const raised = this.spray.update(particles, wheels, velocity, now, dt);
      wheels.forEach((w, i) => this.print(tracks, actor, w, i, now));
      // A few minutes on gravel coats the truck, and a ford rinses it.
      const wading = wheels.some((w) => w.contact && w.surface === Surface.Water);
      this.dust = Math.min(1, Math.max(0.04, this.dust + (raised * 1.3e-4 - (wading ? 0.09 : 0) - sky.rain * 0.022) * dt));
    }
    // Rain wets the paint within seconds, and the wind of driving dries it. Snow piles up on the roof and blows off again.
    const speed = stateSpeed(actor.state);
    this.wet += ((sky.rain > 0.03 ? 1 : 0) - this.wet) * (1 - Math.exp(-dt / (sky.rain > 0.03 ? 5 : 40 - Math.min(28, Math.abs(speed)))));
    this.snow = Math.min(1, Math.max(0, this.snow + (sky.snow * sky.cold * 0.03 - this.snow * (0.004 + Math.max(0, Math.abs(speed) - 9) * 0.0035 + (1 - sky.cold) * 0.03 + sky.rain * 0.08)) * dt));
    this.truck.setDust(this.dust);
    this.truck.setWeather?.(this.wet, this.snow, sky.dim);
  }

  /** Keeps tyre prints joined up when the world is given a new middle. */
  shift(dx: number, dz: number): void {
    for (const print of this.prints) {
      print.x += dx;
      print.z += dz;
    }
  }

  dispose(): void {
    this.truck.dispose();
  }

  private print(tracks: Tracks, { pose }: Actor, w: SprayWheel, i: number, now: number): void {
    const last = this.prints[i]!;
    const moved = Math.hypot(w.point.x - last.x, w.point.z - last.z);
    if (w.contact && last.down && moved < PRINT) return;
    if (w.contact && last.down && moved < PRINT_GAP) {
      const { steer } = pose.wheels[i]!;
      const ahead = rotate(pose.rotation, { x: Math.sin(steer), y: 0, z: Math.cos(steer) });
      const sideways = ((w.point.x - last.x) * ahead.z - (w.point.z - last.z) * ahead.x) / Math.max(now - last.at, 1e-3);
      tracks.press(last.x, last.z, w.point.x, w.point.z, w.surface, Math.hypot(w.slideSpeed, sideways), last.rolled + moved / 2, now);
      last.rolled += moved;
    }
    last.x = w.point.x;
    last.z = w.point.z;
    last.at = now;
    last.down = w.contact;
  }

  /** Works out wheel contact for a truck that is interpolated rather than simulated here. */
  private estimate(actor: Actor): readonly SprayWheel[] {
    const { pose, state } = actor;
    const speed = stateSpeed(state);
    this.estimated.forEach((w, i) => {
      const { suspensionLength } = pose.wheels[i]!;
      const place = WHEEL_POSITIONS[i]!;
      const foot = rotate(pose.rotation, { x: place.x, y: STATIC_LENGTH - suspensionLength - TUNING.tyreRadius, z: place.z });
      w.point.x = pose.position.x + foot.x;
      w.point.y = pose.position.y + foot.y;
      w.point.z = pose.position.z + foot.z;
      w.contact = suspensionLength < TUNING.suspension.droopLength - 0.004;
      w.surface = this.map.surfaceAt(w.point.x, w.point.z);
      w.slideSpeed = state[X.wheels + i * WHEEL_STRIDE + 2]! * TUNING.tyreRadius - speed;
    });
    return this.estimated;
  }
}
