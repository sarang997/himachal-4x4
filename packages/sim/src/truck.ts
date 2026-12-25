import RAPIER from '@dimforge/rapier3d-compat';
import { heightAt, lerp, Surface, SURFACES, type GameMap, type SpawnPad, type SurfaceId, type Vec3 } from '@switchback/world';
import { STEP_SECONDS } from './clock.ts';
import { NEUTRAL_INPUT, sanitizeInput, type ControlInput } from './controls.ts';
import { chooseGear, lockTorque, overallRatio, stepEngine, type DriveOutput } from './drivetrain.ts';
import { groups, Group, type GroundHit, type GroundQuery, type SurfaceLookup } from './ground.ts';
import { approach, clamp, multiplyQuat, rotate, yawOf, yawQuat } from './math.ts';
import { TRUCK_STATE_SIZE, wheelSteer, WHEEL_STRIDE, X, type TruckState } from './state.ts';
import { CHASSIS_BOXES, STATIC_LENGTH, TUNING, WHEEL_GUARD, WHEEL_POSITIONS } from './tuning.ts';
import { stepTyre, type TyrePatch } from './tyre.ts';

export interface WheelState {
  contact: boolean;
  surface: SurfaceId;
  /** Strut length, from `droopLength - travel` when bottomed to `droopLength` at full droop. */
  suspensionLength: number;
  /** Vertical tyre force in newtons. */
  load: number;
  steer: number;
  /** Accumulated roll angle for visuals. */
  spin: number;
  /** Combined slip, where 1 is peak grip and more is sliding. */
  slip: number;
  /** Speed of the tread across the ground in m/s. */
  slideSpeed: number;
  /** Metres that the wheel has dug into soft ground. */
  sink: number;
  /** World position of the contact patch while in contact. */
  readonly point: Vec3;
}

const SUBSTEPS = 6;
const H = STEP_SECONDS / SUBSTEPS;
const G = 9.81;
const R = TUNING.tyreRadius;
const S = TUNING.suspension;
const RPM = 60 / (2 * Math.PI);
const MIN_LENGTH = S.droopLength - S.travel;

/** Probe positions along the tyre, so that it rolls over edges instead of snapping up them. */
const PROBES = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9].map((f) => ({ along: f * R, drop: Math.sqrt(1 - f * f) * R, sin: f, cos: Math.sqrt(1 - f * f) }));
/** Probes within this distance of the deepest one share the load. */
const PATCH_DEPTH = 0.03;
/** Rays start this far above the strut top, so ground above the hub is still found. */
const PROBE_LIFT = 0.25;

interface Corner {
  // World-space geometry, fixed for the tick.
  contact: boolean;
  nx: number; ny: number; nz: number;
  fx: number; fy: number; fz: number;
  sx: number; sy: number; sz: number;
  /** Contact patch and strut mount relative to the centre of mass. */
  cx: number; cy: number; cz: number;
  mx: number; my: number; mz: number;
  /** Strut length at which the tyre just touches, and the alignment of the ground with the strut. */
  ground: number;
  align: number;
  /** Ground velocity, for tyres resting on moving bodies. */
  gvx: number; gvy: number; gvz: number;
  under: RAPIER.RigidBody | null;
  rx: number; ry: number; rz: number;
  // Integrated through the substeps.
  length: number;
  speed: number;
  omega: number;
  load: number;
  drag: number;
  /** Resistance of soft ground as a fraction of load. */
  plough: number;
  patch: TyrePatch;
}

const createCorner = (): Corner => ({
  contact: false, nx: 0, ny: 1, nz: 0, fx: 0, fy: 0, fz: 1, sx: 1, sy: 0, sz: 0, cx: 0, cy: 0, cz: 0, mx: 0, my: 0, mz: 0,
  ground: 0, align: 1, gvx: 0, gvy: 0, gvz: 0, under: null, rx: 0, ry: 0, rz: 0,
  length: STATIC_LENGTH, speed: 0, omega: 0, load: 0, drag: 0, plough: 0,
  patch: { ux: 0, uy: 0, fx: 0, fy: 0, slip: 0, stiffness: 0 },
});

/**
 * A 4x4 simulated as a rigid body on four sprung hubs. Each tick casts rays to find the ground, then
 * integrates tyres, struts, wheels and engine in short substeps against a private copy of the
 * chassis velocity. The summed impulse is handed to Rapier, which resolves collisions.
 */
export class Truck {
  readonly id: string;
  readonly body: RAPIER.RigidBody;
  readonly wheels: WheelState[];
  private readonly world: RAPIER.World;
  private readonly map: GameMap;
  private readonly ground: GroundQuery;
  private readonly surfaceOf: SurfaceLookup;
  private readonly s = new Float32Array(TRUCK_STATE_SIZE);
  private readonly corners = [createCorner(), createCorner(), createCorner(), createCorner()];
  private readonly drive: DriveOutput = { wheelTorque: 0, slope: 0, engineSpeed: 0 };
  braking = false;

