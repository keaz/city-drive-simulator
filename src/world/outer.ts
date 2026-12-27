import type { P2 } from './geometry.ts';
import { bare, EDGE, hills, riverAt, RIVER, WATER } from './land.ts';
import { FREE, type Piece } from './lanes.ts';
import { CORNER, groundHeight, KERB_H, LANE_W, MEDIAN_HALF, type CityLayout, type Road, type RoadKind } from './layout.ts';
import { type OnPath, Path, rounded } from './path.ts';

// Everything outside the centre as plain numbers: streets with curves and height, the motorway, and the
// ground between them. Pictures are made from this in outskirts.ts, and it works without any.

/** What stands along a street. */
export type Front = 'houses' | 'old' | 'hotels' | 'yard' | 'none';

interface Junction {
  name: string;
  x: number;
  z: number;
  /** With signals, or else the first to come goes first. */
  signals: boolean;
  /** A junction at the edge of the centre, whose own middle and shape come from the grid. */
  exit?: { i: number; j: number };
}
interface Street {
  a: string;
  b: string;
  via?: readonly P2[];
  kind: RoadKind;
  front?: Front;
  /** How much a bridge rises in its middle, m. */
  arch?: number;
}

const NODES: Record<string, readonly [x: number, z: number, signals?: 1]> = {
  // Junctions on the belt round the centre.
  n2: [-234.2, -575, 1], n4: [2.1, -575, 1], n6: [211.5, -575, 1],
  w2: [-575, -193.6, 1], w4: [-575, -2.7, 1], w6: [-575, 219.5, 1],
  e2: [575, -193.6, 1], e4: [575, -2.7, 1], e6: [575, 219.5, 1], q: [575, 430],
  s2: [-234.2, 548, 1], s4: [2.1, 548, 1], s6: [211.5, 548, 1],
  // Green Hills, west.
  a1: [-725, -2.7, 1], a2: [-890, -2.7, 1], j1: [-735, -205], j2: [-905, -235], j3: [-740, 235], j4: [-915, 225], j5: [-680, -770],
  // Green Hills, north.
  k1: [-245, -735], k2: [2.1, -725, 1], k3: [232, -735], k5: [440, -790], k6: [-240, -870], k7: [2.1, -855, 1], k8: [240, -865],
  // Seaside.
  p1: [800, -193.6], p2: [800, -2.7, 1], p3: [800, 219.5],
  // Old town and harbour.
  o1: [-234.2, 765, 1], o2: [-385, 790], o3: [-575, 850], o4: [-440, 985], o5: [-215, 955], o6: [-335, 880],
  t: [2.1, 1040, 1], h1: [211.5, 765, 1], h2: [470, 775], h3: [720, 790], h4: [480, 975], h5: [225, 965],
};
/** Streets that lead out of the centre: which junction of the grid, and to where. */
const EXITS: readonly (readonly [i: number, j: number, to: string])[] = [
  [2, 0, 'n2'], [4, 0, 'n4'], [6, 0, 'n6'], [0, 2, 'w2'], [0, 4, 'w4'], [0, 6, 'w6'], [8, 2, 'e2'], [8, 4, 'e4'], [8, 6, 'e6'], [2, 8, 's2'], [4, 8, 's4'], [6, 8, 's6'],
];
const STREETS: readonly Street[] = [
  // The belt.
  { a: 'n2', b: 'n4', kind: 'road', front: 'houses' },
  { a: 'n4', b: 'n6', kind: 'road', front: 'houses' },
  { a: 'n6', b: 'e2', via: [[480, -575], [575, -480]], kind: 'road', front: 'houses' },
  { a: 'e2', b: 'e4', kind: 'road', front: 'hotels' },
  { a: 'e4', b: 'e6', kind: 'road', front: 'hotels' },
  { a: 'e6', b: 'q', kind: 'road' },
  { a: 'q', b: 's6', via: [[575, 548]], kind: 'road' },
  { a: 's6', b: 's4', kind: 'road' },
  { a: 's4', b: 's2', kind: 'road' },
  { a: 's2', b: 'w6', via: [[-480, 548], [-575, 455]], kind: 'road' },
  { a: 'w6', b: 'w4', kind: 'road', front: 'houses' },
  { a: 'w4', b: 'w2', kind: 'road', front: 'houses' },
  { a: 'w2', b: 'n2', via: [[-575, -470], [-470, -575]], kind: 'road', front: 'houses' },
  // West.
  { a: 'w4', b: 'a1', kind: 'avenue', front: 'houses' },
  { a: 'a1', b: 'a2', kind: 'avenue', front: 'houses' },
  { a: 'w2', b: 'j1', kind: 'road', front: 'houses' },
  { a: 'j1', b: 'j2', via: [[-810, -240]], kind: 'road', front: 'houses' },
  { a: 'j1', b: 'a1', via: [[-705, -110]], kind: 'road', front: 'houses' },
  { a: 'j2', b: 'a2', via: [[-925, -120]], kind: 'road', front: 'houses' },
  { a: 'a1', b: 'j3', via: [[-760, 120]], kind: 'road', front: 'houses' },
  { a: 'a2', b: 'j4', via: [[-875, 110]], kind: 'road', front: 'houses' },
  { a: 'w6', b: 'j3', kind: 'road', front: 'houses' },
  { a: 'j3', b: 'j4', via: [[-825, 255]], kind: 'road', front: 'houses' },
  { a: 'j3', b: 'j4', via: [[-740, 330], [-770, 430], [-900, 430], [-940, 320]], kind: 'road', front: 'houses' },
  // The road over the hills.
  { a: 'j2', b: 'j5', via: [[-930, -330], [-860, -430], [-960, -520], [-900, -640], [-960, -760], [-840, -830], [-760, -740]], kind: 'road' },
  { a: 'j5', b: 'j1', via: [[-600, -690], [-680, -560], [-620, -420], [-745, -330]], kind: 'road' },
  { a: 'j5', b: 'k1', via: [[-590, -840], [-450, -800], [-370, -735]], kind: 'road' },
  // North.
  { a: 'n4', b: 'k2', kind: 'avenue', front: 'houses' },
  { a: 'k2', b: 'k7', kind: 'avenue', front: 'houses' },
  { a: 'n2', b: 'k1', kind: 'road', front: 'houses' },
  { a: 'n6', b: 'k3', kind: 'road', front: 'houses' },
  { a: 'k1', b: 'k2', via: [[-120, -750]], kind: 'road', front: 'houses' },
  { a: 'k2', b: 'k3', via: [[120, -705]], kind: 'road', front: 'houses' },
  { a: 'k1', b: 'k6', via: [[-270, -800]], kind: 'road', front: 'houses' },
  { a: 'k3', b: 'k8', via: [[260, -800]], kind: 'road', front: 'houses' },
  { a: 'k6', b: 'k7', via: [[-120, -840]], kind: 'road', front: 'houses' },
  { a: 'k7', b: 'k8', via: [[120, -880]], kind: 'road', front: 'houses' },
  { a: 'k3', b: 'k5', via: [[330, -720]], kind: 'road', front: 'houses' },
  { a: 'k8', b: 'k5', via: [[350, -880]], kind: 'road', front: 'houses' },
  { a: 'k5', b: 'p1', via: [[600, -790], [700, -680], [640, -540], [780, -440], [800, -320]], kind: 'road' },
  // Seaside.
  { a: 'e2', b: 'p1', kind: 'road', front: 'hotels' },
  { a: 'e4', b: 'p2', kind: 'avenue', front: 'hotels' },
  { a: 'e6', b: 'p3', kind: 'road', front: 'hotels' },
  { a: 'p1', b: 'p2', kind: 'street', front: 'hotels' },
  { a: 'p2', b: 'p3', kind: 'street', front: 'hotels' },
  { a: 'p3', b: 'q', via: [[800, 430]], kind: 'road' },
  // Bridges.
  { a: 's2', b: 'o1', kind: 'avenue', arch: 4.8 },
  { a: 's6', b: 'h1', kind: 'avenue', arch: 4.8 },
  // Old town.
  { a: 'o1', b: 'o2', via: [[-310, 800]], kind: 'street', front: 'old' },
  { a: 'o2', b: 'o3', via: [[-480, 775], [-560, 780]], kind: 'street', front: 'old' },
  { a: 'o3', b: 'o4', via: [[-590, 950], [-530, 1000]], kind: 'street', front: 'old' },
  { a: 'o4', b: 'o5', via: [[-330, 1010], [-270, 960]], kind: 'street', front: 'old' },
  { a: 'o1', b: 'o5', via: [[-222, 860]], kind: 'street', front: 'old' },
  { a: 'o2', b: 'o6', kind: 'street', front: 'old' },
  { a: 'o6', b: 'o5', via: [[-280, 890]], kind: 'street', front: 'old' },
  { a: 'o6', b: 'o4', via: [[-400, 900]], kind: 'street', front: 'old' },
  { a: 'o5', b: 't', via: [[-120, 965], [-90, 1040]], kind: 'road' },
  // Harbour.
  { a: 'h1', b: 'h2', via: [[340, 760]], kind: 'road', front: 'yard' },
  { a: 'h2', b: 'h3', via: [[600, 790]], kind: 'road', front: 'yard' },
  { a: 'h1', b: 'h5', kind: 'road', front: 'yard' },
  { a: 'h2', b: 'h4', kind: 'road', front: 'yard' },
  { a: 'h5', b: 'h4', kind: 'road', front: 'yard' },
  { a: 'h3', b: 'h4', via: [[760, 880], [690, 975]], kind: 'road', front: 'yard' },
  { a: 't', b: 'h5', via: [[110, 1040], [150, 965]], kind: 'road' },
];

