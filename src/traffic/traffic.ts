import * as THREE from 'three';
import { clamp, Rng } from '../core/rng.ts';
import { shared } from '../core/materials.ts';
import { boxPoints, overlap } from '../world/colliders.ts';
import type { ParkedSpot } from '../world/furniture.ts';
import { at, signal, type Piece } from '../world/lanes.ts';
import { STOP_LINE, type CityLayout } from '../world/layout.ts';
import type { CarPhysics } from '../vehicle/physics.ts';
import { CarFleet, MODELS, wheelMesh, wheelSpots, type ModelSpec } from './carModels.ts';

// Traffic that keeps its distance, obeys the signals, gives way when turning across the road,
// and reacts to the player: it brakes behind you, waits, sounds its horn and gets shoved in a crash.

interface Turn {
  kind: 'left' | 'right' | 'ahead';
  to: Lane;
  // Bezier corners and length.
  a: readonly [number, number];
  b: readonly [number, number];
  c: readonly [number, number];
  len: number;
}
interface Lane {
  piece: Piece;
  offset: number; // metres left of the road's middle
  index: number;
  len: number;
  limit: number;
  cars: Car[]; // front car first
  turns: Turn[];
  opposite: Lane[];
}
interface Car {
  spec: ModelSpec;
  slot: number; // place in its fleet
  color: THREE.Color;
  lane: Lane;
  s: number;
  v: number;
  accel: number;
  turn: Turn | null; // chosen at the start of each street
  crossing: boolean; // inside the junction
  t: number; // metres into the turn
  eager: number;
  spin: number;
  x: number;
  z: number;
  yaw: number;
  bend: number;
  // Knocked off course by a crash.
  ox: number;
  oz: number;
  oyaw: number;
  pvx: number;
  pvz: number;
  pw: number;
  stunned: number;
  waiting: number;
  braking: boolean;
}

const MAX = 90;
const RANGE = 330;
const PARKED_RANGE = 190;

export interface TrafficEvents {
  crash: (speed: number) => void;
  horn: (x: number, z: number) => void;
}

export class Traffic {
  readonly group = new THREE.Group();
  private readonly lanes: Lane[] = [];
  private readonly cars: Car[] = [];
  private readonly fleets = new Map<ModelSpec, CarFleet>();
  private readonly wheels: THREE.InstancedMesh;
  private readonly parkedWheels: THREE.InstancedMesh;
  private readonly glow: THREE.InstancedMesh;
  private readonly parked: { spec: ModelSpec; fleet: CarFleet; color: THREE.Color; x: number; z: number; yaw: number; vx: number; vz: number; w: number }[] = [];
  private readonly rng = new Rng(12);
  private readonly drawnAt = new THREE.Vector2(1e6, 0);
  target = 64;

