import * as THREE from 'three';
import { SMALL } from '../core/layers.ts';
import { OVERLAY, plain } from '../core/lit.ts';
import type { Store } from './progress.ts';

const KEY = 'city-drive-ghost-';
/** Notes per second of the drive. */
const RATE = 10;

/** The best race so far drives along as a car of light. */
export class Ghost {
  readonly mesh: THREE.Mesh;
  private readonly shape: () => THREE.BufferGeometry;
  private readonly store: Store | null;
  private ready = false;
  /** x and z in 2 cm and the direction in thousandths, one after the other. */
  private best: number[] = [];
  private now: number[] = [];
  private id = '';

  /** The shape is only put together when it is needed for the first time. */
  constructor(shape: () => THREE.BufferGeometry, store: Store | null) {
    this.shape = shape;
    this.store = store;
    const none = new THREE.BufferGeometry();
    none.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    none.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    this.mesh = new THREE.Mesh(
      none,
      plain(
        'ghost',
        'varying vec3 vN, vV; varying float vFar; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vN = mat3(modelMatrix) * normal; vV = cameraPosition - w.xyz; vFar = length(vV); gl_Position = projectionMatrix * viewMatrix * w; }',
        `varying vec3 vN, vV; varying float vFar; uniform float uNight;
          void main(){ float edge = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.6);
            gl_FragColor = vec4(vec3(0.3, 0.72, 1.0) * mix(2.4, 1.3, uNight), (0.1 + 0.6 * edge) * smoothstep(3.0, 9.0, vFar)); }`,
        OVERLAY,
      ),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.layers.set(SMALL);
  }

  /** Height of the road, for something that is at about height `y`. */
  ground: (x: number, z: number, y: number) => number = () => 0;
  private level = 0;

  /** Before a race: gets the best run ready and starts new notes. */
  begin(id: string, level = 0): void {
    this.level = level;
    this.id = id;
    this.now = [];
    this.best = [];
    try {
      const v = JSON.parse(this.store?.getItem(KEY + id) ?? '[]') as unknown;
      if (Array.isArray(v) && v.length % 3 === 0 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) this.best = v as number[];
    } catch {
      // Then there is no ghost.
    }
    if (this.best.length && !this.ready) {
      this.ready = true;
      this.mesh.geometry.dispose();
      this.mesh.geometry = this.shape();
    }
    this.show(0);
  }
  step(time: number, car: { x: number; z: number; yaw: number }): void {
    if (time * RATE >= this.now.length / 3) this.now.push(Math.round(car.x * 50), Math.round(car.z * 50), Math.round(Math.atan2(Math.sin(car.yaw), Math.cos(car.yaw)) * 1000));
    this.show(time);
  }
  /** Forgets what was noted after this time: the driver went back to it. */
  cut(time: number): void {
    this.now.length = Math.min(this.now.length, Math.ceil(time * RATE) * 3);
  }
  private show(time: number): void {
    const last = this.best.length / 3 - 1;
    const k = time * RATE;
    this.mesh.visible = last > 0 && k < last;
    if (!this.mesh.visible) return;
    const i = Math.floor(k);
    const f = k - i;
    const v = (n: number, j: number): number => this.best[(i + j) * 3 + n]!;
    const turned = (v(2, 1) - v(2, 0)) / 1000;
    const [x, z] = [(v(0, 0) + (v(0, 1) - v(0, 0)) * f) / 50, (v(1, 0) + (v(1, 1) - v(1, 0)) * f) / 50];
    this.level = this.ground(x, z, this.level + 0.5);
    this.mesh.position.set(x, this.level, z);
    this.mesh.rotation.y = v(2, 0) / 1000 + Math.atan2(Math.sin(turned), Math.cos(turned)) * f;
  }
  hide(): void {
    this.mesh.visible = false;
  }
  /** Another vehicle: its shape is put together before the next race. */
  renew(): void {
    this.ready = false;
  }
  /** This run was the best: it becomes the ghost. */
  keep(): void {
    try {
      this.store?.setItem(KEY + this.id, JSON.stringify(this.now));
    } catch {
      // No room or no storage: the race works without a ghost.
    }
  }
}
