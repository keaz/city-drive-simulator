import * as THREE from 'three';
import { lit, OVERLAY, plain, withRays } from '../core/lit.ts';
import { Rng } from '../core/rng.ts';
import { CAST, type Cast } from '../core/shadows.ts';
import { GeoBuilder } from '../world/geometry.ts';

// Everyday cars for the traffic. Each body is one smooth skin stretched over a few side-view
// curves; the shader then paints in windows, lamps, grilles, door gaps and number plates.

type Curve = readonly (readonly [z: number, v: number])[];

export interface ModelSpec {
  name: string;
  length: number;
  width: number;
  height: number;
  wheel: number; // radius
  axleF: number;
  axleR: number;
  /** Side view: outline of the top, front positive. */
  top: Curve;
  belt: Curve;
  floor: number;
  /** Base of windscreen and front of roof; rear of roof and base of rear window. */
  screen: readonly [number, number];
  back: readonly [number, number];
  /** Pillar and door-gap positions. */
  pillars: readonly number[];
  lean: number; // how far the sides lean in above the belt
  kind: 0 | 1 | 2; // car, van, bus
  share: number;
  colors: readonly number[];
}

const PAINTS = [0x8f9296, 0x1b1d20, 0xb9bbb9, 0xcccdca, 0x3a3e44, 0x0d2745, 0x5c0c10, 0x24303a, 0x6d7074, 0x14301f, 0x7c2a10, 0x9aa3a8];

export const MODELS: readonly ModelSpec[] = [
  {
    name: 'saloon', length: 4.7, width: 1.84, height: 1.45, wheel: 0.335, axleF: 1.42, axleR: -1.4, floor: 0.2,
    top: [[-2.35, 0.8], [-2.28, 0.96], [-2.05, 1.06], [-1.62, 1.09], [-0.95, 1.36], [-0.45, 1.44], [0.1, 1.45], [0.42, 1.39], [1.08, 1.02], [1.35, 0.95], [1.9, 0.86], [2.2, 0.75], [2.35, 0.6]],
    belt: [[-2.35, 0.78], [-1.6, 0.98], [0, 0.93], [1.1, 0.9], [1.9, 0.8], [2.35, 0.56]],
    screen: [1.1, 0.34], back: [-0.72, -1.6], pillars: [-0.16, -1.02], lean: 0.27, kind: 0, share: 3, colors: PAINTS,
  },
  {
    name: 'hatchback', length: 4.15, width: 1.79, height: 1.48, wheel: 0.325, axleF: 1.27, axleR: -1.3, floor: 0.2,
    top: [[-2.07, 0.78], [-2.03, 0.98], [-1.86, 1.12], [-1.5, 1.4], [-1.1, 1.46], [-0.1, 1.485], [0.3, 1.42], [1.02, 1.04], [1.28, 0.97], [1.7, 0.87], [1.95, 0.75], [2.07, 0.6]],
    belt: [[-2.07, 0.76], [-1.7, 1.02], [0, 0.94], [1.05, 0.91], [1.7, 0.8], [2.07, 0.56]],
    screen: [1.05, 0.22], back: [-1.42, -1.9], pillars: [-0.2, -1.04], lean: 0.24, kind: 0, share: 3, colors: [...PAINTS, 0xb01217, 0x1d5fa8, 0xd8a11a],
  },
  {
    name: 'suv', length: 4.65, width: 1.92, height: 1.7, wheel: 0.375, axleF: 1.4, axleR: -1.36, floor: 0.27,
    top: [[-2.32, 0.9], [-2.28, 1.12], [-2.12, 1.26], [-1.8, 1.58], [-1.45, 1.67], [-0.1, 1.7], [0.3, 1.63], [1.0, 1.2], [1.3, 1.12], [1.85, 1.04], [2.15, 0.93], [2.32, 0.76]],
    belt: [[-2.32, 0.88], [-1.8, 1.16], [0, 1.09], [1.05, 1.06], [1.85, 0.98], [2.32, 0.7]],
    screen: [1.04, 0.22], back: [-1.68, -2.12], pillars: [-0.18, -1.08], lean: 0.2, kind: 0, share: 3, colors: PAINTS,
  },
  {
    name: 'taxi', length: 4.7, width: 1.84, height: 1.45, wheel: 0.335, axleF: 1.42, axleR: -1.4, floor: 0.2,
    top: [[-2.35, 0.8], [-2.28, 0.96], [-2.05, 1.06], [-1.62, 1.09], [-0.95, 1.36], [-0.45, 1.44], [0.1, 1.45], [0.42, 1.39], [1.08, 1.02], [1.35, 0.95], [1.9, 0.86], [2.2, 0.75], [2.35, 0.6]],
    belt: [[-2.35, 0.78], [-1.6, 0.98], [0, 0.93], [1.1, 0.9], [1.9, 0.8], [2.35, 0.56]],
    screen: [1.1, 0.34], back: [-0.72, -1.6], pillars: [-0.16, -1.02], lean: 0.27, kind: 0, share: 1.2, colors: [0xe0a005],
  },
  {
    name: 'van', length: 5.4, width: 2.0, height: 2.3, wheel: 0.35, axleF: 1.68, axleR: -1.62, floor: 0.24,
    top: [[-2.7, 2.1], [-2.66, 2.24], [-2.5, 2.29], [0.2, 2.31], [0.85, 2.27], [1.2, 2.1], [1.85, 1.38], [2.05, 1.24], [2.4, 1.08], [2.6, 0.92], [2.7, 0.74]],
    belt: [[-2.7, 1.2], [0.5, 1.2], [1.8, 1.14], [2.4, 0.98], [2.7, 0.7]],
    screen: [1.92, 1.02], back: [-2.68, -2.7], pillars: [0.62], lean: 0.1, kind: 1, share: 1.4, colors: [0xcccdca, 0xcccdca, 0xb9bbb9, 0x3a3e44, 0x0d2745],
  },
  {
    name: 'bus', length: 11.4, width: 2.52, height: 3.1, wheel: 0.48, axleF: 3.0, axleR: -2.9, floor: 0.3,
    top: [[-5.7, 2.7], [-5.64, 2.98], [-5.4, 3.08], [5.2, 3.08], [5.5, 3.0], [5.64, 2.75], [5.7, 2.4]],
    belt: [[-5.7, 1.05], [5.7, 1.05]],
    screen: [5.7, 5.69], back: [-5.69, -5.7], pillars: [], lean: 0.03, kind: 2, share: 0.6, colors: [0xa80f12, 0xa80f12, 0x0c5a86],
  },
];