/** The motorway: its corners, and where slip roads join it: the junction inside, and the place on the middle line. */
const RING: readonly P2[] = [[-1080, -980], [1080, -980], [1080, 1180], [-1080, 1180]];
const GATES: readonly { name: string; from: string; x: number; z: number }[] = [
  { name: 'north', from: 'k7', x: 2.1, z: -980 },
  { name: 'east', from: 'p2', x: 1080, z: -2.7 },
  { name: 'south', from: 't', x: 2.1, z: 1180 },
  { name: 'west', from: 'a2', x: -1080, z: -2.7 },
];
/** From the middle of the motorway to the middle of one side, half the width of that side, and metres from a crossing to where slip roads leave. */
export const MOTORWAY = { off: 6.35, half: 5.35, slip: 290, gap: 32, foot: 42 } as const;
const RAMP_LANE = 4.75;

export function makeRoad(kind: RoadKind, index: number): Road {
  const base = { axis: 'z', index, pos: 0, kind } as const;
  if (kind === 'avenue') return { ...base, half: MEDIAN_HALF + 2 * LANE_W + 0.5, walk: 5, lanes: [MEDIAN_HALF + 1.5 * LANE_W, MEDIAN_HALF + 0.5 * LANE_W], limit: 13.6 };
  if (kind === 'street') return { ...base, half: 6, walk: 3.2, lanes: [1.75], limit: 8.3 };
  if (kind === 'road') return { ...base, half: 4, walk: 2.6, lanes: [1.95], limit: 11.5 };
  if (kind === 'motorway') return { ...base, half: MOTORWAY.half, walk: 0, lanes: [1.05, -2.55], limit: 25 };
  return { ...base, half: 2.9, walk: 0, lanes: [0], limit: 12.5 };
}

