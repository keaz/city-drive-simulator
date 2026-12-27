import type { Plan } from '../core/bake.ts';
import { Rng } from '../core/rng.ts';
import type { ColliderMap } from './colliders.ts';
import { type FacadeBuilder, type FacadeStyle, WALL } from './facade.ts';
import type { GeoBuilder, P2 } from './geometry.ts';
import { inLot, type Lot, lotOutline } from './lots.ts';
import type { ShopBuilder } from './shops.ts';

// Shapes of the buildings outside the centre: family houses, the old town, hotels by the sea and harbour halls.

type RGB = readonly [number, number, number];
export interface HouseOut {
  facade: FacadeBuilder;
  shops: ShopBuilder;
  plain: GeoBuilder;
  metal: GeoBuilder;
  rail: GeoBuilder;
  roof: GeoBuilder;
}

const PALE: readonly RGB[] = [[0.68, 0.65, 0.58], [0.7, 0.69, 0.66], [0.62, 0.56, 0.45], [0.58, 0.6, 0.6], [0.66, 0.58, 0.48]];
const BRICKS: readonly RGB[] = [[0.4, 0.17, 0.105], [0.46, 0.33, 0.2], [0.3, 0.13, 0.09], [0.34, 0.29, 0.25]];
/** Plaster of the old town. */
const OLD: readonly RGB[] = [[0.66, 0.47, 0.23], [0.6, 0.3, 0.2], [0.68, 0.6, 0.44], [0.45, 0.53, 0.5], [0.7, 0.66, 0.57], [0.6, 0.42, 0.34], [0.42, 0.49, 0.58]];
const TILES: readonly RGB[] = [[0.27, 0.1, 0.06], [0.2, 0.085, 0.055], [0.075, 0.08, 0.09], [0.13, 0.1, 0.085]];
const DOORS: readonly RGB[] = [[0.03, 0.08, 0.14], [0.16, 0.025, 0.02], [0.03, 0.09, 0.05], [0.05, 0.05, 0.055], [0.3, 0.2, 0.1]];
const SHEDS: readonly RGB[] = [[0.42, 0.45, 0.47], [0.2, 0.28, 0.36], [0.5, 0.48, 0.42], [0.36, 0.16, 0.12]];
const CLEAR: RGB = [0.18, 0.2, 0.21];

export function buildLot(l: Lot, o: HouseOut, colliders: ColliderMap, plan: Plan, level: (x: number, z: number) => number): void {
  const rng = new Rng(Math.round(l.seed * 1000) + 1);
  const base = lotOutline(l, -l.w / 2, l.w / 2, -l.d / 2, l.d / 2);
  const make = { house, town, hotel, hall }[l.kind];
  const { top, wall } = make(l, base, rng, o);
  const ground = level(l.x, l.z);
  colliders.add({ kind: 'poly', points: base, low: l.foot, high: top });
  plan.top(base, top - ground, [wall[0] * 0.85, wall[1] * 0.85, wall[2] * 0.85], l.kind === 'town');
}

interface Built {
  top: number;
  wall: RGB;
}

/** The foot of the walls, down to the lowest ground. */
function foot(l: Lot, base: readonly P2[], o: HouseOut, tone: RGB): void {
  o.plain.color = tone;
  o.plain.skirt(base, l.foot, l.y);
}