  constructor(
    id: string, world: RAPIER.World, map: GameMap, spawn: SpawnPad, ground: GroundQuery, surfaceOf: SurfaceLookup,
  ) {
    this.id = id;
    this.world = world;
    this.map = map;
    this.ground = ground;
    this.surfaceOf = surfaceOf;

    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setAdditionalMassProperties(TUNING.mass, TUNING.centreOfMass, TUNING.inertia, { x: 0, y: 0, z: 0, w: 1 })
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    const attach = (desc: RAPIER.ColliderDesc, x: number, y: number, z: number, friction: number): void => {
      world.createCollider(desc.setTranslation(x, y, z).setDensity(0).setFriction(friction).setRestitution(0.05).setCollisionGroups(groups(Group.Truck)), this.body);
    };
    for (const { half, centre } of CHASSIS_BOXES) {
      const r = 0.06;
      attach(RAPIER.ColliderDesc.roundCuboid(half.x - r, half.y - r, half.z - r, r), centre.x, centre.y, centre.z, TUNING.chassisFriction);
    }
    for (const p of WHEEL_POSITIONS) {
      attach(RAPIER.ColliderDesc.ball(WHEEL_GUARD.radius), Math.sign(p.x) * WHEEL_GUARD.x, WHEEL_GUARD.y, p.z, 0.2);
    }
    // Additional mass is otherwise applied during the next world step, and the first update
    // would then divide by zero mass.
    this.body.recomputeMassPropertiesFromColliders();
    ground.addMovable(this.body);

    this.wheels = WHEEL_POSITIONS.map(() => ({
      contact: false, surface: Surface.Gravel, suspensionLength: STATIC_LENGTH, load: 0, steer: 0, spin: 0, slip: 0,
      slideSpeed: 0, sink: 0, point: { x: 0, y: 0, z: 0 },
    }));
    this.setSafe(spawn);
    this.placeAt(spawn);
  }

  /** Signed speed along the truck's nose, in m/s. */
  get forwardSpeed(): number {
    const f = rotate(this.body.rotation(), { x: 0, y: 0, z: 1 });
    const v = this.body.linvel();
    return f.x * v.x + f.y * v.y + f.z * v.z;
  }

  /** 1 when forward is selected, -1 in reverse. */
  get currentGear(): 1 | -1 {
    return this.s[X.direction] === -1 ? -1 : 1;
  }

  /** Forward gear from 1 to 6. */
  get gearIndex(): number {
    return this.s[X.gear]!;
  }

  get rpm(): number {
    return this.s[X.engine]! * RPM;
  }

  get throttle(): number {
    return this.s[X.throttle]!;
  }

  get isLowRange(): boolean {
    return this.s[X.lowRange] === 1;
  }

  get recoveries(): number {
    return this.s[X.recoveries]!;
  }

  /** Times the truck was put somewhere rather than driven there. */
  get placements(): number {
    return this.s[X.placements]!;
  }

  /** Index of the next checkpoint, the number of finished laps, and whether the whole route has been driven. */
  get progress(): { checkpoint: number; laps: number; done: boolean } {
    const checkpoint = this.s[X.checkpoint]!;
    const laps = this.s[X.laps]!;
    return { checkpoint, laps, done: laps > 0 || (checkpoint > 0 && checkpoint >= this.map.checkpoints.length) };
  }

  /** Starts over from a pad, with nothing driven and nothing recovered. */
  reset(pad: SpawnPad, checkpoint = 0): void {
    this.placeAt(pad);
    this.setSafe(pad);
    const { s } = this;
    s[X.checkpoint] = checkpoint;
    s[X.laps] = s[X.recoveries] = 0;
  }

  /** World Y of the truck's up axis: 1 upright, -1 on its roof. */
  get uprightness(): number {
    return rotate(this.body.rotation(), { x: 0, y: 1, z: 0 }).y;
  }

  get safePose(): SpawnPad {
    return { x: this.s[X.safeX]!, z: this.s[X.safeZ]!, yaw: this.s[X.safeYaw]! };
  }