/** A ribbon of asphalt, with what is needed to draw it and to stand on it. */
export interface Strip {
  road: Road;
  /** Its middle line, from junction to junction. */
  path: Path;
  front: Front;
  pieces: readonly Piece[];
  /** Pavements start and end this far from the ends: at the centre they are already there. */
  bare: readonly [number, number];
  /** The motorway next to a slip road: the slip road is cut off along its edge. */
  beside?: Strip;
  /** Metres along the path between which cars join or leave. */
  joins?: readonly (readonly [number, number])[];
}
export interface Arm {
  /** Away from the junction. */
  fx: number;
  fz: number;
  half: number;
  walk: number;
  cut: number;
}
export interface Crossing {
  i: number;
  signals: boolean;
  x: number;
  y: number;
  z: number;
  arms: Arm[];
  /** Kerb line, in the order of `rectOutline`; `mouth` marks the points where a street begins. */
  edge: { x: number; z: number; mouth: boolean }[];
  /** Distance of the kerb and of the outer edge of the pavement by direction. */
  kerb: Float64Array;
  rim: Float64Array;
  reach: number;
  /** Pavement round each corner, from its kerb to its outer edge. */
  corners: { kerb: P2[]; rim: P2[] }[];
}
const TURNS = 96;

/** Where a wheel stands: the road or the land there, and how high a kerb is on top of it. */
export interface Footing {
  base: number;
  kerb: number;
  /** Climb per metre to the east and to the south. */
  gx: number;
  gz: number;
  road: boolean;
}

/** Beside a pavement the grass falls to the land over this many metres. */
export const VERGE = 3.5;
/** More than this above the land, a street stands on pillars. */
export const HIGH = 1.6;
export const CELL = 8;
export const SIDE = Math.round((EDGE * 2) / CELL) + 1;
const HASH = 32;

export class Outer {
  readonly pieces: Piece[] = [];
  readonly strips: Strip[] = [];
  readonly crossings: Crossing[] = [];
  /** Middle line of the motorway. */
  readonly ring: Path;
  readonly gates: { name: string; s: number }[] = [];
  /** Streets of the centre that go on, as "axis,index,end". */
  readonly open = new Set<string>();
  /** Heights of the ground at the corners of a grid. */
  readonly land = new Float32Array(SIDE * SIDE);
  /** The same with the roads on it and the water filled in: what the light counts heights from. */
  readonly level = new Float32Array(SIDE * SIDE);
  private readonly city: CityLayout;
  private readonly near = new Map<number, { strip: Strip; from: number; to: number }[]>();
  private readonly around = new Map<number, Crossing[]>();

