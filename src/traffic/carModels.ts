import * as THREE from 'three';
import { enhance } from '../core/materials.ts';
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

const PAINTS = [0x8f9296, 0x1b1d20, 0xd9dad8, 0xe9e9e6, 0x3a3e44, 0x0d2745, 0x5c0c10, 0x24303a, 0x6d7074, 0x14301f, 0x7c2a10, 0x9aa3a8];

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
    screen: [1.92, 1.02], back: [-2.68, -2.7], pillars: [0.62], lean: 0.1, kind: 1, share: 1.4, colors: [0xe9e9e6, 0xe9e9e6, 0xd9dad8, 0x3a3e44, 0x0d2745],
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

function bodyGeometry(m: ModelSpec): THREE.BufferGeometry {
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
  const idx: number[] = [];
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
  for (let i = 0; i < N; i++)
    for (let s = 0; s < 2; s++)
      for (let j = 0; j < ROWS - 1; j++) {
        const a = i * stride + s * ROWS + j;
        const b = a + stride;
        if (s === 0) idx.push(a, a + 1, b + 1, a, b + 1, b);
        else idx.push(a, b + 1, a + 1, a, b, b + 1);
      }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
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
  // Flat ends, mirrors, wheel housings and extras.
  const extra = new GeoBuilder();
  const ex: number[] = [];
  const mark = (flag: number, from: number): void => {
    for (let i = from; i < extra.pos.length / 3; i++) ex.push(-1, 0, 1, flag);
  };
  for (const [i, dir] of [[N, 1], [0, -1]] as const) {
    const from = extra.pos.length / 3;
    const z = zs[i]!;
    const ring: [number, number][] = [];
    for (let j = 0; j < ROWS; j++) ring.push([pos[(i * stride + j) * 3]!, pos[(i * stride + j) * 3 + 1]!]);
    for (let j = 0; j < ROWS - 1; j++) {
      const a = ring[j]!;
      const b = ring[j + 1]!;
      const put = (x: number, y: number): number => extra.vertex(x, y, z, x * 0.12, 0, dir);
      const [p, q, r, s] = [put(a[0], a[1]), put(b[0], b[1]), put(-b[0], b[1]), put(-a[0], a[1])];
      if (dir > 0) extra.quad(s, p, q, r);
      else extra.quad(p, s, r, q);
    }
    mark(2, from);
  }
  let from = extra.pos.length / 3;
  for (const z of [m.axleF, m.axleR]) extra.box(0, m.floor + 0.02, z, m.width - 0.62, m.wheel * 2.25 - m.floor, m.wheel * 2.6, 0, false);
  extra.box(0, 0.17, 0, m.width - 0.5, m.floor - 0.12, m.length - 0.9, 0, false);
  mark(3, from);
  if (m.kind < 2) {
    from = extra.pos.length / 3;
    const mz = m.screen[0] - 0.24;
    const my = read(m.belt, mz) + 0.09;
    for (const s of [1, -1]) {
      blob(extra, s * (W + 0.075), my + 0.065, mz, 0.115, 0.075, 0.06);
      extra.box(s * (W - 0.03), my + 0.02, mz + 0.01, 0.14, 0.035, 0.05, 0, false);
    }
    mark(4, from);
  }
  if (m.name === 'taxi') {
    from = extra.pos.length / 3;
    extra.box(0, m.height + 0.02, -0.1, 0.62, 0.14, 0.2, 0, false);
    mark(5, from);
  }
  const e = extra.build();
  const joined = new THREE.BufferGeometry();
  const cat = (a: ArrayLike<number>, b: ArrayLike<number>): Float32Array => {
    const o = new Float32Array(a.length + b.length);
    o.set(a);
    o.set(b, a.length);
    return o;
  };
  joined.setAttribute('position', new THREE.BufferAttribute(cat(pos, extra.pos), 3));
  joined.setAttribute('normal', new THREE.BufferAttribute(cat(n.array, e.getAttribute('normal').array), 3));
  joined.setAttribute('aPart', new THREE.BufferAttribute(cat(part, ex), 4));
  joined.setIndex([...idx, ...extra.idx.map((i) => i + pos.length / 3)]);
  g.dispose();
  g = joined;
  g.computeBoundingSphere();
  return g;
}

function wheelGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder(); // radius 1, axle along x, middle at the origin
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
  ring([[w * 0.98, 0.71], [w * 0.9, 0.67], [w * 0.3, 0.63]], [0.5, 0.51, 0.53]);
  ring([[-w * 0.6, 0.0], [-w, 0.7]], [0.02, 0.02, 0.02]);
  ring([[w * 0.28, 0.64], [w * 0.22, 0.01]], [0.03, 0.03, 0.032]);
  ring([[w * 0.75, 0.001], [w * 0.75, 0.14], [w * 0.5, 0.17]].reverse() as [number, number][], [0.45, 0.46, 0.48]);
  // Ten flat spokes, wider towards the rim.
  g.color = [0.46, 0.47, 0.49];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + (i % 2 ? -0.08 : 0.08);
    const p = (r: number, o: number, x: number): number =>
      g.vertex(x, Math.cos(a) * r - Math.sin(a) * o, Math.sin(a) * r + Math.cos(a) * o, 0.94, -Math.sin(a) * Math.sign(o) * 0.34, Math.cos(a) * Math.sign(o) * 0.34);
    g.quad(p(0.1, -0.035, w * 0.66), p(0.68, -0.085, w * 0.84), p(0.68, 0.085, w * 0.84), p(0.1, 0.035, w * 0.66));
    for (const s of [-1, 1]) {
      const q = [p(0.1, s * 0.035, w * 0.66), p(0.68, s * 0.085, w * 0.84), p(0.68, s * 0.07, w * 0.4), p(0.1, s * 0.03, w * 0.4)];
      if (s > 0) g.quad(q[0]!, q[1]!, q[2]!, q[3]!);
      else g.quad(q[3]!, q[2]!, q[1]!, q[0]!);
    }
  }
  return g.build();
}

const f = (n: number): string => n.toFixed(4);

