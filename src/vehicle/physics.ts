import { clamp } from '../core/rng.ts';
import type { Shape } from '../world/colliders.ts';

// Four-wheel car model: each tyre has its own load, slip and grip, the body leans and dives on
// its springs, and an engine with a torque curve drives the wheels through an automatic gearbox.
// Local axes: forward = +z, left = +x, up = +y. Positive yaw and steer turn left.

export interface Controls {
  throttle: number; // 0..1
  brake: number; // 0..1, reverses once stopped
  steer: number; // -1 (right) .. 1 (left)
  handbrake: boolean;
}

export interface WheelState {
  /** Contact point from the centre of mass: x to the left, z forward. */
  x: number;
  z: number;
  load: number;
  spin: number; // rad/s
  angle: number; // rotation shown on screen
  slip: number; // 0 = rolling, 1 = at the limit of grip, above = sliding
  driven: number; // share of the drive torque
  drop: number; // suspension travel shown on screen, + = compressed
  ground: number; // height of the ground below
}

/** The numbers that make one vehicle drive differently from another. */
export interface Spec {
  /** Outline on the ground, for everything the vehicle can touch. */
  shape: Shape;
  mass: number;
  /** Resistance against turning, kg m². */
  inertia: number;
  cgHeight: number;
  radius: number;
  wheelInertia: number;
  halfTrack: number;
  /** From the centre of mass to the front and the rear axle. */
  front: number;
  rear: number;
  /** Share of the drive that goes to each front and each rear wheel. */
  driven: readonly [number, number];
  /** Furthest turn of the front wheels, rad, and how fast they get there, rad/s. */
  lock: number;
  steering: number;
  gears: readonly number[];
  reverse: number;
  final: number;
  idle: number;
  redline: number;
  /** Most torque of the engine, and what it holds back without throttle, Nm. */
  torque: number;
  coast: number;
  /** How far the engine revs up while the clutch slips, rpm above idle. */
  launch: number;
  /** How much of the tyres' grip the engine may use: below 1 the vehicle pulls away without smoke and black marks. */
  pull: number;
  brakeTorque: number;
  handbrakeTorque: number;
  drag: number; // 0.5 * rho * Cd * A
  roll: number;
  downforce: number;
  grip: number;
  /** Stiffness of the springs, and how far the body leans and dives; 1 = sports car. */
  springs: number;
  lean: number;
}

/** The sports car. */
export const CAR: Spec = {
  shape: { half: 1.05, long: 2.17, mid: 0.1 },
  mass: 1540,
  inertia: 2350,
  cgHeight: 0.46,
  radius: 0.383,
  wheelInertia: 1.7,
  halfTrack: 0.98,
  front: 1.36,
  rear: 1.44,
  driven: [0.15, 0.35], // four-wheel drive, most of it at the back
  lock: 0.6,
  steering: 3.4,
  gears: [3.35, 2.18, 1.6, 1.24, 1.0, 0.82],
  reverse: 3.1,
  final: 3.6,
  idle: 850,
  redline: 7400,
  torque: 560,
  coast: 38,
  launch: 2600,
  pull: Infinity,
  brakeTorque: 6400,
  handbrakeTorque: 5200,
  drag: 0.44,
  roll: 0.013,
  downforce: 0.9,
  grip: 1.12,
  springs: 1,
  lean: 1,
};

/** Changes to the standard car: parts from the garage, and drift tyres. */
export interface Tune {
  /** Engine torque, tyre grip and brake force, 1 = standard. */
  power: number;
  grip: number;
  brakes: number;
  /** 1 lets the rear slide and hold the slide on the throttle; 0 is the normal car. */
  loose: number;
}