/** A roof with its ridge along the front, or across it. Returns its height. */
function gable(l: Lot, r0: number, r1: number, o0: number, o1: number, y: number, pitch: number, across: boolean, wall: RGB, tiles: RGB, o: HouseOut, over = 0.45, kind: FacadeStyle['kind'] = WALL.render): number {
  // In the roof's own directions: `u` runs along the ridge, `v` across it.
  const at = (u: number, v: number): P2 => (across ? inLot(l, v, u) : inLot(l, u, v));
  const [u0, u1, v0, v1] = across ? [o0, o1, r0, r1] : [r0, r1, o0, o1];
  const mid = (v0 + v1) / 2;
  const half = (v1 - v0) / 2;
  const top = y + half * pitch;
  const g = o.roof;
  g.color = tiles;
  const slope = Math.hypot(half + over, (half + over) * pitch);
  for (const k of [-1, 1]) {
    const edge = y - over * pitch;
    const [a, b, c, d] = [at(u0 - over, mid + k * (half + over)), at(u1 + over, mid + k * (half + over)), at(u1 + over, mid), at(u0 - over, mid)];
    const [px, pz] = at(0, k);
    const [qx, qz] = at(0, 0);
    const n = Math.hypot(1, pitch);
    const [nx, ny, nz] = [((px - qx) * pitch) / n, 1 / n, ((pz - qz) * pitch) / n];
    const v = (p: P2, h: number, u: number, w: number): number => g.vertex(p[0], h, p[1], nx, ny, nz, u, w);
    const q = [v(a, edge, u0, 0), v(b, edge, u1, 0), v(c, top, u1, slope), v(d, top, u0, slope)] as const;
    if (k > 0 !== across) g.quad(q[0], q[1], q[2], q[3]);
    else g.quad(q[1], q[0], q[3], q[2]);
  }
  // The walls go up to the ridge at both ends.
  o.facade.blank(kind, wall, l.seed, (g) => {
    for (const [u, k] of [[u0, -1], [u1, 1]] as const) {
      const [px, pz] = at(k, 0);
      const [qx, qz] = at(0, 0);
      const v = (w: number, h: number): number => {
        const p = at(u, w);
        return g.vertex(p[0], h, p[1], px - qx, 0, pz - qz, w, h);
      };
      const [a, b, c] = [v(v0, y), v(v1, y), v(mid, top)];
      if (k > 0 !== across) g.idx.push(b, a, c);
      else g.idx.push(a, b, c);
    }
  });
  return top;
}

/** A box in a lot. */
const box = (g: GeoBuilder, l: Lot, right: number, out: number, y: number, w: number, h: number, d: number): void => {
  const [x, z] = inLot(l, right, out);
  g.box(x, y, z, w, h, d, l.yaw, false);
};

/** A front door in its frame: panels, two panes, a handle and a slot for letters. */
function door(l: Lot, right: number, out: number, y: number, wide: number, tone: RGB, o: HouseOut): void {
  const g = o.plain;
  g.color = [0.6, 0.59, 0.55];
  box(g, l, right, out - 0.03, y, wide + 0.24, 2.24, 0.08);
  g.color = tone;
  box(g, l, right, out, y + 0.03, wide, 2.07, 0.07);
  g.color = [tone[0] * 1.5 + 0.015, tone[1] * 1.5 + 0.015, tone[2] * 1.5 + 0.015];
  const w = wide * 0.34;
  for (const s of [-1, 1]) {
    box(g, l, right + s * wide * 0.22, out + 0.035, y + 0.2, w, 0.62, 0.03);
    box(g, l, right + s * wide * 0.22, out + 0.035, y + 1.02, w, 0.36, 0.03);
    box(o.rail, l, right + s * wide * 0.22, out + 0.045, y + 1.5, w, 0.46, 0.01);
  }
  o.metal.color = [0.62, 0.52, 0.32];
  box(o.metal, l, right + wide * 0.42, out + 0.07, y + 0.98, 0.035, 0.16, 0.06);
  box(o.metal, l, right, out + 0.045, y + 0.88, 0.26, 0.055, 0.02);
}

