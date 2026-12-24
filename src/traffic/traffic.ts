import * as THREE from 'three';
import { clamp, Rng } from '../core/rng.ts';
import { shared } from '../core/light.ts';
import { GLOW, plain } from '../core/lit.ts';
import { boxPoints, outline, overlap } from '../world/colliders.ts';
import type { ParkedSpot } from '../world/furniture.ts';
import { at, signal, type Piece } from '../world/lanes.ts';
import { STOP_LINE, type CityLayout } from '../world/layout.ts';
import type { CarPhysics } from '../vehicle/physics.ts';
import { CarFleet, MODELS, underAt, underMesh, Wheels, wheelSpots, type ModelSpec } from './carModels.ts';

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
  id: number;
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
  /** Metres to the left of the lane's middle, making room for a siren, and the turn of the car on its way there. */
  aside: number;
  veer: number;
}

const MAX = 90;
const RANGE = 330;
const PARKED_RANGE = 190;
/** Cars nearer than this are drawn in full detail, m. */
const CLOSE = 42;

interface Parked {
  spec: ModelSpec;
  color: THREE.Color;
  id: number;
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  w: number;
  /** Where it was parked. */
  spot: ParkedSpot;
  /** Where its body, its wheels and the dark patch under it are drawn. */
  at: THREE.Matrix4;
  wheels: THREE.Matrix4[];
  under: THREE.Matrix4;
}
/** Works out again where a parked car is drawn. */
function settle(c: Parked): void {
  c.at.makeRotationY(c.yaw).setPosition(c.x, 0, c.z);
  underAt(c.at, c.spec.width, c.spec.length, c.under);
  wheelSpots(c.spec).forEach((w, i) => c.wheels[i]!.copy(wheelAt(c.at, c.spec, w, 0, 0)));
}

export interface TrafficEvents {
  crash: (speed: number) => void;
  horn: (x: number, z: number) => void;
}

export class Traffic {
  readonly group = new THREE.Group();
  private readonly lanes: Lane[] = [];
  private readonly cars: Car[] = [];
  private readonly fleets = new Map<ModelSpec, CarFleet>();
  private readonly wheels: Wheels;
  private readonly glow: THREE.InstancedMesh;
  private readonly under: THREE.InstancedMesh;
  private readonly parked: Parked[] = [];
  private readonly rng = new Rng(12);
  private born = 0;
  target = 64;
  /** The player's siren is on. */
  siren = false;
  /** Seconds for which everybody still makes room: a siren that stands about is no longer in a hurry. */
  private rush = 0;
  private from: CarPhysics | null = null;

