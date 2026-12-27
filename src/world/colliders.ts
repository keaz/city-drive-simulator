import type { P2 } from './geometry.ts';

export type Collider =
  | ({ kind: 'poly'; points: readonly P2[]; soft?: boolean } & Between)
  | ({ kind: 'post'; x: number; z: number; r: number } & Between);
/** From what height to what height it is solid. Without these numbers it always is. `rail`: low enough to look over. */
interface Between {
  low?: number;
  high?: number;
  rail?: boolean;
}
/** Can something that stands on a road at height `y` touch it? */
export const meets = (c: Between, y: number): boolean => (c.low ?? -Infinity) < y + 1.2 && (c.high ?? Infinity) > y + 0.25;

export interface Contact {
  nx: number;
  nz: number;
  depth: number;
  px: number;
  pz: number;
}

const CELL = 24;
/** Vehicles this far above or below each other never touch, m. */
export const APART = 3;

/** Everything solid in the city, filed in a grid so only what is near the car is checked. */
export class ColliderMap {
  private readonly cells = new Map<string, Collider[]>();

  add(c: Collider): void {
    let x0: number, x1: number, z0: number, z1: number;
    if (c.kind === 'post') {
      [x0, x1, z0, z1] = [c.x - c.r, c.x + c.r, c.z - c.r, c.z + c.r];
    } else {
      const xs = c.points.map((p) => p[0]);
      const zs = c.points.map((p) => p[1]);
      [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    }
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = `${String(i)},${String(j)}`;
        const list = this.cells.get(k);
        if (list) list.push(c);
        else this.cells.set(k, [c]);
      }
  }

  /** Is this point inside a wall? */
  solid(x: number, z: number, y = 0): boolean {
    for (const c of this.near(x, z, 0)) if (c.kind === 'poly' && !c.rail && meets(c, y) && inside([x, z], c.points)) return true;
    return false;
  }

  /** Does this outline touch anything solid? */
  touches(me: readonly P2[], y = 0): boolean {
    const [ax, az] = me[0]!;
    const [bx, bz] = me[2]!;
    const near = this.near((ax + bx) / 2, (az + bz) / 2, Math.hypot(ax - bx, az - bz) / 2);
    return [...near].some((c) => meets(c, y) && (c.kind === 'poly' ? overlap(me, c.points) : overlapPost(me, c.x, c.z, c.r)));
  }

  near(x: number, z: number, r: number): Set<Collider> {
    const out = new Set<Collider>();
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++)
        for (const c of this.cells.get(`${String(i)},${String(j)}`) ?? []) out.add(c);
    return out;
  }
}

/** Corners of a car-sized box. */
export function boxPoints(x: number, z: number, yaw: number, hw: number, hl: number): P2[] {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const p = (a: number, b: number): P2 => [x + a * c + b * s, z - a * s + b * c];
  return [p(-hw, hl), p(hw, hl), p(hw, -hl), p(-hw, -hl)];
}

/** A vehicle seen from above: half its width and length, and its middle ahead of the centre of mass. */
export interface Shape {
  half: number;
  long: number;
  mid: number;
}
/** The corners of a vehicle, `more` metres larger on every side. */
export function outline(at: { x: number; z: number; yaw: number }, s: Shape, more = 0): P2[] {
  return boxPoints(at.x + Math.sin(at.yaw) * s.mid, at.z + Math.cos(at.yaw) * s.mid, at.yaw, s.half + more, s.long + more);
}

/** Overlap of two convex shapes. The normal points from `b` towards `a`. */
export function overlap(a: readonly P2[], b: readonly P2[]): Contact | null {
  let depth = Infinity;
  let nx = 0;
  let nz = 0;
  for (const [shape, sign] of [
    [a, 1],
    [b, -1],
  ] as const) {
    for (let i = 0; i < shape.length; i++) {
      const p = shape[i] as P2;
      const q = shape[(i + 1) % shape.length] as P2;
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 1e-6) continue;
      const ax = -(q[1] - p[1]) / l; // outward
      const az = (q[0] - p[0]) / l;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of a) {
        const d = v[0] * ax + v[1] * az;
        a0 = Math.min(a0, d);
        a1 = Math.max(a1, d);
      }
      for (const v of b) {
        const d = v[0] * ax + v[1] * az;
        b0 = Math.min(b0, d);
        b1 = Math.max(b1, d);
      }
      const o = Math.min(a1, b1) - Math.max(a0, b0);
      if (o <= 0) return null;
      if (o < depth) {
        depth = o;
        nx = -ax * sign;
        nz = -az * sign;
      }
    }
  }
  // Contact point: middle of the corners that lie inside the other shape.
  let px = 0, pz = 0, n = 0;
  const take = (from: readonly P2[], into: readonly P2[]): void => {
    for (const v of from)
      if (inside(v, into)) {
        px += v[0];
        pz += v[1];
        n++;
      }
  };
  take(a, b);
  take(b, a);
  if (n === 0) {
    for (const v of a) {
      px += v[0] / a.length;
      pz += v[1] / a.length;
    }
    n = 1;
  }
  return { nx, nz, depth, px: px / n, pz: pz / n };
}

export function inside(v: P2, shape: readonly P2[]): boolean {
  return shape.every((p, i) => {
    const q = shape[(i + 1) % shape.length] as P2;
    return -(q[1] - p[1]) * (v[0] - p[0]) + (q[0] - p[0]) * (v[1] - p[1]) <= 1e-4;
  });
}

export function overlapPost(a: readonly P2[], x: number, z: number, r: number): Contact | null {
  let best = Infinity;
  let bx = 0, bz = 0;
  const isIn = inside([x, z], a);
  for (let i = 0; i < a.length; i++) {
    const p = a[i] as P2;
    const q = a[(i + 1) % a.length] as P2;
    const ex = q[0] - p[0];
    const ez = q[1] - p[1];
    const t = Math.min(1, Math.max(0, ((x - p[0]) * ex + (z - p[1]) * ez) / (ex * ex + ez * ez)));
    const cx = p[0] + ex * t;
    const cz = p[1] + ez * t;
    const d = Math.hypot(x - cx, z - cz);
    if (d < best) {
      best = d;
      bx = cx;
      bz = cz;
    }
  }
  if (!isIn && best >= r) return null;
  const l = best || 1;
  // Push the box off the post: away from its middle, or out through the nearest side.
  const k = (isIn ? 1 : -1) / l;
  return {
    nx: (x - bx) * k,
    nz: (z - bz) * k,
    depth: isIn ? r + best : r - best,
    px: bx,
    pz: bz,
  };
}