function house(l: Lot, base: readonly P2[], rng: Rng, o: HouseOut): Built {
  const brick = rng.chance(0.42);
  const wall = rng.pick(brick ? BRICKS : PALE);
  const tiles = rng.pick(TILES);
  const style: FacadeStyle = { bay: rng.range(2.9, 3.6), floor: 2.85, side: rng.range(0.7, 0.95), sill: 0.9, head: 0.42, depth: 0.16, panes: 2, wall, kind: brick ? WALL.brick : WALL.render, rough: 0.88, glass: CLEAR, office: 0 };
  foot(l, base, o, [0.3, 0.29, 0.27]);
  const y = o.facade.walls(base, l.y, l.floors, style, l.seed);
  const across = l.floors > 1 && rng.chance(0.3);
  const pitch = rng.range(0.62, 0.95);
  const top = gable(l, -l.w / 2, l.w / 2, -l.d / 2, l.d / 2, y, pitch, across, wall, tiles, o, 0.45, style.kind);
  /** The same wall as the house, without windows. */
  const same = (right: number, out: number, y0: number, w: number, h: number, d: number): void => o.facade.blank(style.kind, wall, l.seed, (g) => box(g, l, right, out, y0, w, h, d));
  // Chimney.
  o.facade.blank(WALL.brick, brick ? wall : [0.33, 0.16, 0.11], l.seed, (g) => box(g, l, across ? l.w * 0.2 : l.w * 0.3, across ? -l.d * 0.2 : 0.6, y, 0.75, top - y + 0.8, 0.6));
  // Porch with the front door and a step.
  const front = l.d / 2;
  same(0, front + 0.55, l.y - 0.3, 2.3, 2.85, 1.1);
  o.roof.color = tiles;
  gable(l, -1.15, 1.15, front - 0.1, front + 1.1, l.y + 2.55, 0.6, true, wall, tiles, o, 0.2, style.kind);
  door(l, 0, front + 1.12, l.y, 1, rng.pick(DOORS), o);
  o.plain.color = [0.72, 0.71, 0.68];
  box(o.plain, l, 0, front + 1.1, l.y - 0.02, 1.24, 2.24, 0.05);
  o.plain.color = [0.4, 0.39, 0.37];
  box(o.plain, l, 0, front + 1.5, l.foot, 1.7, l.y - l.foot - 0.04, 0.8);
  if (l.drive) {
    const r = l.drive * (l.w / 2 + 1.75);
    same(r, 0.8, l.foot, 3.4, l.y - l.foot + 2.65, 6);
    o.plain.color = [0.3, 0.3, 0.3];
    box(o.plain, l, r, 0.8, l.y + 2.65, 3.6, 0.16, 6.2);
    o.metal.color = rng.pick([[0.62, 0.62, 0.6], [0.16, 0.17, 0.18], [0.3, 0.2, 0.12]] as const);
    for (let k = 0; k < 4; k++) box(o.metal, l, r, 3.82, l.y - 0.1 + k * 0.56, 2.5, 0.54, 0.06);
  }
  return { top, wall };
}

function town(l: Lot, base: readonly P2[], rng: Rng, o: HouseOut): Built {
  const wall = rng.pick(OLD);
  const tiles = rng.pick(TILES.slice(0, 2));
  const style: FacadeStyle = { bay: rng.range(2.3, 2.9), floor: rng.range(3, 3.3), side: rng.range(0.6, 0.78), sill: 0.8, head: 0.5, depth: 0.2, panes: 2, wall, kind: WALL.render, rough: 0.9, glass: CLEAR, office: 0 };
  foot(l, base, o, [0.33, 0.31, 0.28]);
  let y = l.y;
  let floors = l.floors;
  if (rng.chance(0.42)) {
    // A shop on the ground floor: plain walls at the sides and at the back.
    const h = 3.9;
    base.forEach((p, i) => {
      const q = base[(i + 1) % 4]!;
      if (i === 0) {
        o.shops.row(p, q, y, h, wall, l.seed, o.plain, o.metal);
        return;
      }
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [nx, nz] = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len];
      o.facade.blank(style.kind, wall, l.seed, (g) => {
        const v = (a: P2, u: number, up: number): number => g.vertex(a[0], y + up, a[1], nx, 0, nz, u, up);
        g.quad(v(p, 0, 0), v(q, len, 0), v(q, len, h), v(p, 0, h));
      });
    });
    y += h;
    floors--;
  } else {
    // The door takes the place of a window: a stone frame covers that.
    const bays = Math.max(1, Math.round(l.w / style.bay));
    const right = (rng.int(0, bays - 1) + 0.5) * (l.w / bays) - l.w / 2;
    const wide = l.w / bays - 2 * Math.min(style.side, (l.w / bays) * 0.45) + 0.3;
    const stone: RGB = [wall[0] * 0.55 + 0.24, wall[1] * 0.55 + 0.23, wall[2] * 0.55 + 0.21];
    o.facade.blank(style.kind, stone, l.seed, (g) => {
      box(g, l, right, l.d / 2 + 0.06, l.y - 0.1, wide, style.floor - 0.12, 0.12);
      box(g, l, right, l.d / 2 + 0.12, l.y + style.floor - 0.3, wide + 0.2, 0.14, 0.3);
    });
    o.plain.color = [0.36, 0.35, 0.33];
    box(o.plain, l, right, l.d / 2 + 0.3, l.foot, 1.5, l.y - l.foot + 0.03, 0.6);
    door(l, right, l.d / 2 + 0.13, l.y, 1.1, rng.pick(DOORS), o);
  }
  y = o.facade.walls(base, y, Math.max(1, floors), style, l.seed);
  // A ledge under the roof.
  o.plain.color = [wall[0] * 0.8 + 0.12, wall[1] * 0.8 + 0.12, wall[2] * 0.8 + 0.12];
  box(o.plain, l, 0, l.d / 2 + 0.1, y - 0.3, l.w, 0.28, 0.24);
  const top = gable(l, -l.w / 2, l.w / 2, -l.d / 2, l.d / 2, y, rng.range(0.75, 1.05), rng.chance(0.25), wall, tiles, o, 0.18);
  o.plain.color = [0.34, 0.17, 0.12];
  box(o.plain, l, l.w * 0.36, -l.d * 0.12, y + 1, 0.7, top - y + 0.4, 0.6);
  return { top, wall };
}