function read(c: Curve, z: number): number {
  let i = 0;
  while (i < c.length - 2 && z > c[i + 1]![0]) i++;
  const a = c[i]!;
  const b = c[i + 1]!;
  const t = Math.min(1, Math.max(0, (z - a[0]) / (b[0] - a[0])));
  return a[1] + (b[1] - a[1]) * t;
}
/** The curve with its corners rounded off. */
const soft = (c: Curve, z: number, r: number): number => {
  let s = 0;
  for (let i = -3; i <= 3; i++) s += read(c, z + (i / 3) * r);
  return s / 7;
};

const ROWS = 27;

/** Rounded lump with a flat back, for door mirrors. */
function blob(g: GeoBuilder, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): void {
  const base = g.pos.length / 3;
  const [U, V] = [12, 6];
  const flat = (v: number): number => Math.max(v, -0.35);
  const box = (v: number): number => Math.sign(v) * Math.pow(Math.abs(v), 0.7);
  for (let j = 0; j <= V; j++)
    for (let i = 0; i <= U; i++) {
      const b = (j / V) * Math.PI;
      const a = (i / U) * Math.PI * 2;
      const n = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)] as const;
      const back = n[2] < -0.35;
      g.vertex(cx + box(n[0]) * rx, cy + box(n[1]) * ry, cz + flat(n[2]) * rz, back ? 0 : n[0], back ? 0 : n[1], back ? -1 : n[2]);
    }
  for (let j = 0; j < V; j++)
    for (let i = 0; i < U; i++) {
      const a = base + j * (U + 1) + i;
      g.quad(a, a + 1, a + U + 2, a + U + 1);
    }
}

interface Shapes {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
}
/** Rows of a car's section that are enough for a car in the distance. */
const FEW_ROWS = [0, 2, 3, 6, 9, 10, 11, 14, 17, 19, 21, 23, 26];