  constructor(pieces: readonly Piece[], layout: CityLayout, parking: readonly ParkedSpot[]) {
    void layout;
    this.buildLanes(pieces);
    const kinds = MODELS.filter((m) => m.kind < 2 && m.name !== 'taxi');
    for (const p of parking) {
      const spec = this.pickModel(kinds);
      const m = (): THREE.Matrix4 => new THREE.Matrix4();
      const c: Parked = { spec, color: new THREE.Color(this.rng.pick(spec.colors)), id: this.born++, x: p.x, z: p.z, yaw: p.yaw, vx: 0, vz: 0, w: 0, spot: p, at: m(), wheels: [m(), m(), m(), m()], under: m() };
      settle(c);
      this.parked.push(c);
    }
    for (const spec of MODELS) {
      const fleet = new CarFleet(spec, MAX + this.parked.filter((c) => c.spec === spec).length);
      this.fleets.set(spec, fleet);
      this.group.add(fleet.group);
    }
    this.wheels = new Wheels((MAX + this.parked.length) * 4);
    this.under = underMesh(MAX + this.parked.length);
    this.group.add(this.wheels.group, this.under);

    // Headlights on the road ahead of each car at night.
    this.glow = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(7, 15).rotateX(-Math.PI / 2).translate(0, 0, 9.2),
      plain(
        'beam',
        'varying vec2 vP; void main(){ vP = vec2(position.x, position.z - 1.7); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
        `varying vec2 vP; uniform float uNight; void main(){ float d = vP.y / 15.0; float w = 0.5 + d * 2.4;
          float k = exp(-pow(vP.x / w, 2.0)) * smoothstep(0.0, 0.16, d) * pow(1.0 - clamp(d, 0.0, 1.0), 1.6); gl_FragColor = vec4(vec3(1.0, 0.9, 0.72) * k * 0.17 * uNight, 0.0); }`,
        GLOW,
      ),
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
      const turn = this.choose(l);
      const car: Car = {
        spec, id: this.born++ % 4096, lane: l, s, turn,
        color: new THREE.Color(this.rng.pick(spec.colors)),
        v: l.limit * 0.6, accel: 0, crossing: false, t: 0,
        eager: this.rng.range(0.86, 1.12), spin: 0, x: p.x, z: p.z, yaw: Math.atan2(l.piece.fx, l.piece.fz), bend: 0,
        ox: 0, oz: 0, oyaw: 0, pvx: 0, pvz: 0, pw: 0, stunned: 0, waiting: 0, braking: false, aside: 0, veer: 0,
      };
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

  /** Does the player's vehicle stand in another car, parked or on the move? */
  touches(p: CarPhysics): boolean {
    const me = outline(p, p.spec.shape);
    return [...this.cars, ...this.parked].some((c) => Math.hypot(c.x - p.x, c.z - p.z) < 12 && overlap(me, boxPoints(c.x, c.z, c.yaw, c.spec.width / 2, c.spec.length / 2)));
  }

  /** Clears the road around a point, so the player never starts inside a car. */
  clearNear(x: number, z: number, r: number): void {
    for (const c of [...this.cars]) if (Math.hypot(c.x - x, c.z - z) < r) this.remove(c);
  }

  /** Puts parked cars that were pushed back into their bays. */
  tidy(x: number, z: number, r: number): void {
    for (const c of this.parked) {
      if (Math.hypot(c.x - x, c.z - z) > r) continue;
      Object.assign(c, { x: c.spot.x, z: c.spot.z, yaw: c.spot.yaw, vx: 0, vz: 0, w: 0 });
      settle(c);
    }
  }

  private remove(c: Car): void {
    this.cars.splice(this.cars.indexOf(c), 1);
    const i = c.lane.cars.indexOf(c);
    if (i >= 0) c.lane.cars.splice(i, 1);
  }

  setSiren(on: boolean): void {
    this.siren = on;
    this.rush = on ? 8 : 0;
  }
  /** How far to the left a car pulls over for the siren, m: away from the middle of its side of the road, or of a small street. */
  private room(c: Car): number {
    const p = this.from;
    if (!p || (c.crossing && c.turn?.kind !== 'ahead')) return 0;
    const { piece, index } = c.lane;
    const [dx, dz] = [p.x - c.x, p.z - c.z];
    const along = dx * piece.fx + dz * piece.fz; // negative while the siren comes from behind
    const same = Math.sin(p.yaw) * piece.fx + Math.cos(p.yaw) * piece.fz;
    const wide = piece.road.lanes.length > 1;
    const near = same > 0.5 ? along > -65 && along < 7 : !wide && same < -0.5 && along > -7 && along < 65;
    if (!near || Math.abs(dx * piece.lx + dz * piece.lz) > 8) return 0;
    const half = c.spec.width / 2;
    if (!wide) return 1.75 - half;
    return index === 0 ? 1.95 - half : half - 1.5;
  }
  /** Is the siren on its way to the junction at the end of this street, from another side? */
  private cutOff(p: Piece): boolean {
    const u = this.from;
    if (!u) return false;
    const [hx, hz] = [Math.sin(u.yaw), Math.cos(u.yaw)];
    if (hx * p.fx + hz * p.fz > 0.7) return false;
    const mid = at(p, p.len + p.road.half, 0);
    const [dx, dz] = [mid.x - u.x, mid.z - u.z];
    const d = Math.hypot(dx, dz);
    return d < 12 || (d < 75 && dx * hx + dz * hz > d * 0.6);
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
    const me = player.spec.shape;
    const dx = player.x + Math.sin(player.yaw) * me.mid - c.x;
    const dz = player.z + Math.cos(player.yaw) * me.mid - c.z;
    const f = dx * fx + dz * fz;
    const side = Math.abs(dx * fz - dz * fx);
    const [sin, cos] = [Math.abs(Math.sin(player.yaw - c.yaw)), Math.abs(Math.cos(player.yaw - c.yaw))];
    if (f > 0 && f < 60 && side < c.spec.width / 2 + cos * me.half + sin * me.long + 0.2) take(f - half - cos * me.long - sin * me.half, Math.max(0, player.vx * fx + player.vz * fz));
    return [gap, speed];
  }

  private mayGo(c: Car, time: number, line: number): boolean {
    const p = c.lane.piece;
    const lamp = signal(p.to.i, p.to.j, p.dir, time);
    if (lamp === 'amber') return line < (c.v * c.v) / 6.5 - 1;
    if (lamp !== 'green' || !c.turn) return false;
    if (line >= (c.v * c.v) / 6.5 - 1 && this.cutOff(p)) return false;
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
    // Too many cars: some of those that cannot be seen drive home.
    for (let i = this.cars.length - 1; i >= 0 && this.cars.length > this.target; i--) {
      const c = this.cars[i]!;
      const [dx, dz] = [c.x - player.x, c.z - player.z];
      const d = Math.hypot(dx, dz);
      if (d > 230 || (d > 45 && dx * view.x + dz * view.z < 0)) this.remove(c);
    }
    this.spawn(player.x, player.z, first, view);
    if (this.siren) this.rush = player.speed > 2 ? 8 : Math.max(0, this.rush - dt);
    this.from = this.rush > 0 ? player : null;

    for (const c of this.cars) {
      const room = this.room(c);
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
        if (room) want *= 0.4;
        const dv = c.v - lead;
        const near = (room ? 1.1 : 2.1) + Math.max(0, c.v * 1.15 + (c.v * dv) / (2 * Math.sqrt(1.7 * 2.6)));
        const a = 1.9 * c.eager * (1 - Math.pow(c.v / Math.max(want, 0.5), 4) - Math.pow(near / Math.max(gap, 0.15), 2));
        c.accel += (clamp(a, -8.5, 2.2) - c.accel) * Math.min(1, dt * 9);
        c.v = Math.max(0, c.v + c.accel * dt);
        if (gap < 0.4) c.v = 0;
        const blocked = c.v < 0.3 && Math.hypot(player.x - c.x, player.z - c.z) < 11 + player.spec.shape.long && gap < 6 && player.speed < 1;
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
      // Over to the side for the siren. The way back into the lane takes some driving.
      const rate = room ? Math.max(c.v * 0.28, 0.5) : Math.min(c.v * 0.12, 0.9);
      const move = clamp(room - c.aside, -rate * dt, rate * dt);
      c.aside += move;
      c.veer += (Math.atan2(move / dt, Math.max(c.v, 2.6)) - c.veer) * Math.min(1, dt * 4);
      this.pose(c, dt);
    }
    this.hit(player, dt, events);
    this.show(time, player, view);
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
    c.x = x + c.ox + Math.cos(yaw) * c.aside;
    c.z = z + c.oz - Math.sin(yaw) * c.aside;
    c.yaw = yaw + c.oyaw + c.veer;
  }

  /** Crashes between the player and other cars. Both get pushed. */
  private hit(p: CarPhysics, dt: number, events: TrafficEvents): void {
    const { shape, mass } = p.spec;
    const far = shape.long + 7;
    const push = (o: { x: number; z: number; yaw: number }, spec: ModelSpec, v: readonly [number, number], shove: (dx: number, dz: number, vx: number, vz: number, w: number) => void): void => {
      if (Math.abs(o.x - p.x) > far || Math.abs(o.z - p.z) > far) return;
      const c = overlap(outline(p, shape), boxPoints(o.x, o.z, o.yaw, spec.width / 2, spec.length / 2 - 0.05));
      if (!c) return;
      // The heavier one keeps going: a bus of the traffic weighs far more than the sports car, a fire truck more than any car.
      const weight = spec.kind === 2 ? 29000 : 2300;
      const share = weight / (weight + mass);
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
        settle(c);
      }
    }
  }

