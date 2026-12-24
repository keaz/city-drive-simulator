import * as THREE from 'three';
import { FIELD, shared, SKY } from '../core/light.ts';
import { OVERLAY, plain } from '../core/lit.ts';
import { clamp } from '../core/rng.ts';
import type { CarPhysics } from './physics.ts';

const MARKS = 1400;
const PUFFS = 160;

/** Black tyre marks on the road and smoke from sliding tyres. */
export class TyreEffects {
  readonly group = new THREE.Group();
  private readonly markPos = new Float32Array(MARKS * 12);
  private readonly markAlpha = new Float32Array(MARKS * 4);
  private readonly marks: THREE.BufferGeometry;
  private next = 0;
  private readonly last: ({ x: number; z: number; lx: number; lz: number; a: number } | null)[] = [null, null, null, null];
  /** How strongly each tyre marks the road. Smoothed, because slip jumps from frame to frame. */
  private readonly ink = [0, 0, 0, 0];
  private readonly puff = { pos: new Float32Array(PUFFS * 3), data: new Float32Array(PUFFS * 2) };
  private readonly puffs = Array.from({ length: PUFFS }, () => ({ vx: 0, vy: 0, vz: 0, age: 9, life: 1, a: 0 }));
  private readonly smoke: THREE.BufferGeometry;
  private at = 0;
  private due = 0;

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
    s.setAttribute('aD', new THREE.BufferAttribute(this.puff.data, 2).setUsage(THREE.DynamicDrawUsage));
    const smoke = new THREE.Points(
      s,
      plain(
        'smoke',
        // Lit once per puff, by the light of the place it hangs in.
        `attribute vec2 aD; varying vec2 vD; varying float vR; varying vec3 vL; uniform float uSize; ${SKY}${FIELD}
          void main(){ vD = aD; vR = fract(position.x * 7.3) * 6.28; Ambient a = ambientAt(position + vec3(0.0, 0.6, 0.0));
            vL = 0.5 * (ambientOn(a, vec3(0.0, 1.0, 0.0)) + uSunCol * 0.2 * smoothstep(-0.6, 0.6, position.y - sunHeight(position.xz)));
            vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = aD.y > 0.001 ? min(aD.x * uSize / -p.z, 420.0) : 0.0; }`,
        `varying vec2 vD; varying float vR; varying vec3 vL; uniform float uNight;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
          void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0; float k = n(q * 5.0 + vR * 3.0) * 0.6 + n(q * 11.0 + vR) * 0.4;
            gl_FragColor = vec4(vL + vec3(0.075, 0.06, 0.05) * uNight, smoothstep(1.0, 0.1, d) * (0.35 + 0.65 * k) * vD.y); }`,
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

  update(dt: number, p: CarPhysics): void {
    const s = Math.sin(p.yaw);
    const c = Math.cos(p.yaw);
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
      const now = { x, z, lx: dz * half, lz: -dx * half, a };
      if (l && len < 3) {
        const k = this.next * 12;
        const y = w.ground + 0.012;
        this.markPos.set([l.x + l.lx, y, l.z + l.lz, l.x - l.lx, y, l.z - l.lz, x - now.lx, y, z - now.lz, x + now.lx, y, z + now.lz], k);
        this.markAlpha.set([l.a, l.a, a, a], this.next * 4);
        this.next = (this.next + 1) % MARKS;
        this.marks.getAttribute('position').needsUpdate = true;
        this.marks.getAttribute('aA').needsUpdate = true;
      }
      this.last[i] = now;
      this.due += dt * clamp((w.slip - 1.3) * 36, 0, 36);
      if (i > 1 && this.due > 1) {
        this.due = 0;
        const q = this.puffs[this.at]!;
        this.puff.pos.set([x, 0.18 + w.ground, z], this.at * 3);
        Object.assign(q, { vx: p.vx * 0.22 + (Math.random() - 0.5), vy: 0.5 + Math.random() * 0.5, vz: p.vz * 0.22 + (Math.random() - 0.5), age: 0, life: 0.9 + Math.random() * 0.9, a: 0.3 * Math.min(1, a * 2.2) });
        this.at = (this.at + 1) % PUFFS;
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
      this.puff.data[i * 2] = 0.6 + 2.6 * t;
      this.puff.data[i * 2 + 1] = t < 1 ? q.a * Math.min(1, t * 8) * (1 - t) : 0;
    });
    this.smoke.getAttribute('position').needsUpdate = true;
    this.smoke.getAttribute('aD').needsUpdate = true;
  }
}
