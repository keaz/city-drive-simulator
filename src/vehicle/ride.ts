import * as THREE from 'three';
import type { CarPhysics } from './physics.ts';

/** What the driver and the lamps are doing. */
export interface Signals {
  night: number;
  /** 1 left, -1 right, 0 off. */
  indicator: number;
  /** Siren lamps or warning lamps are flashing. */
  flash: boolean;
  time: number;
}

interface Wheel {
  pivot: THREE.Group;
  spin: THREE.Group;
}

/** A vehicle to drive, as it is shown: the body on its springs and the wheels below it. */
export abstract class Ride {
  /** Sits on the ground below the centre of mass. */
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly now = new THREE.Matrix4();
  readonly before = new THREE.Matrix4();
  /** Front left, front right, then the ones behind. */
  protected readonly wheels: Wheel[] = [];
  /** Meshes that make up the outside. */
  protected readonly skin: THREE.Mesh[] = [];

  constructor() {
    this.root.add(this.body);
  }

  abstract sync(p: CarPhysics, s: Signals): void;

  protected wheel(at: THREE.Vector3): Wheel {
    const w = { pivot: new THREE.Group(), spin: new THREE.Group() };
    w.pivot.position.copy(at);
    w.pivot.add(w.spin);
    this.root.add(w.pivot);
    this.wheels.push(w);
    return w;
  }

  /** Moves body and wheels to where the physics says. */
  protected pose(p: CarPhysics): void {
    this.before.copy(this.now);
    const [climb, bank] = [Math.atan(p.climb), Math.atan(p.bank)];
    this.root.position.set(p.x, p.level, p.z);
    this.root.rotation.set(-climb, p.yaw, bank, 'YXZ');
    this.body.position.y = p.heave - p.level;
    this.body.rotation.set(p.pitch + climb, 0, bank - p.roll);
    this.wheels.forEach((w, i) => {
      const s = p.wheels[i < 4 ? i : i - 2]!; // a second axle at the back turns with the first
      w.pivot.position.y = p.spec.radius + s.ground - p.plane(s);
      w.pivot.rotation.y = i < 2 ? p.steer : 0;
      w.spin.rotation.x = s.angle % (Math.PI * 2);
    });
    this.root.updateMatrixWorld();
    this.now.copy(this.root.matrixWorld);
  }

  /** The outside as one shape, for the ghost in races. */
  shell(): THREE.BufferGeometry {
    this.root.updateMatrixWorld(true);
    const back = this.root.matrixWorld.clone().invert();
    const at = new THREE.Matrix4();
    const turned = new THREE.Matrix3();
    const v = new THREE.Vector3();
    const pos: number[] = [];
    const normal: number[] = [];
    const index: number[] = [];
    for (const m of this.skin) {
      const g = m.geometry as THREE.BufferGeometry;
      const [p, n] = [g.getAttribute('position'), g.getAttribute('normal')];
      const base = pos.length / 3;
      at.multiplyMatrices(back, m.matrixWorld);
      turned.getNormalMatrix(at);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(at);
        pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(n, i).applyMatrix3(turned).normalize();
        normal.push(v.x, v.y, v.z);
      }
      for (let i = 0; i < g.index!.count; i++) index.push(base + g.index!.getX(i));
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    out.setIndex(index);
    return out;
  }
}