  constructor(city: CityLayout) {
    this.city = city;
    const nodes = new Map<string, Junction>(Object.entries(NODES).map(([name, [x, z, s]]) => [name, { name, x, z, signals: !!s }]));
    const streets: Street[] = [...STREETS];
    for (const [i, j, to] of EXITS) {
      const [b, r, q] = [city.bounds, city.xRoads[i]!, city.zRoads[j]!];
      const along = j === 0 || j === 8; // out to the north or south
      const name = `${String(i)},${String(j)}`;
      const at = along ? { x: r.pos, z: j ? b.z1 + CORNER : b.z0 - CORNER } : { x: i ? b.x1 + CORNER : b.x0 - CORNER, z: q.pos };
      nodes.set(name, { name, ...at, signals: true, exit: { i, j } });
      streets.unshift({ a: name, b: to, kind: 'avenue' });
      this.open.add(along ? `z,${String(i)},${j ? '1' : '0'}` : `x,${String(j)},${i ? '1' : '0'}`);
    }

    // --- The motorway, high enough for everything below it.
    const flat = new Path(rounded(RING, 300, 10, true), () => 0);
    const line = flat.part(0, flat.len, 0, 10);
    const n = line.count - 1; // the last point is the first one
    const over = Array.from({ length: n }, (_, i) => Math.max(0, hills(line.x[i]!, line.z[i]!)));
    const high = over.map((_, i) => Math.max(...Array.from({ length: 17 }, (_u, k) => over[(i + k - 8 + n) % n]!)) + 8.6);
    const ys = smoothed(gentle(high, 10, 0.045, () => false, true), 160, () => false, true);
    let k = 0;
    this.ring = new Path(Array.from({ length: n + 1 }, (_, i) => [line.x[i]!, line.z[i]!] as P2), () => ys[k++ % n]!);
    for (const g of GATES) {
      this.gates.push({ name: g.name, s: this.ring.near(g.x, g.z).d });
      const [ox, oz] = [Math.sign(Math.round(g.x / 500)), Math.sign(Math.round(g.z / 500))]; // away from the middle
      for (const [side, d] of [['in', -1], ['out', 1]] as const) nodes.set(`${g.name}-${side}`, { name: `${g.name}-${side}`, x: g.x + ox * d * (MOTORWAY.off + MOTORWAY.foot), z: g.z + oz * d * (MOTORWAY.off + MOTORWAY.foot), signals: true });
      streets.push({ a: g.from, b: `${g.name}-in`, kind: 'avenue' }, { a: `${g.name}-in`, b: `${g.name}-out`, kind: 'avenue' });
    }

    // --- Junctions: who meets there, and how much room the corners need.
    const raw = streets.map((s) => {
      const [a, b] = [nodes.get(s.a)!, nodes.get(s.b)!];
      return { s, a, b, path: new Path(rounded([[a.x, a.z], ...(s.via ?? []), [b.x, b.z]], s.kind === 'street' ? 45 : 62), () => 0), road: makeRoad(s.kind, 100 + this.strips.length) };
    });
    const arms = new Map<string, (Arm & { of: Street | string })[]>();
    for (const r of raw)
      for (const [node, i, d] of [[r.a, 0, 1], [r.b, r.path.count - 1, -1]] as const)
        arms.set(node.name, [...(arms.get(node.name) ?? []), { fx: r.path.fx[i]! * d, fz: r.path.fz[i]! * d, half: r.road.half, walk: r.road.walk, cut: 0, of: r.s }]);
    // Slip roads meet the street that crosses the motorway at right angles.
    const slip = makeRoad('ramp', 0);
    for (const g of GATES)
      for (const side of ['in', 'out'])
        for (const d of [-1, 1]) {
          const node = `${g.name}-${side}`;
          const { fx, fz } = arms.get(node)![0]!;
          arms.get(node)!.push({ fx: fz * d, fz: -fx * d, half: slip.half, walk: 0, cut: 0, of: `${node}${d > 0 ? '+' : '-'}` });
        }
    const level = (node: Junction): number => (node.exit ? 0 : hills(node.x, node.z));
    const ids = new Map<string, { i: number; j: number }>();
    for (const node of nodes.values()) {
      if (node.exit) {
        ids.set(node.name, node.exit);
        continue;
      }
      const i = 100 + this.crossings.length;
      ids.set(node.name, { i, j: node.signals ? 0 : FREE });
      const c = crossing(i, node, level(node), arms.get(node.name)!);
      this.crossings.push(c);
    }
    const cut = (node: Junction, of: Street | string): number => (node.exit ? 0 : arms.get(node.name)!.find((a) => a.of === of)!.cut);
    /** East-west or north-south phase of the signals: streets that face each other share it. */
    const phase = (node: Junction, fx: number, fz: number): Piece['dir'] => {
      if (node.exit) return node.exit.j === 0 || node.exit.j === 8 ? 0 : 1;
      const first = arms.get(node.name)![0]!;
      return Math.abs(first.fx * fx + first.fz * fz) > 0.7 ? 0 : 1;
    };

    // --- Streets.
    for (const { s, a, b, path, road } of raw) {
      const [c0, c1] = [cut(a, s), cut(b, s)];
      const even = path.part(0, path.len, 0, 6);
      const last = even.count - 1;
      const fixed = (i: number): boolean => (!a.exit && even.d[i]! < c0 + 5) || (a.exit && even.d[i]! < 95) || even.d[i]! > path.len - c1 - 5;
      const goal = Array.from({ length: last + 1 }, (_, i) => {
        const [x, z] = [even.x[i]!, even.z[i]!];
        if (fixed(i)) return even.d[i]! < (a.exit ? 95 : path.len / 2) ? level(a) : level(b);
        return hills(x, z) + (s.arch ? s.arch * Math.max(0, 1 - ((z - riverAt(x)) / (RIVER + 25)) ** 2) : 0);
      });
      const ys = smoothed(gentle(goal, path.len / last, s.kind === 'street' ? 0.1 : 0.08, fixed), 30, fixed);
      let k = 0;
      const whole = new Path(Array.from({ length: last + 1 }, (_, i) => [even.x[i]!, even.z[i]!] as P2), () => ys[k++]!);
      const mid = whole.part(c0, whole.len - c1, 0, 6);
      const back = whole.part(whole.len - c1, c0, 0, 6);
      const [ia, ib] = [ids.get(a.name)!, ids.get(b.name)!];
      const go = this.piece(road, mid, ia, ib, phase(b, mid.fx[mid.count - 1]!, mid.fz[mid.count - 1]!));
      const come = this.piece(road, back, ib, ia, phase(a, back.fx[back.count - 1]!, back.fz[back.count - 1]!));
      go.twin = come;
      come.twin = go;
      this.strips.push({ road, path: mid, front: s.front ?? 'none', pieces: [go, come], bare: [a.exit ? 90 - CORNER : 0, 0] });
    }

    this.motorway(nodes, ids, arms);
    this.file();
    this.shape();
  }

  private piece(road: Road, path: Path, from: Piece['from'], to: Piece['to'], dir: Piece['dir']): Piece {
    const n = path.count - 1;
    const [fx, fz] = [path.fx[0]!, path.fz[0]!];
    const p: Piece = { road, dir, x: path.x[0]!, z: path.z[0]!, fx, fz, lx: fz, lz: -fx, len: path.len, from, to, ex: path.fx[n]!, ez: path.fz[n]!, path };
    this.pieces.push(p);
    return p;
  }

