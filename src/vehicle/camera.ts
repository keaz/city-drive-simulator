import * as THREE from 'three';
import { clamp, damp } from '../core/rng.ts';
import type { CarPhysics } from './physics.ts';
import type { Vehicle } from './vehicles.ts';

export type View = 'chase' | 'far' | 'bonnet' | 'cockpit';
const VIEWS: readonly View[] = ['chase', 'far', 'bonnet', 'cockpit'];
/** A camera that follows: how far behind and above, and the point it looks at, ahead and above. */
interface Follow {
  back: number;
  up: number;
  ahead: number;
  look: number;
}

/** Follows the car like a camera car would: lags in turns, widens at speed, never jumps. */
export class CarCamera {
  readonly camera: THREE.PerspectiveCamera;
  view: View = 'chase';
  /** Slow circle round the car, used behind the menu. */
  orbit = true;
  private yaw = 0;
  private lag = 0;
  private dist = 5.6;
  private drag = { x: 0, y: 0, at: -10 };
  private angle = 0.35;
  /** The way round, 1 or -1, and how fast at the moment. */
  private way = 1;
  private turn = 0.11;
  private round = 6.1;
  /** Another vehicle or another place: the circle has to start where nothing is in the way. */
  private moved = true;
  // All of these depend on the size of the vehicle.
  private chase: Follow = { back: 5.5, up: 1.72, ahead: 2.6, look: 1.02 };
  private far: Follow = { back: 8.6, up: 2.75, ahead: 3.4, look: 0.95 };
  private circle = { along: 6.1, beside: 6.1, up: 1.15, look: 0.62, mid: 0, near: 2.8, fov: 42 };
  private front: readonly [number, number] = [1.03, 1.5];
  private inside = true;
  private shake = 0;
  private readonly look = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  /** The bay to park in, if there is one: seen from above, so that it stays in sight when the car backs into it. */
  bay: { x: number; z: number; yaw: number } | null = null;
  private lot = { x: 0, z: 0, yaw: 0 };
  private high = 0;
  /** Is this point inside a building? Used to keep the camera out of walls. */
  blocked: (x: number, z: number, y: number) => boolean = () => false;
  /** Is anything in the street too near to this point for the camera to be there? */
  touches: (x: number, z: number, y: number) => boolean = () => false;