function bodyGeometry(m: ModelSpec): Shapes {
  const L = m.length / 2;
  const W = m.width / 2;
  // Stations close together at the ends, where the shape curves most.
  const zs: number[] = [];
  const N = m.kind === 2 ? 30 : 44;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * 2 - 1;
    zs.push(L * Math.sign(t) * (1 - Math.pow(1 - Math.abs(t), 1.35)));
  }
  const pos: number[] = [];
  const part: number[] = []; // height above the belt 0..1, lateral 0..1, height of glass zone, surface
  const ends = m.kind === 2 ? 0.35 : 0.85;
  const cut = m.kind === 2 ? 0.08 : m.kind === 1 ? 0.13 : 0.2;
  zs.forEach((z) => {
    const e = Math.max(0, (Math.abs(z) - (L - ends)) / ends);
    const w = W * (1 - cut * Math.pow(e, 2.3));
    const round = m.kind === 2 ? 0.05 : 0.07;
    const top = soft(m.top, z, round);
    const belt = Math.min(soft(m.belt, z, 0.12), top - 0.035);
    const floor = m.floor + 0.1 * Math.pow(e, 3);
    const h = top - belt;
    const k = Math.min(1, h / (m.height - 0.95));
    const wt = w * (1 - m.lean * k - 0.05 * (1 - k));
    const crown = 0.035 * (m.kind === 2 ? 0.6 : 1);
    const row: [number, number, number, number, number][] = [];
    const side = (x: number, y: number): void => void row.push([x, y, -1, 1, 0]);
    side(0, floor);
    side(w * 0.88, floor);
    side(w * 0.955, floor + 0.05);
    const mid = floor + (belt - floor) * 0.5;
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const y = floor + 0.1 + (belt - 0.06 - floor - 0.1) * t;
      // A gentle bulge with a crease line below the windows.
      const b = 1 - 0.035 * Math.pow((y - mid) / (belt - floor), 2) * 4 - (m.kind === 2 ? 0 : 0.008 * Math.sin(t * Math.PI * 3));
      side(w * b, y);
    }
    row.push([w * 0.972, belt - 0.02, -0.05, 1, 0]);
    const r = Math.min(0.12, h * 0.5);
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const y = belt + (h - r) * t;
      const x = w * 0.955 + (wt - w * 0.955) * Math.pow(t, 1.15);
      row.push([x, y, (y - belt) / h, 1, 0]);
    }
    for (let i = 1; i <= 4; i++) {
      const a = (i / 4) * (Math.PI / 2);
      row.push([wt - r * (1 - Math.cos(a)) * 1.0, top - r + r * Math.sin(a), 1 - (r * (1 - Math.sin(a))) / h, 1 - (i / 4) * 0.06, 1]);
    }
    for (let i = 1; i <= 5; i++) {
      const t = 1 - i / 5;
      const x = (wt - r) * t;
      row.push([x, top + crown * (1 - t * t), 1, t * 0.94, 1]);
    }
    if (row.length !== ROWS) throw new Error(`car section has ${String(row.length)} points`);
    for (const s of [1, -1])
      for (const p of row) {
        pos.push(p[0] * s, p[1], z);
        part.push(p[2], p[3], h, p[4]);
      }
  });
  const stride = ROWS * 2;
  const allRows = Array.from({ length: ROWS }, (_, j) => j);
  const allStations = zs.map((_, i) => i);
  // The skin stretched over some of the stations and rows.
  const skin = (stations: readonly number[], rows: readonly number[]): number[] => {
    const idx: number[] = [];
    for (let i = 0; i < stations.length - 1; i++)
      for (let k = 0; k < 2; k++)
        for (let j = 0; j < rows.length - 1; j++) {
          const at = (di: number, dj: number): number => stations[i + di]! * stride + k * ROWS + rows[j + dj]!;
          const [a, b, c, d] = [at(0, 0), at(0, 1), at(1, 1), at(1, 0)];
          if (k === 0) idx.push(a, b, c, a, c, d);
          else idx.push(a, c, b, a, d, c);
        }
    return idx;
  };
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(skin(allStations, allRows));
  g.computeVertexNormals();
  // The two halves meet on the middle line: give that seam one shared normal.
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i <= N; i++)
    for (const j of [0, ROWS - 1]) {
      const a = i * stride + j;
      const y = n.getY(a);
      const z = n.getZ(a);
      const l = Math.hypot(y, z) || 1;
      n.setXYZ(a, 0, y / l, z / l);
      n.setXYZ(a + ROWS, 0, y / l, z / l);
    }
  const smooth = n.array;
  g.dispose();
  // With flat ends, mirrors, wheel housings and extras.
  const finish = (stations: readonly number[], rows: readonly number[], fine: boolean): THREE.BufferGeometry => {
    const extra = new GeoBuilder();
    const ex: number[] = [];
    const mark = (flag: number, add: () => void): void => {
      add();
      for (let i = ex.length / 4; i < extra.pos.length / 3; i++) ex.push(-1, 0, 1, flag);
    };
    mark(2, () => {
      for (const [i, dir] of [[N, 1], [0, -1]] as const)
        for (let j = 0; j < rows.length - 1; j++) {
          const [a, b] = [rows[j]!, rows[j + 1]!].map((r) => [pos[(i * stride + r) * 3]!, pos[(i * stride + r) * 3 + 1]!] as const) as [readonly [number, number], readonly [number, number]];
          const put = (x: number, y: number): number => extra.vertex(x, y, zs[i]!, x * 0.12, 0, dir);
          const [p, q, r, s] = [put(a[0], a[1]), put(b[0], b[1]), put(-b[0], b[1]), put(-a[0], a[1])];
          if (dir > 0) extra.quad(s, p, q, r);
          else extra.quad(p, s, r, q);
        }
    });
    mark(3, () => {
      for (const z of [m.axleF, m.axleR]) extra.box(0, m.floor + 0.02, z, m.width - 0.62, m.wheel * 2.25 - m.floor, m.wheel * 2.6, 0, false);
      extra.box(0, 0.17, 0, m.width - 0.5, m.floor - 0.12, m.length - 0.9, 0, false);
    });
    if (m.kind < 2)
      mark(4, () => {
        const mz = m.screen[0] - 0.24;
        const my = read(m.belt, mz) + 0.09;
        for (const s of [1, -1]) {
          if (fine) blob(extra, s * (W + 0.075), my + 0.065, mz, 0.115, 0.075, 0.06);
          else extra.box(s * (W + 0.075), my, mz, 0.2, 0.13, 0.09);
          if (fine) extra.box(s * (W - 0.03), my + 0.02, mz + 0.01, 0.14, 0.035, 0.05, 0, false);
        }
      });
    if (m.name === 'taxi') mark(5, () => extra.box(0, m.height + 0.02, -0.1, 0.62, 0.14, 0.2, 0, false));
    const e = extra.build();
    const cat = (a: ArrayLike<number>, b: ArrayLike<number>): Float32Array => {
      const o = new Float32Array(a.length + b.length);
      o.set(a);
      o.set(b, a.length);
      return o;
    };
    const whole = new THREE.BufferGeometry();
    whole.setAttribute('position', new THREE.BufferAttribute(cat(pos, extra.pos), 3));
    whole.setAttribute('normal', new THREE.BufferAttribute(cat(smooth, e.getAttribute('normal').array), 3));
    whole.setAttribute('aPart', new THREE.BufferAttribute(cat(part, ex), 4));
    whole.setIndex([...skin(stations, rows), ...extra.idx.map((i) => i + pos.length / 3)]);
    whole.computeBoundingSphere();
    return whole;
  };
  return {
    near: finish(allStations, allRows, true),
    far: finish(allStations.filter((i) => i % 3 === 0 || i === 1 || i >= N - 1), FEW_ROWS, false),
  };
}