  /** Both sides of the motorway and its slip roads. Cars keep left, so slip roads join from the left on both. */
  private motorway(nodes: Map<string, Junction>, ids: Map<string, { i: number; j: number }>, arms: Map<string, (Arm & { of: Street | string })[]>): void {
    const { ring } = this;
    const L = ring.len;
    const { off, slip, gap } = MOTORWAY;
    let id = 1000;
    for (const out of [true, false]) {
      // The outer side runs along the middle line, the inner one against it. `u` counts metres in the driving direction.
      const road = makeRoad('motorway', 200 + Number(out));
      const at = (u: number): number => (out ? u : L - u);
      const wrap = (u: number): number => ((u % L) + L) % L;
      const line = (from: number, to: number, left: number | ((u: number) => number), step = 8, y?: (u: number, y: number) => number): Path => {
        const count = Math.max(2, Math.ceil((to - from) / step) + 1);
        const pts: P2[] = [];
        const ys: number[] = [];
        for (let i = 0; i < count; i++) {
          const u = from + ((to - from) * i) / (count - 1);
          const q: OnPath = ring.at(wrap(at(wrap(u))));
          const d = out ? 1 : -1;
          const l = off + (typeof left === 'number' ? left : left(u - from));
          pts.push([q.x + q.fz * l * d, q.z - q.fx * l * d]);
          ys.push(y ? y(u - from, q.y) : q.y);
        }
        let k = 0;
        return new Path(pts, () => ys[k++]!);
      };
      const joins: [number, number][] = [];
      const strip: Strip = { road, path: line(0, L, 0), front: 'none', pieces: [], bare: [0, 0], joins };
      /** From metres along the middle line to metres along this side, which is longer or shorter in bends. */
      const along = (u: number): number => {
        const { d, count, len } = strip.path;
        const k = (wrap(u) / L) * (count - 1);
        const i = Math.min(count - 2, Math.floor(k));
        return Math.floor(u / L) * len + d[i]! + (d[i + 1]! - d[i]!) * (k - i);
      };
      this.strips.push(strip);
      const own: Piece[] = [];
      const gates = this.gates.map((g) => ({ ...g, u: out ? g.s : L - g.s })).sort((a, b) => a.u - b.u);
      const stops = gates.map((g) => ({ g, leave: { i: id++, j: FREE }, enter: { i: id++, j: FREE } }));
      stops.forEach(({ g, leave, enter }, n) => {
        const next = stops[(n + 1) % stops.length]!;
        const past = next.g.u - slip + (n === stops.length - 1 ? L : 0);
        const under = this.piece(road, line(g.u - slip + gap, g.u + slip, 0), leave, enter, 0);
        const on = this.piece(road, line(g.u + slip + gap, past, 0), enter, next.leave, 0);
        own.push(under, on);

        // --- Slip roads: down to the street that crosses below, and up again.
        const name = `${g.name}-${out ? 'out' : 'in'}`;
        const node = nodes.get(name)!;
        const to = ids.get(name)!;
        const c = this.crossings.find((k) => k.i === to.i)!;
        const cutAt = Math.max(...arms.get(name)!.filter((a) => typeof a.of === 'string').map((a) => a.cut));
        const long = slip - gap - cutAt;
        const foot = MOTORWAY.foot;
        // Along the edge of the motorway first, then away from it and down.
        const beside = (d: number): number => RAMP_LANE + (foot - RAMP_LANE) * ease((d - 45) / (long - 85));
        // The rail between the two begins where the slip road has its full width beside the motorway.
        let apart = 0;
        while (beside(apart) < MOTORWAY.half + makeRoad('ramp', 0).half + 0.9) apart += 2;
        joins.push([along(g.u - slip - 12), along(g.u - slip + gap + apart)], [along(g.u + slip - apart), along(g.u + slip + 44)]);
        const fall = (d: number, y: number): number => y + (c.y - y) * ease((d - 48) / (long - 60));
        const road1 = makeRoad('ramp', 300 + id);
        const down = this.piece(road1, line(g.u - slip + gap, g.u - cutAt, beside, 5, fall), leave, to, 1);
        const road2 = makeRoad('ramp', 301 + id);
        const up = this.piece(road2, line(g.u + cutAt, g.u + slip, (d) => beside(long + gap - d), 5, (d, y) => fall(long + gap - d, y)), to, enter, 0);
        up.yields = under;
        this.strips.push({ road: road1, path: down.path!, front: 'none', pieces: [down], bare: [0, 0], beside: strip }, { road: road2, path: up.path!, front: 'none', pieces: [up], bare: [0, 0], beside: strip });
        void node;
      });
      Object.assign(strip, { pieces: own });
    }
  }

  // --- The ground.
  /** Notes which streets come near each part of the map. */
  private file(): void {
    for (const strip of this.strips) {
      const { path, road } = strip;
      const r = road.half + road.walk + VERGE;
      let open = new Map<number, { strip: Strip; from: number; to: number }>();
      for (let i = 1; i < path.count; i++) {
        const now = new Map<number, { strip: Strip; from: number; to: number }>();
        for (const k of cells(path.x[i - 1]!, path.z[i - 1]!, path.x[i]!, path.z[i]!, r)) {
          const e = open.get(k) ?? { strip, from: i - 1, to: i };
          if (e.from === i - 1 && e.to === i) this.near.set(k, [...(this.near.get(k) ?? []), e]);
          e.to = i;
          now.set(k, e);
        }
        open = now;
      }
    }
    for (const c of this.crossings) for (const k of cells(c.x, c.z, c.x, c.z, c.reach + VERGE)) this.around.set(k, [...(this.around.get(k) ?? []), c]);
  }