const G = 9.81;
const FLAT = { base: 0, gx: 0, gz: 0 } as const;
const STEP = 1 / 240;
/** Drift tyres. They let a car slide round a crossing of this city, in a circle of about 6 m. */
const DRIFT = {
  /** Slide angle at full steering, rad, and how much more the handbrake gives. */
  wide: 0.75,
  hand: 0.25,
  /** How firmly the car is held at that angle, per rad and per rad/s, for each kg m² of its inertia. */
  push: 15.32,
  damp: 6.383,
  /** From this speed on the engine gives less than half, m/s. */
  calm: 10.5,
  /** Less grip at the back, more wheel spin, less steering lock. */
  rear: 0.16,
  spin: 0.36,
  lock: 0.2,
  /** Push along the way and into the bend while sliding on the throttle, m/s². */
  carry: 4.5,
  bend: 5.5,
};

/** Share of the engine's torque at `x` times its highest speed. */
export function engineTorque(x: number): number {
  return x > 1.02 ? 0 : 0.55 + 1.35 * x - 1.02 * x * x;
}

/** Tyre curve: grip against slip, peaking at 1 and falling away gently when sliding. */
export function tyre(slip: number): number {
  const s = Math.abs(slip);
  return s < 1 ? s * (2 - s) : 1 - 0.2 * (1 - Math.exp(-(s - 1) * 0.55));
}

export class CarPhysics {
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  yawRate = 0;
  /** Height of the road below the car, without kerbs, and how it climbs towards +x and +z. */
  level = 0;
  gx = 0;
  gz = 0;
  /** Height of the body on its springs. */
  heave = 0;
  pitch = 0; // + = nose down
  roll = 0; // + = leaning to the right
  private heaveV = 0;
  private pitchV = 0;
  private rollV = 0;
  steer = 0; // road wheel angle, rad
  gear = 1; // -1 reverse, 1..6
  rpm: number = CAR.idle;
  spec: Spec = CAR;
  throttle = 0;
  brake = 0;
  private shift = 0;
  private sinceShift = 1;
  private rest = 0;
  accelLong = 0;
  accelLat = 0;
  odometer = 0;
  readonly wheels: readonly WheelState[];
  readonly tune: Tune = { power: 1, grip: 1, brakes: 1, loose: 0 };
  /** Height of the ground below a world point, for something that is at about height `y`. */
  ground: (x: number, z: number, y: number) => number = () => 0;
  /** The road there without kerbs: its height, and its climb per metre towards +x and +z. */
  road: (x: number, z: number, y: number) => { base: number; gx: number; gz: number; road?: boolean } = () => FLAT;
  /** How much of the car stands on grass or earth and not on a road, 0 to 1. */
  soft = 0;

  constructor(spec: Spec = CAR) {
    // Front left, front right, rear left, rear right.
    this.wheels = [0, 1, 2, 3].map(() => ({ x: 0, z: 0, driven: 0, load: 0, spin: 0, angle: 0, slip: 0, drop: 0, ground: 0 }));
    this.fit(spec);
  }

  /** Turns this into another vehicle, standing where the last one stood. */
  fit(spec: Spec): void {
    this.spec = spec;
    this.wheels.forEach((w, i) => {
      w.x = i % 2 ? -spec.halfTrack : spec.halfTrack;
      w.z = i < 2 ? spec.front : -spec.rear;
      w.driven = spec.driven[i < 2 ? 0 : 1];
      w.load = (spec.mass * G) / 4;
    });
    this.reset(this.x, this.z, this.yaw, this.level);
  }

  reset(x: number, z: number, yaw: number, y = 0): void {
    Object.assign(this, { x, z, yaw, vx: 0, vz: 0, yawRate: 0, gear: 1, rpm: this.spec.idle, steer: 0 });
    const { base, gx, gz } = this.road(x, z, y + 0.5);
    Object.assign(this, { level: base, gx, gz, heave: base, accelLong: 0, accelLat: 0 });
    Object.assign(this, { pitch: -this.climb, roll: this.bank });
    this.heaveV = this.pitchV = this.rollV = 0;
    for (const w of this.wheels) {
      w.spin = 0;
      w.ground = this.plane(w);
    }
  }

