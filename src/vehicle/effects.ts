import * as THREE from 'three';
import { FIELD, shared, SKY } from '../core/light.ts';
import { OVERLAY, plain } from '../core/lit.ts';
import { clamp } from '../core/rng.ts';
import type { CarPhysics } from './physics.ts';

const MARKS = 1400;
const PUFFS = 640;
/** What a puff is made of. */
const SMOKE = 0;
const DUST = 1;
const SPRAY = 2;
/** Another car on the road, for the water it throws up. */
export interface Mover {
  x: number;
  y: number;
  z: number;
  yaw: number;
  v: number;
}

/** Black tyre marks on the road, smoke from sliding tyres, dust off the road and spray on wet roads. */
export class TyreEffects {
  readonly group = new THREE.Group();
  private readonly markPos = new Float32Array(MARKS * 12);
  private readonly markAlpha = new Float32Array(MARKS * 4);
  private readonly marks: THREE.BufferGeometry;
  private next = 0;
  private readonly last: ({ x: number; y: number; z: number; lx: number; lz: number; a: number } | null)[] = [null, null, null, null];
  /** How strongly each tyre marks the road. Smoothed, because slip jumps from frame to frame. */
  private readonly ink = [0, 0, 0, 0];
  private readonly puff = { pos: new Float32Array(PUFFS * 3), data: new Float32Array(PUFFS * 3) };
  private readonly puffs = Array.from({ length: PUFFS }, () => ({ vx: 0, vy: 0, vz: 0, age: 9, life: 1, a: 0, from: 0.6, grow: 2.6 }));
  private readonly smoke: THREE.BufferGeometry;
  private at = 0;
  private due = 0;
  private dust = 0;
  private spray = 0;
  private others = 0;