function wheelGeometry(): Shapes {
  let g = new GeoBuilder(); // radius 1, axle along x, middle at the origin
  const ring = (list: readonly (readonly [x: number, r: number])[], color: readonly [number, number, number], seg = 20): void => {
    g.color = color;
    const base = g.pos.length / 3;
    list.forEach(([x, r], i) => {
      const a = list[Math.max(0, i - 1)]!;
      const b = list[Math.min(list.length - 1, i + 1)]!;
      const dx = b[0] - a[0];
      const dr = b[1] - a[1];
      const l = Math.hypot(dx, dr) || 1;
      for (let k = 0; k <= seg; k++) {
        const t = (k / seg) * Math.PI * 2;
        g.vertex(x, Math.cos(t) * r, Math.sin(t) * r, -dr / l, (Math.cos(t) * dx) / l, (Math.sin(t) * dx) / l);
      }
    });
    for (let i = 0; i < list.length - 1; i++)
      for (let k = 0; k < seg; k++) {
        const a = base + i * (seg + 1) + k;
        g.quad(a, a + 1, a + seg + 2, a + seg + 1);
      }
  };
  const w = 0.31;
  ring([[-w, 0.7], [-w * 0.98, 0.9], [-w * 0.8, 0.985], [0, 1], [w * 0.8, 0.985], [w * 0.98, 0.9], [w, 0.7]], [0.018, 0.018, 0.019]);
  ring([[w * 0.98, 0.71], [w * 0.9, 0.67], [w * 0.3, 0.63]], [0.36, 0.365, 0.38]);
  ring([[-w * 0.6, 0.0], [-w, 0.7]], [0.02, 0.02, 0.02]);
  ring([[w * 0.28, 0.64], [w * 0.22, 0.01]], [0.03, 0.03, 0.032]);
  ring([[w * 0.75, 0.001], [w * 0.75, 0.14], [w * 0.5, 0.17]].reverse() as [number, number][], [0.33, 0.335, 0.35]);
  // Five pairs of narrow spokes, running apart a little towards the rim.
  for (let i = 0; i < 10; i++) {
    const a = (Math.floor(i / 2) / 5) * Math.PI * 2;
    const s = i % 2 ? 1 : -1;
    const p = (r: number, o: number, x: number, nx: number, side: number): number => {
      const c = s * (0.035 + 0.12 * r) + o; // across the spoke
      return g.vertex(x, Math.cos(a) * r - Math.sin(a) * c, Math.sin(a) * r + Math.cos(a) * c, nx, -Math.sin(a) * side, Math.cos(a) * side);
    };
    const [r0, r1, h0, h1] = [0.08, 0.665, 0.034, 0.042];
    const [x0, x1] = [w * 0.7, w * 0.88];
    g.color = [0.34, 0.345, 0.36];
    g.quad(p(r0, -h0, x0, 1, -0.2), p(r1, -h1, x1, 1, -0.2), p(r1, h1, x1, 1, 0.2), p(r0, h0, x0, 1, 0.2));
    g.color = [0.21, 0.213, 0.222];
    for (const k of [-1, 1]) {
      const q = [p(r0, k * h0, x0, 0.1, k), p(r1, k * h1, x1, 0.1, k), p(r1, k * h1 * 0.6, w * 0.42, 0.1, k), p(r0, k * h0 * 0.6, w * 0.34, 0.1, k)] as const;
      if (k > 0) g.quad(q[0], q[1], q[2], q[3]);
      else g.quad(q[3], q[2], q[1], q[0]);
    }
  }
  // Brake disc behind them.
  ring([[w * 0.3, 0.46], [w * 0.3, 0.16]], [0.24, 0.235, 0.23]);
  const near = g.build();
  g = new GeoBuilder();
  ring([[-w, 0.5], [-w, 0.98], [w, 0.98], [w * 0.95, 0.68]], [0.018, 0.018, 0.019], 12);
  ring([[w * 0.7, 0.68], [w * 0.7, 0.02]], [0.15, 0.152, 0.158], 12);
  return { near, far: g.build() };
}