  /** Applies controls, suspension, tyre and engine forces. Call once per tick, before the world steps. */
  update(rawInput: Readonly<ControlInput> = NEUTRAL_INPUT): void {
    const s = this.s;
    const input = sanitizeInput(rawInput);
    const q = this.body.rotation();
    const origin = this.body.translation();
    const com = this.body.worldCom();
    const lv = this.body.linvel();
    const av = this.body.angvel();
    const leftward = rotate(q, { x: 1, y: 0, z: 0 });
    const up = rotate(q, { x: 0, y: 1, z: 0 });
    const nose = rotate(q, { x: 0, y: 0, z: 1 });
    const speed = nose.x * lv.x + nose.y * lv.y + nose.z * lv.z;
    const sideways = leftward.x * lv.x + leftward.y * lv.y + leftward.z * lv.z;
    const yawRate = up.x * av.x + up.y * av.y + up.z * av.z;

    this.selectDirection(input, speed);
    const direction = this.currentGear;
    const throttlePedal = direction === 1 ? input.throttle : input.brake;
    const brakePedal = direction === 1 ? input.brake : input.throttle;
    const pedals = TUNING.pedals;
    s[X.throttle] = approach(s[X.throttle]!, throttlePedal, (throttlePedal > s[X.throttle]! ? pedals.throttleRate : pedals.throttleRelease) * STEP_SECONDS);
    s[X.brake] = approach(s[X.brake]!, brakePedal, (brakePedal > s[X.brake]! ? pedals.brakeRate : pedals.brakeRelease) * STEP_SECONDS);
    this.braking = brakePedal > 0 || input.handbrake;
    if (input.lowRange !== this.isLowRange && Math.abs(speed) < TUNING.rangeChangeSpeed) {
      s[X.lowRange] = input.lowRange ? 1 : 0;
      s[X.gear] = 1;
    }
    this.updateSteering(input.steer, speed, sideways + yawRate * (TUNING.wheelbase / 2));
    this.probeGround(origin, com, q, leftward, up, nose);

    // Rotation axes and inverse inertia stay fixed for the tick.
    const inertia = TUNING.inertia;
    const ix = 1 / inertia.x;
    const iy = 1 / inertia.y;
    const iz = 1 / inertia.z;
    const im = 1 / TUNING.mass;
    let vx = lv.x;
    let vy = lv.y;
    let vz = lv.z;
    let wx = av.x;
    let wy = av.y;
    let wz = av.z;
    let jx = 0;
    let jy = 0;
    let jz = 0;
    let tx = 0;
    let ty = 0;
    let tz = 0;

    const corners = this.corners;
    let mean = 0;
    for (let i = 0; i < 4; i++) {
      const c = corners[i]!;
      const k = X.wheels + i * WHEEL_STRIDE;
      c.length = s[k]!;
      c.speed = s[k + 1]!;
      c.omega = s[k + 2]!;
      c.patch.ux = s[k + 3]!;
      c.patch.uy = s[k + 4]!;
      mean += c.omega / 4;
    }

    const box = TUNING.transmission;
    this.shift(mean, speed);
    const ratio = overallRatio(this.gearIndex, direction, this.isLowRange);
    const throttle = this.braking ? 0 : s[X.throttle]!;
    // The converter lets go at a standstill off throttle, so gravity decides what happens on a slope.
    // High range lets go sooner, or idle creep would never let the truck stop. Low range holds on for engine braking.
    const idle = throttle === 0 && Math.abs(speed) < (s[X.lowRange] === 1 ? 1.2 : 2.6);
    const coupling = idle || input.handbrake ? 0 : s[X.shiftTimer]! > 0 ? 0.35 : 1;
    const locked = coupling === 1 && mean * ratio * RPM > 1500 && (this.gearIndex > 1 || this.isLowRange || throttle === 0);
    let engineSpeed = s[X.engine]!;
    const rescue = input.handbrake || this.isLowRange ? 0 : this.stabilityTorque(speed, yawRate);

    const brakes = TUNING.brakes;
    const holding = Math.abs(speed) < 0.6;
    const { centreLock, frontDiff, rearDiff } = box;
    const wheelInertia = TUNING.tyre.wheelInertia;

    for (let step = 0; step < SUBSTEPS; step++) {
      const [a, b, c, d] = corners as [Corner, Corner, Corner, Corner];
      const front = (a.omega + b.omega) / 2;
      const rear = (c.omega + d.omega) / 2;
      stepEngine(this.drive, engineSpeed, (front + rear) / 2, throttle, ratio, coupling, locked, H);
      engineSpeed = this.drive.engineSpeed;
      const centre = lockTorque(front, rear, centreLock);
      const across0 = lockTorque(a.omega, b.omega, frontDiff);
      const across1 = lockTorque(c.omega, d.omega, rearDiff);

      let fx = 0;
      let fy = 0;
      let fz = 0;
      let mx = 0;
      let my = 0;
      let mz = 0;
      const push = (x: number, y: number, z: number, rx: number, ry: number, rz: number): void => {
        fx += x;
        fy += y;
        fz += z;
        mx += ry * z - rz * y;
        my += rz * x - rx * z;
        mz += rx * y - ry * x;
      };

      for (let i = 0; i < 4; i++) {
        const w = corners[i]!;
        const isFront = i < 2;
        const left = i % 2 === 0;
        const other = corners[i ^ 1]!;

        // Suspension: spring, two-stage damper, anti-roll bar and bump stop.
        const compression = S.droopLength - w.length;
        const into = MIN_LENGTH + S.bumpStopLength - w.length;
        const stopRate = into > 0 ? S.bumpStopRate : 0;
        const rate = w.speed < 0 ? S.bump : S.rebound;
        const shaft = Math.abs(w.speed);
        const damp = shaft < S.kneeSpeed ? rate * w.speed : Math.sign(w.speed) * rate * (S.kneeSpeed + (shaft - S.kneeSpeed) * S.kneeSlope);
        const bar = isFront ? S.antiRollFront : S.antiRollRear;
        const strut = S.springRate * compression + stopRate * Math.max(0, into) - damp + bar * (other.length - w.length);

        // Velocity of the chassis at the contact patch, relative to the ground there.
        const px = vx + wy * w.cz - wz * w.cy - w.gvx;
        const py = vy + wz * w.cx - wx * w.cz - w.gvy;
        const pz = vz + wx * w.cy - wy * w.cx - w.gvz;
        let load = 0;
        let radialRate = 0;
        let radialDamping = 0;
        if (w.contact) {
          const closing = (px * w.nx + py * w.ny + pz * w.nz) / w.align;
          w.ground += closing * H;
          const squash = w.length - w.ground;
          if (squash > 0) {
            radialRate = TUNING.tyre.radialRate;
            radialDamping = TUNING.tyre.radialDamping;
            load = clamp(radialRate * squash + radialDamping * (w.speed - closing), 0, 60000);
          }
        }
        w.load = load;

        // Hub on its spring and tyre, solved implicitly because the hub is light.
        const relax = 1 + (H * (rate + radialDamping) + H * H * (S.springRate + bar + stopRate + radialRate)) / S.unsprungMass;
        w.speed += (H * (strut - load * w.align)) / S.unsprungMass / relax;
        w.length += w.speed * H;
        if (w.length > S.droopLength) {
          w.length = S.droopLength;
          w.speed = Math.min(0, w.speed);
        } else if (w.length < MIN_LENGTH - 0.02) {
          w.length = MIN_LENGTH - 0.02;
          w.speed = Math.max(0, w.speed);
        }
        // A strut hanging at full droop pulls on nothing.
        const lift = w.length >= S.droopLength && load === 0 ? 0 : strut;
        push(up.x * lift, up.y * lift, up.z * lift, w.mx, w.my, w.mz);

        // Tyre slip in the plane of the ground.
        const surface = SURFACES[this.wheels[i]!.surface];
        const along = px * w.fx + py * w.fy + pz * w.fz;
        const across = px * w.sx + py * w.sy + pz * w.sz;
        const slipX = w.omega * R - along;
        stepTyre(w.patch, surface, load, slipX, -across, Math.abs(along), H);
        const { fx: grip, fy: side } = w.patch;
        // The part of the ground reaction that the strut cannot absorb acts on the chassis directly.
        const nx = w.nx - up.x * w.align;
        const ny = w.ny - up.y * w.align;
        const nz = w.nz - up.z * w.align;
        const wade = -w.drag * along * Math.abs(along) - w.plough * load * clamp(along / 0.06, -1, 1);
        const gx = w.fx * grip + w.sx * side + nx * load;
        const gy = w.fy * grip + w.sy * side + ny * load;
        const gz = w.fz * grip + w.sz * side + nz * load;
        push(gx + w.fx * wade, gy + w.fy * wade, gz + w.fz * wade, w.cx, w.cy, w.cz);
        if (w.under) {
          w.rx -= (gx + up.x * load * w.align) * H;
          w.ry -= (gy + up.y * load * w.align) * H;
          w.rz -= (gz + up.z * load * w.align) * H;
        }

        // Wheel spin: engine, couplings and tyre first, then brakes, which can only ever stop it.
        const lock = isFront ? frontDiff : rearDiff;
        let torque = this.drive.wheelTorque - grip * R;
        torque += ((isFront ? -centre : centre) + (left ? -1 : 1) * (isFront ? across0 : across1)) / 2;
        const stiffness = R * R * w.patch.stiffness + this.drive.slope + centreLock.slope / 2 + lock.slope;
        const gain = H / (wheelInertia + H * stiffness);
        const spin = w.omega + torque * gain;
        let pads = s[X.brake]! * (isFront ? brakes.front : brakes.rear);
        // Anti-lock braking, switched off in low range where digging in stops the truck sooner.
        if (!this.isLowRange && Math.abs(along) > 2.5 && Math.abs(slipX) > brakes.absSlip * Math.abs(along)) pads *= 0.15;
        // The locked transfer case lets the rear handbrake hold the front axle too.
        if (isFront && rescue !== 0 && (rescue > 0) !== left) pads += Math.abs(rescue);
        if (input.handbrake && (!isFront || holding)) pads += brakes.handbrake;
        const stop = (pads + surface.rollingResistance * load * R) * gain;
        w.omega = Math.abs(spin) <= stop ? 0 : spin - Math.sign(spin) * stop;
      }

      vx += fx * im * H;
      vy += (fy * im - G) * H;
      vz += fz * im * H;
      // Torque into the body frame, through the inverse inertia and back.
      const ax = (mx * leftward.x + my * leftward.y + mz * leftward.z) * ix * H;
      const ay = (mx * up.x + my * up.y + mz * up.z) * iy * H;
      const az = (mx * nose.x + my * nose.y + mz * nose.z) * iz * H;
      wx += leftward.x * ax + up.x * ay + nose.x * az;
      wy += leftward.y * ax + up.y * ay + nose.y * az;
      wz += leftward.z * ax + up.z * ay + nose.z * az;
      jx += fx * H;
      jy += fy * H;
      jz += fz * H;
      tx += mx * H;
      ty += my * H;
      tz += mz * H;
    }

    // Air drag and the lift of partly submerged tyres.
    const pace = Math.hypot(lv.x, lv.y, lv.z);
    const air = TUNING.airDrag * pace * STEP_SECONDS;
    let float = 0;
    for (const c of corners) float += c.drag > 0 ? (c.drag / TUNING.water.dragPerMetre) * TUNING.water.buoyancyPerMetre : 0;
    // Handed over as a force, because Rapier spreads forces over the same solver substeps as
    // gravity. An impulse would act all at once and make a parked truck creep uphill.
    const rate = 1 / STEP_SECONDS;
    this.body.resetForces(false);
    this.body.resetTorques(false);
    this.body.addForce({ x: (jx - lv.x * air) * rate, y: (jy - lv.y * air) * rate + float, z: (jz - lv.z * air) * rate }, true);
    this.body.addTorque({ x: tx * rate, y: ty * rate, z: tz * rate }, true);

    s[X.engine] = engineSpeed;
    for (let i = 0; i < 4; i++) {
      const c = corners[i]!;
      const k = X.wheels + i * WHEEL_STRIDE;
      s[k] = c.length;
      s[k + 1] = c.speed;
      s[k + 2] = c.omega;
      s[k + 3] = c.patch.ux;
      s[k + 4] = c.patch.uy;
      s[k + 5] = (s[k + 5]! + c.omega * STEP_SECONDS) % (Math.PI * 2);
      const wheel = this.wheels[i]!;
      wheel.load = c.load;
      wheel.suspensionLength = c.length;
      wheel.spin = s[k + 5]!;
      wheel.slip = c.patch.slip;
      const along = (vx - c.gvx) * c.fx + (vy - c.gvy) * c.fy + (vz - c.gvz) * c.fz;
      wheel.slideSpeed = c.load > 0 ? c.omega * R - along : 0;
      wheel.sink = s[k + 6] = dig(c, wheel, s[k + 6]!, Math.abs(along));
      if (c.under) {
        const p = wheel.point;
        c.under.applyImpulseAtPoint({ x: c.rx, y: c.ry, z: c.rz }, p, true);
      }
    }
  }