  constructor() {
    const g = (this.marks = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(this.markPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aA', new THREE.BufferAttribute(this.markAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < MARKS; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    g.setIndex(idx);
    const marks = new THREE.Mesh(
      g,
      plain(
        'marks',
        'attribute float aA; varying float vA; varying float vS; void main(){ vA = aA; int k = gl_VertexID % 4; vS = k == 0 || k == 3 ? 1.0 : -1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        // Soft edges, with the ribs of the tread between them.
        'varying float vA; varying float vS; void main(){ gl_FragColor = vec4(vec3(0.006), vA * smoothstep(1.0, 0.7, abs(vS)) * (0.82 + 0.18 * cos(vS * 15.7))); }',
        { ...OVERLAY, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
      ),
    );
    marks.frustumCulled = false;
    marks.renderOrder = 1;
    const s = (this.smoke = new THREE.BufferGeometry());
    s.setAttribute('position', new THREE.BufferAttribute(this.puff.pos, 3).setUsage(THREE.DynamicDrawUsage));
    s.setAttribute('aD', new THREE.BufferAttribute(this.puff.data, 3).setUsage(THREE.DynamicDrawUsage));
    const smoke = new THREE.Points(
      s,
      plain(
        'smoke',
        // Lit once per puff, by the light of the place it hangs in.
        `attribute vec3 aD; varying vec3 vD; varying float vR; varying vec3 vL; uniform float uSize; ${SKY}${FIELD}
          void main(){ vD = aD; vR = fract(position.x * 7.3) * 6.28; float low = position.y - groundAt(position.xz); Ambient a = ambientAt(vec3(position.x, low + 0.6, position.z));
            vL = 0.5 * (ambientOn(a, vec3(0.0, 1.0, 0.0)) + uSunCol * 0.2 * smoothstep(-0.6, 0.6, low - sunHeight(position.xz)));
            vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = aD.y > 0.001 ? min(aD.x * uSize / -p.z, 420.0) : 0.0; }`,
        `varying vec3 vD; varying float vR; varying vec3 vL; uniform float uLamps;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
          void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0; float k = n(q * 5.0 + vR * 3.0) * 0.6 + n(q * 11.0 + vR) * 0.4;
            // Smoke is grey, dust has the colour of dry earth, spray is a pale mist with a soft edge.
            vec3 tone = vD.z < 0.5 ? vec3(1.0) : vD.z < 1.5 ? vec3(1.05, 0.86, 0.6) : vec3(1.6, 1.66, 1.75);
            float body = vD.z < 1.5 ? 0.35 + 0.65 * k : 0.6 + 0.4 * k;
            gl_FragColor = vec4((vL + vec3(0.075, 0.06, 0.05) * uLamps) * tone, smoothstep(1.0, vD.z < 1.5 ? 0.1 : 0.0, d) * body * vD.y); }`,
        { ...OVERLAY, uniforms: { ...shared, uSize: { value: 700 } } },
      ),
    );
    smoke.frustumCulled = false;
    smoke.renderOrder = 6;
    this.group.add(marks, smoke);
  }

  /** Forget where the tyres were, after the car is put somewhere else. */
  lift(): void {
    this.last.fill(null);
    this.ink.fill(0);
  }

  private emit(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, a: number, from: number, grow: number): void {
    const q = this.puffs[this.at]!;
    this.puff.pos.set([x, y, z], this.at * 3);
    this.puff.data[this.at * 3 + 2] = kind;
    Object.assign(q, { vx, vy, vz, age: 0, life, a, from, grow });
    this.at = (this.at + 1) % PUFFS;
  }

  /** Water that the other cars near the player throw up on a wet road. */
  trail(dt: number, cars: Iterable<Mover>, p: CarPhysics, wet: number): void {
    if (wet < 0.05) return;
    this.others += dt;
    if (this.others < 0.09) return;
    const step = this.others;
    this.others = 0;
    for (const c of cars) {
      if (c.v < 8 || Math.abs(c.x - p.x) > 110 || Math.abs(c.z - p.z) > 110) continue;
      if (Math.random() > step * wet * Math.min(9, (c.v - 6) * 0.6)) continue;
      const [s, k] = [Math.sin(c.yaw), Math.cos(c.yaw)];
      const side = Math.random() < 0.5 ? 0.75 : -0.75;
      const r = (): number => Math.random() - 0.5;
      this.emit(SPRAY, c.x - s * 1.9 + k * side, c.y + 0.25, c.z - k * 1.9 - s * side, s * c.v * 0.4 + r() * 1.5, 0.9 + Math.random() * 1.1, k * c.v * 0.4 + r() * 1.5, 0.7 + Math.random() * 0.5, 0.5 * wet, 0.9, 4.2);
    }
  }

  /** `wet`: how much water lies on the road, 0 to 1. */
  update(dt: number, p: CarPhysics, wet = 0): void {
    const s = Math.sin(p.yaw);
    const c = Math.cos(p.yaw);
    const r = (): number => Math.random() - 0.5;
    const rear = (): { x: number; y: number; z: number } => {
      const w = p.wheels[2 + (Math.random() < 0.5 ? 0 : 1)]!;
      return { x: p.x + w.x * c + w.z * s, y: w.ground, z: p.z - w.x * s + w.z * c };
    };
    // Dry earth flies up behind the wheels off the road, more when they spin or slide.
    this.dust += dt * (1 - wet) * (p.soft > 0.5 && p.speed > 2.5 ? Math.min(34, p.speed * 0.9 + p.slide * 14) : 0);
    while (this.dust > 1) {
      this.dust -= 1;
      const q = rear();
      this.emit(DUST, q.x + r() * 0.3, q.y + 0.2, q.z + r() * 0.3, p.vx * 0.3 + r() * 1.6, 0.7 + Math.random() * 1.3, p.vz * 0.3 + r() * 1.6, 1.1 + Math.random() * 1.1, 0.34, 0.7, 4.2);
    }
    // On a wet road the tyres throw a mist behind the car.
    this.spray += dt * wet * (p.speed > 7 ? Math.min(26, (p.speed - 6) * 1.1) : 0);
    while (this.spray > 1) {
      this.spray -= 1;
      const q = rear();
      this.emit(SPRAY, q.x + r() * 0.2, q.y + 0.2, q.z + r() * 0.2, p.vx * 0.42 + r() * 1.8, 0.9 + Math.random() * 1.3, p.vz * 0.42 + r() * 1.8, 0.6 + Math.random() * 0.5, 0.55 * wet, 0.9, 4);
    }
    const half = p.spec.radius > 0.39 ? 0.18 : 0.13; // of a tyre
    p.wheels.forEach((w, i) => {
      const x = p.x + w.x * c + w.z * s;
      const z = p.z - w.x * s + w.z * c;
      const goal = p.speed > 1 ? clamp((w.slip - 1.05) * 0.55, 0, 0.62) : 0;
      const a = (this.ink[i]! += (goal - this.ink[i]!) * Math.min(1, dt * 9));
      const l = this.last[i];
      if (a < 0.015) {
        this.last[i] = null;
        return;
      }
      const len = l ? Math.hypot(x - l.x, z - l.z) : 1;
      if (l && len < 0.16) return;
      const dx = l ? (x - l.x) / len : s;
      const dz = l ? (z - l.z) / len : c;
      const now = { x, y: w.ground + 0.012, z, lx: dz * half, lz: -dx * half, a };
      if (l && len < 3) {
        const k = this.next * 12;
        this.markPos.set([l.x + l.lx, l.y, l.z + l.lz, l.x - l.lx, l.y, l.z - l.lz, x - now.lx, now.y, z - now.lz, x + now.lx, now.y, z + now.lz], k);
        this.markAlpha.set([l.a, l.a, a, a], this.next * 4);
        this.next = (this.next + 1) % MARKS;
        this.marks.getAttribute('position').needsUpdate = true;
        this.marks.getAttribute('aA').needsUpdate = true;
      }
      this.last[i] = now;
      this.due += dt * clamp((w.slip - 1.3) * 36, 0, 36);
      if (i > 1 && this.due > 1) {
        this.due = 0;
        this.emit(SMOKE, x, 0.18 + w.ground, z, p.vx * 0.22 + (Math.random() - 0.5), 0.5 + Math.random() * 0.5, p.vz * 0.22 + (Math.random() - 0.5), 0.9 + Math.random() * 0.9, 0.3 * Math.min(1, a * 2.2), 0.6, 2.6);
      }
    });
    this.puffs.forEach((q, i) => {
      q.age += dt;
      const t = q.age / q.life;
      const k = i * 3;
      const o = this.puff.pos;
      o[k] = o[k]! + q.vx * dt;
      o[k + 1] = o[k + 1]! + q.vy * dt;
      o[k + 2] = o[k + 2]! + q.vz * dt;
      q.vx *= 1 - dt * 1.6;
      q.vz *= 1 - dt * 1.6;
      this.puff.data[i * 3] = q.from + q.grow * t;
      this.puff.data[i * 3 + 1] = t < 1 ? q.a * Math.min(1, t * 8) * (1 - t) : 0;
    });
    this.smoke.getAttribute('position').needsUpdate = true;
    this.smoke.getAttribute('aD').needsUpdate = true;
  }
}