  /** The land as a grid, cut and filled along the streets. */
  private shape(): void {
    const { land } = this;
    const pull = new Float32Array(land.length);
    const want = new Float32Array(land.length);
    const b = this.city.bounds;
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) land[j * SIDE + i] = bare(i * CELL - EDGE, j * CELL - EDGE);
    const WIDE = 34;
    const press = (x: number, z: number, y: number, inner: number, floor: number): void => {
      const r = inner + WIDE;
      for (let j = Math.max(0, Math.ceil((z - r + EDGE) / CELL)); j <= Math.min(SIDE - 1, Math.floor((z + r + EDGE) / CELL)); j++)
        for (let i = Math.max(0, Math.ceil((x - r + EDGE) / CELL)); i <= Math.min(SIDE - 1, Math.floor((x + r + EDGE) / CELL)); i++) {
          const d = Math.hypot(i * CELL - EDGE - x, j * CELL - EDGE - z);
          if (d > r) continue;
          const k = j * SIDE + i;
          // A bridge leaves the land below it alone.
          const fill = y - land[k]!;
          const w = (1 - ease((d - inner) / WIDE)) * (1 - ease((fill - 2.4) / 1.4));
          if (w <= pull[k]!) continue;
          pull[k] = w;
          want[k] = y - floor;
        }
    };
    for (const { path, road } of this.strips) {
      if (road.kind === 'motorway') continue;
      for (let i = 0; i < path.count; i++) press(path.x[i]!, path.z[i]!, path.y[i]!, road.half + road.walk + CELL * 1.2, 0.34);
    }
    for (const c of this.crossings) press(c.x, c.z, c.y, c.reach + CELL, 0.34);
    for (let k = 0; k < land.length; k++) {
      this.level[k] = Math.max(WATER, land[k]! + (want[k]! + 0.34 - land[k]!) * pull[k]!);
      land[k] = land[k]! + (want[k]! - land[k]!) * pull[k]!;
    }
    // The light counts heights from the motorway where that runs above the land.
    for (let n = 0; n < this.ring.count; n++) {
      const [x, y, z] = [this.ring.x[n]!, this.ring.y[n]!, this.ring.z[n]!];
      for (let j = Math.ceil((z - 17 + EDGE) / CELL); j <= (z + 17 + EDGE) / CELL; j++)
        for (let i = Math.ceil((x - 17 + EDGE) / CELL); i <= (x + 17 + EDGE) / CELL; i++) this.level[j * SIDE + i] = Math.max(this.level[j * SIDE + i]!, y);
    }
    // Flat behind the last houses of the centre.
    for (let j = 0; j < SIDE; j++)
      for (let i = 0; i < SIDE; i++) {
        const out = Math.max(b.x0 - 88 - (i * CELL - EDGE), i * CELL - EDGE - b.x1 - 88, b.z0 - 88 - (j * CELL - EDGE), j * CELL - EDGE - b.z1 - 88);
        const k = j * SIDE + i;
        if (out >= 40) continue;
        const w = 1 - ease(out / 40);
        land[k] = land[k]! + (-0.12 - land[k]!) * w;
        this.level[k] = this.level[k]! * (1 - w);
      }
    // Between the points of the grid the land may still come through a street that bends: push it down there.
    const below = (x: number, z: number, y: number): void => {
      if (this.inCentre(x, z, 80)) return;
      const more = this.ground(x, z) - y;
      if (more <= 0) return;
      const [u, v] = [(x + EDGE) / CELL, (z + EDGE) / CELL];
      const k = Math.floor(v) * SIDE + Math.floor(u);
      const [a, b] = [u - Math.floor(u), v - Math.floor(v)];
      const low = a + b < 1;
      const at = low ? [k, k + 1, k + SIDE] : [k + SIDE + 1, k + SIDE, k + 1];
      const w = low ? [1 - a - b, a, b] : [a + b - 1, 1 - a, 1 - b];
      const sum = w.reduce((s, q) => s + q * q, 0);
      at.forEach((i, n) => {
        const d = (more * w[n]!) / sum;
        land[i] = land[i]! - d;
        this.level[i] = Math.max(WATER, this.level[i]! - d);
      });
    };
    // Land only ever goes down here, so what is right once stays right.
    for (const { path: p, road } of this.strips) {
      const edge = road.half + road.walk + 0.4;
      const n = Math.ceil(edge / 1.6);
      for (let d = 0; d <= p.len; d += 2.4) {
        const q = p.at(d);
        for (let l = -n; l <= n; l++) below(q.x + (q.fz * edge * l) / n, q.z - (q.fx * edge * l) / n, q.y - 0.24);
      }
    }
    for (const c of this.crossings)
      for (let t = 0; t < TURNS; t++) {
        const a = (t / TURNS) * Math.PI * 2;
        const r = c.rim[t]! + 0.4;
        for (let k = 0.2; k <= 1; k += 0.2) below(c.x + Math.cos(a) * r * k, c.z + Math.sin(a) * r * k, c.y - 0.24);
      }
  }

  /** Is this in the part that the grid of the centre covers? */
  inCentre(x: number, z: number, more = 89.5): boolean {
    const b = this.city.bounds;
    return x > b.x0 - more && x < b.x1 + more && z > b.z0 - more && z < b.z1 + more;
  }

  /** Height of the land, without roads on it. */
  ground(x: number, z: number): number {
    const [u, v] = [(Math.min(EDGE, Math.max(-EDGE, x)) + EDGE) / CELL, (Math.min(EDGE, Math.max(-EDGE, z)) + EDGE) / CELL];
    const [i, j] = [Math.min(SIDE - 2, Math.floor(u)), Math.min(SIDE - 2, Math.floor(v))];
    const [a, b] = [u - i, v - j];
    const k = j * SIDE + i;
    const [h00, h10, h01, h11] = [this.land[k]!, this.land[k + 1]!, this.land[k + SIDE]!, this.land[k + SIDE + 1]!];
    // The same two triangles that are drawn.
    return a + b < 1 ? h00 + (h10 - h00) * a + (h01 - h00) * b : h11 + (h01 - h11) * (1 - a) + (h10 - h11) * (1 - b);
  }

  /** What a wheel stands on that is at about this height: the highest thing that is not far above it. */
  footing(x: number, z: number, y: number): Footing {
    const cell = key(x, z);
    if (this.inCentre(x, z)) {
      let kerb = groundHeight(this.city, x, z);
      // The islands in the streets that lead out.
      for (const { strip, from, to } of kerb ? [] : (this.near.get(cell) ?? [])) {
        const q = strip.road.kind === 'avenue' && beside(strip.path, from, to, x, z);
        if (q && q.d > 4.5) kerb = KERB_H * ramp(MEDIAN_HALF - 0.15 - Math.abs(q.left));
      }
      return { base: 0, kerb, gx: 0, gz: 0, road: true };
    }
    let best: Footing | null = null;
    const land = this.ground(x, z);
    /** The grass beside a pavement that ends at this height, `d` metres from it. */
    const verge = (edge: number, d: number): void => {
      if (edge - land < HIGH) take({ base: edge + 0.1 + (land - edge - 0.1) * (d / VERGE), kerb: 0, gx: 0, gz: 0, road: false });
    };
    const take = (f: Footing): void => {
      // Grass never lies on top of a street, unless that is a bridge far below.
      if (f.base > y + 1.4) return;
      if (best && (f.road === best.road || Math.abs(f.base - best.base) > 0.8 ? f.base <= best.base : best.road)) return;
      best = f;
    };
    for (const c of this.around.get(cell) ?? []) {
      const [dx, dz] = [x - c.x, z - c.z];
      const d = Math.hypot(dx, dz);
      if (d > c.reach + VERGE) continue;
      const t = ((Math.atan2(dz, dx) / (Math.PI * 2) + 1) * TURNS) % TURNS;
      const i = Math.floor(t);
      const mix = (a: Float64Array): number => a[i % TURNS]! + (a[(i + 1) % TURNS]! - a[i % TURNS]!) * (t - i);
      if (d < mix(c.rim)) take({ base: c.y, kerb: KERB_H * ramp(d - mix(c.kerb)), gx: 0, gz: 0, road: true });
      else if (d < mix(c.rim) + VERGE) verge(c.y, d - mix(c.rim));
    }
    for (const { strip, from, to } of this.near.get(cell) ?? []) {
      const { path, road } = strip;
      const q = beside(path, from, to, x, z);
      if (!q) continue;
      const side = Math.abs(q.left);
      if (side > road.half + road.walk) {
        if (side < road.half + road.walk + VERGE && road.kind !== 'motorway') verge(q.y, side - road.half - road.walk);
        continue;
      }
      let kerb = road.walk ? ramp(side - road.half) : 0;
      if (road.kind === 'avenue' && q.d > 4.5 && q.d < path.len - 4.5) kerb = Math.max(kerb, ramp(MEDIAN_HALF - 0.15 - side));
      take({ base: q.y, kerb: KERB_H * kerb, gx: q.grade * q.fx, gz: q.grade * q.fz, road: true });
    }
    if (best) return best;
    return { base: land, kerb: 0, gx: (this.ground(x + 1.5, z) - this.ground(x - 1.5, z)) / 3, gz: (this.ground(x, z + 1.5) - this.ground(x, z - 1.5)) / 3, road: false };
  }

  /** Is there a street here, or less than `more` metres away, at any height? */
  taken(x: number, z: number, more: number, skip?: Strip): boolean {
    if (this.inCentre(x, z, 90 + more)) return true;
    const seen = new Set<unknown>();
    for (const k of cells(x, z, x, z, more)) {
      for (const c of this.around.get(k) ?? []) if (Math.hypot(x - c.x, z - c.z) < c.reach + more) return true;
      for (const e of this.near.get(k) ?? []) {
        if (e.strip === skip || seen.has(e)) continue;
        seen.add(e);
        const { path, road } = e.strip;
        const q = beside(path, Math.max(0, e.from - 1), Math.min(path.count - 1, e.to + 1), x, z, more + road.half + road.walk);
        if (q && Math.abs(q.left) < road.half + road.walk + more) return true;
      }
    }
    return false;
  }
}

