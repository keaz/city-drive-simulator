import * as THREE from 'three';
import { clamp, Rng } from '../core/rng.ts';
import type { CarPhysics } from '../vehicle/physics.ts';
import type { ColliderMap } from '../world/colliders.ts';
import { at, bend, beyond, type Piece } from '../world/lanes.ts';
import { KERB_H } from '../world/layout.ts';
import { FIGURES } from './figures.ts';

// People on the pavements. They walk round the blocks of the centre and up and down the streets outside it, alone or
// in pairs. They never step on the road, and they get out of the way of the player's car in time: nobody is ever hit.

interface Person {
  who: number;
  tone: THREE.Color;
  /** Beside and behind the middle of their party, m. */
  side: number;
  behind: number;
  phase: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** How far they have stepped aside. */
  ox: number;
  oz: number;
  /** 1 while they stand. */
  still: number;
}
interface Party {
  piece: Piece;
  /** Metres along the street, and which way they go. */
  s: number;
  way: 1 | -1;
  /** From the middle of the road, m. */
  left: number;
  pace: number;
  /** On the way round a corner: the next street and how far they have come, m. */
  round: { to: Piece; t: number; len: number } | null;
  /** They stand and talk, or look into a window. */
  stay: boolean;
  people: Person[];
}

const RANGE = 150;
/** Kept free round a person, m. */
const ROOM = 0.45;
const TONES = [0xffffff, 0xd8d2c4, 0x9fb0c8, 0xc79a86, 0x8d9a7c, 0x6f747c, 0xe0c790, 0xb7a3bd, 0x54627a];

export class People {
  readonly parties: Party[] = [];
  /** How many there should be. */
  target = 60;
  private readonly pieces: Piece[];
  private readonly walls: ColliderMap;
  private readonly rng = new Rng(29);
  private readonly free = new Map<Piece, number[]>();
  private near: { pieces: Piece[]; sums: number[]; x: number; z: number } = { pieces: [], sums: [], x: Infinity, z: 0 };

  constructor(pieces: readonly Piece[], walls: ColliderMap) {
    this.pieces = pieces.filter((p) => p.road.walk > 1.4 && p.len > 20);
    this.walls = walls;
  }

  get count(): number {
    return this.parties.reduce((n, p) => n + p.people.length, 0);
  }

  /** Where one can walk along this street without running into lamps, trees and benches, m from the middle of the road. */
  private lines(p: Piece): number[] {
    const known = this.free.get(p);
    if (known) return known;
    const list: { left: number; hits: number }[] = [];
    for (let d = 0.8; d <= p.road.walk - 0.5; d += 0.3) {
      let hits = 0;
      for (let s = 1; s < p.len; s += 1.5) if (this.taken(p, s, p.road.half + d)) hits++;
      list.push({ left: p.road.half + d, hits });
    }
    const least = Math.min(...list.map((l) => l.hits));
    const good = list.filter((l) => l.hits <= least).map((l) => l.left);
    this.free.set(p, good);
    return good;
  }
  private taken(p: Piece, s: number, left: number): boolean {
    const q = at(p, s, left);
    for (const c of this.walls.near(q.x, q.z, 1)) {
      if ((c.low ?? -Infinity) > q.y + 1.5 || (c.high ?? Infinity) < q.y + 0.3) continue;
      if (c.kind === 'post' ? Math.hypot(c.x - q.x, c.z - q.z) < c.r + 0.35 : reach(c.points, q.x, q.z) < 0.35) return true;
    }
    return false;
  }

  private spawn(px: number, pz: number, first: boolean, view: { x: number; z: number }): void {
    const n = this.near;
    if (Math.hypot(n.x - px, n.z - pz) > 30) {
      let sum = 0;
      const pieces = this.pieces.filter((p) => !beyond(p, px, pz, RANGE) && (p.path || Math.hypot(p.x - px, p.z - pz) < RANGE + 130));
      // Fewer among the family houses and along the big roads outside.
      this.near = { pieces, sums: pieces.map((p) => (sum += p.len * (!p.path ? 1 : p.road.kind === 'street' ? 1.2 : 0.3))), x: px, z: pz };
    }
    const { pieces, sums } = this.near;
    const wanted = Math.min(this.target, (sums.at(-1) ?? 0) / 22);
    for (let tries = 0; tries < (first ? 500 : 6) && this.count < wanted; tries++) {
      const r = this.rng.next() * (sums.at(-1) ?? 0);
      const piece = pieces[sums.findIndex((v) => v >= r)];
      if (!piece) return;
      const s = this.rng.range(4, piece.len - 4);
      const way = this.rng.chance(0.5) ? 1 : -1;
      const lines = this.lines(piece);
      if (!lines.length) continue;
      const stay = this.rng.chance(0.16);
      // Those who go one way keep to one side.
      const left = stay ? lines.at(-1)! : lines[Math.floor(lines.length * (way > 0 ? this.rng.range(0, 0.4) : this.rng.range(0.6, 0.999)))]!;
      const q = at(piece, s, left);
      const [dx, dz] = [q.x - px, q.z - pz];
      const d = Math.hypot(dx, dz);
      if (d > RANGE || (stay && this.taken(piece, s, left))) continue;
      if (!first && d < (dx * view.x + dz * view.z < 0 ? 30 : 95)) continue;
      if (this.parties.some((o) => o.people.some((m) => Math.hypot(m.x - q.x, m.z - q.z) < 2.2))) continue;
      this.parties.push(this.party(piece, s, way, left, stay));
    }
  }

