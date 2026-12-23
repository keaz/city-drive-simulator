import { clamp } from '../core/rng.ts';
import { at, type Piece } from '../world/lanes.ts';

/** A place in a lane. */
export interface Spot {
  piece: Piece;
  /** Metres from the start of the street piece, and to the left of the road's middle. */
  s: number;
  left: number;
  x: number;
  z: number;
  yaw: number;
}
export function spot(piece: Piece, s: number, left = piece.road.lanes[0]!): Spot {
  return { piece, s, left, ...at(piece, s, left), yaw: Math.atan2(piece.fx, piece.fz) };
}

export type Turn = 'left' | 'right' | 'ahead';
export function turn(p: Piece, q: Piece): Turn {
  if (q.dir === p.dir) return 'ahead';
  return p.fx * q.lx + p.fz * q.lz < 0 ? 'left' : 'right';
}

/** A line to follow, measured from its start. */
export class Track {
  readonly points: { x: number; z: number; d: number }[] = [];
  /** Corners: where each one begins, and the place across the crossing, straight ahead of the driver. */
  readonly bends: { d: number; left: boolean; x: number; z: number }[] = [];

  add(x: number, z: number): void {
    const l = this.points.at(-1);
    const d = l ? Math.hypot(x - l.x, z - l.z) : 0;
    if (l && d < 0.05) return;
    this.points.push({ x, z, d: (l?.d ?? 0) + d });
  }
  get length(): number {
    return this.points.at(-1)?.d ?? 0;
  }
  at(d: number): { x: number; z: number; yaw: number } {
    const p = this.points;
    let i = 1;
    while (i < p.length - 1 && p[i]!.d < d) i++;
    const a = p[i - 1]!;
    const b = p[i] ?? a;
    const k = b.d > a.d ? clamp((d - a.d) / (b.d - a.d), 0, 1) : 0;
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
  }
  /** Where along the line this place is, and how far beside it. Looks only between `from` and `to`, m. */
  near(x: number, z: number, from = 0, to = Infinity): { d: number; off: number } {
    const best = { d: from, off: Infinity };
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1]!;
      const b = this.points[i]!;
      if (b.d < from || a.d > to) continue;
      const l = b.d - a.d;
      const k = clamp(((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (l * l), 0, 1);
      const off = Math.hypot(a.x + (b.x - a.x) * k - x, a.z + (b.z - a.z) * k - z);
      if (off < best.off) Object.assign(best, { d: a.d + l * k, off });
    }
    return best;
  }
}

/** The streets as a network: where a car is, and the quickest way to somewhere else. */
export class Net {
  readonly pieces: readonly Piece[];
  private readonly next = new Map<Piece, Piece[]>();

  constructor(pieces: readonly Piece[]) {
    this.pieces = pieces;
    for (const p of pieces) this.next.set(p, pieces.filter((q) => q.from.i === p.to.i && q.from.j === p.to.j && q.dir !== (p.dir + 2) % 4));
  }

  /** The street between two neighbouring junctions. */
  between(a: readonly [number, number], b: readonly [number, number]): Piece {
    const p = this.pieces.find((q) => q.from.i === a[0] && q.from.j === a[1] && q.to.i === b[0] && q.to.j === b[1]);
    if (!p) throw new Error(`no street from ${a.join()} to ${b.join()}`);
    return p;
  }

  /** The lane next to this place. One that goes the car's way is preferred. */
  locate(x: number, z: number, yaw: number): Spot {
    let best = Infinity;
    let where: Spot | null = null;
    for (const p of this.pieces) {
      const dx = x - p.x;
      const dz = z - p.z;
      const s = clamp(dx * p.fx + dz * p.fz, 0, p.len);
      const turned = 6 * (1 - Math.cos(yaw - Math.atan2(p.fx, p.fz)));
      for (const left of p.road.lanes) {
        const q = at(p, s, left);
        const d = Math.hypot(q.x - x, q.z - z) + turned;
        if (d < best) {
          best = d;
          where = spot(p, s, left);
        }
      }
    }
    return where!;
  }

  /** The quickest way, first and last street included. */
  way(from: Spot, to: Spot): Piece[] {
    if (from.piece === to.piece && to.s > from.s) return [from.piece];
    const cost = new Map<Piece, number>();
    const back = new Map<Piece, Piece>();
    const open = new Set<Piece>();
    const done = new Set<Piece>();
    const reach = (p: Piece, before: number): void => {
      for (const q of this.next.get(p)!) {
        const t = turn(p, q);
        const c = before + (t === 'ahead' ? 26 : t === 'left' ? 34 : 52);
        if (done.has(q) || c >= (cost.get(q) ?? Infinity)) continue;
        cost.set(q, c);
        back.set(q, p);
        open.add(q);
      }
    };
    reach(from.piece, 0);
    while (open.size) {
      let p: Piece | null = null;
      for (const q of open) if (!p || cost.get(q)! < cost.get(p)!) p = q;
      open.delete(p!);
      done.add(p!);
      if (p === to.piece) break;
      reach(p!, cost.get(p!)! + p!.len * (p!.road.kind === 'avenue' ? 1 : 1.15));
    }
    const out: Piece[] = [to.piece];
    for (let p = back.get(to.piece); p; p = back.get(p)) {
      out.unshift(p);
      if (p === from.piece) break;
    }
    return out;
  }

  /** The way as a line along the lanes: turning cars move to the lane for it, corners are round. */
  track(way: readonly Piece[], from: Spot, to: Spot): Track {
    const t = new Track();
    const lane = (p: Piece, k: Turn, now: number): number => (k === 'ahead' ? now : k === 'left' ? 0 : p.road.lanes.length - 1);
    let left = from.left;
    let index = from.piece.road.lanes.indexOf(from.left);
    if (index < 0) index = 0;
    t.add(from.x, from.z);
    way.forEach((p, i) => {
      const q = way[i + 1];
      const start = i === 0 ? from.s : 0;
      const end = q ? p.len : to.s;
      const kind = q ? turn(p, q) : 'ahead';
      const out = q ? lane(p, kind, index) : index;
      const goal = q ? p.road.lanes[out]! : to.left;
      const line = (s: number, l: number): void => {
        const v = at(p, s, l);
        t.add(v.x, v.z);
      };
      if (Math.abs(goal - left) > 0.1) {
        line(start + (end - start) * 0.2, left);
        line(start + (end - start) * 0.55, goal);
      }
      line(end, goal);
      if (!q) return;
      const into = kind === 'ahead' ? Math.min(out, q.road.lanes.length - 1) : lane(q, kind, 0);
      const next = q.road.lanes[into]!;
      if (kind !== 'ahead') {
        const a = at(p, p.len, goal);
        const c = at(q, 0, next);
        const b = p.fx !== 0 ? { x: c.x, z: a.z } : { x: a.x, z: c.z };
        const far = at(q, 0, (kind === 'left' ? -1 : 1) * (q.road.half + 2));
        t.bends.push({ d: t.length, left: kind === 'left', ...(p.fx !== 0 ? { x: far.x, z: a.z } : { x: a.x, z: far.z }) });
        for (let k = 1; k < 8; k++) {
          const [u, v] = [1 - k / 8, k / 8];
          t.add(u * u * a.x + 2 * u * v * b.x + v * v * c.x, u * u * a.z + 2 * u * v * b.z + v * v * c.z);
        }
      }
      const c = at(q, 0, next);
      t.add(c.x, c.z);
      left = next;
      index = into;
    });
    return t;
  }

  /** Both together. */
  lead(from: Spot, to: Spot): Track {
    return this.track(this.way(from, to), from, to);
  }
}