  /** Call after the world has stepped. */
  afterStep(): void {
    this.trackSafePose();
    this.trackCheckpoints();
    const p = this.body.translation();
    if (p.y < -30 || !Number.isFinite(p.y)) this.recover();
  }

  /** Puts the truck back, upright and stationary, on its last safe pose or on a pad that is known to be better. */
  recover(pad: SpawnPad = this.safePose): void {
    this.placeAt(pad);
    this.setSafe(pad);
    this.s[X.recoveries]!++;
  }

  /** Carries the truck through a tunnel to its other mouth, still moving. */
  carry(by: Readonly<Vec3>): void {
    const p = this.body.translation();
    this.body.setTranslation({ x: p.x + by.x, y: p.y + by.y, z: p.z + by.z }, true);
    this.s[X.placements]!++;
    this.s[X.pendingTicks] = -1;
  }

  /** Moves the truck with everything around it, because the world has been given a new middle. Nothing about its motion changes. */
  rebase(dx: number, dz: number): void {
    const p = this.body.translation();
    this.body.setTranslation({ x: p.x + dx, y: p.y, z: p.z + dz }, true);
    const { s } = this;
    s[X.safeX]! += dx;
    s[X.safeZ]! += dz;
    s[X.pendingX]! += dx;
    s[X.pendingZ]! += dz;
    for (const { point } of this.wheels) {
      point.x += dx;
      point.z += dz;
    }
  }