function bodyMaterial(m: ModelSpec): THREE.MeshPhysicalMaterial {
  const L = m.length / 2;
  const W = m.width / 2;
  const line = (z: number): string => `gap = max(gap, inBand(vOP.z, ${f(z)}, 0.005, fz) * step(${f(m.floor + 0.12)}, y) * step(up, 0.95));`;
  const doors = [m.screen[0] - 0.2, ...m.pillars].map(line).join('\n');
  const pillars = m.pillars.map((z) => `win *= 1.0 - inBand(vOP.z, ${f(z)}, 0.042, fz);`).join('\n');
  const sideWindows =
    m.kind === 2
      ? `float bz = mod(vOP.z + ${f(L)}, 1.58); win = onSide * smoothstep(1.08, 1.1, y) * smoothstep(2.62, 2.6, y) * (1.0 - inBand(bz, 0.0, 0.045, fz)) * step(abs(vOP.z), ${f(L - 0.12)});
         float door = step(0.0, side) * (step(abs(vOP.z - ${f(L - 0.95)}), 0.6) + step(abs(vOP.z + 0.2), 0.62)); win = max(win, door * step(0.42, y) * step(y, 2.5) * (1.0 - inBand(fract((vOP.z - ${f(L - 0.95)}) / 1.2 + 0.0), 0.0, 0.02, fz)));`
      : `float edge = (1.0 - up) * vPart.z; float low = up * vPart.z;
         win = onSide * smoothstep(0.065, 0.075, edge) * smoothstep(0.012, 0.022, low) * step(vOP.z, ${f(m.screen[0] - 0.16)}) * step(${f(m.kind === 1 ? m.pillars[0]! : m.back[1] + 0.34)}, vOP.z);
         trim = onSide * step(0.0, up) * step(edge, 9.0) * smoothstep(0.045, 0.055, edge) * step(vOP.z, ${f(m.screen[0] - 0.1)}) * step(${f(m.kind === 1 ? m.pillars[0]! : m.back[1] + 0.3)}, vOP.z) * (1.0 - win);`;
  const screens =
    m.kind === 2
      ? `float fr = step(1.5, vPart.w) * step(vPart.w, 2.5); win = max(win, step(${f(L - 0.2)}, vOP.z) * smoothstep(0.95, 0.97, y) * smoothstep(2.66, 2.64, y));
         win = max(win, step(vOP.z, ${f(-L + 0.05)}) * fr * smoothstep(1.7, 1.72, y) * smoothstep(2.6, 2.58, y) * step(ax, 0.9));`
      : `float la = vPart.y; win = max(win, topSide * smoothstep(${f(m.screen[1])}, ${f(m.screen[1] + 0.03)}, vOP.z) * smoothstep(${f(m.screen[0])}, ${f(m.screen[0] - 0.03)}, vOP.z) * smoothstep(0.93, 0.915, la));
         ${m.kind === 1 ? '' : `win = max(win, topSide * smoothstep(${f(m.back[0])}, ${f(m.back[0] - 0.03)}, vOP.z) * smoothstep(${f(m.back[1])}, ${f(m.back[1] + 0.03)}, vOP.z) * smoothstep(0.9, 0.885, la));`}`;
  const lampY = m.kind === 2 ? 0.72 : read(m.belt, L - 0.1) + 0.03;
  const tailY = m.kind === 2 ? 0.95 : m.kind === 1 ? 1.0 : read(m.belt, -L) + 0.02;
  return enhance(
    new THREE.MeshPhysicalMaterial({ roughness: 0.42, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04 }),
    {
      key: `traffic-${m.name}`,
      vertexPars: 'attribute vec4 aPart; attribute vec3 aLamps; varying vec4 vPart; varying vec3 vOP, vON; flat varying vec3 vLamps; flat varying float vId;',
      vertexMain: `vPart = aPart; vOP = position; vON = normal; vLamps = aLamps;
        #ifdef USE_INSTANCING
          vId = float(gl_InstanceID);
        #else
          vId = 0.0;
        #endif`,
      fragmentPars: `varying vec4 vPart; varying vec3 vOP, vON; flat varying vec3 vLamps; flat varying float vId; float coatOff = 0.0;
        float inBand(float v, float c, float hw, float fw){ return clamp((hw - abs(v - c)) / max(fw, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, 2.5 * hw / max(fw, 1e-4)); }
        float box(vec2 p, vec2 c, vec2 h, float r){ vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }`,
      surface: /* glsl */ `
      {
        float y = vOP.y, ax = abs(vOP.x), side = sign(vOP.x), up = vPart.x, fz = fwidth(vOP.z), fy = fwidth(y), fx = fwidth(vOP.x);
        float flag = vPart.w;
        float onSide = step(flag, 0.5) * step(0.0, up), topSide = step(0.5, flag) * step(flag, 1.5);
        bool skin = flag < 2.5;
        if (skin && ax > ${f(W - 0.42)}) {
          vec2 c1 = vec2(vOP.z - ${f(m.axleF)}, y - ${f(m.wheel)}), c2 = vec2(vOP.z - ${f(m.axleR)}, y - ${f(m.wheel)});
          float d = min(length(c1), length(c2));
          if (d < ${f(m.wheel * 1.14)}) discard;
          diffuseColor.rgb *= mix(0.25, 1.0, smoothstep(${f(m.wheel * 1.15)}, ${f(m.wheel * 1.2)}, d));
          ${m.name === 'suv' ? `if (d < ${f(m.wheel * 1.32)}) { diffuseColor.rgb = vec3(0.025); coatOff = 1.0; }` : ''}
        }
        if (skin) {
          float win = 0.0, gap = 0.0, trim = 0.0;
          ${sideWindows}
          ${pillars}
          ${screens}
          ${m.kind === 2 ? '' : `if (flag < 0.5) { ${doors} }`}
          ${m.kind === 0 ? `gap = max(gap, topSide * max(inBand(vOP.z, ${f(m.screen[0] + 0.08)}, 0.006, fz), step(${f(m.screen[0] + 0.08)}, vOP.z) * inBand(vPart.y, 0.88, 0.005, fwidth(vPart.y))));
            gap = max(gap, step(vOP.z, ${f(m.back[1] - 0.02)}) * step(flag, 1.5) * inBand(y, ${f(tailY - 0.2)}, 0.004, fy) * step(vOP.z, ${f(-L + 0.4)}));` : ''}
          // Handles.
          ${m.kind === 0 ? m.pillars.map((z) => `{ float hd = box(vec2(vOP.z, y), vec2(${f(z + 0.15)}, ${f(read(m.belt, z) - 0.13)}), vec2(0.085, 0.014), 0.012); if (flag < 0.5) { diffuseColor.rgb *= mix(1.0, 0.35, smoothstep(0.02, 0.0, abs(hd - 0.006))); } }`).join('\n') : ''}
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), trim * 0.92);
          diffuseColor.rgb *= 1.0 - 0.85 * gap;
          float sill = 1.0 - smoothstep(${f(m.floor + 0.09)}, ${f(m.floor + 0.1)}, y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), sill); coatOff = max(coatOff, sill);

          bool front = vOP.z > ${f(L - 0.55)}, rear = vOP.z < ${f(-L + 0.5)};
          if (front) {
            vec2 p = vec2(ax, y);
            ${
              m.kind === 2
                ? ''
                : `float gr = box(p, vec2(0.0, ${f(lampY - 0.05)}), vec2(${f(W * 0.5)}, 0.075), 0.03);
            float lo = box(p, vec2(0.0, ${f(m.floor + 0.14)}), vec2(${f(W * 0.68)}, 0.07), 0.03);
            if (vOP.z > ${f(L - 0.3)} && min(gr, lo) < 0.0) {
              float s = smoothstep(0.3, 0.5, abs(fract(y / 0.027) - 0.5));
              diffuseColor.rgb = mix(vec3(0.012), vec3(0.09), s * smoothstep(0.02, 0.004, fy)); coatOff = 0.7; metalnessFactor = 0.4;
            }
            if (vOP.z > ${f(L - 0.3)} && abs(gr) < 0.008) { diffuseColor.rgb = vec3(0.5); metalnessFactor = 1.0; roughnessFactor = 0.2; }`
            }
            float hl = box(vec2(ax, y + (${f(W)} - ax) * 0.1), vec2(${f(W * 0.8)}, ${f(lampY + (m.kind === 2 ? 0 : 0.0))}), vec2(${f(W * 0.21)}, ${m.kind === 1 ? '0.1' : '0.055'}), 0.035);
            if (hl < 0.0) {
              float in_ = smoothstep(0.0, -0.012, hl);
              vec2 cell = vec2(fract((ax - ${f(W * 0.62)}) / ${f(W * 0.125)}) - 0.5, (y - ${f(lampY)}) / 0.09);
              float eye = smoothstep(0.42, 0.3, length(cell));
              diffuseColor.rgb = mix(vec3(0.05), mix(vec3(0.16), vec3(0.75), eye), in_);
              metalnessFactor = 0.9 * eye; roughnessFactor = 0.12;
              float drl = smoothstep(-0.004, -0.01, hl) * smoothstep(-0.022, -0.016, hl);
              totalEmissiveRadiance += vec3(1.0, 0.97, 0.9) * (drl * 1.6 + eye * uNight * 22.0 * step(0.5, vLamps.z)) * step(0.5, vLamps.z);
              bool sgF = side > 0.0 ? vLamps.y > 0.5 : vLamps.y < -0.5;
              float bl = sgF ? step(${f(W * 0.9)}, ax) : 0.0;
              totalEmissiveRadiance += vec3(9.0, 3.2, 0.1) * bl;
            }
            float pl = box(p, vec2(0.0, ${f(m.kind === 2 ? 0.5 : lampY - 0.19)}), vec2(0.26, 0.056), 0.008);
            if (pl < 0.0 && vOP.z > ${f(L - 0.2)}) { float ch = step(0.25, hash21(floor(vec2(vOP.x / 0.066, 3.0)) + vId)) * step(abs(fract(vOP.x / 0.066) - 0.5), 0.3) * step(abs(y - ${f(m.kind === 2 ? 0.5 : lampY - 0.19)}), 0.034); diffuseColor.rgb = mix(vec3(0.72), vec3(0.03), ch * smoothstep(0.03, 0.01, fx)); metalnessFactor = 0.0; coatOff = 1.0; win = 0.0; }
            ${m.kind === 2 ? `if (box(p, vec2(0.0, 2.82), vec2(0.95, 0.13), 0.02) < 0.0) { win = 0.0; vec2 q = vec2(vOP.x, y - 2.72) / vec2(0.105, 0.2); float ch = step(0.3, hash21(floor(vec2(vOP.x / 0.026, y / 0.026)) + 3.0)) * step(0.0, q.y) * step(q.y, 1.0) * step(ax, 0.72) * step(abs(fract(q.x) - 0.5), 0.38); diffuseColor.rgb = vec3(0.01); totalEmissiveRadiance += vec3(4.0, 1.7, 0.1) * ch; }` : ''}
          }
          if (rear) {
            vec2 p = vec2(ax, y);
            float tl = ${m.kind === 0 ? `box(p, vec2(${f(W * 0.78)}, ${f(tailY - 0.06)}), vec2(${f(W * 0.27)}, 0.058), 0.03)` : `box(p, vec2(${f(W * 0.9)}, ${f(tailY)}), vec2(0.075, 0.24), 0.03)`};
            if (tl < 0.0) {
              float edge = smoothstep(-0.006, -0.012, tl) * smoothstep(-0.03, -0.022, tl);
              diffuseColor.rgb = vec3(0.24, 0.006, 0.008); metalnessFactor = 0.0; roughnessFactor = 0.15; win = 0.0;
              totalEmissiveRadiance += vec3(1.0, 0.03, 0.02) * (edge * (0.5 + 3.2 * uNight) * step(0.5, vLamps.z) + 9.0 * vLamps.x);
              float inner = step(${f(W * 0.84)}, ax);
              bool sg = side > 0.0 ? vLamps.y > 0.5 : vLamps.y < -0.5;
              if (sg) totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(9.0, 3.2, 0.1), inner);
            }
            float py = ${f(m.kind === 0 ? tailY - 0.3 : 0.62)};
            if (box(p, vec2(0.0, py), vec2(0.26, 0.056), 0.008) < 0.0) { float ch = step(0.25, hash21(floor(vec2(vOP.x / 0.066, 3.0)) + vId)) * step(abs(fract(vOP.x / 0.066) - 0.5), 0.3) * step(abs(y - py), 0.034); diffuseColor.rgb = mix(vec3(0.72), vec3(0.03), ch * smoothstep(0.03, 0.01, fx)); metalnessFactor = 0.0; coatOff = 1.0; }
            float bump_ = step(y, ${f(m.floor + 0.2)}); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.022), bump_); coatOff = max(coatOff, bump_ * 0.8);
          }
          // Tinted glass with a hint of the cabin.
          vec3 cab = vec3(0.018, 0.021, 0.022) + 0.02 * smoothstep(0.35, 0.65, fbm(vOP.zy * 2.3 + vId));
          diffuseColor.rgb = mix(diffuseColor.rgb, cab, win);
          metalnessFactor = mix(metalnessFactor, 0.0, win); roughnessFactor = mix(roughnessFactor, 0.06, win);
          ${m.kind === 2 ? 'totalEmissiveRadiance += win * vec3(1.0, 0.93, 0.8) * (0.03 + 0.55 * uNight) * step(0.5, vLamps.z) * (0.4 + 0.6 * vnoise(vOP.zy * 3.0));' : ''}
        } else if (flag < 3.5) { diffuseColor.rgb = vec3(0.006); metalnessFactor = 0.0; roughnessFactor = 1.0; coatOff = 1.0; }
        else if (flag > 4.5) { diffuseColor.rgb = vec3(0.9, 0.7, 0.2); totalEmissiveRadiance += vec3(1.0, 0.75, 0.25) * (0.35 + 2.2 * uNight) * step(0.5, vLamps.z); }
        else if (vON.z < -0.7) { diffuseColor.rgb = vec3(0.6); metalnessFactor = 1.0; roughnessFactor = 0.05; }
      }`,
      occlusion: 'mix(0.35, 1.0, smoothstep(0.1, 0.75, vOP.y))',
    },
  );
}

