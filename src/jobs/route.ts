import { clamp } from '../core/rng.ts';
import { at, bend, beyond, corner, on, type Piece } from '../world/lanes.ts';

/** A place in a lane. */
export interface Spot {
  piece: Piece;
  /** Metres from the start of the street piece, and to the left of the road's middle. */
  s: number;
  left: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  grade: number;
}
export function spot(piece: Piece, s: number, left = piece.road.lanes[0]!): Spot {
  return { piece, s, left, ...at(piece, s, left) };
}

export type Turn = 'left' | 'right' | 'ahead';
export const turn: (p: Piece, q: Piece) => Turn = bend;

/** A line to follow, measured from its start. */
export class Track {
  readonly points: { x: number; y: number; z: number; d: number }[] = [];
  /** Corners: where each one begins, and the place across the crossing, straight ahead of the driver. */
  readonly bends: { d: number; left: boolean; x: number; y: number; z: number }[] = [];

  add(x: number, z: number, y = 0): void {
    const l = this.points.at(-1);
    const d = l ? Math.hypot(x - l.x, z - l.z) : 0;
    if (l && d < 0.05) return;
    this.points.push({ x, y, z, d: (l?.d ?? 0) + d });
  }
  get length(): number {
    return this.points.at(-1)?.d ?? 0;
  }
  at(d: number): { x: number; y: number; z: number; yaw: number; grade: number } {
    const p = this.points;
    let i = 1;
    let end = p.length - 1;
    while (i < end) {
      const m = (i + end) >> 1;
      if (p[m]!.d < d) i = m + 1;
      else end = m;
    }
    const a = p[i - 1]!;
    const b = p[i] ?? a;
    const k = b.d > a.d ? clamp((d - a.d) / (b.d - a.d), 0, 1) : 0;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: Math.atan2(b.x - a.x, b.z - a.z), grade: b.d > a.d ? (b.y - a.y) / (b.d - a.d) : 0 };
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

/** What a metre of each kind of road counts when looking for the quickest way. */
const COST = { avenue: 1, street: 1.15, road: 1.15, motorway: 0.55, ramp: 0.9 } as const;

/** The streets as a network: where a car is, and the quickest way to somewhere else. */
export class Net {
  readonly pieces: readonly Piece[];
  private readonly next = new Map<Piece, Piece[]>();

  constructor(pieces: readonly Piece[]) {
    this.pieces = pieces;
    for (const p of pieces) this.next.set(p, pieces.filter((q) => q.from.i === p.to.i && q.from.j === p.to.j && q !== p.twin));
  }

  /** The street between two neighbouring junctions. */
  between(a: readonly [number, number], b: readonly [number, number]): Piece {
    const p = this.pieces.find((q) => q.from.i === a[0] && q.from.j === a[1] && q.to.i === b[0] && q.to.j === b[1]);
    if (!p) throw new Error(`no street from ${a.join()} to ${b.join()}`);
    return p;
  }

  /** The lane next to this place. One that goes the car's way is preferred. */
  locate(x: number, z: number, yaw: number, y?: number): Spot {
    let best = Infinity;
    let where: Spot | null = null;
    for (const p of this.pieces) {
      if (beyond(p, x, z, best + 8)) continue;
      const s = clamp(on(p, x, z).s, 0, p.len);
      for (const left of p.road.lanes) {
        const q = at(p, s, left);
        // On a bridge the road below is not the right one.
        const d = Math.hypot(q.x - x, q.z - z) + 6 * (1 - Math.cos(yaw - q.yaw)) + (y === undefined ? 0 : 4 * Math.max(0, Math.abs(y - q.y) - 1.5));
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
        const c = before + (p.road.kind === 'motorway' ? 18 : t === 'ahead' ? 26 : t === 'left' ? 34 : 52);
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
      reach(p!, cost.get(p!)! + p!.len * COST[p!.road.kind]);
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
    t.add(from.x, from.z, from.y);
    way.forEach((p, i) => {
      const q = way[i + 1];
      const start = i === 0 ? from.s : 0;
      const end = q ? p.len : to.s;
      const kind = q ? turn(p, q) : 'ahead';
      // Where the way gets narrower or leaves the motorway, the left lane goes on.
      const out = q ? (kind === 'ahead' && q.road.lanes.length < p.road.lanes.length ? 0 : lane(p, kind, index)) : index;
      const goal = q ? p.road.lanes[out]! : to.left;
      const line = (s: number, l: number): void => {
        const v = at(p, s, l);
        t.add(v.x, v.z, v.y);
      };
      if (p.path) {
        const n = Math.ceil((end - start) / 6);
        for (let k = 0; k < n; k++) line(start + ((end - start) * k) / n, left + (goal - left) * clamp((k / n - 0.2) / 0.35, 0, 1));
      } else if (Math.abs(goal - left) > 0.1) {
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
        const b = corner(a, p, c, q);
        const far = corner(a, p, at(q, 0, (kind === 'left' ? -1 : 1) * (q.road.half + 2)), q);
        t.bends.push({ d: t.length, left: kind === 'left', ...far, y: a.y });
        for (let k = 1; k < 8; k++) {
          const [u, v] = [1 - k / 8, k / 8];
          t.add(u * u * a.x + 2 * u * v * b.x + v * v * c.x, u * u * a.z + 2 * u * v * b.z + v * v * c.z, a.y + (c.y - a.y) * v);
        }
      }
      const c = at(q, 0, next);
      t.add(c.x, c.z, c.y);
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