  /** Everything that moves, to go back to this moment later. */
  save(): unknown {
    const own: Record<string, number | boolean> = {};
    for (const [k, v] of Object.entries(this)) if (typeof v === 'number' || typeof v === 'boolean') own[k] = v;
    return { own, wheels: this.wheels.map((w) => ({ ...w })) };
  }
  load(from: unknown): void {
    const s = from as { own: Record<string, number | boolean>; wheels: WheelState[] };
    Object.assign(this, s.own);
    this.wheels.forEach((w, i) => Object.assign(w, s.wheels[i]));
  }

  /** How steeply the road climbs ahead of the car, and to its left. */
  get climb(): number {
    return this.gx * Math.sin(this.yaw) + this.gz * Math.cos(this.yaw);
  }
  get bank(): number {
    return this.gx * Math.cos(this.yaw) - this.gz * Math.sin(this.yaw);
  }
  /** Height of the road below a wheel, kerbs left out. */
  plane(w: { x: number; z: number }): number {
    return this.level + this.climb * w.z + this.bank * w.x;
  }

  /** Speed along the car, m/s. Negative when reversing. */
  get forwardSpeed(): number {
    return this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
  }
  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }
  /** Angle between where the car points and where it goes, rad. Positive when it slides to its left. */
  get slideAngle(): number {
    const { vx, vz } = this;
    return this.speed < 1 ? 0 : Math.atan2(vx * Math.cos(this.yaw) - vz * Math.sin(this.yaw), this.forwardSpeed);
  }
  /** The most any tyre is sliding: 0 when all roll, 1 and up when they squeal. */
  get slide(): number {
    let m = 0;
    if (this.speed > 2) for (const w of this.wheels) m = Math.max(m, w.slip - 0.95);
    return clamp(m, 0, 2);
  }

  update(dt: number, c: Controls): void {
    const n = clamp(Math.round(dt / STEP), 1, 24);
    const h = Math.min(dt, 0.1) / n;
    const { base, gx, gz, road } = this.road(this.x, this.z, this.level + 0.5);
    const k = Math.min(1, dt * 12);
    this.soft += ((road === false ? 1 : 0) - this.soft) * Math.min(1, dt * 7);
    this.level += (base - this.level) * k;
    this.gx += (gx - this.gx) * k;
    this.gz += (gz - this.gz) * k;
    for (let i = 0; i < n; i++) this.step(h, c);
  }

  private step(h: number, c: Controls): void {
    const { spec, tune } = this;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const vf = this.vx * sin + this.vz * cos;
    const vl = this.vx * cos - this.vz * sin;

    // --- Pedals. The brake key reverses once the car stands still.
    let throttle = c.throttle;
    let brake = c.brake;
    this.rest = Math.abs(vf) < 0.4 ? this.rest + h : 0;
    if (this.gear > 0 && c.brake > 0.1 && c.throttle < 0.1 && this.rest > 0.25) this.gear = -1;
    else if (this.gear < 0 && c.throttle > 0.1 && vf > -0.6) this.gear = 1;
    if (this.gear < 0) {
      throttle = c.brake;
      brake = c.throttle;
    }
    this.throttle += (throttle - this.throttle) * Math.min(1, h * 9);
    this.brake += (brake - this.brake) * Math.min(1, h * 12);

    // --- Steering. Less lock at speed, and the driver steers into a slide by a little.
    const v = Math.abs(vf);
    const maxSteer = spec.lock / (1 + Math.pow(v / 13, 1.55)) + 0.022;
    const slideAngle = v > 5 && vf > 0 ? Math.atan2(vl, v) : 0;
    const target = clamp(c.steer * maxSteer * (1 - DRIFT.lock * tune.loose) + slideAngle * (0.55 + 0.2 * tune.loose), -spec.lock - 0.02, spec.lock + 0.02);
    this.steer += clamp(target - this.steer, -h * spec.steering, h * spec.steering);

    // --- Engine and gearbox.
    const ratio = (this.gear < 0 ? -spec.reverse : (spec.gears[this.gear - 1] as number)) * spec.final;
    let drivenSpin = 0;
    for (const w of this.wheels) drivenSpin += w.spin * w.driven;
    const wheelRpm = Math.abs(drivenSpin * ratio) * 9.549;
    // The clutch slips when pulling away, so the engine never stalls.
    const launch = spec.idle + this.throttle * spec.launch;
    const wantRpm = Math.max(wheelRpm, this.gear !== 0 && wheelRpm < launch ? launch * 0.92 : 0);
    this.rpm += (clamp(wantRpm, spec.idle, spec.redline * 1.03) - this.rpm) * Math.min(1, h * 16);
    this.shift = Math.max(0, this.shift - h);
    this.sinceShift += h;
    if (this.gear > 0 && this.shift === 0 && this.sinceShift > 0.55) {
      const roadRpm = Math.abs(vf / spec.radius) * Math.abs(ratio) * 9.549;
      const up = spec.redline * (0.42 + 0.54 * this.throttle);
      const down = spec.redline * (0.2 + 0.3 * this.throttle * this.throttle);
      if (roadRpm > up && this.gear < spec.gears.length) this.change(this.gear + 1);
      else if (roadRpm < down && this.gear > 1) this.change(this.gear - 1);
    }
    let drive = this.shift > 0 ? 0 : spec.torque * engineTorque(this.rpm / spec.redline) * tune.power * this.throttle * ratio * 0.9;
    drive /= 1 + tune.loose * Math.pow(this.speed / DRIFT.calm, 4);
    if (this.shift === 0 && this.throttle < 0.05)
      drive -= Math.sign(drivenSpin) * spec.coast * Math.abs(ratio) * clamp(wheelRpm / (0.4054 * spec.redline), 0, 1);

    // --- Loads: weight moves with braking, cornering and downforce.
    const L = spec.front + spec.rear;
    const weight = spec.mass * G + spec.downforce * vf * vf;
    const long = (spec.mass * this.accelLong * spec.cgHeight) / L / 2;
    const lat = (spec.mass * this.accelLat * spec.cgHeight) / (2 * spec.halfTrack) / 2;

    let fx = 0; // local left
    let fz = 0; // local forward
    let torque = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i] as WheelState;
      const isFront = i < 2;
      const share = (isFront ? spec.rear : spec.front) / L / 2;
      w.load = Math.max(150, weight * share - (isFront ? long : -long) - Math.sign(w.x) * lat);
      // Speed of the contact patch, turned into the wheel's own direction.
      const px = vl + this.yawRate * w.z;
      const pz = vf - this.yawRate * w.x;
      const st = isFront ? this.steer : 0;
      const cs = Math.cos(st);
      const sn = Math.sin(st);
      const rollV = pz * cs + px * sn;
      const sideV = px * cs - pz * sn;

      // Grass and earth hold less than asphalt.
      const mu = spec.grip * tune.grip * (1 - 0.2 * this.soft) * (1.06 - 0.06 * (w.load / (2.4675 * spec.mass))) * (isFront ? 0.98 : 1.03 - DRIFT.rear * tune.loose);
      const base = Math.max(Math.abs(rollV), 2.5);
      const hand = c.handbrake && !isFront;
      let brakeT = this.brake * spec.brakeTorque * tune.brakes * (isFront ? 0.34 : 0.16);
      // Drift tyres need rear-wheel drive.
      let driveT = drive * (w.driven + ((isFront ? 0 : 0.5) - w.driven) * tune.loose);
      const slipLong = (w.spin * spec.radius - rollV) / base;
      // Anti-lock brakes and traction control keep the car easy to drive; the handbrake skips both.
      if (slipLong < -0.13 && v > 2) brakeT *= 0.25;
      if (slipLong * Math.sign(ratio) > 0.13 + DRIFT.spin * tune.loose && !c.handbrake) driveT *= 0.12;
      if (hand) brakeT += spec.handbrakeTorque * 0.5;

      const sl = slipLong / 0.1;
      const sa = -Math.atan2(sideV, base) / 0.135;
      if (tune.loose < 1) {
        const most = (spec.pull * mu * w.load * spec.radius * Math.sqrt(Math.max(0.1, 1 - sa * sa))) / (1 - tune.loose);
        driveT = clamp(driveT, -most, most);
      }
      const total = Math.hypot(sl, sa);
      w.slip = total;
      const grip = mu * w.load * tyre(total);
      const fRoll = total > 1e-5 ? (grip * sl) / total : 0;
      const fSide = total > 1e-5 ? (grip * sa) / total : 0;

      // Wheel spin: drive, brake and road all act on it. The road holds a slow wheel so firmly that it would
      // jump about its right speed from step to step; `firm` leads it there without that, except in the sports car,
      // whose lively tyres are made of these jumps.
      const firm = spec.pull < 1 ? 1 + (h * grip * 10 * spec.radius ** 2) / (Math.max(total, 0.001) * base * spec.wheelInertia) : 1;
      w.spin += ((driveT - fRoll * spec.radius) / spec.wheelInertia / firm) * h;
      const stop = ((brakeT + 14) / spec.wheelInertia / firm) * h;
      w.spin = Math.abs(w.spin) <= stop ? 0 : w.spin - Math.sign(w.spin) * stop;
      w.angle += w.spin * h;

      const lx = fSide * cs + fRoll * sn;
      const lz = fRoll * cs - fSide * sn;
      fx += lx;
      fz += lz;
      torque += w.z * lx - w.x * lz;
    }

    // --- Air and rolling drag, plus light stability control when not drifting on purpose.
    fz -= spec.drag * vf * Math.abs(vf) + spec.roll * spec.mass * G * clamp(vf * 2, -1, 1);
    fx -= 1.4 * vl * Math.abs(vl);
    if (!c.handbrake && v > 6) {
      const wantYaw = (vf * Math.tan(this.steer)) / (L * (1 + (vf * vf) / 900));
      torque += clamp(wantYaw - this.yawRate, -0.6, 0.6) * 1.532 * spec.inertia * (1 - 0.64 * tune.loose);
    }
    if (tune.loose > 0 && vf > -1 && v + Math.abs(vl) > 2.5) {
      // With drift tyres, steering on the throttle sets how wide the car slides, and it straightens by itself.
      const want = -c.steer * Math.max(this.throttle * DRIFT.wide, c.handbrake ? DRIFT.wide + DRIFT.hand : 0);
      const turning = fx / spec.mass / Math.max(4, v);
      const angle = Math.atan2(vl, vf);
      torque += tune.loose * spec.inertia * (clamp(angle - want, -0.8, 0.8) * DRIFT.push - (this.yawRate - turning) * DRIFT.damp);
      // The throttle carries it through the slide, and the slide pulls it into the bend.
      const share = tune.loose * this.throttle * clamp((Math.abs(angle) - 0.1) / 0.4, 0, 1) * spec.mass;
      const u = Math.max(1, Math.hypot(vl, vf));
      const on = DRIFT.carry * Math.max(0, 1 - (u / DRIFT.calm) ** 2) * share;
      const into = DRIFT.bend * c.steer * share * Math.min(1, u / 5);
      fx += (vl * on + vf * into) / u;
      fz += (vf * on - vl * into) / u;
    }

    const al = fx / spec.mass;
    const af = fz / spec.mass;
    this.accelLong += (af - this.accelLong) * Math.min(1, h * 18);
    this.accelLat += (al - this.accelLat) * Math.min(1, h * 18);
    this.vx += (af * sin + al * cos) * h;
    this.vz += (af * cos - al * sin) * h;
    this.yawRate += (torque / spec.inertia) * h;

    // Soft ground drags at the wheels.
    if (this.soft > 0.01) {
      const k = 1 - h * 0.09 * this.soft;
      this.vx *= k;
      this.vz *= k;
    }

    // Hills pull the car down, but never while it stands with nobody on the throttle.
    if (this.speed >= 0.25 || this.throttle >= 0.03) {
      this.vx -= G * this.gx * h;
      this.vz -= G * this.gz * h;
    }

    // Hold still on the brakes, so the car does not creep or twitch.
    if (this.speed < 0.25 && this.throttle < 0.03) {
      const k = Math.max(0, 1 - h * 14);
      this.vx *= k;
      this.vz *= k;
      this.yawRate *= k;
    }
    this.x += this.vx * h;
    this.z += this.vz * h;
    this.yaw += this.yawRate * h;
    this.odometer += Math.abs(vf) * h;
    this.springs(h, sin, cos);
  }

  /** As shown to the driver. */
  get gearName(): string {
    return this.gear < 0 ? 'R' : this.speed < 0.3 && this.throttle < 0.05 ? 'N' : String(this.gear);
  }

  private change(gear: number): void {
    this.gear = gear;
    this.shift = 0.14;
    this.sinceShift = 0;
  }

  /** The body on its springs: follows the ground, dives under braking, leans in corners. */
  private springs(h: number, sin: number, cos: number): void {
    const { spec } = this;
    const g: number[] = [];
    // Everything goes up and down with the road; the springs only feel what is on top of that.
    const lift = (this.gx * this.vx + this.gz * this.vz) * h;
    this.level += lift;
    this.heave += lift;
    for (const w of this.wheels) {
      w.ground += lift;
      const wx = this.x + w.x * cos + w.z * sin;
      const wz = this.z - w.x * sin + w.z * cos;
      // Off the road the ground is uneven.
      const rough = this.soft > 0.01 ? this.soft * 0.03 * Math.sin(wx * 1.9) * Math.sin(wz * 1.5 + wx * 0.6) : 0;
      w.ground += (this.ground(wx, wz, this.level + 0.5) + rough - w.ground) * Math.min(1, h * 45);
      g.push(w.ground);
    }
    const [fl = 0, fr = 0, rl = 0, rr = 0] = g;
    const mean = (fl + fr + rl + rr) / 4;
    const groundPitch = (rl + rr - fl - fr) / 2 / (spec.front + spec.rear);
    const groundRoll = (fl + rl - fr - rr) / 2 / (2 * spec.halfTrack);
    const slow = Math.sqrt(spec.springs);
    const spring = (x: number, vel: number, goal: number, k: number, d: number): number => (goal - x) * k * spec.springs - vel * d * slow;
    this.heaveV += spring(this.heave, this.heaveV, mean, 170, 15) * h;
    this.pitchV += spring(this.pitch, this.pitchV, groundPitch - this.accelLong * 0.0042 * spec.lean, 130, 12) * h;
    // Forces to the left lean the body to the right.
    this.rollV += spring(this.roll, this.rollV, groundRoll + this.accelLat * 0.0052 * spec.lean, 120, 12) * h;
    this.heave += this.heaveV * h;
    this.pitch += this.pitchV * h;
    this.roll += this.rollV * h;
    for (const w of this.wheels) {
      const body = this.heave - this.pitch * w.z + this.roll * w.x;
      w.drop = clamp(w.ground - body, -0.09, 0.09);
    }
  }

  /** Push from a crash: `nx, nz` points out of the obstacle, `px, pz` is the point of contact. */
  impact(nx: number, nz: number, px: number, pz: number, otherV: number, share: number): number {
    const rx = px - this.x;
    const rz = pz - this.z;
    const cvx = this.vx + this.yawRate * rz;
    const cvz = this.vz - this.yawRate * rx;
    const vn = cvx * nx + cvz * nz - otherV;
    if (vn >= 0) return 0;
    const rn = rz * nx - rx * nz;
    const { mass, inertia } = this.spec;
    const k = 1 / mass + (rn * rn) / inertia;
    const j = ((-1.18 * vn) / k) * share;
    // Scraping along a wall costs a little speed too.
    const tx = -nz;
    const tz = nx;
    const vt = cvx * tx + cvz * tz;
    const jt = clamp(-vt * mass * 0.5, -0.28 * j, 0.28 * j);
    this.vx += (nx * j + tx * jt) / mass;
    this.vz += (nz * j + tz * jt) / mass;
    this.yawRate += ((rz * nx - rx * nz) * j + (rz * tx - rx * tz) * jt) / inertia;
    this.pitchV += clamp(-vn, 0, 12) * 0.02 * (nx * Math.sin(this.yaw) + nz * Math.cos(this.yaw) < 0 ? 1 : -1);
    return -vn;
  }
}