  constructor(pieces: readonly Piece[], layout: CityLayout, parking: readonly ParkedSpot[]) {
    void layout;
    this.buildLanes(pieces);
    // Parked cars first: they fill the first slots of each fleet.
    const kinds = MODELS.filter((m) => m.kind < 2 && m.name !== 'taxi');
    const plan = parking.map((p) => ({ p, spec: this.pickModel(kinds) }));
    for (const spec of MODELS) {
      const still = plan.filter((q) => q.spec === spec);
      if (still.length === 0) continue;
      const fleet = new CarFleet(spec, still.length, true);
      for (const { p } of still)
        this.parked.push({ spec, fleet, color: new THREE.Color(this.rng.pick(spec.colors)), x: p.x, z: p.z, yaw: p.yaw, vx: 0, vz: 0, w: 0 });
      fleet.body.setColorAt(0, new THREE.Color());
      this.group.add(fleet.group);
    }
    this.parkedWheels = wheelMesh(this.parked.length * 4, true);
    this.group.add(this.parkedWheels);
    for (const spec of MODELS) {
      const fleet = new CarFleet(spec, MAX, true);
      fleet.body.count = 0;
      this.fleets.set(spec, fleet);
      this.group.add(fleet.group);
      for (let i = 0; i < MAX; i++) fleet.body.setColorAt(i, new THREE.Color(1, 1, 1));
    }
    this.wheels = wheelMesh(MAX * 4, true);
    this.group.add(this.wheels);

    // Headlights on the road ahead of each car at night.
    this.glow = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(7, 15).rotateX(-Math.PI / 2).translate(0, 0, 9.2),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uNight: shared.uNight },
        vertexShader: 'varying vec2 vP; void main(){ vP = vec2(position.x, position.z - 1.7); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec2 vP; uniform float uNight; void main(){ float d = vP.y / 15.0; float w = 0.5 + d * 2.4;
          float k = exp(-pow(vP.x / w, 2.0)) * smoothstep(0.0, 0.16, d) * pow(1.0 - clamp(d, 0.0, 1.0), 1.6); gl_FragColor = vec4(vec3(1.0, 0.9, 0.72) * k * 0.17 * uNight, 1.0); }`,
      }),
      MAX,
    );
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 2;
    this.group.add(this.glow);
  }

  private pickModel(list: readonly ModelSpec[]): ModelSpec {
    let r = this.rng.next() * list.reduce((a, m) => a + m.share, 0);
    for (const m of list) if ((r -= m.share) <= 0) return m;
    return list[0]!;
  }

  private buildLanes(pieces: readonly Piece[]): void {
    for (const p of pieces)
      p.road.lanes.forEach((offset, index) =>
        this.lanes.push({ piece: p, offset, index, len: p.len, limit: p.road.kind === 'avenue' ? 13.6 : 9.4, cars: [], turns: [], opposite: [] }),
      );
    for (const l of this.lanes) {
      const p = l.piece;
      l.opposite = this.lanes.filter((o) => o.piece.to.i === p.to.i && o.piece.to.j === p.to.j && o.piece.dir === (p.dir + 2) % 4);
      for (const m of this.lanes) {
        const q = m.piece;
        if (q.from.i !== p.to.i || q.from.j !== p.to.j || q.dir === (p.dir + 2) % 4) continue;
        // Directions run +z, +x, -z, -x: one step on is a right turn seen from above with y up.
        const cross = p.fx * q.lx + p.fz * q.lz; // < 0 when the new street leads to the left
        const kind: Turn['kind'] = q.dir === p.dir ? 'ahead' : cross < 0 ? 'left' : 'right';
        const wide = p.road.lanes.length > 1;
        if (kind === 'ahead' && m.index !== l.index) continue;
        if (kind === 'left' && ((wide && l.index !== 0) || m.index !== 0)) continue;
        if (kind === 'right' && ((wide && l.index !== 1) || m.index !== q.road.lanes.length - 1)) continue;
        const a = at(p, p.len, l.offset);
        const c = at(q, 0, m.offset);
        const b = kind === 'ahead' ? { x: (a.x + c.x) / 2, z: (a.z + c.z) / 2 } : p.fx !== 0 ? { x: c.x, z: a.z } : { x: a.x, z: c.z };
        const t: Turn = { kind, to: m, a: [a.x, a.z], b: [b.x, b.z], c: [c.x, c.z], len: 0 };
        let last: readonly [number, number] = t.a;
        for (let i = 1; i <= 16; i++) {
          const e = bezier(t, i / 16);
          t.len += Math.hypot(e[0] - last[0], e[1] - last[1]);
          last = e;
        }
        l.turns.push(t);
      }
    }
  }

  private choose(l: Lane): Turn | null {
    if (l.turns.length === 0) return null;
    const w = l.turns.map((t) => (t.kind === 'ahead' ? 1 : t.kind === 'left' ? 0.42 : 0.24));
    let r = this.rng.next() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < w.length; i++) if ((r -= w[i]!) <= 0) return l.turns[i]!;
    return l.turns[0]!;
  }

  /** Adds cars out of sight, or anywhere on the first call. */
  private spawn(px: number, pz: number, first: boolean, view: THREE.Vector3): void {
    for (let tries = 0; tries < (first ? 900 : 4) && this.cars.length < this.target; tries++) {
      const l = this.rng.pick(this.lanes);
      const s = this.rng.range(8, l.len - 14);
      const p = at(l.piece, s, l.offset);
      const d = Math.hypot(p.x - px, p.z - pz);
      const seen = (p.x - px) * view.x + (p.z - pz) * view.z > 0;
      if (d > RANGE - 20 || d < (first ? 16 : seen ? 230 : 90)) continue;
      const spec = this.pickModel(MODELS);
      if (spec.kind === 2 && (l.piece.road.kind !== 'avenue' || l.index !== 0)) continue;
      if (l.cars.some((c) => Math.abs(c.s - s) < 9 + (c.spec.length + spec.length) / 2)) continue;
      const used = new Set(this.cars.filter((c) => c.spec === spec).map((c) => c.slot));
      let slot = 0;
      while (used.has(slot)) slot++;
      const turn = this.choose(l);
      const car: Car = {
        spec, slot, lane: l, s, turn,
        color: new THREE.Color(this.rng.pick(spec.colors)),
        v: l.limit * 0.6, accel: 0, crossing: false, t: 0,
        eager: this.rng.range(0.86, 1.12), spin: 0, x: p.x, z: p.z, yaw: Math.atan2(l.piece.fx, l.piece.fz), bend: 0,
        ox: 0, oz: 0, oyaw: 0, pvx: 0, pvz: 0, pw: 0, stunned: 0, waiting: 0, braking: false,
      };
      this.fleets.get(spec)!.body.setColorAt(slot, car.color);
      this.fleets.get(spec)!.body.instanceColor!.needsUpdate = true;
      this.cars.push(car);
      l.cars.push(car);
      l.cars.sort((a, b) => b.s - a.s);
    }
  }

  clear(): void {
    for (const c of this.cars) c.lane.cars.length = 0;
    for (const l of this.lanes) l.cars.length = 0;
    this.cars.length = 0;
  }

  /** Clears the road around a point, so the player never starts inside a car. */
  clearNear(x: number, z: number, r: number): void {
    for (const c of [...this.cars]) if (Math.hypot(c.x - x, c.z - z) < r) this.remove(c);
  }

  private remove(c: Car): void {
    this.cars.splice(this.cars.indexOf(c), 1);
    const i = c.lane.cars.indexOf(c);
    if (i >= 0) c.lane.cars.splice(i, 1);
  }

  /** Free distance and speed of whatever is in front. */
  private ahead(c: Car, time: number, player: CarPhysics): [gap: number, speed: number] {
    let gap = 200;
    let speed = c.v;
    const half = c.spec.length / 2;
    const take = (g: number, v: number): void => {
      if (g < gap) {
        gap = g;
        speed = v;
      }
    };
    const l = c.lane;
    if (!c.crossing) {
      const i = l.cars.indexOf(c);
      const lead = i > 0 ? l.cars[i - 1] : undefined;
      if (lead) take(lead.s - c.s - half - lead.spec.length / 2, lead.v);
      const line = l.len - STOP_LINE - 0.7 - c.s - half;
      if (line > -0.6 && !this.mayGo(c, time, line)) take(Math.max(line, 0), 0);
    }
    const t = c.turn;
    if (t && (c.crossing || c.s + half > l.len - STOP_LINE - 8)) {
      const done = c.crossing ? c.t : c.s - l.len;
      for (const o of this.cars)
        if (o !== c && o.crossing && o.turn && o.lane.piece.to.i === l.piece.to.i && o.lane.piece.to.j === l.piece.to.j) {
          if (o.turn === t || (o.turn.to === t.to && o.t / o.turn.len > c.t / t.len)) {
            const g = o.t - done - half - o.spec.length / 2;
            if (o.t > done) take(g, o.v);
          }
        }
      const last = t.to.cars[t.to.cars.length - 1];
      if (last) take(t.len - done + last.s - half - last.spec.length / 2, last.v);
    }
    // The player, wherever they are: anything in the strip of road this car is about to use.
    const fx = Math.sin(c.yaw + c.bend * 0.6);
    const fz = Math.cos(c.yaw + c.bend * 0.6);
    const dx = player.x - c.x;
    const dz = player.z - c.z;
    const f = dx * fx + dz * fz;
    const side = Math.abs(dx * fz - dz * fx);
    const turned = Math.abs(Math.sin(player.yaw - c.yaw));
    const wide = c.spec.width / 2 + 1.0 + turned * 1.1 + 0.25;
    if (f > 0 && f < 60 && side < wide) take(f - half - 2.2 + turned * 1.1, Math.max(0, player.vx * fx + player.vz * fz));
    return [gap, speed];
  }

  private mayGo(c: Car, time: number, line: number): boolean {
    const p = c.lane.piece;
    const lamp = signal(p.to.i, p.to.j, p.dir, time);
    if (lamp === 'amber') return line < (c.v * c.v) / 6.5 - 1;
    if (lamp !== 'green' || !c.turn) return false;
    if (line > 14) return true;
    // Never enter a junction that cannot be left again.
    const last = c.turn.to.cars[c.turn.to.cars.length - 1];
    if (last && last.s - last.spec.length / 2 < c.spec.length + 3 && last.v < 3) return false;
    if (c.turn.kind === 'right')
      for (const o of c.lane.opposite)
        for (const q of o.cars) if (q.turn?.kind !== 'right' && o.len - q.s < 30 && (q.v > 1.5 || o.len - q.s < 14)) return false;
    if (c.turn.kind === 'right')
      for (const q of this.cars)
        if (q.crossing && c.lane.opposite.includes(q.lane) && q.turn?.kind !== 'right' && q.t < (q.turn?.len ?? 0) * 0.75) return false;
    return true;
  }

  update(dt: number, time: number, player: CarPhysics, view: THREE.Vector3, events: TrafficEvents, first = false): void {
    for (const c of [...this.cars]) if (Math.hypot(c.x - player.x, c.z - player.z) > RANGE) this.remove(c);
    while (this.cars.length > this.target) this.remove(this.cars[this.cars.length - 1]!);
    this.spawn(player.x, player.z, first, view);

    for (const c of this.cars) {
      if (c.stunned > 0) {
        c.stunned -= dt;
        c.v = 0;
        c.accel = 0;
      } else {
        const l = c.lane;
        const [gap, lead] = this.ahead(c, time, player);
        let want = l.limit * c.eager;
        if (c.turn && c.turn.kind !== 'ahead') {
          const slow = c.turn.kind === 'left' ? 4.6 : 6.4;
          const d = c.crossing ? 0 : Math.max(0, l.len - c.s - 2);
          want = Math.min(want, Math.sqrt(slow * slow + 2 * 1.9 * d));
        }
        const dv = c.v - lead;
        const near = 2.1 + Math.max(0, c.v * 1.15 + (c.v * dv) / (2 * Math.sqrt(1.7 * 2.6)));
        const a = 1.9 * c.eager * (1 - Math.pow(c.v / Math.max(want, 0.5), 4) - Math.pow(near / Math.max(gap, 0.15), 2));
        c.accel += (clamp(a, -8.5, 2.2) - c.accel) * Math.min(1, dt * 9);
        c.v = Math.max(0, c.v + c.accel * dt);
        if (gap < 0.4) c.v = 0;
        const blocked = c.v < 0.3 && Math.hypot(player.x - c.x, player.z - c.z) < 13 && gap < 6 && player.speed < 1;
        const go = signal(l.piece.to.i, l.piece.to.j, l.piece.dir, time) === 'green' || l.len - c.s > 25;
        c.waiting = blocked && go ? c.waiting + dt : 0;
        if (c.waiting > 4.5) {
          c.waiting = -this.rng.range(3, 9);
          events.horn(c.x, c.z);
        }
      }
      c.braking = c.accel < -0.7 || c.v < 0.2;
      const step = c.v * dt;
      c.spin += step / c.spec.wheel;
      if (c.crossing && c.turn) {
        c.t += step;
        if (c.t >= c.turn.len) {
          const l = c.turn.to;
          c.s = c.t - c.turn.len;
          c.lane = l;
          l.cars.push(c);
          c.crossing = false;
          c.t = 0;
          c.turn = this.choose(l);
        }
      } else {
        c.s += step;
        if (c.s >= c.lane.len && c.turn) {
          c.lane.cars.splice(c.lane.cars.indexOf(c), 1);
          c.crossing = true;
          c.t = c.s - c.lane.len;
        }
      }
      this.pose(c, dt);
    }
    this.hit(player, dt, events);
    this.draw(time);
  }

  private pose(c: Car, dt: number): void {
    let x: number, z: number, yaw: number;
    if (c.crossing && c.turn) {
      const k = clamp(c.t / c.turn.len, 0, 1);
      const p = bezier(c.turn, k);
      const q = bezier(c.turn, Math.min(1, k + 0.03));
      const r = bezier(c.turn, Math.max(0, k - 0.03));
      [x, z] = p;
      yaw = Math.atan2(q[0] - r[0], q[1] - r[1]);
      const out = Math.atan2(c.turn.to.piece.fx, c.turn.to.piece.fz);
      const rest = Math.atan2(Math.sin(out - yaw), Math.cos(out - yaw));
      c.bend += (clamp(rest * 0.6, -0.5, 0.5) - c.bend) * Math.min(1, dt * 5);
    } else {
      const p = at(c.lane.piece, c.s, c.lane.offset);
      [x, z] = [p.x, p.z];
      yaw = Math.atan2(c.lane.piece.fx, c.lane.piece.fz);
      c.bend *= Math.exp(-dt * 5);
    }
    if (c.pvx || c.pvz || c.pw) {
      c.ox += c.pvx * dt;
      c.oz += c.pvz * dt;
      c.oyaw += c.pw * dt;
      const v = Math.hypot(c.pvx, c.pvz);
      const k = v > 0 ? Math.max(0, v - 7.5 * dt) / v : 0;
      c.pvx *= k;
      c.pvz *= k;
      c.pw *= Math.exp(-dt * (v < 1 ? 7 : 2.2));
      if (Math.abs(c.pw) < 0.01 && k === 0) c.pw = 0;
    } else if (c.v > 0.2 && (c.ox || c.oz || c.oyaw)) {
      // Drive back into the lane.
      const k = Math.exp(-c.v * dt * 0.16);
      c.ox *= k;
      c.oz *= k;
      c.oyaw = Math.atan2(Math.sin(c.oyaw), Math.cos(c.oyaw)) * k;
      if (Math.hypot(c.ox, c.oz) < 0.01) c.ox = c.oz = c.oyaw = 0;
    }
    c.x = x + c.ox;
    c.z = z + c.oz;
    c.yaw = yaw + c.oyaw;
  }

  /** Crashes between the player and other cars. Both get pushed. */
  private hit(p: CarPhysics, dt: number, events: TrafficEvents): void {
    const me = (): ReturnType<typeof boxPoints> => boxPoints(p.x + Math.sin(p.yaw) * 0.1, p.z + Math.cos(p.yaw) * 0.1, p.yaw, 1.04, 2.16);
    const push = (o: { x: number; z: number; yaw: number }, spec: ModelSpec, v: readonly [number, number], shove: (dx: number, dz: number, vx: number, vz: number, w: number) => void): void => {
      if (Math.abs(o.x - p.x) > 9 || Math.abs(o.z - p.z) > 9) return;
      const c = overlap(me(), boxPoints(o.x, o.z, o.yaw, spec.width / 2, spec.length / 2 - 0.05));
      if (!c) return;
      const share = spec.kind === 2 ? 0.95 : 0.6;
      p.x += c.nx * c.depth * share;
      p.z += c.nz * c.depth * share;
      const hard = p.impact(c.nx, c.nz, c.px, c.pz, v[0] * c.nx + v[1] * c.nz, share);
      const dv = hard * (1 - share) * 1.5;
      const rx = c.px - o.x;
      const rz = c.pz - o.z;
      shove(-c.nx * c.depth * (1 - share), -c.nz * c.depth * (1 - share), -c.nx * dv, -c.nz * dv, clamp((rz * -c.nx - rx * -c.nz) * dv * 0.35, -2.5, 2.5));
      if (hard > 0.6) events.crash(hard);
    };
    for (const c of this.cars)
      push(c, c.spec, [Math.sin(c.yaw) * c.v + c.pvx, Math.cos(c.yaw) * c.v + c.pvz], (dx, dz, vx, vz, w) => {
        c.ox += dx;
        c.oz += dz;
        c.x += dx;
        c.z += dz;
        c.pvx += vx;
        c.pvz += vz;
        c.pw += w;
        if (Math.hypot(vx, vz) > 0.25) {
          c.stunned = Math.max(c.stunned, 1.6 + Math.hypot(vx, vz) * 0.35);
          c.v *= 0.3;
        }
      });
    let moved = false;
    for (const c of this.parked) {
      push(c, c.spec, [c.vx, c.vz], (dx, dz, vx, vz, w) => {
        c.x += dx;
        c.z += dz;
        c.vx += vx;
        c.vz += vz;
        c.w += w;
      });
      if (c.vx || c.vz || c.w) {
        c.x += c.vx * dt;
        c.z += c.vz * dt;
        c.yaw += c.w * dt;
        const v = Math.hypot(c.vx, c.vz);
        const k = v > 0 ? Math.max(0, v - 8 * dt) / v : 0;
        c.vx *= k;
        c.vz *= k;
        c.w = k === 0 && Math.abs(c.w) < 0.02 ? 0 : c.w * Math.exp(-dt * (v < 1 ? 8 : 2.5));
        moved = true;
      }
    }
    if (moved || Math.hypot(p.x - this.drawnAt.x, p.z - this.drawnAt.y) > 12) this.drawParked(p);
  }

  /** Fills the fleets with the parked cars near the player; the rest are too far off to see. */
  private drawParked(p: CarPhysics): void {
    this.drawnAt.set(p.x, p.z);
    const used = new Map<CarFleet, number>();
    let n = 0;
    for (const c of this.parked) {
      if (!used.has(c.fleet)) used.set(c.fleet, 0);
      if (Math.hypot(c.x - p.x, c.z - p.z) > PARKED_RANGE) continue;
      const slot = used.get(c.fleet)!;
      used.set(c.fleet, slot + 1);
      car.makeRotationY(c.yaw).setPosition(c.x, 0, c.z);
      c.fleet.body.setMatrixAt(slot, car);
      c.fleet.body.setColorAt(slot, c.color);
      for (const w of wheelSpots(c.spec)) this.parkedWheels.setMatrixAt(n++, wheelAt(car, c.spec, w, 0, 0));
    }
    for (const [f, k] of used) {
      f.body.count = k;
      f.body.visible = k > 0;
      f.body.instanceMatrix.needsUpdate = true;
      f.body.instanceColor!.needsUpdate = true;
    }
    this.parkedWheels.count = n;
    this.parkedWheels.instanceMatrix.needsUpdate = true;
  }

  private draw(time: number): void {
    const top = new Map<ModelSpec, number>();
    let n = 0;
    let lit = 0;
    const night = shared.uNight.value > 0.02;
    const hidden = tmp.makeScale(0, 0, 0);
    for (const f of this.fleets.values()) for (let i = 0; i < f.body.count; i++) f.body.setMatrixAt(i, hidden);
    for (const c of this.cars) {
      const f = this.fleets.get(c.spec)!;
      car.makeRotationFromEuler(tilt.set(clamp(-c.accel * 0.0035, -0.012, 0.022), c.yaw, clamp(c.bend * c.v * 0.006, -0.03, 0.03), 'YXZ')).setPosition(c.x, 0, c.z);
      f.body.setMatrixAt(c.slot, car);
      const turning = c.turn && c.turn.kind !== 'ahead' && (c.crossing || c.lane.len - c.s < 45);
      const blink = turning && (time + c.slot * 0.31) % 0.86 < 0.45 ? (c.turn!.kind === 'left' ? 1 : -1) : 0;
      f.lamps.setXYZ(c.slot, c.braking ? 1 : 0, blink, 1);
      top.set(c.spec, Math.max(top.get(c.spec) ?? 0, c.slot + 1));
      car.makeRotationY(c.yaw).setPosition(c.x, 0, c.z);
      for (const w of wheelSpots(c.spec)) this.wheels.setMatrixAt(n++, wheelAt(car, c.spec, w, c.spin, w.front ? c.bend * 0.75 : 0));
      if (night) this.glow.setMatrixAt(lit++, tmp.makeTranslation(0, 0.03, c.spec.length / 2 - 0.4).premultiply(car));
    }
    for (const [spec, f] of this.fleets) {
      f.body.count = top.get(spec) ?? 0;
      f.body.visible = f.body.count > 0;
      f.body.instanceMatrix.needsUpdate = true;
      f.lamps.needsUpdate = true;
    }
    this.wheels.count = n;
    this.wheels.instanceMatrix.needsUpdate = true;
    this.glow.count = lit;
    this.glow.visible = lit > 0;
    this.glow.instanceMatrix.needsUpdate = true;
  }

  /** Positions for the map. */
  *positions(): Generator<{ x: number; z: number }> {
    for (const c of this.cars) yield c;
  }
  get count(): number {
    return this.cars.length;
  }
  /** Checks used by the tests: cars that overlap one another. */
  overlaps(): number {
    let n = 0;
    for (let i = 0; i < this.cars.length; i++)
      for (let j = i + 1; j < this.cars.length; j++) {
        const a = this.cars[i]!;
        const b = this.cars[j]!;
        if (Math.hypot(a.x - b.x, a.z - b.z) > 14) continue;
        if (overlap(boxPoints(a.x, a.z, a.yaw, a.spec.width / 2, a.spec.length / 2), boxPoints(b.x, b.z, b.yaw, b.spec.width / 2, b.spec.length / 2))) n++;
      }
    return n;
  }
  get meanSpeed(): number {
    return this.cars.reduce((a, c) => a + c.v, 0) / Math.max(1, this.cars.length);
  }
}

const car = new THREE.Matrix4();
const tmp = new THREE.Matrix4();
const tilt = new THREE.Euler();
const wheelM = new THREE.Matrix4();
const e1 = new THREE.Euler();

function wheelAt(base: THREE.Matrix4, m: ModelSpec, w: { x: number; z: number }, spin: number, steer: number): THREE.Matrix4 {
  // The rim faces outwards, so wheels on the right are turned round.
  const flip = w.x < 0;
  wheelM.makeRotationFromEuler(e1.set((flip ? -1 : 1) * (spin % (Math.PI * 2)), steer + (flip ? Math.PI : 0), 0, 'YXZ'));
  wheelM.scale(scale.setScalar(m.wheel)).setPosition(w.x, m.wheel, w.z);
  return wheelM.premultiply(base);
}
const scale = new THREE.Vector3();

function bezier(t: Turn, k: number): readonly [number, number] {
  const u = 1 - k;
  return [u * u * t.a[0] + 2 * u * k * t.b[0] + k * k * t.c[0], u * u * t.a[1] + 2 * u * k * t.b[1] + k * k * t.c[1]];
}