const ease = (k: number): number => {
  const c = Math.min(1, Math.max(0, k));
  return c * c * (3 - 2 * c);
};
const ramp = (v: number): number => Math.min(1, Math.max(0, v / 0.12));
const key = (x: number, z: number): number => (Math.floor(x / HASH) + 512) * 1024 + Math.floor(z / HASH) + 512;
function cells(ax: number, az: number, bx: number, bz: number, r: number): number[] {
  const out: number[] = [];
  for (let i = Math.floor((Math.min(ax, bx) - r) / HASH); i <= Math.floor((Math.max(ax, bx) + r) / HASH); i++)
    for (let j = Math.floor((Math.min(az, bz) - r) / HASH); j <= Math.floor((Math.max(az, bz) + r) / HASH); j++) out.push((i + 512) * 1024 + j + 512);
  return out;
}

/** The place beside a part of a path, if the point does not lie before or behind it. */
function beside(p: Path, from: number, to: number, x: number, z: number, most = 14): { d: number; left: number; y: number; grade: number; fx: number; fz: number } | null {
  let best = most * most;
  let out: { d: number; left: number; y: number; grade: number; fx: number; fz: number } | null = null;
  for (let i = from + 1; i <= to; i++) {
    const [ax, az] = [p.x[i - 1]!, p.z[i - 1]!];
    const [ex, ez] = [p.x[i]! - ax, p.z[i]! - az];
    const l = p.d[i]! - p.d[i - 1]!;
    const t = ((x - ax) * ex + (z - az) * ez) / (l * l);
    if ((t < 0 && i === 1) || (t > 1 && i === p.count - 1)) continue;
    const k = Math.min(1, Math.max(0, t));
    const [dx, dz] = [x - ax - ex * k, z - az - ez * k];
    const q = dx * dx + dz * dz;
    if (q >= best) continue;
    best = q;
    const grade = (p.y[i]! - p.y[i - 1]!) / l;
    out = { d: p.d[i - 1]! + l * k, left: Math.sign(dx * ez - dz * ex) * Math.sqrt(q), y: p.y[i - 1]! + grade * l * k, grade, fx: ex / l, fz: ez / l };
  }
  return out;
}

