import { CORNER, type CityLayout, type Road } from './layout.ts';

/** Travel directions: +z, +x, -z, -x. */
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
  /** Start point on the road's middle line, then unit vectors forwards and to the left. */
  x: number;
  z: number;
  fx: number;
  fz: number;
  lx: number;
  lz: number;
  len: number;
  from: { i: number; j: number };
  to: { i: number; j: number };
}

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
          });
        }
      }
  };
  run(c.xRoads, c.zRoads);
  run(c.zRoads, c.xRoads);
  return out;
}

export const at = (p: Piece, s: number, left: number): { x: number; z: number } => ({
  x: p.x + p.fx * s + p.lx * left,
  z: p.z + p.fz * s + p.lz * left,
});

export type Lamp = 'red' | 'ready' | 'green' | 'amber';
const GREEN = 13;
const AMBER = 2.2;
const CLEAR = 1.8;
const HALF = GREEN + AMBER + CLEAR;

/** What a signal shows. Roads along z and roads along x take turns. */
export function signal(i: number, j: number, dir: number, time: number): Lamp {
  const t = (((time + (i * 7.3 + j * 11.9)) % (HALF * 2)) + (dir % 2) * HALF) % (HALF * 2);
  if (t < GREEN) return 'green';
  if (t < GREEN + AMBER) return 'amber';
  return t > HALF * 2 - 1.2 ? 'ready' : 'red';
}