function hotel(l: Lot, base: readonly P2[], rng: Rng, o: HouseOut): Built {
  const wall = rng.pick([[0.72, 0.71, 0.68], [0.69, 0.65, 0.56], [0.6, 0.66, 0.68], [0.7, 0.6, 0.5]] as const);
  const style: FacadeStyle = { bay: 3.7, floor: 3.15, side: 0.45, sill: 0.12, head: 0.42, depth: 0.2, panes: 3, wall, kind: WALL.render, rough: 0.8, glass: CLEAR, office: 0 };
  foot(l, base, o, [0.36, 0.35, 0.33]);
  // The ground floor is glass, with a roof over the entrance.
  const low = o.facade.walls(base, l.y, 1, { ...style, floor: 4.2, side: 0.12, head: 0.5, bay: 3, office: 1, kind: WALL.slabs }, l.seed + 2);
  const y = o.facade.walls(base, low, l.floors, style, l.seed);
  o.plain.color = [0.6, 0.59, 0.56];
  box(o.plain, l, 0, l.d / 2 + 1.8, low - 0.6, 7, 0.3, 3.6);
  o.metal.color = [0.3, 0.3, 0.31];
  for (const r of [-3.2, 3.2]) box(o.metal, l, r, l.d / 2 + 3.4, l.foot, 0.14, low - 0.6 - l.foot, 0.14);
  // Balconies on the whole front: slab, glass, handrail.
  const n = Math.max(1, Math.round(l.w / style.bay));
  const bay = l.w / n;
  for (let f = 0; f < l.floors; f++)
    for (let i = 0; i < n; i++) {
      const r = -l.w / 2 + (i + 0.5) * bay;
      const h = low + f * style.floor;
      o.plain.color = [0.66, 0.65, 0.62];
      box(o.plain, l, r, l.d / 2 + 0.75, h - 0.1, bay - 0.5, 0.18, 1.5);
      box(o.rail, l, r, l.d / 2 + 1.46, h + 0.08, bay - 0.56, 0.92, 0.02);
      o.metal.color = [0.6, 0.6, 0.6];
      box(o.metal, l, r, l.d / 2 + 1.46, h + 1, bay - 0.5, 0.05, 0.07);
    }
  // Flat roof with an edge, a house for the lift and air units.
  o.plain.color = wall;
  box(o.plain, l, 0, 0, y, l.w + 0.3, 0.7, l.d + 0.3);
  box(o.plain, l, rng.range(-l.w / 4, l.w / 4), -1, y + 0.7, 7, 3, 5.4);
  o.metal.color = [0.55, 0.56, 0.57];
  for (let k = 0; k < 4; k++) box(o.metal, l, rng.range(-l.w / 2 + 2, l.w / 2 - 2), rng.range(-l.d / 2 + 2, l.d / 2 - 2), y + 0.7, 2, 1.3, 1.6);
  return { top: y + 0.7, wall };
}