const BODY = /* glsl */ `
{
  float L = uDim.x, W = uDim.y, R = uDim.z, F = uDim.w, y = vOP.y, ax = abs(vOP.x), side = sign(vOP.x), up = vPart.x, flag = vPart.w;
  float fz = fwidth(vOP.z), fy = fwidth(y), fx = fwidth(vOP.x), fp = fwidth(vPart.y), on = step(0.5, vLamps.z), lampY = uLampY.x, tailY = uLampY.y;
  bool bus = uAxle.z > 1.5, van = uAxle.z > 0.5 && !bus, car = !bus && !van, skin = flag < 2.5;
  coat = 1.0; metal = 0.35; rough = 0.42;
  occ = mix(0.35, 1.0, smoothstep(0.1, 0.75, y));
  if (skin && ax > W - 0.42) {
    float d = min(length(vec2(vOP.z - uAxle.x, y - R)), length(vec2(vOP.z - uAxle.y, y - R)));
    if (d < R * 1.14) discard;
    color *= mix(0.25, 1.0, smoothstep(R * 1.15, R * 1.2, d));
    if (uAxle.w > 0.5 && d < R * 1.32) { color = vec3(0.025); coat = 0.0; metal = 0.0; rough = 0.7; }
  }
  if (skin) {
    float win = 0.0, gap = 0.0, trim = 0.0, frit = 0.0, onSide = step(flag, 0.5) * step(0.0, up), topSide = step(0.5, flag) * step(flag, 1.5);
    if (bus) {
      float bz = mod(vOP.z + L, 1.58);
      win = onSide * smoothstep(1.08, 1.1, y) * smoothstep(2.62, 2.6, y) * (1.0 - band(bz, 0.0, 0.045, fz)) * step(abs(vOP.z), L - 0.12);
      float door = step(0.0, side) * (step(abs(vOP.z - L + 0.95), 0.6) + step(abs(vOP.z + 0.2), 0.62)); door *= step(0.42, y) * step(y, 2.5);
      win = max(win * (1.0 - door), door * (1.0 - band(fract((vOP.z - L + 0.95) / 0.6 + 0.5), 0.0, 0.05, fz / 0.6)) * step(0.5, y) * step(y, 2.42));
      trim = door * (1.0 - win);
      win = max(win, step(L - 0.2, vOP.z) * smoothstep(0.95, 0.97, y) * smoothstep(2.66, 2.64, y));
      win = max(win, step(vOP.z, 0.05 - L) * step(1.5, flag) * smoothstep(1.7, 1.72, y) * smoothstep(2.6, 2.58, y) * step(ax, 0.9));
      gap = band(y, 1.0, 0.008, fy) * onSide + band(y, 0.62, 0.006, fy) * step(flag, 0.5);
    } else {
      float edge = (1.0 - up) * vPart.z, low = up * vPart.z, back = van ? uPillar.x : uScreen.w + 0.34;
      win = onSide * smoothstep(0.065, 0.075, edge) * smoothstep(0.012, 0.022, low) * step(vOP.z, uScreen.x - 0.16) * step(back, vOP.z);
      trim = onSide * smoothstep(0.045, 0.055, edge) * step(vOP.z, uScreen.x - 0.1) * step(back - 0.04, vOP.z) * (1.0 - win);
      float post_ = max(band(vOP.z, uPillar.x, 0.042, fz), band(vOP.z, uPillar.y, 0.042, fz));
      win *= 1.0 - post_;
      vec2 f_ = smoothstep(vec2(uScreen.y, uScreen.x), vec2(uScreen.y + 0.03, uScreen.x - 0.03), vec2(vOP.z));
      float ws = topSide * f_.x * f_.y * smoothstep(0.93, 0.915, vPart.y);
      frit = ws * max(max(smoothstep(uScreen.y + 0.1, uScreen.y + 0.04, vOP.z), smoothstep(uScreen.x - 0.12, uScreen.x - 0.07, vOP.z)), smoothstep(0.86, 0.9, vPart.y));
      if (car) {
        vec2 b_ = smoothstep(vec2(uScreen.z, uScreen.w), vec2(uScreen.z - 0.03, uScreen.w + 0.03), vec2(vOP.z));
        float rs = topSide * b_.x * b_.y * smoothstep(0.9, 0.885, vPart.y);
        frit = max(frit, rs * max(max(smoothstep(uScreen.z - 0.09, uScreen.z - 0.04, vOP.z), smoothstep(uScreen.w + 0.1, uScreen.w + 0.05, vOP.z)), smoothstep(0.82, 0.86, vPart.y)));
        ws = max(ws, rs);
        // Bonnet, boot and door handles.
        gap = topSide * max(band(vOP.z, uScreen.x + 0.08, 0.006, fz), step(uScreen.x + 0.08, vOP.z) * band(vPart.y, 0.88, 0.005, fp));
        gap = max(gap, step(vOP.z, uScreen.w - 0.02) * step(flag, 1.5) * band(y, tailY - 0.2, 0.004, fy) * step(vOP.z, 0.4 - L));
        if (flag < 0.5) for (int i = 0; i < 2; i++) {
          float hd = box(vec2(vOP.z, y), vec2(uPillar[i] + 0.15, uLampY[2 + i] - 0.13), vec2(0.085, 0.014), 0.012);
          color *= mix(1.0, 0.35, smoothstep(0.02, 0.0, abs(hd - 0.006)));
        }
      }
      win = max(win, ws);
      if (flag < 0.5) gap = max(gap, max(max(band(vOP.z, uScreen.x - 0.2, 0.005, fz), band(vOP.z, uPillar.x, 0.005, fz)), band(vOP.z, uPillar.y, 0.005, fz)) * step(F + 0.12, y) * step(up, 0.95));
    }
    // Road dirt gathers low down.
    float dirt = smoothstep(0.7, 0.2, y) * smoothstep(0.25, 0.7, fbm(vOP.zy * 3.0 + vId * 5.0));
    color = mix(color, vec3(0.17, 0.15, 0.125), 0.3 * dirt); coat *= 1.0 - 0.6 * dirt;
    color = mix(color, vec3(0.012), trim * 0.92);
    color *= 1.0 - 0.85 * gap;
    float sill = 1.0 - smoothstep(F + 0.09, F + 0.1, y);
    color = mix(color, vec3(0.02), sill); coat *= 1.0 - sill;

    vec2 p = vec2(ax, y);
    if (vOP.z > L - 0.55) {
      if (!bus) {
        float gr = box(p, vec2(0.0, lampY - 0.05), vec2(W * 0.5, 0.075), 0.03), lo = box(p, vec2(0.0, F + 0.14), vec2(W * 0.68, 0.07), 0.03);
        if (vOP.z > L - 0.3) {
          if (min(gr, lo) < 0.0) { float s = smoothstep(0.3, 0.5, abs(fract(y / 0.027) - 0.5)); color = mix(vec3(0.012), vec3(0.09), s * smoothstep(0.02, 0.004, fy)); coat = 0.3; }
          if (abs(gr) < 0.008) { color = vec3(0.55); metal = 1.0; rough = 0.2; coat = 0.0; }
        }
      }
      float hl = box(vec2(ax, y + (W - ax) * 0.1), vec2(W * 0.8, lampY), vec2(W * 0.21, van ? 0.1 : 0.055), 0.035);
      if (hl < 0.0) {
        // Lenses sit deep behind clear plastic.
        float in_ = smoothstep(0.0, -0.012, hl), ys = y + (W - ax) * 0.1 - lampY, rr = length(vec2(fract((ax - W * 0.62) / (W * 0.125)) - 0.5, ys / 0.085));
        float eye = smoothstep(0.34, 0.28, rr), ring_ = smoothstep(0.045, 0.01, abs(rr - 0.38));
        color = mix(vec3(0.02), mix(vec3(0.045), vec3(0.3), eye) + 0.35 * ring_, in_); metal = 0.8 * max(eye, ring_); rough = 0.3; coat = 1.0;
        float drl = in_ * smoothstep(0.009, 0.005, abs(ys + (van ? 0.075 : 0.036)));
        glow += vec3(1.0, 0.97, 0.9) * (drl * (2.2 + 2.0 * uNight) + eye * uNight * 22.0) * on;
        if ((side > 0.0 ? vLamps.y > 0.5 : vLamps.y < -0.5) && ax > W * 0.9) glow += vec3(9.0, 3.2, 0.1);
      }
      if (bus && box(p, vec2(0.0, 2.82), vec2(0.95, 0.13), 0.02) < 0.0) {
        vec2 q = vec2(vOP.x, y - 2.72) / vec2(0.105, 0.2);
        float ch = step(0.3, hash21(floor(vec2(vOP.x / 0.026, y / 0.026)) + 3.0)) * step(0.0, q.y) * step(q.y, 1.0) * step(ax, 0.72) * step(abs(fract(q.x) - 0.5), 0.38);
        win = 0.0; color = vec3(0.01); glow += vec3(4.0, 1.7, 0.1) * ch;
      }
    }
    if (vOP.z < 0.5 - L) {
      float tl = car ? box(p, vec2(W * 0.78, tailY - 0.06), vec2(W * 0.27, 0.058), 0.03) : box(p, vec2(W * 0.9, tailY), vec2(0.075, 0.24), 0.03);
      if (tl < 0.0) {
        float rim = smoothstep(-0.006, -0.012, tl) * smoothstep(-0.03, -0.022, tl);
        // Fine ribs behind the red glass, a clear lens for the reversing light towards the middle.
        float rib = smoothstep(0.2, 0.5, abs(fract((car ? ax : y) / 0.02) - 0.5)), clear_ = car ? step(ax, W * 0.62) : step(y, tailY - 0.14);
        color = mix(mix(vec3(0.06, 0.002, 0.003), vec3(0.3, 0.008, 0.01), rib), mix(vec3(0.16), vec3(0.42), rib), clear_) * smoothstep(0.002, -0.02, tl); metal = 0.0; rough = 0.2; win = 0.0; coat = 1.0;
        glow += vec3(1.0, 0.03, 0.02) * (rim * (0.5 + 3.2 * uNight) * on + 9.0 * vLamps.x * (1.0 - clear_) * (0.45 + 0.55 * rib));
        if (side > 0.0 ? vLamps.y > 0.5 : vLamps.y < -0.5) glow = mix(glow, vec3(9.0, 3.2, 0.1), step(W * 0.84, ax));
      }
      float low = step(y, F + 0.2); color = mix(color, vec3(0.022), low); coat *= 1.0 - 0.8 * low;
    }
    float py = vOP.z > 0.0 ? (bus ? 0.5 : lampY - 0.19) : (car ? tailY - 0.3 : 0.62);
    if (abs(vOP.z) > L - 0.4 && flag > -0.5 && box(p, vec2(0.0, py), vec2(0.26, 0.056), 0.008) < 0.0) {
      vec2 at = vec2((vOP.z > 0.0 ? vOP.x : -vOP.x) / 0.52 + 0.5, (py + 0.056 - y) / 0.112), row = vec2(mod(vId, 2.0), floor(mod(vId, 16.0) * 0.5));
      color = mix(vec3(0.03), vOP.z > 0.0 ? vec3(0.62) : vec3(0.6, 0.42, 0.05), texture2D(tPlate, (row + at) / vec2(2.0, 8.0)).r); metal = 0.0; rough = 0.45; coat = 0.0; win = 0.0;
    }
    if (win > 0.01) {
      glow += win * (1.0 - frit) * 0.72 * cabin(vOP, normalize(vOP - vEye), -V, ambientAt(vWPos + G * 1.4), on);
      color = mix(color, vec3(0.004), win); metal *= 1.0 - win; rough = mix(rough, 0.04, win); coat *= 1.0 - win;
      f0 = win > 0.5 ? vec3(0.055) : f0;
    }
  } else if (flag < 3.5) { color = vec3(0.006); metal = 0.0; rough = 1.0; coat = 0.0; }
  else if (flag > 4.5) { color = vec3(0.9, 0.7, 0.2); metal = 0.0; coat = 0.0; glow += vec3(1.0, 0.75, 0.25) * (0.35 + 2.2 * uNight) * on; }
  else if (vON.z < -0.7) { color = vec3(0.6); metal = 1.0; rough = 0.05; coat = 0.0; }
}`;