  constructor(camera: THREE.PerspectiveCamera, canvas: HTMLElement) {
    this.camera = camera;
    let last: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => (last = { x: e.clientX, y: e.clientY }));
    addEventListener('pointerup', () => (last = null));
    addEventListener('pointermove', (e) => {
      if (!last || this.orbit) return;
      this.drag.x += (e.clientX - last.x) * 0.006;
      this.drag.y = clamp(this.drag.y + (e.clientY - last.y) * 0.004, -0.25, 0.9);
      this.drag.at = performance.now() / 1000;
      last = { x: e.clientX, y: e.clientY };
    });
  }

  next(): View {
    const views = this.inside ? VIEWS : VIEWS.slice(0, -1);
    this.view = views[(views.indexOf(this.view) + 1) % views.length]!;
    return this.view;
  }

  /** Steps back and up for longer and taller vehicles. */
  fit(v: Vehicle): void {
    const { half, long, mid } = v.spec.shape;
    const longer = long - 2.17;
    const taller = v.height - 1.2;
    const back = long - mid + 3.43 + taller * 1.7;
    const ahead = 2.6 + longer * 0.8;
    this.chase = { back, up: 1.72 + taller * 1.8, ahead, look: 1.02 + taller * 0.35 };
    this.far = { back: back + 3.1, up: 2.75 + taller * 2.4, ahead: ahead + 0.8, look: 0.95 + taller * 0.35 };
    this.circle = { along: long + 3.93, beside: half + 5.05 + longer * 1.6, up: 1.15 + taller * 0.8, look: 0.62 + taller * 0.42, mid: longer ? mid : 0, near: half + 1.75, fov: 42 + longer * 3 };
    this.front = v.front;
    // Only the sports car is worth a look inside.
    this.inside = v.id === 'sports';
    if (!this.inside && this.view === 'cockpit') this.view = 'bonnet';
    this.dist = (this.view === 'far' ? this.far : this.chase).back;
    this.moved = true;
  }
  /** Room the camera needs round the vehicle, m. */
  get room(): number {
    return Math.max(this.circle.along, this.circle.beside) + 2.9;
  }

  snap(p: CarPhysics): void {
    this.yaw = p.yaw;
    this.lag = 0;
    this.drag.x = this.drag.y = 0;
  }

  /** The circle round the car starts at its front. */
  face(p: CarPhysics): void {
    this.angle = p.yaw + 0.7;
    this.round = this.circle.along;
    this.moved = true;
  }
  /** Where the circle is at this angle: its middle, and how far from there the camera is. */
  private spot(p: CarPhysics, angle: number): { x: number; z: number; r: number } {
    const o = this.circle;
    const [sx, cz] = [Math.sin(angle), Math.cos(angle)];
    const [x, z] = [p.x + Math.sin(p.yaw) * o.mid, p.z + Math.cos(p.yaw) * o.mid];
    const turned = angle - p.yaw;
    let free = 1 / Math.hypot(Math.cos(turned) / o.along, Math.sin(turned) / o.beside);
    for (let r = 3; r <= free + 0.6; r += 0.4)
      if (this.blocked(x + sx * r, z + cz * r, p.level)) {
        free = Math.max(o.near, r - 0.8);
        break;
      }
    return { x, z, r: free };
  }
  private free(p: CarPhysics, angle: number): boolean {
    const { x, z, r } = this.spot(p, angle);
    return !this.touches(x + Math.sin(angle) * r, z + Math.cos(angle) * r, p.level);
  }
  /** Starts near the present angle, on a part of the circle that is free for a good while. */
  private start(p: CarPhysics): void {
    const n = 72;
    const step = (Math.PI * 2) / n;
    const open = Array.from({ length: n }, (_, i) => this.free(p, this.angle + i * step));
    const reach = (i: number, way: number): number => {
      let k = 0;
      while (k < 12 && open[(i + way * (k + 1) + n) % n]) k++;
      return k;
    };
    let [best, at] = [-Infinity, 0];
    open.forEach((ok, i) => {
      const score = reach(i, 1) + reach(i, -1) - Math.min(i, n - i) * 0.8;
      if (ok && score > best) [best, at] = [score, i];
    });
    this.angle += at * step;
    this.round = this.spot(p, this.angle).r;
  }
  /** Goes on along the circle, and back again where a tree or a lamp is in the way. */
  private circleOn(dt: number, p: CarPhysics): void {
    if (this.moved) this.start(p);
    this.moved = false;
    if (!this.free(p, this.angle + this.way * 0.13)) this.way = this.free(p, this.angle - this.way * 0.13) ? -this.way : 0;
    else if (!this.way) this.way = 1;
    this.turn += (this.way * 0.11 - this.turn) * damp(2.5, dt);
    this.angle += dt * this.turn;
  }

  /** Moves the camera to its place for parking: behind and above, in line with the bay, whichever way the car points. */
  private above(dt: number, p: CarPhysics, back: boolean): void {
    if (this.bay) this.lot = this.bay;
    const { x, z, yaw } = this.lot;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const along = (p.x - x) * s + (p.z - z) * c;
    const left = (p.x - x) * c - (p.z - z) * s;
    const near = this.bay && Math.abs(along) < 45 && Math.abs(left) < 12 && Math.cos(p.yaw - yaw) > 0.3;
    this.high += ((near ? 1 : 0) - this.high) * damp(1.8, dt);
    if (back || this.high < 0.002) return;
    const w = this.high * this.high * (3 - 2 * this.high);
    const beside = -4.2 + (left + 3) * 0.2;
    this.camera.position.lerp(this.at.set(x + s * (along - 14) + c * beside, 8 + p.level, z + c * (along - 14) - s * beside), w);
    this.look.lerp(this.at.set(p.x - s * 4, 0.4 + p.level, p.z - c * 4), w);
  }

  bump(strength: number): void {
    this.shake = Math.min(1, this.shake + strength * 0.07);
  }

  update(dt: number, p: CarPhysics, back: boolean, time: number, body: THREE.Object3D): void {
    const cam = this.camera;
    const v = p.speed;
    this.shake *= Math.exp(-dt * 5);
    const buzz = this.shake + Math.max(0, v - 30) * 0.0019;
    const wob = (k: number): number => Math.sin(time * 37.1 * k) * Math.sin(time * 23.3 * k + k) * buzz;
    let fov = 52;

    if (this.orbit) {
      const o = this.circle;
      this.circleOn(dt, p);
      const { x, z, r } = this.spot(p, this.angle);
      this.round += (r - this.round) * damp(4, dt);
      const tilt = p.gx * Math.sin(this.angle) + p.gz * Math.cos(this.angle);
      const h = o.up + 0.55 * Math.sin(this.angle * 0.7) + p.level + tilt * this.round;
      cam.position.set(x + Math.sin(this.angle) * this.round, h, z + Math.cos(this.angle) * this.round);
      cam.up.set(0, 1, 0);
      cam.lookAt(x, o.look + p.level, z);
      fov = o.fov;
    } else if (this.view === 'bonnet' || this.view === 'cockpit') {
      body.updateWorldMatrix(true, false);
      const inside = this.view === 'cockpit';
      const at = inside ? new THREE.Vector3(0, 0.98, 0.3) : new THREE.Vector3(0, ...this.front);
      cam.position.copy(at.applyMatrix4(body.matrixWorld));
      const q = body.getWorldQuaternion(new THREE.Quaternion());
      const turnIn = inside ? clamp(p.steer * 0.35, -0.2, 0.2) : 0;
      const e = new THREE.Euler(inside ? -0.1 : -0.07, Math.PI + turnIn + (back ? Math.PI : 0) - this.drag.x, 0, 'YXZ');
      cam.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(e));
      fov = inside ? 66 : 60 + clamp(v * 0.2, 0, 10);
    } else {
      // Look where the car is going more than where it points, so slides read well.
      const moving = v > 3 && p.forwardSpeed > 0;
      const heading = moving ? Math.atan2(p.vx, p.vz) : p.yaw;
      const slip = Math.atan2(Math.sin(heading - p.yaw), Math.cos(heading - p.yaw));
      const goal = p.yaw + slip * 0.55;
      const d = Math.atan2(Math.sin(goal - this.yaw), Math.cos(goal - this.yaw));
      this.yaw += d * damp(4.2 + v * 0.05, dt);
      if (performance.now() / 1000 - this.drag.at > 1.6) {
        this.drag.x *= Math.exp(-dt * 2.4);
        this.drag.y *= Math.exp(-dt * 2.4);
      }
      // The car pulls away from the camera when it speeds up, and comes closer under the brakes.
      this.lag += (clamp(p.accelLong * 0.078, -0.65, 0.9) - this.lag) * damp(3, dt);
      const to = this.view === 'far' ? this.far : this.chase;
      const want = to.back + this.lag + clamp(v * 0.022, 0, 1.4);
      const a = this.yaw + (back ? Math.PI : 0) - this.drag.x;
      const sx = Math.sin(a);
      const cz = Math.cos(a);
      // Pull in when a wall is behind the car.
      let free = want;
      for (let r = 2; r <= want + 0.4; r += 0.4)
        if (this.blocked(p.x - sx * r, p.z - cz * r, p.level)) {
          free = Math.max(2.4, r - 0.8);
          break;
        }
      this.dist += (free - this.dist) * damp(free < this.dist ? 14 : 3.5, dt);
      // On a hill the camera follows the slope, or it would look into the road or into the sky.
      const grade = p.gx * sx + p.gz * cz;
      const bounce = p.heave - p.level;
      const h = to.up + this.drag.y * 5 + p.level + bounce * 0.4 - grade * this.dist * 0.75;
      cam.position.set(p.x - sx * this.dist + wob(1.1) * 0.3, h + wob(1.3) * 0.25, p.z - cz * this.dist);
      this.look.set(p.x + sx * to.ahead, to.look + p.level + bounce * 0.5 + grade * to.ahead, p.z + cz * to.ahead);
      this.above(dt, p, back);
      cam.up.set(0, 1, 0);
      cam.lookAt(this.look);
      cam.rotateZ(clamp(-p.accelLat * 0.0016, -0.02, 0.02) + wob(0.9) * 0.02);
      fov = 54 + clamp((v - 6) * 0.44, 0, 24);
    }
    // On an upright phone, see at least as much to the sides as is needed to drive.
    if (cam.aspect < 1) fov = Math.max(fov, THREE.MathUtils.radToDeg(2 * Math.atan(0.42 / cam.aspect)));
    cam.fov += (fov - cam.fov) * damp(this.orbit ? 8 : 5, dt);
    // Behind the menu, the car stands to the right of the panel, or on narrow screens above the middle.
    const [w, h] = [innerWidth, innerHeight];
    if (this.orbit) cam.setViewOffset(w, h, w > 860 ? w * -0.17 : w > 640 ? w * -0.27 : 0, w > 640 ? 0 : h * 0.12, w, h);
    else if (cam.view?.enabled) cam.clearViewOffset();
    cam.near = this.view === 'cockpit' && !this.orbit ? 0.05 : 0.2;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
