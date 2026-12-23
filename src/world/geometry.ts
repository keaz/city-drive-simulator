import * as THREE from 'three';

export type P2 = readonly [x: number, z: number];

/** Collects quads into one mesh: position, normal, uv and colour. */
export class GeoBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];
  readonly extra: Record<string, { size: number; data: number[] }> = {};
  color: readonly [number, number, number] = [1, 1, 1];

  get empty(): boolean {
    return this.idx.length === 0;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, v = 0): number {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(...this.color);
    return this.pos.length / 3 - 1;
  }

  attr(name: string, size: number, ...values: number[]): void {
    (this.extra[name] ??= { size, data: [] }).data.push(...values);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  /** Axis-aligned box, turned by `yaw` about its middle. `skipBottom` leaves out the hidden face. */
  box(cx: number, y0: number, cz: number, w: number, h: number, d: number, yaw = 0, skipBottom = true): void {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) =>
      this.vertex(cx + x * c + z * s, y, cz - x * s + z * c, nx * c + nz * s, ny, -nx * s + nz * c, u, v);
    const X = w / 2;
    const Z = d / 2;
    const y1 = y0 + h;
    const side = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number, len: number) =>
      this.quad(
        put(ax, y0, az, nx, 0, nz, 0, y0),
        put(bx, y0, bz, nx, 0, nz, len, y0),
        put(bx, y1, bz, nx, 0, nz, len, y1),
        put(ax, y1, az, nx, 0, nz, 0, y1),
      );
    side(-X, Z, X, Z, 0, 1, w);
    side(X, Z, X, -Z, 1, 0, d);
    side(X, -Z, -X, -Z, 0, -1, w);
    side(-X, -Z, -X, Z, -1, 0, d);
    this.quad(
      put(-X, y1, Z, 0, 1, 0, 0, 0),
      put(X, y1, Z, 0, 1, 0, w, 0),
      put(X, y1, -Z, 0, 1, 0, w, d),
      put(-X, y1, -Z, 0, 1, 0, 0, d),
    );
    if (!skipBottom)
      this.quad(
        put(-X, y0, -Z, 0, -1, 0, 0, 0),
        put(X, y0, -Z, 0, -1, 0, w, 0),
        put(X, y0, Z, 0, -1, 0, w, d),
        put(-X, y0, Z, 0, -1, 0, 0, d),
      );
  }

  /** Upright cylinder or cone. */
  tube(cx: number, y0: number, cz: number, r0: number, r1: number, h: number, sides = 10, cap = true): void {
    const base = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      this.vertex(cx + s * r0, y0, cz + c * r0, s, 0, c, i / sides, 0);
      this.vertex(cx + s * r1, y0 + h, cz + c * r1, s, 0, c, i / sides, h);
    }
    for (let i = 0; i < sides; i++) {
      const b = base + i * 2;
      this.quad(b, b + 2, b + 3, b + 1);
    }
    if (cap) {
      const m = this.vertex(cx, y0 + h, cz, 0, 1, 0);
      const ring = this.pos.length / 3;
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        this.vertex(cx + Math.sin(a) * r1, y0 + h, cz + Math.cos(a) * r1, 0, 1, 0);
      }
      for (let i = 0; i < sides; i++) this.idx.push(m, ring + i, ring + i + 1);
    }
  }

  /** Round bar between two points. */
  bar(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): void {
    const d = b.clone().sub(a).normalize();
    const u = new THREE.Vector3(0, 1, 0);
    if (Math.abs(d.y) > 0.9) u.set(1, 0, 0);
    const s = new THREE.Vector3().crossVectors(d, u).normalize();
    const t = new THREE.Vector3().crossVectors(s, d);
    const base = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const w = (i / sides) * Math.PI * 2;
      const n = s.clone().multiplyScalar(Math.cos(w)).addScaledVector(t, Math.sin(w));
      for (const p of [a, b]) this.vertex(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r, n.x, n.y, n.z);
    }
    for (let i = 0; i < sides; i++) {
      const k = base + i * 2;
      this.quad(k, k + 1, k + 3, k + 2);
    }
  }

  /** Flat top over a convex outline (outline order: see `rectOutline`). */
  cap(points: readonly P2[], y: number): void {
    const base = this.pos.length / 3;
    for (const [x, z] of points) this.vertex(x, y, z, 0, 1, 0, x, z);
    for (let i = 1; i < points.length - 1; i++) this.idx.push(base, base + i, base + i + 1);
  }

  /** Upright strip along an outline, facing outwards. */
  skirt(points: readonly P2[], y0: number, y1: number, inward = false): void {
    let run = 0;
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length] as P2;
      const ex = q[0] - p[0];
      const ez = q[1] - p[1];
      const len = Math.hypot(ex, ez);
      if (len < 1e-4) return;
      const k = inward ? -1 : 1;
      const nx = (-ez / len) * k;
      const nz = (ex / len) * k;
      const a = this.vertex(p[0], y0, p[1], nx, 0, nz, run, y0);
      const b = this.vertex(q[0], y0, q[1], nx, 0, nz, run + len, y0);
      const c = this.vertex(q[0], y1, q[1], nx, 0, nz, run + len, y1);
      const d = this.vertex(p[0], y1, p[1], nx, 0, nz, run, y1);
      if (inward) this.quad(b, a, d, c);
      else this.quad(a, b, c, d);
      run += len;
    });
  }

  /** Flat ring between two outlines with the same number of points. */
  ring(outer: readonly P2[], inner: readonly P2[], y: number): void {
    const base = this.pos.length / 3;
    outer.forEach((o, i) => {
      const n = inner[i] as P2;
      this.vertex(o[0], y, o[1], 0, 1, 0, o[0], o[1]);
      this.vertex(n[0], y, n[1], 0, 1, 0, n[0], n[1]);
    });
    for (let i = 0; i < outer.length; i++) {
      const a = base + i * 2;
      const b = base + ((i + 1) % outer.length) * 2;
      this.quad(a, b, b + 1, a + 1);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    for (const [name, a] of Object.entries(this.extra))
      g.setAttribute(name, new THREE.Float32BufferAttribute(a.data, a.size));
    g.setIndex(this.idx);
    return g;
  }
}

/** Outline of a rectangle, in the order every builder here expects, with rounded corners. */
export function rectOutline(x0: number, z0: number, x1: number, z1: number, r = 0, steps = 6): P2[] {
  if (r <= 0) return [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
  const out: P2[] = [];
  const corner = (cx: number, cz: number, from: number): void => {
    for (let i = 0; i <= steps; i++) {
      const a = from - (i / steps) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  };
  corner(x0 + r, z1 - r, Math.PI);
  corner(x1 - r, z1 - r, Math.PI / 2);
  corner(x1 - r, z0 + r, 0);
  corner(x0 + r, z0 + r, -Math.PI / 2);
  return out;
}

/** Moves a convex outline inwards (or outwards when negative). */
export function inset(points: readonly P2[], d: number): P2[] {
  const n = points.length;
  return points.map((p, i) => {
    const a = points[(i + n - 1) % n] as P2;
    const b = points[(i + 1) % n] as P2;
    const e = (s: P2, t: P2): [number, number] => {
      const x = t[0] - s[0];
      const z = t[1] - s[1];
      const l = Math.hypot(x, z) || 1;
      return [z / l, -x / l]; // inward normal
    };
    const [n1x, n1z] = e(a, p);
    const [n2x, n2z] = e(p, b);
    const k = d / Math.max(0.3, 1 + n1x * n2x + n1z * n2z);
    return [p[0] + (n1x + n2x) * k, p[1] + (n1z + n2z) * k];
  });
}
