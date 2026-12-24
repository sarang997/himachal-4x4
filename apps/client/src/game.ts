import { SoloDrive, type Drive, type InputFrame, type TowNotice } from '@switchback/netcode';
import type { ControlInput, Truck } from '@switchback/sim';
import type { GameMap, Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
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
import type { RendererHandle } from './render/renderer.ts';
import type { Scenery } from './render/scenery.ts';
import { Tracks } from './render/tracks.ts';
import { Diagnostics, type NetReport } from './ui/diagnostics.ts';
import { ExpeditionPanel } from './ui/expedition-panel.ts';
import { Hud } from './ui/hud.ts';
import { Labels } from './ui/labels.ts';
import { towPartner, TowPrompt } from './ui/tow-prompt.ts';

const VELOCITY = { x: 0, y: 0, z: 0 };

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
  private readonly asset: TruckAsset | null;
  private readonly scene = new THREE.Scene();
  private readonly environment: Environment;
  private readonly scenery: Scenery;
  private readonly particles = new Particles();
  private readonly tracks: Tracks;
  private readonly barrels: Barrels;
  private readonly gates: Gates;
  private readonly cable: Cable;
  private readonly views = new Map<number, ActorView>();
  private readonly chase: ChaseCamera;
  private readonly input: KeyboardInput;
  private readonly hud: Hud;
  private readonly labels: Labels;
  private readonly panel: ExpeditionPanel;
  private readonly towPrompt: TowPrompt;
  private readonly diagnostics: Diagnostics;
  private jumps = 0;
  private now = 0;
  private lastFrame = 0;
  private hiddenAt: number | null = null;

  constructor(gfx: RendererHandle, map: GameMap, scenery: Scenery, ui: HTMLElement, asset: TruckAsset | null) {
    this.gfx = gfx;
    this.map = map;
    this.asset = asset;
    this.current = new SoloDrive(map, map.spawns[1]);
    this.scenery = scenery;
    this.environment = new Environment(this.scene, scenery.haze, scenery.needsBackdrop);
    this.tracks = new Tracks(map);
    this.barrels = new Barrels(map.barrels);
    this.gates = new Gates(map);
    this.cable = new Cable(map);
    this.scene.add(scenery.group, this.barrels.mesh, this.gates.group, this.cable.group, this.tracks.mesh, this.particles.mesh);
    if (asset) for (const material of [asset.body, asset.parts, asset.glass]) scenery.light(material);
    this.chase = new ChaseCamera(this.current.sim);
    attachMouseLook(gfx.renderer.domElement, this.chase);
    this.labels = new Labels(ui);
    this.hud = new Hud(ui, map);
    this.panel = new ExpeditionPanel(ui, (action) => this.current.act(action));
    this.towPrompt = new TowPrompt(ui);
    this.diagnostics = new Diagnostics(ui, gfx);
    this.input = new KeyboardInput((action) => {
      if (action === 'camera') this.chase.cycle();
      if (action === 'diagnostics') this.diagnostics.toggle();
      if (action === 'ready') this.panel.toggleReady();
      if (action === 'tow') this.askOrAccept();
      if (action === 'release') this.current.act({ kind: 'release' });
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
    this.follow(position, 0);
    await renderer.compileAsync(this.scene, this.chase.camera);
    renderer.render(this.scene, this.chase.camera);
    // Two animation frames let the browser finish presenting before the clock starts.
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }

  /** Runs a solo simulation ahead without rendering, for scripted drives. `cut` jumps the camera to the new place. */
  fastForward(ticks: number, cut = true): void {
    if (this.current instanceof SoloDrive) for (let i = 0; i < ticks; i++) this.current.step(this.sample);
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
    this.syncViews();
    const { local } = this;
    if (local.jumps !== this.jumps) this.snapView();
    const { truck } = drive;
    chase.update(local.pose.position, local.pose.rotation, truck?.forwardSpeed ?? 0, visualDt);
    for (const actor of drive.actors.values()) this.views.get(actor.slot)!.update(actor, this.particles, this.tracks, chase.camera.position, this.now, visualDt);
    this.barrels.update(drive.barrels);
    this.cable.update(drive.tow, drive.actors, visualDt);
    for (const notice of drive.takeNotices()) this.onNotice?.(notice);
    this.particles.update(this.now);
    this.tracks.update(this.now);
    chase.camera.updateMatrixWorld();
    this.follow(local.pose.position, now / 1000);
    if (truck) {
      this.gates.update(truck.progress.checkpoint, this.now);
      this.hud.update(truck, { state: drive.expedition, slot: drive.slot, tick: drive.tick }, this.input.lowRange, this.input.recoverProgress, visualDt);
    }
    if (this.input.used && this.onDriveOff) {
      this.onDriveOff();
      this.onDriveOff = null;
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
    this.scenery.update(position, VELOCITY, this.chase.camera, now);
  }

  private readonly sample = (truck: Truck): InputFrame => ({
    ...(this.autopilot?.(truck) ?? this.input.sample()), recover: this.input.tickRecovery(),
  });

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
