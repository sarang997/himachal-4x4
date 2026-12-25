import type { SimWorld } from '@switchback/sim';
import { heightAt, type Quat, type Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';

const DISTANCES = [
  { back: 6.4, up: 2.3 },
  { back: 9.2, up: 3.4 },
  { back: 4.6, up: 1.7 },
] as const;

const ZOOM = { min: 0.55, max: 2.4 } as const;
/** Closest the camera comes to the middle of the truck, which keeps it outside the bodywork. */
const NEAREST = 3.9;
/** Lowest and highest angle of the boom, in radians. */
const ELEVATION = { min: -0.06, max: 1.38 } as const;
/** After this long without mouse movement a moving truck gets its forward view back. */
const RECENTRE_SECONDS = 2.5;

const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const { clamp } = THREE.MathUtils;

/** Follows behind the truck with a level horizon. The mouse swings it around and the wheel zooms. */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(56, 1, 0.25, 40_000);
  private mode = 0;
  private yaw = 0;
  private slope = 0;
  private back: number = DISTANCES[0].back;
  private up: number = DISTANCES[0].up;
  private clearance = 1;
  private lookAhead = 2;
  private height = 0;
  /** What the mouse has asked for, and the eased values that are drawn. */
  private wanted = { yaw: 0, pitch: 0, zoom: 1 };
  private readonly orbit = { yaw: 0, pitch: 0, zoom: 1 };
  private idle = 0;
  private sim: SimWorld;
  private readonly forward = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly look = new THREE.Vector3();

  constructor(sim: SimWorld) {
    this.sim = sim;
  }

  /** Uses another world for obstacle checks. */
  watch(sim: SimWorld): void {
    this.sim = sim;
  }

  cycle(): void {
    this.mode = (this.mode + 1) % DISTANCES.length;
    this.wanted.zoom = 1;
  }

  /** Swings the view. Angles are in radians: positive yaw looks left and positive pitch looks down. */
  turn(yaw: number, pitch: number): void {
    this.wanted.yaw += yaw;
    this.wanted.pitch = clamp(this.wanted.pitch + pitch, -0.95, 1.15);
    this.idle = 0;
  }

  /** Above 1 moves away and below 1 moves closer. */
  zoomBy(factor: number): void {
    this.wanted.zoom = clamp(this.wanted.zoom * factor, ZOOM.min, ZOOM.max);
  }

  /** How far the view is turned from straight ahead in radians, and its distance in metres. */
  get view(): { yaw: number; distance: number } {
    return { yaw: wrap(this.orbit.yaw), distance: this.camera.position.distanceTo(this.target) };
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Jumps straight behind the truck, after a spawn or recovery. */
  snap(position: Vec3, rotation: Quat): void {
    this.forward.set(0, 0, 1).applyQuaternion(rotation as THREE.Quaternion);
    this.yaw = Math.atan2(this.forward.x, this.forward.z);
    this.slope = this.forward.y;
    this.clearance = 1;
    this.height = position.y;
    this.wanted.yaw = this.wanted.pitch = this.orbit.yaw = this.orbit.pitch = 0;
    this.update(position, rotation, 0, 1);
  }

  /** Moves the view along with a truck that a tunnel has carried somewhere else, keeping its angle. */
  carry(dy: number): void {
    this.height += dy;
  }

  /** Moves the view along with a world that has been given a new middle. */
  shift(dx: number, dz: number): void {
    for (const p of [this.camera.position, this.target, this.look]) {
      p.x += dx;
      p.z += dz;
    }
  }

  update(position: Vec3, rotation: Quat, speed: number, dt: number): void {
    const f = this.forward.set(0, 0, 1).applyQuaternion(rotation as THREE.Quaternion);
    // Near vertical the heading is meaningless, so hold the last one.
    if (Math.hypot(f.x, f.z) > 0.3) {
      this.yaw += wrap(Math.atan2(f.x, f.z) - this.yaw) * damp(3.6, dt);
      this.slope += (clamp(f.y, -0.6, 0.6) - this.slope) * damp(2.2, dt);
    }
    this.easeOrbit(speed, dt);

    const mode = DISTANCES[this.mode]!;
    const pace = Math.min(1, Math.abs(speed) / 22);
    this.back += (mode.back * (1 + pace * 0.18) - this.back) * damp(5, dt);
    this.up += (mode.up - this.up) * damp(5, dt);
    this.lookAhead += (2.2 + pace * 5 - this.lookAhead) * damp(3, dt);
    // Suspension bob is filtered out, while falls and climbs are followed closely.
    const gap = position.y - this.height;
    this.height += gap * damp(6 + Math.abs(gap) * 14, dt);

    // 1 when looking ahead, -1 when looking back at the grille.
    const facing = Math.cos(this.orbit.yaw);
    // Driving frames the trail. Looking around pivots on the truck, so both biases fade as the view turns or closes in.
    const trail = Math.max(0, facing) ** 2 * Math.max(0, 1 - Math.abs(this.orbit.pitch) / 0.8) * clamp((this.orbit.zoom - 0.5) * 2, 0, 1);
    this.target.set(position.x, this.height + 0.6 + trail * 0.55, position.z);
    // Part of the slope tilts the boom, which keeps the trail ahead in frame on climbs.
    const rise = this.up - this.slope * this.back * 0.55 * facing;
    const wantedElevation = Math.atan2(rise, this.back) + this.orbit.pitch;
    const elevation = clamp(wantedElevation, ELEVATION.min, ELEVATION.max);
    const length = Math.max(NEAREST, Math.hypot(rise, this.back) * this.orbit.zoom);
    const yaw = this.yaw + this.orbit.yaw;
    this.direction.set(-Math.sin(yaw) * Math.cos(elevation), Math.sin(elevation), -Math.cos(yaw) * Math.cos(elevation));
    this.offset.copy(this.direction).multiplyScalar(length);

    const free = Math.max(1 / length, (this.sim.castStatic(this.target, this.direction, length + 0.4) - 0.4) / length);
    // Pull in quickly when something blocks the view and ease back out.
    this.clearance += (Math.min(1, free) - this.clearance) * damp(free < this.clearance ? 22 : 2.5, dt);

    const eye = this.camera.position.copy(this.target).addScaledVector(this.offset, this.clearance);
    eye.y = Math.max(eye.y, heightAt(this.sim.map, eye.x, eye.z) + 0.5, this.sim.map.waterLevelAt(eye.x, eye.z) + 0.45);
    const ahead = this.lookAhead * trail;
    // Once the boom is as low as it goes, further upward movement tilts the view to the sky.
    const skyward = Math.tan(clamp(elevation - wantedElevation, 0, 0.85)) * length * this.clearance;
    this.look.set(
      this.target.x + Math.sin(this.yaw) * ahead,
      this.target.y + this.slope * ahead * 0.9 + trail * 0.25 + skyward,
      this.target.z + Math.cos(this.yaw) * ahead,
    );
    this.camera.lookAt(this.look);

    const fov = 56 + pace * 8;
    if (Math.abs(fov - this.camera.fov) > 0.02) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private easeOrbit(speed: number, dt: number): void {
    const { wanted, orbit } = this;
    this.idle += dt;
    if (this.idle > RECENTRE_SECONDS && Math.abs(speed) > 2.5) {
      // Unwind the short way round.
      const turns = wanted.yaw - wrap(wanted.yaw);
      wanted.yaw -= turns;
      orbit.yaw -= turns;
      const k = damp(1.7, dt);
      wanted.yaw -= wanted.yaw * k;
      wanted.pitch -= wanted.pitch * k;
    }
    const follow = damp(26, dt);
    orbit.yaw += (wanted.yaw - orbit.yaw) * follow;
    orbit.pitch += (wanted.pitch - orbit.pitch) * follow;
    orbit.zoom += (wanted.zoom - orbit.zoom) * damp(9, dt);
  }
}