/** What is seen through the windows: seats, people, and the street on the other side. */
const CABIN = /* glsl */ `
varying vec4 vPart; varying vec3 vOP, vON; flat varying vec3 vLamps, vEye; flat varying float vId;
uniform vec4 uDim, uAxle, uScreen, uPillar, uLampY; uniform sampler2D tPlate;
float band(float v, float c, float hw, float fw){ return clamp((hw - abs(v - c)) / max(fw, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, 2.5 * hw / max(fw, 1e-4)); }
float box(vec2 p, vec2 c, vec2 h, float r){ vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
float hitBox(vec3 o, vec3 d, vec3 c, vec3 h){ vec3 m = (c - o) / d, k = abs(h / d), a = m - k, b = m + k; float n = max(max(a.x, a.y), a.z); return n > min(min(b.x, b.y), b.z) || n < 0.0 ? 99.0 : n; }
float hitBall(vec3 o, vec3 d, vec3 c, vec3 r){ vec3 q = (o - c) / r, e = d / r; float a = dot(e, e), b = dot(q, e), s = b * b - a * (dot(q, q) - 1.0); return s < 0.0 ? 99.0 : (-b - sqrt(s)) / a; }
vec3 clothes(vec2 who){ vec3 h = hash23(who); return 0.25 * mix(vec3(dot(h, vec3(0.333))), h, 0.3); }
vec3 cabin(vec3 o, vec3 d, vec3 wd, Ambient a, float busy){
  float H = uPillar.w, F = uDim.w, W = uDim.y; bool bus = uAxle.z > 1.5, van = uAxle.z > 0.5 && !bus;
  float z1 = bus ? uDim.x - 0.1 : uScreen.x - 0.1, z0 = bus ? 0.1 - uDim.x : van ? uPillar.x - 0.25 : uScreen.w + 0.1, sill = bus ? 1.1 : uLampY.z + 0.08;
  vec3 light = ambientOn(a, vec3(0.0, 1.0, 0.0));
  if (bus) light = light * 1.5 + vec3(1.0, 0.93, 0.8) * (0.2 + 1.3 * uNight) * busy;
  vec3 c = vec3(0.0, (F + H) * 0.5, (z0 + z1) * 0.5), h = vec3(W - 0.1, (H - F) * 0.5 - 0.05, (z1 - z0) * 0.5);
  d = vec3(abs(d.x) < 1e-3 ? 1e-3 : d.x, abs(d.y) < 1e-3 ? 1e-3 : d.y, abs(d.z) < 1e-3 ? 1e-3 : d.z);
  vec3 tt = (c + sign(d) * h - o) / d;
  float t = max(min(tt.x, min(tt.y, tt.z)), 0.0), r1 = hash21(vec2(vId, 1.7)), r2 = hash21(vec2(vId, 8.3)), n;
  vec3 e = o + d * t, col = light * (e.y > H - 0.12 ? 0.05 : 0.02);
  if (e.y > sill && e.y < H - 0.14 && !(van && e.z < z0 + 0.02)) col = softMirror(wd, 0.35, a) * 0.13;
  vec3 seat = mix(vec3(0.03), vec3(0.13, 0.11, 0.09), step(0.75, r1)), tone = vec3(-1.0);
  if (bus) {
    seat = vec3(0.03, 0.07, 0.2);
    for (int s = 0; s < 2; s++) {
      n = ((s == 0 ? 0.7 : -0.7) - o.x) / d.x;
      if (n < 0.0 || n > t) continue;
      vec3 k = o + d * n; float i = floor(k.z / 0.86), f = (fract(k.z / 0.86) - 0.5) * 0.86, r = hash21(vec2(i, vId * 3.0 + float(s)));
      if (abs(k.z) > uDim.x - 1.3) continue;
      bool head = length(vec2(f - 0.17, k.y - 1.5 - 0.08 * r)) < 0.115, body_ = box(vec2(f - 0.14, k.y), vec2(0.0, 1.13), vec2(0.13, 0.27), 0.11) < 0.0;
      if (busy > 0.5 && r > 0.55 && (head || body_)) { t = n; tone = head ? mix(vec3(0.03, 0.02, 0.015), vec3(0.3, 0.17, 0.1), step(0.0, 0.17 + k.y - 1.55 - f)) : clothes(vec2(i, vId)); }
      else if (abs(f + 0.05) < 0.06 && k.y < 1.5) { t = n; tone = seat; }
    }
    n = hitBox(o, d, vec3(0.0, 1.28, z1 - 0.25), vec3(W, 0.12, 0.2)); if (n < t) { t = n; tone = vec3(0.02); }
  } else {
    float zs = van ? uPillar.x + 0.1 : uPillar.x + 0.1, top = H - 0.36;
    for (int s = -1; s < 2; s += 2) {
      float X = float(s) * 0.37;
      n = min(hitBox(o, d, vec3(X, (F + top) * 0.5 - 0.05, zs), vec3(0.2, (top - F) * 0.5 - 0.05, 0.06)), min(hitBall(o, d, vec3(X, top - 0.12, zs), vec3(0.25, 0.17, 0.08)), hitBall(o, d, vec3(X, top + 0.09, zs - 0.03), vec3(0.13, 0.07, 0.05))));
      if (n > 0.0 && n < t) { t = n; tone = seat; }
    }
    if (!van) { n = hitBox(o, d, vec3(0.0, F + 0.4, uScreen.z + 0.02), vec3(W - 0.28, 0.42, 0.08)); if (n < t) { t = n; tone = seat; } }
    n = hitBox(o, d, vec3(0.0, uLampY.z - 0.08, uScreen.x - 0.42), vec3(W - 0.2, 0.09, 0.22)); if (n < t) { t = n; tone = vec3(0.02); }
    if (busy > 0.5) for (int s = 0; s < (r2 > 0.6 ? 2 : 1); s++) {
      // The driver sits on the right, sometimes with somebody next to them.
      float X = s == 0 ? -0.37 : 0.37, q = hash21(vec2(vId, 20.0 + float(s)));
      n = hitBall(o, d, vec3(X, H - 0.58, zs + 0.15), vec3(0.22, 0.24, 0.13)); if (n < t && n > 0.0) { t = n; tone = clothes(vec2(vId, float(s))); }
      n = hitBall(o, d, vec3(X, H - 0.27, zs + 0.17), vec3(0.083, 0.12, 0.1));
      if (n < t && n > 0.0) { t = n; vec3 k = o + d * n; tone = k.z > zs + 0.19 && k.y < H - 0.22 ? mix(vec3(0.42, 0.25, 0.17), vec3(0.12, 0.06, 0.035), q) : mix(vec3(0.02, 0.015, 0.01), vec3(0.16, 0.1, 0.05), step(0.7, q)); }
    }
  }
  return tone.x >= 0.0 ? tone * light * (bus ? 0.5 : 0.45) : col;
}`;

