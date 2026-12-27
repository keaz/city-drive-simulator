import type { P2 } from './geometry.ts';

/** A place on a path: where it is, the way it goes, and how steeply it climbs. */
export interface OnPath {
  x: number;
  y: number;
  z: number;
  fx: number;
  fz: number;
  grade: number;
}

/** A line over the ground with a height, measured in metres from its start. */
export class Path {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  /** Metres from the start, and the way it goes. */
  readonly d: Float64Array;
  readonly fx: Float64Array;
  readonly fz: Float64Array;
  readonly box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };

  constructor(points: readonly P2[], height: (x: number, z: number, d: number) => number) {
    const n = points.length;
    [this.x, this.y, this.z, this.d, this.fx, this.fz] = Array.from({ length: 6 }, () => new Float64Array(n)) as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array, Float64Array];
    points.forEach(([x, z], i) => {
      this.x[i] = x;
      this.z[i] = z;
      this.d[i] = i ? this.d[i - 1]! + Math.hypot(x - this.x[i - 1]!, z - this.z[i - 1]!) : 0;
      this.y[i] = height(x, z, this.d[i]!);
      const b = this.box;
      [b.x0, b.x1, b.z0, b.z1] = [Math.min(b.x0, x), Math.max(b.x1, x), Math.min(b.z0, z), Math.max(b.z1, z)];
    });
    for (let i = 0; i < n; i++) {
      const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
      const [dx, dz] = [this.x[b]! - this.x[a]!, this.z[b]! - this.z[a]!];
      const l = Math.hypot(dx, dz) || 1;
      this.fx[i] = dx / l;
      this.fz[i] = dz / l;
    }
  }

  get count(): number {
    return this.d.length;
  }
  get len(): number {
    return this.d[this.d.length - 1]!;
  }

  /** Goes on straight before the start and after the end. */
  at(d: number): OnPath {
    const D = this.d;
    let lo = 0;
    let hi = D.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (D[m]! <= d) lo = m;
      else hi = m;
    }
    const l = D[hi]! - D[lo]!;
    const k = (d - D[lo]!) / l;
    const c = Math.min(1, Math.max(0, k));
    let fx = this.fx[lo]! + (this.fx[hi]! - this.fx[lo]!) * c;
    let fz = this.fz[lo]! + (this.fz[hi]! - this.fz[lo]!) * c;
    const f = Math.hypot(fx, fz) || 1;
    [fx, fz] = [fx / f, fz / f];
    const over = (k - c) * l;
    const mix = (a: Float64Array): number => a[lo]! + (a[hi]! - a[lo]!) * c;
    return { x: mix(this.x) + fx * over, y: mix(this.y), z: mix(this.z) + fz * over, fx, fz, grade: k === c ? (this.y[hi]! - this.y[lo]!) / l : 0 };
  }

  /** The place on the path next to this point, and how far to the left of it the point is. */
  near(x: number, z: number): { d: number; left: number; dist: number } {
    let best = Infinity;
    let d = 0;
    let left = 0;
    for (let i = 1; i < this.d.length; i++) {
      const [ax, az] = [this.x[i - 1]!, this.z[i - 1]!];
      const [ex, ez] = [this.x[i]! - ax, this.z[i]! - az];
      const l2 = ex * ex + ez * ez;
      const k = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / l2));
      const [px, pz] = [x - ax - ex * k, z - az - ez * k];
      const q = px * px + pz * pz;
      if (q >= best) continue;
      best = q;
      d = this.d[i - 1]! + Math.sqrt(l2) * k;
      left = Math.sign(px * ez - pz * ex) * Math.sqrt(q);
    }
    return { d, left, dist: Math.sqrt(best) };
  }

  /** The part between two places, `left` metres beside this path, in either direction. */
  part(from: number, to: number, left: number | ((d: number) => number) = 0, step = 5, height?: (d: number, y: number) => number): Path {
    const n = Math.max(2, Math.ceil(Math.abs(to - from) / step) + 1);
    const pts: P2[] = [];
    const ys: number[] = [];
    for (let i = 0; i < n; i++) {
      const d = from + ((to - from) * i) / (n - 1);
      const q = this.at(d);
      const l = typeof left === 'number' ? left : left(d);
      pts.push([q.x + q.fz * l, q.z - q.fx * l]);
      ys.push(height ? height(d, q.y) : q.y);
    }
    let i = 0;
    return new Path(pts, () => ys[i++]!);
  }
}

/** Corner points to a smooth line: straight parts, and an arc of about radius `r` at every corner. */
export function rounded(points: readonly P2[], r: number, step = 6, closed = false): P2[] {
  const out: P2[] = [];
  const n = points.length;
  const to = (p: P2): void => {
    const l = out.at(-1);
    if (l) {
      const len = Math.hypot(p[0] - l[0], p[1] - l[1]);
      if (len < 0.05) return;
      const k = Math.ceil(len / step);
      for (let i = 1; i < k; i++) out.push([l[0] + ((p[0] - l[0]) * i) / k, l[1] + ((p[1] - l[1]) * i) / k]);
    }
    out.push(p);
  };
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    if (!closed && (i === 0 || i === n - 1)) {
      to(p);
      continue;
    }
    const a = points[(i + n - 1) % n]!;
    const b = points[(i + 1) % n]!;
    const [la, lb] = [Math.hypot(a[0] - p[0], a[1] - p[1]), Math.hypot(b[0] - p[0], b[1] - p[1])];
    const [ax, az, bx, bz] = [(a[0] - p[0]) / la, (a[1] - p[1]) / la, (b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
    const half = Math.acos(Math.min(1, Math.max(-1, ax * bx + az * bz))) / 2;
    const t = Math.min(r / Math.tan(half), la * 0.49, lb * 0.49);
    const R = t * Math.tan(half);
    if (t < 0.1 || half > 1.565) {
      to(p);
      continue;
    }
    const m = R / Math.sin(half);
    const l = Math.hypot(ax + bx, az + bz);
    const c: P2 = [p[0] + ((ax + bx) / l) * m, p[1] + ((az + bz) / l) * m];
    const from = Math.atan2(p[1] + az * t - c[1], p[0] + ax * t - c[0]);
    let turn = Math.atan2(p[1] + bz * t - c[1], p[0] + bx * t - c[0]) - from;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    const k = Math.max(3, Math.ceil((Math.abs(turn) * R) / Math.min(step, 3)));
    for (let j = 0; j <= k; j++) to([c[0] + Math.cos(from + (turn * j) / k) * R, c[1] + Math.sin(from + (turn * j) / k) * R]);
  }
  if (closed) to(out[0]!);
  return out;
}
