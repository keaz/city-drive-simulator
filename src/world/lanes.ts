import { clamp } from '../core/rng.ts';
import { CORNER, type CityLayout, type Road } from './layout.ts';
import type { Path } from './path.ts';

/** Travel directions: +z, +x, -z, -x. Outside the centre only their turn at the signals counts: even or odd. */
export const DIRS = [
  { x: 0, z: 1 },
  { x: 1, z: 0 },
  { x: 0, z: -1 },
  { x: -1, z: 0 },
] as const;

/** One side of a street between two junctions, seen by somebody driving along it. */
export interface Piece {
  road: Road;
  dir: 0 | 1 | 2 | 3;
  /** Start point on the road's middle line, then unit vectors forwards and to the left, there. */
  x: number;
  z: number;
  fx: number;
  fz: number;
  lx: number;
  lz: number;
  len: number;
  from: { i: number; j: number };
  to: { i: number; j: number };
  /** The way it goes at its end. */
  ex: number;
  ez: number;
  /** Outside the centre: the line it follows, and the distance over the junction at its end. */
  path?: Path;
  across?: number;
  /** The same street in the other direction. Motorways and ramps have none. */
  twin?: Piece;
  /** Its cars let those of this other piece go first where both come together. */
  yields?: Piece;
}
/** `j` of a junction without signals. The centre counts from 0. */
export const FREE = -1;

export function buildPieces(c: CityLayout): Piece[] {
  const out: Piece[] = [];
  const run = (roads: readonly Road[], cross: readonly Road[]): void => {
    for (const r of roads)
      for (let k = 0; k < cross.length - 1; k++) {
        const a = cross[k]!;
        const b = cross[k + 1]!;
        const s0 = a.pos + a.half + CORNER;
        const s1 = b.pos - b.half - CORNER;
        const z = r.axis === 'z';
        for (const sign of [1, -1]) {
          const dir = (z ? (sign > 0 ? 0 : 2) : sign > 0 ? 1 : 3) as Piece['dir'];
          const f = DIRS[dir];
          const s = sign > 0 ? s0 : s1;
          const lo = z ? { i: r.index, j: k } : { i: k, j: r.index };
          const hi = z ? { i: r.index, j: k + 1 } : { i: k + 1, j: r.index };
          out.push({
            road: r,
            dir,
            x: z ? r.pos : s,
            z: z ? s : r.pos,
            fx: f.x,
            fz: f.z,
            lx: f.z,
            lz: -f.x,
            len: s1 - s0,
            from: sign > 0 ? lo : hi,
            to: sign > 0 ? hi : lo,
            ex: f.x,
            ez: f.z,
          });
        }
        const [a1, b1] = out.slice(-2) as [Piece, Piece];
        a1.twin = b1;
        b1.twin = a1;
      }
  };
  run(c.xRoads, c.zRoads);
  run(c.zRoads, c.xRoads);
  return out;
}

/** A place on the street, with its height, the driving direction and how steeply it climbs. */
export interface Place {
  x: number;
  y: number;
  z: number;
  yaw: number;
  grade: number;
}
export function at(p: Piece, s: number, left: number): Place {
  if (p.path) {
    const q = p.path.at(s);
    return { x: q.x + q.fz * left, y: q.y, z: q.z - q.fx * left, yaw: Math.atan2(q.fx, q.fz), grade: q.grade };
  }
  return { x: p.x + p.fx * s + p.lx * left, y: 0, z: p.z + p.fz * s + p.lz * left, yaw: Math.atan2(p.fx, p.fz), grade: 0 };
}
/** The other way round: how far along the street a point is, and how far to the left. */
export function on(p: Piece, x: number, z: number): { s: number; left: number } {
  const [dx, dz] = [x - p.x, z - p.z];
  if (!p.path) return { s: dx * p.fx + dz * p.fz, left: dx * p.lx + dz * p.lz };
  const q = p.path.near(x, z);
  if (q.d <= 0) return { s: dx * p.fx + dz * p.fz, left: dx * p.lx + dz * p.lz };
  if (q.d >= p.len) {
    const e = p.path.at(p.len);
    return { s: p.len + (x - e.x) * p.ex + (z - e.z) * p.ez, left: (x - e.x) * p.ez - (z - e.z) * p.ex };
  }
  return { s: q.d, left: q.left };
}
/** Is this street surely further away than `r`? */
export const beyond = (p: Piece, x: number, z: number, r: number): boolean => {
  const b = p.path?.box;
  return !!b && (x < b.x0 - r || x > b.x1 + r || z < b.z0 - r || z > b.z1 + r);
};

/** Left, right or ahead from the end of one street into the start of another. */
export function bend(p: Piece, q: Piece): 'left' | 'right' | 'ahead' {
  if (p.ex * q.fx + p.ez * q.fz > 0.8) return 'ahead';
  return p.ex * q.lx + p.ez * q.lz < 0 ? 'left' : 'right';
}
/** The point where a turning car's curve has its corner. */
export function corner(a: { x: number; z: number }, p: Piece, c: { x: number; z: number }, q: Piece): { x: number; z: number } {
  const cross = p.ex * q.fz - p.ez * q.fx;
  const mid = { x: (a.x + c.x) / 2, z: (a.z + c.z) / 2 };
  if (Math.abs(cross) < 0.35) return mid;
  const t = clamp(((c.x - a.x) * q.fz - (c.z - a.z) * q.fx) / cross, 0, 60);
  return { x: a.x + p.ex * t, z: a.z + p.ez * t };
}

export type Lamp = 'red' | 'ready' | 'green' | 'amber';
const GREEN = 13;
const AMBER = 2.2;
const CLEAR = 1.8;
const HALF = GREEN + AMBER + CLEAR;

/** What a signal shows. Roads along z and roads along x take turns. */
export function signal(i: number, j: number, dir: number, time: number): Lamp {
  if (j === FREE) return 'green';
  const t = (((time + (i * 7.3 + j * 11.9)) % (HALF * 2)) + (dir % 2) * HALF) % (HALF * 2);
  if (t < GREEN) return 'green';
  if (t < GREEN + AMBER) return 'amber';
  return t > HALF * 2 - 1.2 ? 'ready' : 'red';
}