let sheet: THREE.CanvasTexture | null = null;
/** Sixteen number plates, dark letters on white. */
function plates(): THREE.Texture | null {
  if (typeof document === 'undefined') return null; // the tests run without a screen
  if (sheet) return sheet;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 448;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  g.font = '700 46px "DIN Alternate", "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const rng = new Rng(77);
  const letter = (): string => 'ABCDEFGHJKLMNPRSTUVWXYZ'[rng.int(0, 22)]!;
  for (let i = 0; i < 16; i++) {
    const text = `${letter()}${letter()}${String(rng.int(10, 74))} ${letter()}${letter()}${letter()}`;
    g.fillText(text, 128 + (i % 2) * 256, Math.floor(i / 2) * 56 + 30, 226);
  }
  sheet = new THREE.CanvasTexture(c);
  sheet.flipY = false;
  sheet.anisotropy = 4;
  return sheet;
}

function bodyMaterial(m: ModelSpec): THREE.ShaderMaterial {
  const L = m.length / 2;
  const four = (a: number, b: number, c: number, d: number): { value: THREE.Vector4 } => ({ value: new THREE.Vector4(a, b, c, d) });
  const [p0 = -99, p1 = -99] = m.pillars;
  return lit({
    key: 'traffic',
    mirror: 'city',
    coat: true,
    uniforms: {
      tPlate: { value: plates() },
      uDim: four(L, m.width / 2, m.wheel, m.floor),
      uAxle: four(m.axleF, m.axleR, m.kind, m.name === 'suv' ? 1 : 0),
      uScreen: four(...m.screen, ...m.back),
      uPillar: four(p0, p1, 0, m.height),
      uLampY: four(
        m.kind === 2 ? 0.72 : read(m.belt, L - 0.1) + 0.03,
        m.kind === 2 ? 0.95 : m.kind === 1 ? 1.0 : read(m.belt, -L) + 0.02,
        read(m.belt, p0),
        read(m.belt, p1),
      ),
    },
    vertexPars: 'attribute vec4 aPart, aLamps; varying vec4 vPart; varying vec3 vOP, vON; flat varying vec3 vLamps, vEye; flat varying float vId;',
    vertexMain: `vPart = aPart; vOP = position; vON = normal; vLamps = aLamps.xyz; vId = aLamps.w;
      vEye = transpose(mat3(toWorld)) * (cameraPosition - toWorld[3].xyz);`,
    fragmentPars: CABIN,
    surface: BODY,
  });
}