  placeAt(pad: SpawnPad): void {
    // Fit the pose to the slope so that recovery never drops or buries an axle.
    const sin = Math.sin(pad.yaw);
    const cos = Math.cos(pad.yaw);
    const at = (dx: number, dz: number): number => heightAt(this.map, pad.x + dx, pad.z + dz);
    const halfBase = TUNING.wheelbase / 2;
    const halfTrack = TUNING.trackWidth / 2;
    const nose = at(sin * halfBase, cos * halfBase);
    const tail = at(-sin * halfBase, -cos * halfBase);
    const left = at(cos * halfTrack, -sin * halfTrack);
    const right = at(-cos * halfTrack, sin * halfTrack);
    const pitch = -Math.atan2(nose - tail, TUNING.wheelbase);
    const roll = Math.atan2(left - right, TUNING.trackWidth);
    const rotation = multiplyQuat(yawQuat(pad.yaw), multiplyQuat(
      { x: Math.sin(pitch / 2), y: 0, z: 0, w: Math.cos(pitch / 2) },
      { x: 0, y: 0, z: Math.sin(roll / 2), w: Math.cos(roll / 2) },
    ));
    const ground = Math.max(at(0, 0), (nose + tail) / 2, (left + right) / 2);
    this.body.resetForces(false);
    this.body.resetTorques(false);
    this.body.setTranslation({ x: pad.x, y: ground + TUNING.tyreRadius, z: pad.z }, true);
    this.body.setRotation(rotation, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    const s = this.s;
    s[X.placements]!++;
    s[X.steer] = s[X.throttle] = s[X.brake] = s[X.shiftTimer] = s[X.sinceShift] = s[X.directionTimer] = 0;
    s[X.pendingTicks] = -1;
    s[X.engine] = TUNING.engine.idleRpm / RPM;
    s[X.gear] = s[X.direction] = 1;
    for (let i = 0; i < 4; i++) {
      const k = X.wheels + i * WHEEL_STRIDE;
      s[k] = STATIC_LENGTH;
      s[k + 1] = s[k + 2] = s[k + 3] = s[k + 4] = s[k + 6] = 0;
    }
  }

  captureState(out: TruckState = new Float32Array(TRUCK_STATE_SIZE)): TruckState {
    out.set(this.s);
    const p = this.body.translation();
    const r = this.body.rotation();
    const l = this.body.linvel();
    const a = this.body.angvel();
    out[0] = p.x; out[1] = p.y; out[2] = p.z;
    out[3] = r.x; out[4] = r.y; out[5] = r.z; out[6] = r.w;
    out[7] = l.x; out[8] = l.y; out[9] = l.z;
    out[10] = a.x; out[11] = a.y; out[12] = a.z;
    return out;
  }

  /** Restores a captured state exactly. Replaying the same inputs gives the same result. */
  restoreState(state: Readonly<TruckState>): void {
    this.s.set(state);
    this.body.setTranslation({ x: state[0]!, y: state[1]!, z: state[2]! }, true);
    this.body.setRotation({ x: state[3]!, y: state[4]!, z: state[5]!, w: state[6]! }, true);
    this.body.setLinvel({ x: state[7]!, y: state[8]!, z: state[9]! }, true);
    this.body.setAngvel({ x: state[10]!, y: state[11]!, z: state[12]! }, true);
  }

  dispose(): void {
    this.ground.removeMovable(this.body);
    this.world.removeRigidBody(this.body);
  }

  /** Swaps between forward and reverse once the opposing pedal has nearly stopped the truck. */
  private selectDirection(input: ControlInput, speed: number): void {
    const s = this.s;
    const direction = this.currentGear;
    const wanted = input.throttle > 0 ? 1 : input.brake > 0 ? -1 : direction;
    if (wanted === direction || input.handbrake) {
      s[X.directionTimer] = 0;
      return;
    }
    // On a climb a truck that is already rolling forward needs no pause.
    const rolling = wanted === 1 && speed > TUNING.gearChangeSpeed;
    if (Math.abs(speed) < TUNING.gearChangeSpeed || rolling) s[X.directionTimer]!++;
    else s[X.directionTimer] = 0;
    if (s[X.directionTimer]! >= (wanted === 1 ? 2 : TUNING.gearChangeTicks)) {
      s[X.direction] = wanted;
      s[X.gear] = 1;
      s[X.throttle] = s[X.brake] = s[X.directionTimer] = 0;
    }
  }

  /** Signed like the yaw rate it corrects. The outer front wheel is the one that takes it. */
  private stabilityTorque(speed: number, yawRate: number): number {
    const t = TUNING.stability;
    if (speed < t.minSpeed) return 0;
    const wanted = (speed * this.s[X.steer]!) / (TUNING.wheelbase * (1 + t.understeer * speed * speed));
    const excess = (yawRate - wanted) * Math.sign(yawRate) - t.tolerance;
    return excess <= 0 ? 0 : Math.sign(yawRate) * Math.min(t.maxTorque, excess * t.gain);
  }

  private shift(meanWheelSpeed: number, speed: number): void {
    const s = this.s;
    const box = TUNING.transmission;
    if (s[X.shiftTimer]! > 0) s[X.shiftTimer]!--;
    s[X.sinceShift] = Math.min(600, s[X.sinceShift]! + 1);
    if (this.currentGear === -1 || s[X.sinceShift]! < box.minTicksBetweenShifts) return;
    const turbine = meanWheelSpeed * overallRatio(this.gearIndex, 1, this.isLowRange);
    const slipping = meanWheelSpeed * R > Math.abs(speed) * 1.6 + 1.5;
    const next = chooseGear(this.gearIndex, turbine, s[X.throttle]!, this.isLowRange, slipping);
    if (next !== this.gearIndex) {
      s[X.gear] = next;
      s[X.shiftTimer] = box.shiftTicks;
      s[X.sinceShift] = 0;
    }
  }

  private updateSteering(input: number, speed: number, frontSideways: number): void {
    const t = TUNING.steering;
    const pace = Math.abs(speed);
    const lock = Math.min(t.lock, (TUNING.wheelbase * t.targetLateral) / Math.max(pace * pace, 1) + t.slipAllowance);
    // Caster turns the front wheels toward the direction of travel, which steadies a slide.
    const caster = speed > 3 ? lerp(t.casterFree, t.casterHeld, Math.abs(input)) * Math.atan2(frontSideways, speed) * Math.min(1, (speed - 3) / 4) : 0;
    const target = clamp(input * lock + caster, -t.lock, t.lock);
    const current = this.s[X.steer]!;
    const returning = Math.abs(target) < Math.abs(current) || target * current < 0;
    this.s[X.steer] = approach(current, target, (returning ? t.returnRate : t.rate) * STEP_SECONDS);
  }

  /** Finds the ground under each tyre and fixes the contact geometry for this tick. */
  private probeGround(origin: Vec3, com: Vec3, q: { x: number; y: number; z: number; w: number }, leftward: Vec3, up: Vec3, nose: Vec3): void {
    const steer = this.s[X.steer]!;
    const reach = PROBE_LIFT + S.droopLength + R;
    for (let i = 0; i < 4; i++) {
      const c = this.corners[i]!;
      const wheel = this.wheels[i]!;
      const place = WHEEL_POSITIONS[i]!;
      const angle = wheelSteer(steer, i);
      wheel.steer = angle;
      const sin = Math.sin(angle);
      const cos = Math.cos(angle);
      const hx = nose.x * cos + leftward.x * sin;
      const hy = nose.y * cos + leftward.y * sin;
      const hz = nose.z * cos + leftward.z * sin;
      const lx = leftward.x * cos - nose.x * sin;
      const ly = leftward.y * cos - nose.y * sin;
      const lz = leftward.z * cos - nose.z * sin;

      const mount = rotate(q, { x: place.x, y: STATIC_LENGTH, z: place.z });
      const topX = origin.x + mount.x;
      const topY = origin.y + mount.y;
      const topZ = origin.z + mount.z;
      c.mx = topX - com.x;
      c.my = topY - com.y;
      c.mz = topZ - com.z;

      let best = Infinity;
      let bestHit = HITS[0]!;
      let shallowest = 0;
      const objects = this.ground.near(topX, topY, topZ, this.body);
      for (let k = 0; k < PROBES.length; k++) {
        const probe = PROBES[k]!;
        const hit = HITS[k]!;
        this.ground.cast(
          hit,
          topX + up.x * PROBE_LIFT + hx * probe.along, topY + up.y * PROBE_LIFT + hy * probe.along, topZ + up.z * PROBE_LIFT + hz * probe.along,
          -up.x, -up.y, -up.z, reach, objects, this.body,
        );
        // Strut length at which this part of the tread would just touch.
        const length = hit.distance - PROBE_LIFT - probe.drop;
        DEPTHS[k] = length;
        if (length < best) {
          best = length;
          bestHit = hit;
        }
      }

      shallowest = best;
      // A wheel that has dug itself in rests below the surface.
      if (!bestHit.collider) best += this.s[X.wheels + i * WHEEL_STRIDE + 6]!;
      c.contact = best < S.droopLength + 0.05;
      c.under = null;
      c.rx = c.ry = c.rz = c.gvx = c.gvy = c.gvz = c.drag = c.plough = 0;
      let nx = up.x;
      let ny = up.y;
      let nz = up.z;
      let along = 0;
      if (c.contact) {
        nx = ny = nz = 0;
        let total = 0;
        for (let k = 0; k < PROBES.length; k++) {
          const weight = PATCH_DEPTH - (DEPTHS[k]! - shallowest);
          if (weight <= 0) continue;
          const probe = PROBES[k]!;
          const hit = HITS[k]!;
          // The reaction points from the tread to the hub, tilted sideways to match the ground.
          const rise = hit.nx * up.x + hit.ny * up.y + hit.nz * up.z;
          const lean = clamp((hit.nx * lx + hit.ny * ly + hit.nz * lz) / Math.max(rise, 0.3), -1.2, 1.2);
          nx += weight * (up.x * probe.cos - hx * probe.sin + lx * lean);
          ny += weight * (up.y * probe.cos - hy * probe.sin + ly * lean);
          nz += weight * (up.z * probe.cos - hz * probe.sin + lz * lean);
          along += weight * probe.along;
          total += weight;
        }
        const size = Math.hypot(nx, ny, nz);
        nx /= size;
        ny /= size;
        nz /= size;
        along /= total;
        const drop = best + Math.sqrt(R * R - along * along);
        const p = wheel.point;
        p.x = topX - up.x * drop + hx * along;
        p.y = topY - up.y * drop + hy * along;
        p.z = topZ - up.z * drop + hz * along;
        wheel.surface = this.surfaceOf(bestHit.collider, p.x, p.z);
        const ground = SURFACES[wheel.surface];
        if (ground.plough > 0) c.plough = ground.plough * (1 + (TUNING.digging.resistance * this.s[X.wheels + i * WHEEL_STRIDE + 6]!) / ground.sink);
        const depth = this.map.waterLevelAt(p.x, p.z) - p.y;
        if (depth > 0) c.drag = TUNING.water.dragPerMetre * Math.min(depth, 0.8);

        const under = bestHit.collider?.parent();
        if (under?.isDynamic()) {
          const g = under.velocityAtPoint(p);
          c.under = under;
          c.gvx = g.x;
          c.gvy = g.y;
          c.gvz = g.z;
        }
      } else {
        wheel.point.x = topX - up.x * (S.droopLength + R);
        wheel.point.y = topY - up.y * (S.droopLength + R);
        wheel.point.z = topZ - up.z * (S.droopLength + R);
      }
      wheel.contact = c.contact;
      c.cx = wheel.point.x - com.x;
      c.cy = wheel.point.y - com.y;
      c.cz = wheel.point.z - com.z;
      c.nx = nx;
      c.ny = ny;
      c.nz = nz;
      c.ground = best;
      c.align = Math.max(0.35, nx * up.x + ny * up.y + nz * up.z);

      // Rolling and sideways directions lie in the plane of the ground.
      const into = hx * nx + hy * ny + hz * nz;
      let fx = hx - nx * into;
      let fy = hy - ny * into;
      let fz = hz - nz * into;
      const size = Math.hypot(fx, fy, fz) || 1;
      fx /= size;
      fy /= size;
      fz /= size;
      c.fx = fx;
      c.fy = fy;
      c.fz = fz;
      c.sx = ny * fz - nz * fy;
      c.sy = nz * fx - nx * fz;
      c.sz = nx * fy - ny * fx;
    }
  }

  private setSafe(pad: SpawnPad): void {
    this.s[X.safeX] = pad.x;
    this.s[X.safeZ] = pad.z;
    this.s[X.safeYaw] = pad.yaw;
  }

  private trackSafePose(): void {
    const s = this.s;
    const settled = this.uprightness > 0.94 && this.wheels.every(
      (w) => w.contact && w.surface !== Surface.Water && w.surface !== Surface.Mud && w.surface !== Surface.Bog && w.surface !== Surface.Timber,
    );
    if (!settled) {
      // A pose that soon led to trouble never becomes a checkpoint.
      s[X.pendingTicks] = -1;
      return;
    }
    const p = this.body.translation();
    // Recovery stands a truck on the ground, so the bridge above the creek is no place to remember.
    if (p.y - heightAt(this.map, p.x, p.z) > 1.6) {
      s[X.pendingTicks] = -1;
      return;
    }
    if (s[X.pendingTicks]! < 0) {
      if (Math.hypot(p.x - s[X.safeX]!, p.z - s[X.safeZ]!) < 6) return;
      s[X.pendingX] = p.x;
      s[X.pendingZ] = p.z;
      s[X.pendingYaw] = yawOf(this.body.rotation());
      s[X.pendingTicks] = 0;
    } else if (++s[X.pendingTicks]! >= 90) {
      this.setSafe({ x: s[X.pendingX]!, z: s[X.pendingZ]!, yaw: s[X.pendingYaw]! });
      s[X.pendingTicks] = -1;
    }
  }

  private trackCheckpoints(): void {
    const { checkpoints } = this.map;
    const s = this.s;
    const next = checkpoints[s[X.checkpoint]!];
    if (!next) return;
    const p = this.body.translation();
    if (Math.hypot(p.x - next.x, p.z - next.z) > next.radius) return;
    s[X.checkpoint]!++;
    if (this.map.circuit && s[X.checkpoint]! >= checkpoints.length) {
      s[X.checkpoint] = 0;
      s[X.laps]!++;
    }
  }
}

/** New depth of a wheel in soft ground: spinning digs, standing settles, and rolling climbs out. */
function dig(c: Readonly<Corner>, wheel: Readonly<WheelState>, depth: number, rolling: number): number {
  const d = TUNING.digging;
  const { sink } = SURFACES[wheel.surface];
  if (!c.contact || sink === 0) return Math.max(0, depth - (0.05 + rolling * 0.5) * STEP_SECONDS);
  const spin = Math.max(0, Math.abs(wheel.slideSpeed) - 0.5);
  const settled = depth < d.settle ? 0.03 : 0;
  return clamp(depth + (spin * d.rate + settled - (depth * rolling) / d.climbOut) * STEP_SECONDS, 0, sink);
}

const DEPTHS = new Float64Array(PROBES.length);
const HITS: GroundHit[] = PROBES.map(() => ({ distance: Infinity, nx: 0, ny: 1, nz: 0, collider: null }));
