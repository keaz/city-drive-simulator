import * as THREE from 'three';
import { clamp, damp } from '../core/rng.ts';
import type { CarPhysics } from './physics.ts';

export type View = 'chase' | 'far' | 'bonnet' | 'cockpit';
const VIEWS: readonly View[] = ['chase', 'far', 'bonnet', 'cockpit'];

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
  private shake = 0;
  private readonly look = new THREE.Vector3();
  /** Is this point inside a building? Used to keep the camera out of walls. */
  blocked: (x: number, z: number) => boolean = () => false;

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
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]!;
    return this.view;
  }

  snap(p: CarPhysics): void {
    this.yaw = p.yaw;
    this.lag = 0;
    this.drag.x = this.drag.y = 0;
  }

  bump(strength: number): void {
    this.shake = Math.min(1, this.shake + strength * 0.07);
  }

  update(dt: number, p: CarPhysics, back: boolean, time: number, body: THREE.Object3D): void {
    const cam = this.camera;
    const v = p.speed;
    this.shake *= Math.exp(-dt * 5);
    const buzz = this.shake + Math.max(0, v - 38) * 0.0009;
    const wob = (k: number): number => Math.sin(time * 37.1 * k) * Math.sin(time * 23.3 * k + k) * buzz;
    let fov = 52;

    if (this.orbit) {
      this.angle += dt * 0.11;
      const r = 6.1;
      const h = 1.15 + 0.55 * Math.sin(this.angle * 0.7);
      cam.position.set(p.x + Math.sin(this.angle) * r, h, p.z + Math.cos(this.angle) * r);
      cam.up.set(0, 1, 0);
      cam.lookAt(p.x, 0.62, p.z);
      fov = 42;
    } else if (this.view === 'bonnet' || this.view === 'cockpit') {
      body.updateWorldMatrix(true, false);
      const inside = this.view === 'cockpit';
      const at = inside ? new THREE.Vector3(0, 0.98, 0.3) : new THREE.Vector3(0, 1.03, 1.5);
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
      this.lag += (clamp(p.accelLong * 0.055, -0.45, 0.6) - this.lag) * damp(3, dt);
      const far = this.view === 'far';
      const want = (far ? 8.6 : 5.5) + this.lag + clamp(v * 0.012, 0, 0.7);
      const a = this.yaw + (back ? Math.PI : 0) - this.drag.x;
      const sx = Math.sin(a);
      const cz = Math.cos(a);
      // Pull in when a wall is behind the car.
      let free = want;
      for (let r = 2; r <= want + 0.4; r += 0.4)
        if (this.blocked(p.x - sx * r, p.z - cz * r)) {
          free = Math.max(2.4, r - 0.8);
          break;
        }
      this.dist += (free - this.dist) * damp(free < this.dist ? 14 : 3.5, dt);
      const h = (far ? 2.75 : 1.72) + this.drag.y * 5 + p.heave * 0.4;
      cam.position.set(p.x - sx * this.dist + wob(1.1) * 0.3, h + wob(1.3) * 0.25, p.z - cz * this.dist);
      const ahead = far ? 3.4 : 2.6;
      this.look.set(p.x + sx * ahead, (far ? 0.95 : 1.02) + p.heave * 0.5, p.z + cz * ahead);
      cam.up.set(0, 1, 0);
      cam.lookAt(this.look);
      cam.rotateZ(clamp(-p.accelLat * 0.0016, -0.02, 0.02) + wob(0.9) * 0.02);
      fov = 54 + clamp((v - 8) * 0.36, 0, 17);
    }
    // On an upright phone, see at least as much to the sides as is needed to drive.
    if (cam.aspect < 1) fov = Math.max(fov, THREE.MathUtils.radToDeg(2 * Math.atan(0.42 / cam.aspect)));
    cam.fov += (fov - cam.fov) * damp(this.orbit ? 8 : 5, dt);
    // Behind the menu, the car stands to the right of the panel.
    if (this.orbit && innerWidth > 860) cam.setViewOffset(innerWidth, innerHeight, -innerWidth * 0.17, 0, innerWidth, innerHeight);
    else if (cam.view?.enabled) cam.clearViewOffset();
    cam.near = this.view === 'cockpit' && !this.orbit ? 0.05 : 0.2;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
