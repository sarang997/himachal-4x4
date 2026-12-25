import { JourneyDrive, SoloDrive, type Drive, type InputFrame, type TowNotice } from '@switchback/netcode';
import type { ControlInput, Truck } from '@switchback/sim';
import type { GameMap, Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import type { GameAudio } from './audio/game-audio.ts';
import { ChaseCamera } from './chase-camera.ts';
import { FrameStats } from './frame-stats.ts';
import { KeyboardInput } from './input.ts';
import { attachMouseLook } from './mouse-look.ts';
import { ActorView } from './render/actor-view.ts';
import { Barrels } from './render/barrels.ts';
import { Cable } from './render/cable.ts';
import type { TruckAsset } from './render/detailed-truck.ts';
import { Environment } from './render/environment.ts';
import { Gates } from './render/gates.ts';
import { TRUCK_COLOURS } from './render/palette.ts';
import { Particles } from './render/particles.ts';
import { createPropMaterial, type PropAsset } from './render/props.ts';
import { EXPOSURE, type RendererHandle } from './render/renderer.ts';
import { FAIR, type Atmosphere, type Scenery } from './render/scenery.ts';
import { Tracks } from './render/tracks.ts';
import { TrafficView } from './render/traffic.ts';
import { Tunnel } from './render/tunnel.ts';
import { Diagnostics, type NetReport } from './ui/diagnostics.ts';
import { ExpeditionPanel } from './ui/expedition-panel.ts';
import { Hud } from './ui/hud.ts';
import { Labels } from './ui/labels.ts';
import { SoundControl } from './ui/sound-control.ts';
import { towPartner, TowPrompt } from './ui/tow-prompt.ts';
import { TripLine } from './ui/trip-line.ts';

const VELOCITY = { x: 0, y: 0, z: 0 };
const NOTHING: readonly never[] = [];

/** Draws whichever drive is running, solo or shared, and feeds it the player's input. */
export class Game {
  readonly frames = new FrameStats();
  readonly map: GameMap;
  /** Replaces the keyboard, for scripted drives. */
  autopilot: ((truck: Truck) => ControlInput) | null = null;
  onFrame: ((intervalMs: number, cpuMs: number) => void) | null = null;
  /** Called after each frame has updated the interface. */
  onDrawn: (() => void) | null = null;
  /** Called once, when the player first touches a driving key. */
  onDriveOff: (() => void) | null = null;
  /** Connection figures for the diagnostics overlay while in a shared drive. */
  netReport: (() => NetReport) | null = null;
  /** Called with everything that happens to a tow this driver is part of. */
  onNotice: ((notice: TowNotice) => void) | null = null;
  /** Called when a key press cannot do anything here, with the reason. */
  onHint: ((text: string) => void) | null = null;
  /** Callsigns by slot. */
  names: ReadonlyMap<number, string> = new Map();

  private current: Drive;
  private readonly gfx: RendererHandle;
  readonly audio: GameAudio;
  private readonly look = new THREE.Vector3();
  private readonly asset: TruckAsset | null;
  private readonly scene = new THREE.Scene();
  private readonly environment: Atmosphere;
  private readonly scenery: Scenery;
  private readonly particles = new Particles();
  private readonly tracks: Tracks;
  private readonly barrels: Barrels | null;
  private readonly gates: Gates | null;
  private readonly cable: Cable;
  private readonly traffic: TrafficView | null;
  private readonly tunnel: Tunnel | null;
  private readonly views = new Map<number, ActorView>();
  private readonly chase: ChaseCamera;
  private readonly input: KeyboardInput;
  private readonly hud: Hud;
  private readonly labels: Labels;
  private readonly panel: ExpeditionPanel;
  private readonly towPrompt: TowPrompt;
  private readonly diagnostics: Diagnostics;
  /** Present on a journey. */
  readonly trip: TripLine | null;
  /** While the driver reads the map, the truck is brought to a stop and stays there. */
  resting = false;
  private jumps = 0;
  private now = 0;
  private lastFrame = 0;
  private hiddenAt: number | null = null;
  /** Whether anyone has driven since the truck was last set down. */
  private driven = false;

  constructor(gfx: RendererHandle, start: Drive, scenery: Scenery, ui: HTMLElement, asset: TruckAsset | null, props: PropAsset & { reflections: THREE.Texture }, audio: GameAudio) {
    const { map } = start.sim;
    this.gfx = gfx;
    this.audio = audio;
    this.map = map;
    this.asset = asset;
    this.current = start;
    this.scenery = scenery;
    this.environment = scenery.atmosphere?.(this.scene) ?? new Environment(this.scene, scenery.haze, scenery.needsBackdrop);
    this.tracks = new Tracks(map);
    this.barrels = map.barrels.length > 0 ? new Barrels(map.barrels) : null;
    this.gates = map.checkpoints.length > 0 ? new Gates(map) : null;
    this.cable = new Cable(map);
    this.scene.add(scenery.group, this.cable.group, this.tracks.mesh, this.particles.mesh);
    if (this.barrels) this.scene.add(this.barrels.mesh);
    if (this.gates) this.scene.add(this.gates.group);
    const vehicles = (start.sim.traffic ?? start.sim.flow)?.vehicles;
    if (vehicles) {
      const material = createPropMaterial(props.atlas, props.reflections, true);
      scenery.light(material);
      this.traffic = new TrafficView(vehicles, props, material);
      this.scene.add(this.traffic.group);
    } else this.traffic = null;
    this.tunnel = map.highway ? new Tunnel(map.highway) : null;
    if (asset) for (const material of [asset.body, asset.parts, asset.glass]) scenery.light(material);
    this.chase = new ChaseCamera(this.current.sim);
    attachMouseLook(gfx.renderer.domElement, this.chase);
    this.labels = new Labels(ui);
    this.hud = new Hud(ui, map);
    this.panel = new ExpeditionPanel(ui, (action) => this.current.act(action));
    this.towPrompt = new TowPrompt(ui);
    this.diagnostics = new Diagnostics(ui, gfx);
    this.trip = start instanceof JourneyDrive ? new TripLine(start) : null;
    new SoundControl(ui, audio, (text) => this.onHint?.(text));
    this.input = new KeyboardInput((action) => {
      if (action === 'camera') this.chase.cycle();
      if (action === 'diagnostics') this.diagnostics.toggle();
      if (action === 'ready') this.panel.toggleReady();
      if (action === 'tow') this.askOrAccept();
      if (action === 'release') this.current.act({ kind: 'release' });
      if (action === 'sound') audio.toggleMute();
    });
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => this.onVisibility());
    this.resize();
    this.syncViews();
    this.snapView();
  }

  get drive(): Drive {
    return this.current;
  }

  /** Switches to another drive and releases the old one. */
  setDrive(drive: Drive): void {
    const previous = this.current;
    this.current = drive;
    for (const view of this.views.values()) view.dispose();
    this.views.clear();
    this.chase.watch(drive.sim);
    previous.dispose();
    this.syncViews();
    this.snapView();
  }

  /** Compiles every pipeline and draws once, so that the first driven frame does not stall. */
  async warmUp(): Promise<void> {
    const { renderer } = this.gfx;
    const { position } = this.local.pose;
    await this.scenery.prepare(position);
    this.follow(position, performance.now() / 1000);
    this.traffic?.reveal();
    this.scenery.reveal?.();
    await renderer.compileAsync(this.scene, this.chase.camera);
    // Twice, because the first frame also uploads every buffer and draws the shadow map.
    renderer.render(this.scene, this.chase.camera);
    this.follow(position, performance.now() / 1000);
    renderer.render(this.scene, this.chase.camera);
    // Two animation frames let the browser finish presenting before the clock starts.
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }

  /** Sets the player down somewhere else, and goes on once everything around them is there. */
  async move(go: () => void): Promise<void> {
    this.stop();
    go();
    this.input.clear();
    this.input.used = this.driven = false;
    this.current.advance(0, this.sample);
    this.current.takeShift?.();
    this.snapView();
    try {
      await this.warmUp();
    } finally {
      this.start();
    }
  }

  /** Calls back the next time that the player touches a driving key. */
  whenDriving(then: () => void): void {
    this.input.used = false;
    this.onDriveOff = then;
  }

  /** Runs a solo simulation ahead without rendering, for scripted drives. `cut` jumps the camera to the new place. */
  fastForward(ticks: number, cut = true): void {
    const { current } = this;
    if (current instanceof SoloDrive || current instanceof JourneyDrive) for (let i = 0; i < ticks; i++) current.step(this.sample);
    if (!cut) return;
    this.current.advance(0, this.sample);
    this.snapView();
  }

  get terrain(): ReturnType<Scenery['report']> {
    return this.scenery.report();
  }

  start(): void {
    this.lastFrame = performance.now();
    void this.gfx.renderer.setAnimationLoop((now: number) => this.frame(now));
  }

  stop(): void {
    void this.gfx.renderer.setAnimationLoop(null);
  }

  private get local() {
    return this.current.actors.get(this.current.slot)!;
  }

  private frame(now: number): void {
    const cpuStart = performance.now();
    const interval = Math.max(0, now - this.lastFrame);
    const dt = interval / 1000;
    const visualDt = Math.min(dt, 0.1);
    this.lastFrame = now;
    this.now += visualDt;
    this.frames.add(interval);

    const { current: drive, chase } = this;
    drive.advance(dt, this.sample);
    const shift = drive.takeShift?.();
    if (shift) this.shift(shift.x, shift.z);
    this.syncViews();
    const { local } = this;
    if (local.jumps !== this.jumps) {
      const carried = this.tunnel?.carried(local.pose.position) ?? null;
      if (carried === null) this.snapView();
      else {
        this.jumps = local.jumps;
        chase.carry(carried);
      }
    }
    const { truck } = drive;
    chase.update(local.pose.position, local.pose.rotation, truck?.forwardSpeed ?? 0, visualDt);
    if (this.tunnel) this.gfx.renderer.toneMappingExposure = this.tunnel.update(local.pose.position, visualDt) * EXPOSURE;
    else if (this.scenery.exposure !== undefined) this.gfx.renderer.toneMappingExposure = this.scenery.exposure * EXPOSURE;
    chase.camera.updateMatrixWorld();
    const sky = this.scenery.climate ?? FAIR;
    const traffic = drive.sim.traffic ?? drive.sim.flow;
    if (traffic && this.traffic) {
      this.traffic.sky = sky;
      this.traffic.own = local.pose.position;
      this.traffic.update(traffic.vehicles, drive.traffic, chase.camera, this.particles, this.now, visualDt);
      this.scenery.shine?.(this.traffic.shining);
    }
    for (const actor of drive.actors.values()) this.views.get(actor.slot)!.update(actor, this.particles, this.tracks, chase.camera.position, this.now, visualDt, sky);
    this.barrels?.update(drive.barrels);
    this.cable.update(drive.tow, drive.actors, visualDt);
    for (const notice of drive.takeNotices()) this.onNotice?.(notice);
    this.particles.update(this.now);
    this.tracks.update(this.now);
    this.follow(local.pose.position, now / 1000);
    this.audio.update({
      drive, eye: chase.camera.position, look: chase.camera.getWorldDirection(this.look), rides: this.traffic?.rides ?? [],
      tunnel: this.tunnel?.depth(chase.camera.position) ?? this.scenery.enclosed ?? -Infinity, handbrake: this.input.handbrake, dt: visualDt,
      climate: sky, happenings: drive instanceof JourneyDrive ? drive.happenings.take() : NOTHING, soundings: this.scenery.soundings ?? NOTHING,
    });
    if (truck) {
      this.gates?.update(truck.progress.checkpoint, this.now);
      this.hud.update(truck, { state: drive.expedition, slot: drive.slot, tick: drive.tick }, this.input.lowRange, this.input.recoverProgress, visualDt, this.trip?.read(this.now));
    }
    if (this.input.used) {
      this.driven = true;
      const { onDriveOff } = this;
      this.onDriveOff = null;
      onDriveOff?.();
    }
    this.labels.update(drive.actors, this.names, chase.camera);
    this.panel.update(drive, this.names, this.now);
    this.towPrompt.update(drive, this.names);
    this.onDrawn?.();
    this.gfx.renderer.render(this.scene, chase.camera);
    if (truck) this.diagnostics.update(dt, this.frames, drive, truck, chase.view, this.scenery.report(), this.netReport);
    this.onFrame?.(interval, performance.now() - cpuStart);
  }

  /** Accepts whoever is asking, or asks the nearest truck. */
  private askOrAccept(): void {
    const { current: drive } = this;
    const { tow, slot } = drive;
    if (tow && !tow.attached && tow.puller === slot) return drive.act({ kind: 'accept', towed: tow.towed });
    if (tow && (tow.puller === slot || tow.towed === slot)) return;
    const partner = towPartner(drive);
    if (partner) return drive.act({ kind: 'tow', puller: partner.slot });
    this.onHint?.(drive.actors.size > 1 ? 'No truck is close enough to winch' : 'Nobody is here to winch you. Hold R to recover');
  }

  /** Keeps shadows, terrain detail and plants centred on the player. */
  private follow(position: Vec3, now: number): void {
    const { state } = this.local;
    VELOCITY.x = state[7]!;
    VELOCITY.z = state[9]!;
    this.environment.follow(position, this.chase.camera.position);
    this.scenery.ride?.(position, this.local.pose.rotation);
    this.scenery.update(position, VELOCITY, this.chase.camera, now);
  }

  private readonly sample = (truck: Truck): InputFrame => {
    const wanted = this.autopilot?.(truck) ?? this.input.sample();
    // Journeys seldom start on level ground, so the truck stays where it is until somebody drives.
    const parked = this.trip !== null && !this.autopilot && !this.driven;
    if (this.resting && !this.autopilot) {
      const rolls = Math.abs(truck.forwardSpeed) > 0.6;
      return { ...wanted, throttle: 0, steer: 0, brake: rolls && truck.forwardSpeed > 0 ? 0.6 : 0, handbrake: !rolls, recover: false, horn: false };
    }
    return { ...wanted, handbrake: wanted.handbrake || parked, recover: this.input.tickRecovery(), horn: this.input.horn };
  };

  /** Keeps one view per truck in the drive. */
  private syncViews(): void {
    const { actors } = this.current;
    for (const [slot, view] of this.views) {
      if (actors.has(slot)) continue;
      view.dispose();
      this.views.delete(slot);
    }
    for (const actor of actors.values()) {
      if (this.views.has(actor.slot)) continue;
      const view = new ActorView(this.map, this.asset, TRUCK_COLOURS[actor.slot % TRUCK_COLOURS.length]!);
      view.truck.pose(actor.pose);
      this.views.set(actor.slot, view);
      this.scene.add(view.truck.root);
    }
  }

  /** Moves everything that has been drawn along with a world that was given a new middle. */
  private shift(dx: number, dz: number): void {
    this.chase.shift(dx, dz);
    this.traffic?.shift(dx, dz);
    this.audio.shift(dx, dz);
    this.particles.shift(dx, dz);
    this.tracks.shift(dx, dz);
    for (const view of this.views.values()) view.shift(dx, dz);
  }

  private snapView(): void {
    const { pose, jumps } = this.local;
    this.jumps = jumps;
    this.chase.snap(pose.position, pose.rotation);
  }

  private onVisibility(): void {
    const now = performance.now();
    if (document.hidden) {
      this.hiddenAt = now;
    } else if (this.hiddenAt !== null) {
      // Time spent hidden is skipped, never replayed.
      this.current.clock.resync((now - this.hiddenAt) / 1000);
      this.lastFrame = now;
      this.hiddenAt = null;
    }
  }

  private resize(): void {
    this.gfx.resize();
    this.chase.resize(window.innerWidth / Math.max(1, window.innerHeight));
  }
}