/** Heights that climb no more than `most` per metre and still meet the fixed ones, for places `step` metres apart. */
function gentle(from: readonly number[], step: number, most: number, fixed: (i: number) => boolean, closed = false): number[] {
  const n = from.length;
  const rise = step * most;
  const far = (i: number, j: number): number => (closed ? Math.min(Math.abs(i - j), n - Math.abs(i - j)) : Math.abs(i - j)) * rise;
  const held = from.flatMap((_, i) => (fixed(i) || (!closed && (i === 0 || i === n - 1)) ? [i] : []));
  return from.map((_, i) => {
    let [low, high] = [Infinity, -Infinity];
    for (let j = 0; j < n; j++) {
      low = Math.min(low, from[j]! + far(i, j));
      high = Math.max(high, from[j]! - far(i, j));
    }
    // The motorway has to stay above everything, streets go through the middle between hill and valley.
    let y = closed ? high : (low + high) / 2;
    for (const j of held) y = Math.max(from[j]! - far(i, j), Math.min(from[j]! + far(i, j), y));
    return y;
  });
}

/** Evens out heights, except where they are fixed. */
function smoothed(from: readonly number[], times: number, fixed: (i: number) => boolean, closed = false): number[] {
  const n = from.length;
  let [now, next] = [Float64Array.from(from), new Float64Array(n)];
  const hold = from.map((_, i) => fixed(i) || (!closed && (i === 0 || i === n - 1)));
  for (let t = 0; t < times; t++) {
    for (let i = 0; i < n; i++) next[i] = hold[i] ? now[i]! : (now[i ? i - 1 : n - 1]! + 2 * now[i]! + now[i === n - 1 ? 0 : i + 1]!) / 4;
    [now, next] = [next, now];
  }
  return [...now];
}

/** Works out the kerb line of a junction, and how far back every street has to begin. */
function crossing(i: number, node: Junction, y: number, arms: Arm[]): Crossing {
  const { x, z } = node;
  const R = 5;
  // Clockwise as seen from above with x to the right and z down.
  const list = [...arms].sort((a, b) => Math.atan2(a.fz, a.fx) - Math.atan2(b.fz, b.fx));
  const pairs = list.map((a, k) => {
    const b = list[(k + 1) % list.length]!;
    const turn = (Math.atan2(b.fz, b.fx) - Math.atan2(a.fz, a.fx) + Math.PI * 4) % (Math.PI * 2);
    return { a, b, turn };
  });
  for (const a of list) a.cut = 6;
  for (const { a, b, turn } of pairs) {
    if (turn > 2.75) continue;
    const [s, c] = [Math.sin(turn), Math.cos(turn)];
    const round = R / Math.tan(turn / 2);
    a.cut = Math.max(a.cut, (b.half + a.half * c) / s + round);
    b.cut = Math.max(b.cut, (a.half + b.half * c) / s + round);
  }
  const edge: Crossing['edge'] = [];
  const rim: P2[] = [];
  const corners: Crossing['corners'] = [];
  for (const { a, b, turn } of pairs) {
    // Street a: from its left kerb to its right one, seen from the junction; then round the corner to b.
    const at = (m: Arm, side: number): P2 => [x + m.fx * m.cut + m.fz * side, z + m.fz * m.cut - m.fx * side];
    for (let k = 0; k <= 6; k++) {
      const [px, pz] = at(a, a.half * (1 - k / 3));
      edge.push({ x: px, z: pz, mouth: k > 0 && k < 6 });
    }
    const [p, q] = [at(a, -a.half), at(b, b.half)];
    const straight = turn > 2.75 && turn < 3.55;
    const bow = (from: P2, to: P2, k: number): P2 => {
      if (straight || turn >= 3.55) return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
      // Where both kerbs would meet without the round corner.
      const den = a.fx * b.fz - a.fz * b.fx;
      const t = ((to[0] - from[0]) * b.fz - (to[1] - from[1]) * b.fx) / den;
      const m: P2 = [from[0] + a.fx * t, from[1] + a.fz * t];
      const u = 1 - k;
      return [u * u * from[0] + 2 * u * k * m[0] + k * k * to[0], u * u * from[1] + 2 * u * k * m[1] + k * k * to[1]];
    };
    const nine = Array.from({ length: 9 }, (_, k) => k / 8);
    if (a.walk || b.walk) corners.push({ kerb: nine.map((k) => bow(p, q, k)), rim: [] });
    for (let k = 1; k < 8; k++) {
      const [px, pz] = bow(p, q, k / 8);
      edge.push({ x: px, z: pz, mouth: false });
    }
    const [wa, wb] = [a.half + (a.walk || b.walk), b.half + (b.walk || a.walk)];
    const [v, w] = [at(a, -wa), at(b, wb)];
    const outer = nine.map((k) => bow(v, w, k));
    rim.push(...outer);
    if (a.walk || b.walk) corners.at(-1)!.rim = outer;
  }
  const reach = Math.max(...rim.map((p) => Math.hypot(p[0] - x, p[1] - z)), ...edge.map((p) => Math.hypot(p.x - x, p.z - z)));
  const kerbs = new Float64Array(TURNS);
  const rims = new Float64Array(TURNS);
  const ray = (pts: readonly P2[], t: number): number => {
    const [dx, dz] = [Math.cos(t), Math.sin(t)];
    let far = 0;
    pts.forEach((p, k) => {
      const q = pts[(k + 1) % pts.length]!;
      const [ax, az, ex, ez] = [p[0] - x, p[1] - z, q[0] - p[0], q[1] - p[1]];
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) return;
      const d = (ax * ez - az * ex) / den;
      const s = (ax * dz - az * dx) / den;
      if (d > 0 && s >= -1e-6 && s <= 1 + 1e-6) far = Math.max(far, d);
    });
    return far;
  };
  const line = edge.map((p): P2 => [p.x, p.z]);
  for (let k = 0; k < TURNS; k++) {
    const t = (k / TURNS) * Math.PI * 2;
    kerbs[k] = ray(line, t);
    rims[k] = Math.max(kerbs[k]!, ray(rim, t));
  }
  return { i, signals: node.signals, x, y, z, arms: list, edge, kerb: kerbs, rim: rims, reach, corners };
}