const buffer = (count: number, size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;

/** Copies of one shape that are placed anew for every picture: in detail near the player, simpler further away. */
class Herd {
  readonly group = new THREE.Group();
  protected readonly near: THREE.InstancedMesh;
  protected readonly far: THREE.InstancedMesh;
  private readonly used = new Map<THREE.InstancedMesh, number>();

  constructor(shapes: Shapes, near: THREE.Material, far: THREE.Material, count: number) {
    const make = (shape: THREE.BufferGeometry, material: THREE.Material, layer: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(shape, material, Math.max(1, count));
      m.count = 0;
      m.castShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.userData['cast'] = { shape: shapes.far, layer } satisfies Cast;
      this.group.add(m);
      return m;
    };
    this.near = make(shapes.near, near, CAST.near);
    this.far = make(shapes.far, far, CAST.middle);
  }

  begin(): void {
    this.used.set(this.near, 0).set(this.far, 0);
  }
  /** Adds one more and gives its number. */
  place(at: THREE.Matrix4, close: boolean): number {
    const m = close ? this.near : this.far;
    const i = this.used.get(m)!;
    this.used.set(m, i + 1);
    m.setMatrixAt(i, at);
    return i;
  }
  end(): void {
    for (const [m, n] of this.used) {
      m.count = n;
      m.visible = n > 0;
      if (n > 0) send(m.instanceMatrix, n);
    }
  }
  protected count(m: THREE.InstancedMesh): number {
    return this.used.get(m) ?? 0;
  }
}
/** Marks the first `n` entries as changed. */
function send(a: THREE.InstancedBufferAttribute, n: number): void {
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * a.itemSize);
  a.needsUpdate = true;
}

/** All cars of one kind. */
export class CarFleet extends Herd {
  constructor(spec: ModelSpec, count: number) {
    super(bodyGeometry(spec), bodyMaterial(spec), bodyMaterial(spec), count);
    for (const m of [this.near, this.far]) {
      m.geometry.setAttribute('aLamps', buffer(Math.max(1, count), 4));
      m.instanceColor = buffer(Math.max(1, count), 3);
    }
    withRays(this.near);
  }

  /** `blink` is 1 for left and -1 for right; `on` is 0 for a parked car; `id` picks driver and number plate. */
  put(at: THREE.Matrix4, close: boolean, color: THREE.Color, brake: number, blink: number, on: number, id: number): void {
    const i = this.place(at, close);
    const m = close ? this.near : this.far;
    m.instanceColor!.setXYZ(i, color.r, color.g, color.b);
    (m.geometry.getAttribute('aLamps') as THREE.InstancedBufferAttribute).setXYZW(i, brake, blink, on, id);
  }
  override end(): void {
    super.end();
    for (const m of [this.near, this.far]) {
      const n = this.count(m);
      if (n === 0) continue;
      send(m.instanceColor!, n);
      send(m.geometry.getAttribute('aLamps') as THREE.InstancedBufferAttribute, n);
    }
  }
}

export class Wheels extends Herd {
  constructor(count: number) {
    const m = lit({
      key: 'wheel',
      vertexColors: true,
      surface: 'float mt = smoothstep(0.2, 0.3, vTint.r); metal = mt * 0.9; rough = mix(0.9, 0.3, mt); occ = 0.55;',
    });
    super(wheelGeometry(), m, m, count);
  }
}

/** Soft dark patches under cars, where hardly any light from the sky gets to. */
export function underMesh(count: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    plain(
      'under',
      `varying vec2 vP; flat varying vec2 vHalf;
      void main(){ vHalf = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz)) * 0.5; vP = position.xz * vHalf * 2.0; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      `varying vec2 vP; flat varying vec2 vHalf;
      void main(){ vec2 d = abs(vP) - vHalf + ${UNDER.toFixed(2)} + 0.35; float r = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
        float a = smoothstep(${UNDER.toFixed(2)} + 0.3, 0.1, r); gl_FragColor = vec4(vec3(0.0), a * a * 0.9); }`,
      { ...OVERLAY, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
    ),
    Math.max(1, count),
  );
  m.count = count;
  m.frustumCulled = false;
  m.renderOrder = 3; // also over the light of headlamps from behind
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return m;
}
/** How far the patch reaches out from under the car, m. */
const UNDER = 0.45;
export function underAt(base: THREE.Matrix4, width: number, length: number, to: THREE.Matrix4): THREE.Matrix4 {
  return to.makeScale(width + UNDER * 2, 1, length + UNDER * 2).setPosition(0, 0.02, 0).premultiply(base);
}

/** Wheel positions of a model: left/right, front/back. */
export function wheelSpots(m: ModelSpec): readonly { x: number; z: number; front: boolean }[] {
  const x = m.width / 2 - m.wheel * 0.31 - 0.035;
  return [
    { x, z: m.axleF, front: true },
    { x: -x, z: m.axleF, front: true },
    { x, z: m.axleR, front: false },
    { x: -x, z: m.axleR, front: false },
  ];
}
