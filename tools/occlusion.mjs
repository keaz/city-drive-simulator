// How open the surroundings of a point on a model are, found by sending out rays.

const LEAF = 4;
/** Boxes still to look into. */
const TODO = new Int32Array(128);

/** A tree of boxes round triangles (nine numbers each), for asking quickly whether a ray hits any of them. */
export class Rays {
  constructor(triangles) {
    this.t = triangles;
    const n = triangles.length / 9;
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    this.mid = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) this.mid[i * 3 + k] = (triangles[i * 9 + k] + triangles[i * 9 + 3 + k] + triangles[i * 9 + 6 + k]) / 3;
    /** Six numbers of the box, then: first triangle and count, or the two boxes inside. */
    this.nodes = [];
    if (n > 0) this.build(0, n);
  }

  build(from, to) {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const c = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) {
      const o = this.order[i];
      for (let k = 0; k < 9; k++) {
        const v = this.t[o * 9 + k];
        box[k % 3] = Math.min(box[k % 3], v);
        box[3 + (k % 3)] = Math.max(box[3 + (k % 3)], v);
      }
      for (let k = 0; k < 3; k++) {
        c[k] = Math.min(c[k], this.mid[o * 3 + k]);
        c[3 + k] = Math.max(c[3 + k], this.mid[o * 3 + k]);
      }
    }
    const at = this.nodes.length;
    const node = { box, from, count: to - from, a: -1, b: -1 };
    this.nodes.push(node);
    const size = [0, 1, 2].map((k) => c[3 + k] - c[k]);
    const axis = size.indexOf(Math.max(...size));
    if (to - from <= LEAF || size[axis] < 1e-6) return at;
    const part = this.order.slice(from, to).sort((p, q) => this.mid[p * 3 + axis] - this.mid[q * 3 + axis]);
    this.order.set(part, from);
    const half = (from + to) >> 1;
    node.count = 0;
    node.a = this.build(from, half);
    node.b = this.build(half, to);
    return at;
  }

  /** Whether anything lies in direction `d` from `o`. */
  hit(o, d) {
    if (this.nodes.length === 0) return false;
    const [ox, oy, oz] = o;
    const [dx, dy, dz] = d;
    const ix = 1 / (dx || 1e-9);
    const iy = 1 / (dy || 1e-9);
    const iz = 1 / (dz || 1e-9);
    TODO[0] = 0;
    let n = 1;
    while (n > 0) {
      const node = this.nodes[TODO[--n]];
      const b = node.box;
      const x0 = (b[0] - ox) * ix;
      const x1 = (b[3] - ox) * ix;
      const y0 = (b[1] - oy) * iy;
      const y1 = (b[4] - oy) * iy;
      const z0 = (b[2] - oz) * iz;
      const z1 = (b[5] - oz) * iz;
      const near = Math.max(0, Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1));
      const far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1));
      if (near > far) continue;
      if (node.a >= 0) {
        TODO[n++] = node.a;
        TODO[n++] = node.b;
        continue;
      }
      const to = node.from + node.count;
      for (let i = node.from; i < to; i++) if (this.meets(this.order[i] * 9, ox, oy, oz, dx, dy, dz)) return true;
    }
    return false;
  }

  meets(i, ox, oy, oz, dx, dy, dz) {
    const t = this.t;
    const ax = t[i];
    const ay = t[i + 1];
    const az = t[i + 2];
    const ex = t[i + 3] - ax;
    const ey = t[i + 4] - ay;
    const ez = t[i + 5] - az;
    const fx = t[i + 6] - ax;
    const fy = t[i + 7] - ay;
    const fz = t[i + 8] - az;
    const px = dy * fz - dz * fy;
    const py = dz * fx - dx * fz;
    const pz = dx * fy - dy * fx;
    const det = ex * px + ey * py + ez * pz;
    if (Math.abs(det) < 1e-12) return false;
    const sx = ox - ax;
    const sy = oy - ay;
    const sz = oz - az;
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) return false;
    const qx = sy * ez - sz * ey;
    const qy = sz * ex - sx * ez;
    const qz = sx * ey - sy * ex;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) return false;
    return (fx * qx + fy * qy + fz * qz) / det > 1e-4;
  }
}

/** Directions over the half ball above +z, more of them near the middle, as light counts there. */
const SPREAD = Array.from({ length: 64 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 64);
  const a = i * 2.39996323;
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)];
});

/** The directions of SPREAD as seen from a surface facing `n`. */
export function above(n) {
  const s = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let t = [s[1] * n[2] - s[2] * n[1], s[2] * n[0] - s[0] * n[2], s[0] * n[1] - s[1] * n[0]];
  const l = Math.hypot(...t);
  t = t.map((v) => v / l);
  const b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  return SPREAD.map(([x, y, z]) => [0, 1, 2].map((k) => t[k] * x + b[k] * y + n[k] * z));
}