/** One kind of car, drawn many times in one go. */
export class CarFleet {
  readonly group = new THREE.Group();
  readonly body: THREE.InstancedMesh;
  readonly lamps: THREE.InstancedBufferAttribute;
  readonly spec: ModelSpec;
  static wheelShape: THREE.BufferGeometry | null = null;
  static wheelMaterial: THREE.MeshStandardMaterial | null = null;

  constructor(spec: ModelSpec, count: number, moving: boolean) {
    this.spec = spec;
    const g = bodyGeometry(spec);
    this.lamps = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 3), 3);
    g.setAttribute('aLamps', this.lamps);
    const mat = bodyMaterial(spec);
    const paint = 'coatOff';
    const base = mat.onBeforeCompile.bind(mat);
    mat.onBeforeCompile = (s, r) => {
      base(s, r);
      // Plastic and rubber parts have no lacquer.
      s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\nmaterial.clearcoat *= 1.0 - ${paint};`);
    };
    this.body = new THREE.InstancedMesh(g, mat, Math.max(1, count));
    this.body.count = count;
    this.body.castShadow = this.body.receiveShadow = true;
    this.group.add(this.body);
    if (moving) {
      this.body.frustumCulled = false;
      this.body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.lamps.setUsage(THREE.DynamicDrawUsage);
    }
  }
}

export function wheelMesh(count: number, moving: boolean): THREE.InstancedMesh {
  CarFleet.wheelShape ??= wheelGeometry();
  CarFleet.wheelMaterial ??= enhance(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }), {
    key: 'wheel',
    surface: 'float mt = smoothstep(0.3, 0.45, vColor.r); metalnessFactor = mt * 0.9; roughnessFactor = mix(0.9, 0.3, mt);',
    occlusion: '0.55',
  });
  const m = new THREE.InstancedMesh(CarFleet.wheelShape, CarFleet.wheelMaterial, Math.max(1, count));
  m.count = count;
  m.castShadow = m.receiveShadow = true;
  if (moving) {
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  return m;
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