  /** Puts every car that can be seen into the pictures, except those nearer than `clear`. */
  show(time: number, eye: { x: number; z: number }, view: THREE.Vector3, clear = 0): void {
    for (const f of this.fleets.values()) f.begin();
    this.wheels.begin();
    let lit = 0;
    let k = 0;
    const night = shared.uNight.value > 0.02;
    const away = (c: { x: number; z: number }): number => {
      const [dx, dz] = [c.x - eye.x, c.z - eye.z];
      const d = Math.hypot(dx, dz);
      return d < clear || (d > CLOSE + 10 && dx * view.x + dz * view.z < -10) ? Infinity : d; // behind the camera
    };
    for (const c of this.parked) {
      const d = away(c);
      if (d > PARKED_RANGE) continue;
      this.fleets.get(c.spec)!.put(c.at, d < CLOSE, c.color, 0, 0, 0, c.id);
      for (const w of c.wheels) this.wheels.place(w, d < CLOSE);
      this.under.setMatrixAt(k++, c.under);
    }
    for (const c of this.cars) {
      const d = away(c);
      if (d === Infinity) continue;
      car.makeRotationFromEuler(tilt.set(clamp(-c.accel * 0.0035, -0.012, 0.022), c.yaw, clamp(c.bend * c.v * 0.006, -0.03, 0.03), 'YXZ')).setPosition(c.x, 0, c.z);
      const turning = c.turn && c.turn.kind !== 'ahead' && (c.crossing || c.lane.len - c.s < 45);
      const blink = turning && (time + c.id * 0.31) % 0.86 < 0.45 ? (c.turn!.kind === 'left' ? 1 : -1) : 0;
      this.fleets.get(c.spec)!.put(car, d < CLOSE, c.color, c.braking ? 1 : 0, blink, 1, c.id);
      car.makeRotationY(c.yaw).setPosition(c.x, 0, c.z);
      this.under.setMatrixAt(k++, underAt(car, c.spec.width, c.spec.length, tmp));
      for (const w of wheelSpots(c.spec)) this.wheels.place(wheelAt(car, c.spec, w, c.spin, w.front ? c.bend * 0.75 : 0), d < CLOSE);
      if (night) this.glow.setMatrixAt(lit++, tmp.makeTranslation(0, 0.03, c.spec.length / 2 - 0.4).premultiply(car));
    }
    for (const f of this.fleets.values()) f.end();
    this.wheels.end();
    this.under.count = k;
    this.under.instanceMatrix.needsUpdate = true;
    this.glow.count = lit;
    this.glow.visible = lit > 0;
    this.glow.instanceMatrix.needsUpdate = true;
  }

  /** The cars on the move, for the map and for close passes. */
  *positions(): Generator<Readonly<Pick<Car, 'x' | 'z' | 'yaw' | 'v' | 'spec'>>> {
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