  private party(piece: Piece, s: number, way: 1 | -1, left: number, stay: boolean): Party {
    const { rng } = this;
    const child = rng.chance(0.2);
    const pair = child || stay || rng.chance(0.25);
    const one = (who: number, side: number, behind: number): Person => ({ who, tone: new THREE.Color(rng.pick(TONES)), side, behind, phase: rng.next(), x: 0, y: 0, z: 0, yaw: NaN, ox: 0, oz: 0, still: stay ? 1 : 0 });
    const a = rng.int(0, 5);
    // The second one walks beside the first where that line is clear as well, otherwise behind.
    const beside = this.lines(piece).map((l) => l - left).find((d) => Math.abs(d) > 0.55 && Math.abs(d) < 0.95);
    const people = [one(a, 0, 0)];
    if (pair) people.push(one(child ? rng.int(6, 7) : (a + rng.int(1, 5)) % 6, beside ?? 0, beside ? rng.range(0, 0.15) : 0.9));
    const p: Party = { piece, s, way, left, pace: child ? rng.range(1, 1.15) : rng.range(1.2, 1.6), round: null, stay, people };
    this.place(p, 0, null);
    return p;
  }

  /** The street round the corner on the same pavement. Only the centre has corners that fit. */
  private onwards(p: Party): Piece | null {
    if (p.piece.path) return null;
    const same = (a: { i: number; j: number }, b: { i: number; j: number }): boolean => a.i === b.i && a.j === b.j;
    return this.pieces.find((q) => !q.path && (p.way > 0 ? same(q.from, p.piece.to) && bend(p.piece, q) === 'left' : same(q.to, p.piece.from) && bend(q, p.piece) === 'left')) ?? null;
  }

  update(dt: number, car: CarPhysics, view: { x: number; z: number }, first = false): void {
    for (let i = this.parties.length - 1; i >= 0; i--) {
      const m = this.parties[i]!.people[0]!;
      if (Math.hypot(m.x - car.x, m.z - car.z) > RANGE + 20) this.parties.splice(i, 1);
    }
    this.spawn(car.x, car.z, first, view);
    for (const p of [...this.parties]) {
      if (!p.stay) this.walk(p, dt);
      if (!this.place(p, dt, car)) this.parties.splice(this.parties.indexOf(p), 1);
    }
  }

  private walk(p: Party, dt: number): void {
    let step = p.pace * dt;
    // Nobody walks through somebody slower.
    for (const o of this.parties) {
      if (o === p || o.piece !== p.piece || Math.abs(o.left - p.left) > 0.7 || o.way !== p.way) continue;
      const gap = (o.s - p.s) * p.way;
      if (gap > 0 && gap < 1.7) step = Math.min(step, o.stay ? step : o.pace * dt * 0.95);
    }
    if (p.round) {
      p.round.t += step;
      if (p.round.t < p.round.len) return;
      p.piece = p.round.to;
      p.left = this.goal.get(p)!;
      p.s = p.way > 0 ? 0 : p.piece.len;
      p.round = null;
      return;
    }
    p.s += step * p.way;
    const end = p.piece.path ? 3 : 0;
    if (p.s > end && p.s < p.piece.len - end) return;
    const to = this.onwards(p);
    if (to) {
      const lines = this.lines(to);
      const d = p.left - p.piece.road.half;
      const left = lines.reduce((a, b) => (Math.abs(b - to.road.half - d) < Math.abs(a - to.road.half - d) ? b : a), lines[0]!);
      const [a, c] = [at(p.piece, p.way > 0 ? p.piece.len : 0, p.left), at(to, p.way > 0 ? 0 : to.len, left)];
      p.round = { to, t: 0, len: Math.hypot(a.x - c.x, a.z - c.z) * 1.12 };
      this.goal.set(p, left);
      return;
    }
    p.s = clamp(p.s, end, p.piece.len - end);
    p.way = p.way > 0 ? -1 : 1;
  }
  /** Where a party walks in the street after the corner. */
  private readonly goal = new WeakMap<Party, number>();