function hall(l: Lot, base: readonly P2[], rng: Rng, o: HouseOut): Built {
  const wall = rng.pick(SHEDS);
  const h = rng.range(8, 11);
  // One high storey with a band of windows under the roof.
  const style: FacadeStyle = { bay: 6, floor: h, side: 0.35, sill: h - 2.4, head: 0.9, depth: 0.08, panes: 4, wall, kind: WALL.panel, rough: 0.5, glass: CLEAR, office: 1 };
  foot(l, base, o, [0.38, 0.37, 0.35]);
  const y = o.facade.walls(base, l.y, 1, style, l.seed);
  const top = gable(l, -l.w / 2, l.w / 2, -l.d / 2, l.d / 2, y, 0.16, false, wall, [0.3, 0.31, 0.32], o, 0.25);
  // Gates for lorries.
  const gates = Math.floor(l.w / 9);
  for (let i = 0; i < gates; i++) {
    const r = (i - (gates - 1) / 2) * 8.4;
    o.metal.color = i % 3 === 1 ? [0.08, 0.085, 0.09] : [0.55, 0.55, 0.53];
    for (let k = 0; k < 6; k++) box(o.metal, l, r, l.d / 2 + 0.05, l.y - 0.1 + k * 0.72, 4.2, 0.7, 0.08);
    o.plain.color = [0.62, 0.48, 0.05];
    for (const s of [-2.35, 2.35]) box(o.plain, l, r + s, l.d / 2 + 0.25, l.foot, 0.22, l.y - l.foot + 1, 0.22);
  }
  return { top, wall };
}

/** The old town's church: a nave and a tower with a spire. */
export function church(x: number, z: number, y: number, yaw: number, o: HouseOut, colliders: ColliderMap, plan: Plan): void {
  const l: Lot = { kind: 'town', x, z, y, foot: y - 2.5, yaw, w: 11, d: 25, floors: 1, seed: 7, yard: 0, drive: 0 };
  const stone: RGB = [0.52, 0.49, 0.42];
  const style: FacadeStyle = { bay: 4.1, floor: 9, side: 1.35, sill: 2.6, head: 1.4, depth: 0.5, panes: 2, wall: stone, kind: WALL.slabs, rough: 0.92, glass: [0.12, 0.13, 0.16], office: 1 };
  const nave = lotOutline(l, -5.5, 5.5, -12.5, 12.5);
  foot(l, nave, o, stone);
  const top = gable(l, -5.5, 5.5, -12.5, 12.5, o.facade.walls(nave, y, 1, style, 7), 1.1, true, stone, TILES[2]!, o, 0.3);
  const tower = lotOutline(l, -3.4, 3.4, 12.5, 19.3);
  foot(l, tower, o, stone);
  const high = o.facade.walls(tower, y, 4, { ...style, bay: 3.4, floor: 6.2, side: 1.2, sill: 2.4, head: 1.5 }, 9);
  const tip = inLot(l, 0, 15.9);
  o.roof.color = TILES[2]!;
  tower.forEach((p, i) => {
    const q = tower[(i + 1) % 4]!;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const [nx, nz] = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len];
    const v = (a: P2, h: number, u: number, w: number): number => o.roof.vertex(a[0], h, a[1], nx * 0.96, 0.28, nz * 0.96, u, w);
    o.roof.idx.push(v(p, high, 0, 0), v(q, high, len, 0), v(tip, high + 15, len / 2, 15));
  });
  o.plain.color = [0.4, 0.27, 0.06];
  o.plain.tube(tip[0], high + 14.6, tip[1], 0.08, 0.05, 2.2, 8);
  o.plain.color = [0.09, 0.05, 0.03];
  box(o.plain, l, 0, 19.34, y, 2.2, 3.4, 0.1);
  colliders.add({ kind: 'poly', points: nave, low: y - 3, high: top });
  colliders.add({ kind: 'poly', points: tower, low: y - 3, high });
  plan.top(nave, top - y, stone);
  plan.top(tower, high - y, stone);
}
