import { Rng } from '../core/rng.ts';

// The street plan. Everything else (roads, buildings, traffic, map) reads these numbers.
// Units are metres, y is up. Traffic drives on the left.

export const BLOCKS = 8;
export const LINES = BLOCKS + 1;
export const CORNER = 6; // kerb radius at junctions
export const KERB_H = 0.14;
export const LANE_W = 3.4;
export const MEDIAN_HALF = 1.5;
/** Crossings and stop lines, measured back from the end of a street piece. */
export const CROSSING = { from: 0.6, to: 3.8 };
export const STOP_LINE = 5.2;
/** Parking bays on small streets: where they start from each end of a piece, length, width, and their middle from the road's. */
export const BAYS = { from: 9, len: 6.2, wide: 2.45, left: 4.75 } as const;

/** Outside the centre: `road` has two lanes and no bays, `motorway` is one direction, `ramp` leads to it. */
export type RoadKind = 'avenue' | 'street' | 'road' | 'motorway' | 'ramp';
/** Where a road runs: 'z' roads sit at a fixed x and run along z. */
export type Axis = 'x' | 'z';

export interface Road {
  axis: Axis;
  index: number;
  pos: number;
  kind: RoadKind;
  half: number;
  walk: number;
  /** Distance of each lane's middle from the road's middle, outer lane first. */
  lanes: readonly number[];
  /** Outside the centre: speed limit, m/s. */
  limit?: number;
}

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export type BlockUse = 'towers' | 'offices' | 'homes' | 'park' | 'plaza';

export interface Block {
  i: number;
  j: number;
  /** The kerb line round the block. */
  rect: Rect;
  walk: { x0: number; x1: number; z0: number; z1: number };
  use: BlockUse;
  /** 1 in the centre of the city, 0 at its edge. */
  density: number;
  outer: boolean;
}

export interface CityLayout {
  xRoads: readonly Road[]; // run along z, at x = pos
  zRoads: readonly Road[]; // run along x, at z = pos
  blocks: readonly Block[];
  bounds: Rect;
}

function makeRoad(axis: Axis, index: number, pos: number): Road {
  const kind: RoadKind = index % 2 === 0 ? 'avenue' : 'street';
  return kind === 'avenue'
    ? {
        axis,
        index,
        pos,
        kind,
        half: MEDIAN_HALF + 2 * LANE_W + 0.5,
        walk: 5,
        lanes: [MEDIAN_HALF + 1.5 * LANE_W, MEDIAN_HALF + 0.5 * LANE_W],
      }
    : { axis, index, pos, kind, half: 3.5 + 2.5, walk: 3.8, lanes: [1.75] };
}

export function buildLayout(seed = 7): CityLayout {
  const rng = new Rng(seed);
  const line = (axis: Axis): Road[] => {
    const gaps = Array.from({ length: BLOCKS }, () => rng.range(88, 124));
    const total = gaps.reduce((a, b) => a + b, 0);
    let p = -total / 2;
    return Array.from({ length: LINES }, (_, i) => {
      const road = makeRoad(axis, i, p);
      p += gaps[i] ?? 0;
      return road;
    });
  };
  const xRoads = line('z');
  const zRoads = line('x');
  const first = <T>(a: readonly T[]): T => a[0] as T;
  const last = <T>(a: readonly T[]): T => a[a.length - 1] as T;
  const OUTER = 90;

  const blocks: Block[] = [];
  const parks = new Set(['3,4', '6,1', '1,6']);
  const plazas = new Set(['4,3', '2,2']);
  for (let i = -1; i < LINES; i++) {
    for (let j = -1; j < LINES; j++) {
      const outer = i < 0 || j < 0 || i >= BLOCKS || j >= BLOCKS;
      const xl = xRoads[i];
      const xr = xRoads[i + 1];
      const zl = zRoads[j];
      const zr = zRoads[j + 1];
      const rect: Rect = {
        x0: xl ? xl.pos + xl.half : first(xRoads).pos - first(xRoads).half - OUTER,
        x1: xr ? xr.pos - xr.half : last(xRoads).pos + last(xRoads).half + OUTER,
        z0: zl ? zl.pos + zl.half : first(zRoads).pos - first(zRoads).half - OUTER,
        z1: zr ? zr.pos - zr.half : last(zRoads).pos + last(zRoads).half + OUTER,
      };
      const cx = (i + 0.5) / BLOCKS - 0.5;
      const cz = (j + 0.5) / BLOCKS - 0.5;
      const density = Math.max(0, 1 - Math.hypot(cx, cz) * 1.75);
      const key = `${String(i)},${String(j)}`;
      let use: BlockUse;
      if (parks.has(key)) use = 'park';
      else if (plazas.has(key)) use = 'plaza';
      else if (density > 0.52) use = 'towers';
      else if (density > 0.25) use = rng.chance(0.7) ? 'offices' : 'towers';
      else use = rng.chance(0.65) ? 'homes' : 'offices';
      blocks.push({
        i,
        j,
        rect,
        walk: { x0: xl?.walk ?? 4, x1: xr?.walk ?? 4, z0: zl?.walk ?? 4, z1: zr?.walk ?? 4 },
        use,
        density,
        outer,
      });
    }
  }
  const e = first(xRoads);
  const n = first(zRoads);
  return {
    xRoads,
    zRoads,
    blocks,
    bounds: {
      x0: e.pos - e.half,
      x1: last(xRoads).pos + last(xRoads).half,
      z0: n.pos - n.half,
      z1: last(zRoads).pos + last(zRoads).half,
    },
  };
}

/** Ground height: 0 on the road, kerb height on pavements and medians, with a short ramp. */
export function groundHeight(c: CityLayout, x: number, z: number): number {
  const RAMP = 0.12;
  const near = (roads: readonly Road[], v: number): { edge: number; road: Road | null } => {
    let edge = Infinity;
    let road: Road | null = null;
    for (const r of roads) {
      const d = Math.abs(v - r.pos) - r.half;
      if (d < edge) {
        edge = d;
        road = r;
      }
    }
    return { edge, road };
  };
  const a = near(c.xRoads, x);
  const b = near(c.zRoads, z);
  let out: number;
  if (a.edge > 0 && b.edge > 0) {
    // Inside a block: the kerb line has rounded corners.
    out =
      a.edge < CORNER && b.edge < CORNER
        ? CORNER - Math.hypot(CORNER - a.edge, CORNER - b.edge)
        : Math.min(a.edge, b.edge);
  } else {
    out = -1;
    const median = (road: Road | null, v: number, otherEdge: number): void => {
      if (road?.kind !== 'avenue' || otherEdge < CORNER + 4.5) return;
      out = Math.max(out, MEDIAN_HALF - 0.15 - Math.abs(v - road.pos));
    };
    if (a.edge <= 0) median(a.road, x, b.edge);
    if (b.edge <= 0) median(b.road, z, a.edge);
  }
  return KERB_H * Math.min(1, Math.max(0, out / RAMP));
}
