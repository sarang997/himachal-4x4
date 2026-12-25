import { Surface, type SurfaceId } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { PALETTE } from './palette.ts';
import type { Particles, Puff } from './particles.ts';

export interface SprayWheel {
  contact: boolean;
  surface: SurfaceId;
  /** Speed of the tread across the ground in m/s. Positive throws material backwards. */
  slideSpeed: number;
  point: { x: number; y: number; z: number };
}

interface Kind {
  colour: THREE.Color;
  /** Puffs per second for each m/s of rolling and of sliding. */
  roll: number;
  slide: number;
  gravity: number;
  life: number;
  size: number;
  opacity: number;
}

const tone = (hex: number, k: number): THREE.Color => new THREE.Color(hex).multiplyScalar(k);
const KINDS: Partial<Record<SurfaceId, Kind>> = {
  [Surface.Gravel]: { colour: tone(0xd2b98f, 0.95), roll: 0.75, slide: 2.6, gravity: 0, life: 2.1, size: 1.45, opacity: 0.5 },
  [Surface.Grass]: { colour: tone(0xb3a273, 0.8), roll: 0.22, slide: 1.8, gravity: 0.3, life: 1.4, size: 0.95, opacity: 0.36 },
  // Only a sliding tyre smokes on tarmac.
  [Surface.Tarmac]: { colour: new THREE.Color(0.62, 0.62, 0.63), roll: 0, slide: 1.5, gravity: 0, life: 1.7, size: 1.2, opacity: 0.32 },
  [Surface.Mud]: { colour: tone(PALETTE.mud, 0.8), roll: 0.7, slide: 5, gravity: 9.8, life: 0.75, size: 0.13, opacity: 0.95 },
  [Surface.Soil]: { colour: tone(0xc2a27a, 0.92), roll: 0.55, slide: 2.8, gravity: 0, life: 1.9, size: 1.3, opacity: 0.46 },
  [Surface.Sand]: { colour: tone(0xd8c8a4, 0.95), roll: 0.6, slide: 4, gravity: 2.2, life: 0.9, size: 0.8, opacity: 0.45 },
  [Surface.Snow]: { colour: new THREE.Color(0.93, 0.95, 0.98), roll: 0.8, slide: 5, gravity: 3.2, life: 0.9, size: 0.7, opacity: 0.55 },
  [Surface.Slush]: { colour: new THREE.Color(0.7, 0.74, 0.78), roll: 2.2, slide: 4, gravity: 9.8, life: 0.6, size: 0.24, opacity: 0.55 },
  [Surface.WetTarmac]: { colour: new THREE.Color(0.75, 0.78, 0.8), roll: 1.1, slide: 1.6, gravity: 1.6, life: 0.7, size: 0.75, opacity: 0.2 },
  [Surface.Water]: { colour: new THREE.Color(0.78, 0.86, 0.88), roll: 3.2, slide: 4, gravity: 9.8, life: 0.7, size: 0.3, opacity: 0.45 },
};

/** Turns wheel contact into puffs of dust, clods of mud and spray. */
export class WheelSpray {
  private readonly owed = [0, 0, 0, 0];
  private readonly puff: Puff = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 1, gravity: 0, opacity: 1 };

  /** `velocity` is the truck's own, in world space. Returns how much dust was raised. */
  update(particles: Particles, wheels: readonly SprayWheel[], velocity: { x: number; y: number; z: number }, now: number, dt: number): number {
    const speed = Math.hypot(velocity.x, velocity.z);
    const p = this.puff;
    let raised = 0;
    wheels.forEach((w, i) => {
      const kind = w.contact ? KINDS[w.surface] : undefined;
      if (!kind) return;
      const slide = Math.min(14, Math.abs(w.slideSpeed));
      const rate = Math.max(0, speed - 2) * kind.roll + Math.max(0, slide - 0.6) * kind.slide;
      if (kind.gravity < 1) raised += rate;
      const owed = Math.min(3, this.owed[i]! + Math.min(38, rate) * dt);
      const count = Math.floor(owed);
      this.owed[i] = owed - count;
      const nx = speed > 0.5 ? velocity.x / speed : 0;
      const nz = speed > 0.5 ? velocity.z / speed : 0;
      const throwSpeed = Math.sign(w.slideSpeed) * slide * 0.3;
      const wet = kind.gravity > 1;
      for (let k = 0; k < count; k++) {
        const jitter = (): number => Math.random() - 0.5;
        p.x = w.point.x + jitter() * 0.24;
        p.y = w.point.y + 0.06;
        p.z = w.point.z + jitter() * 0.24;
        // Dust drifts after the truck, while wet ground is flung out behind and to the sides.
        p.vx = velocity.x * (wet ? 0.45 : 0.22) - nx * throwSpeed + jitter() * (wet ? 2.6 : 1.1);
        p.vz = velocity.z * (wet ? 0.45 : 0.22) - nz * throwSpeed + jitter() * (wet ? 2.6 : 1.1);
        p.vy = wet ? 1.4 + Math.random() * (1.2 + speed * 0.16 + slide * 0.2) : 0.5 + Math.random() * 0.7;
        const scale = 0.7 + Math.random() * 0.6;
        p.life = kind.life * scale;
        p.size = kind.size * scale * (wet ? 1 : 0.6 + Math.min(0.9, rate / 22));
        p.gravity = kind.gravity;
        p.opacity = kind.opacity * (wet ? 1 : 0.35 + Math.min(0.65, rate / 16));
        particles.emit(p, kind.colour, now);
      }
    });
    return raised;
  }
}
