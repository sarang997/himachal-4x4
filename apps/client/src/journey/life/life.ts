import type { JourneyDrive } from '@switchback/netcode';
import type { Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import type { Climate, Sounding } from '../../render/scenery.ts';
import type { Surroundings } from '../flora/foliage.ts';
import { Flocks } from './flocks.ts';
import { Paragliders } from './paragliders.ts';
import { RockfallView } from './rockfall-view.ts';
import { Smoke } from './smoke.ts';
import { MetroView } from './train.ts';

/** Everything that moves around the road without being on it: birds, trains, smoke, paragliders and falling rocks. */
export class Life {
  readonly group = new THREE.Group();
  /** Those of them that can be heard all the time. */
  readonly soundings: readonly Sounding[];
  private readonly drive: JourneyDrive;
  private readonly rocks: RockfallView;
  private readonly metro: MetroView;
  private readonly flocks: Flocks;
  private readonly smoke: Smoke;
  private readonly gliders: Paragliders;

  constructor(drive: JourneyDrive, detail: THREE.DataArrayTexture, around: Surroundings) {
    this.drive = drive;
    this.rocks = new RockfallView(drive, detail, around);
    this.metro = new MetroView(drive, around);
    this.flocks = new Flocks(drive, around.sky);
    this.smoke = new Smoke(drive, detail, around.sky);
    this.gliders = new Paragliders(drive, around.sky);
    this.soundings = [this.metro.sounding, this.flocks.sounding];
    this.group.add(this.rocks.group, this.metro.mesh, this.flocks.mesh, this.smoke.mesh, this.gliders.mesh);
  }

  /** `floor` finds the ground at a place in the scene. */
  update(focus: Vec3, climate: Climate, night: number, floor: (x: number, z: number) => number, now: number, dt: number): void {
    const { weather } = this.drive;
    this.rocks.update(climate, night, floor, now, dt);
    this.metro.update(focus, climate, weather.hour, dt);
    this.flocks.update(focus, climate, weather.now.wind);
    this.smoke.update(focus);
    this.gliders.update(focus, climate);
  }

  /** Has everything compiled before play, until the next update. */
  reveal(): void {
    this.rocks.reveal();
    for (const { mesh } of [this.metro, this.flocks, this.smoke, this.gliders]) mesh.visible = true;
  }
}