  /** Works out where everybody of a party is. False if there is no room left for one of them. */
  private place(p: Party, dt: number, car: CarPhysics | null): boolean {
    for (const m of p.people) {
      let q: { x: number; y: number; z: number; yaw: number };
      if (p.round) {
        const { to, t, len } = p.round;
        const next = this.goal.get(p)! + m.side;
        const [a, c] = [at(p.piece, p.way > 0 ? p.piece.len : 0, p.left + m.side), at(to, p.way > 0 ? 0 : to.len, next)];
        // The corner lies where both pavement lines meet.
        const u = (c.x - a.x) * p.piece.fx + (c.z - a.z) * p.piece.fz;
        const [bx, bz] = [a.x + p.piece.fx * u, a.z + p.piece.fz * u];
        const k = clamp((t - m.behind) / len, 0, 1);
        const [w0, w1, w2] = [(1 - k) * (1 - k), 2 * k * (1 - k), k * k];
        q = { x: a.x * w0 + bx * w1 + c.x * w2, y: a.y, z: a.z * w0 + bz * w1 + c.z * w2, yaw: 0 };
        q.yaw = Math.atan2((bx - a.x) * (1 - k) + (c.x - bx) * k, (bz - a.z) * (1 - k) + (c.z - bz) * k);
      } else {
        q = at(p.piece, clamp(p.s - m.behind * p.way, 0, p.piece.len), p.left + m.side);
        if (p.way < 0) q.yaw += Math.PI;
        // Two who stand turn towards each other, and a little towards the street.
        if (p.stay) q.yaw += Math.PI / 2 + (m === p.people[0] ? -0.35 : Math.PI + 0.35);
      }
      const [wasX, wasZ] = [m.x, m.z];
      if (car) this.dodge(m, q, dt, car);
      m.x = q.x + m.ox;
      m.y = q.y + KERB_H;
      m.z = q.z + m.oz;
      if (Number.isNaN(m.yaw)) {
        m.yaw = q.yaw;
        continue;
      }
      if (dt <= 0) continue;
      const gone = Math.hypot(m.x - wasX, m.z - wasZ);
      const speed = gone / dt;
      // They look where they go; when they step aside quickly, that is sideways.
      const aim = speed > 0.5 && speed < 9 && Math.hypot(m.ox, m.oz) > 0.05 ? Math.atan2(m.x - wasX, m.z - wasZ) : q.yaw;
      m.yaw += Math.atan2(Math.sin(aim - m.yaw), Math.cos(aim - m.yaw)) * Math.min(1, dt * 7);
      m.phase += Math.min(gone, 0.12) / FIGURES[m.who]!.step;
      m.still += clamp((speed < 0.25 ? 1 : 0) - m.still, -dt * 5, dt * 5);
      if (car && Math.hypot(m.ox, m.oz) > 0.3 && this.walls.solid(m.x, m.z, m.y)) return false;
    }
    return true;
  }

  /** Steps out of the way of the car, and goes back when it has passed. */
  private dodge(m: Person, q: { x: number; y: number; z: number }, dt: number, car: CarPhysics): void {
    const { half, long, mid } = car.spec.shape;
    const [fx, fz] = [Math.sin(car.yaw), Math.cos(car.yaw)];
    const look = (): { a: number; b: number } => {
      const [dx, dz] = [q.x + m.ox - car.x - fx * mid, q.z + m.oz - car.z - fz * mid];
      return { a: dx * fx + dz * fz, b: dx * fz - dz * fx };
    };
    let { a, b } = look();
    if (Math.abs(a) > 45 || Math.abs(b) > 45 || Math.abs(q.y - car.level) > 3) {
      m.ox = m.oz = 0;
      return;
    }
    const v = car.vx * fx + car.vz * fz;
    const [back, front] = [long + ROOM + Math.max(0.8, -v * 1.5), long + ROOM + Math.max(0.8, v * 1.5)];
    const wide = half + ROOM + 0.35;
    if (a > -back && a < front && Math.abs(b) < wide) {
      const way = b >= 0 ? 1 : -1;
      const push = Math.min(wide - Math.abs(b), dt * 4.2) * way;
      m.ox += fz * push;
      m.oz -= fx * push;
    } else {
      // Back to the pavement line, unless the car is still there.
      const far = Math.hypot(m.ox, m.oz);
      if (far > 0) {
        const k = Math.max(0, far - dt * 1.1) / far;
        const [ox, oz] = [m.ox, m.oz];
        m.ox *= k;
        m.oz *= k;
        ({ a, b } = look());
        if (a > -back && a < front && Math.abs(b) < wide) [m.ox, m.oz] = [ox, oz];
      }
    }
    // Whatever happens, the car never touches them.
    ({ a, b } = look());
    if (Math.abs(a) < long + ROOM && Math.abs(b) < half + ROOM) {
      const push = (half + ROOM + 0.01 - Math.abs(b)) * (b >= 0 ? 1 : -1);
      m.ox += fz * push;
      m.oz -= fx * push;
    }
  }
}

/** Distance from a point to a convex outline, 0 inside. */
function reach(points: readonly (readonly [number, number])[], x: number, z: number): number {
  let best = Infinity;
  let inside = true;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!;
    const [ex, ez] = [q[0] - p[0], q[1] - p[1]];
    const [dx, dz] = [x - p[0], z - p[1]];
    if (-ez * dx + ex * dz > 0) inside = false;
    const k = clamp((dx * ex + dz * ez) / (ex * ex + ez * ez || 1), 0, 1);
    best = Math.min(best, Math.hypot(dx - ex * k, dz - ez * k));
  });
  return inside ? 0 : best;
}
