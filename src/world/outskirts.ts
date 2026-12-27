import * as THREE from 'three';
import type { Plan } from '../core/bake.ts';
import { GLASS, lit, solid } from '../core/lit.ts';
import { GROUND, WAVES } from '../core/light.ts';
import type { ColliderMap } from './colliders.ts';
import { FacadeBuilder, facadeMaterial } from './facade.ts';
import { PHOTOS, type Surfaces } from './surfaces.ts';
import { GeoBuilder, type P2 } from './geometry.ts';
import { buildLot, church, type HouseOut } from './houses.ts';
import { EDGE, hills, riverAt, RIVER, shoreAt, WATER } from './land.ts';
import { KERB_H, MEDIAN_HALF } from './layout.ts';
import { inLot, type Lot, raised, type Things, wood } from './lots.ts';
import { CELL, type Crossing, MOTORWAY, type Outer, SIDE, type Strip, VERGE } from './outer.ts';
import type { Path } from './path.ts';
import { groundUniforms, LAND, LAND_PHOTOS } from './ground.ts';
import { type GroundMaterials, type GroundTextures, LAWN, type Photo } from './roads.ts';
import { ShopBuilder, shopMaterials, type ShopSpot } from './shops.ts';

// Pictures of everything outside the centre: land, water, streets with curves and height, bridges, the
// motorway on its pillars, and the buildings. Merged in square tiles, so what is out of view is skipped.

const TILE = 300;
/** How deep the edge of a street goes down into the land, and how thick a bridge is, m. */
const DEEP = 0.95;
const DECK = 1.25;
const RAIL = 0.95;

interface Tile extends HouseOut {
  road: GeoBuilder;
  walk: GeoBuilder;
  kerb: GeoBuilder;
  green: GeoBuilder;
  stone: GeoBuilder;
}

export interface Outskirts {
  group: THREE.Group;
  shops: ShopSpot[];
  /** Red lamps for the night. */
  beacons: THREE.Vector3[];
}

export async function buildOutskirts(o: Outer, t: Things, ground: GroundMaterials, tex: GroundTextures, wall: Photo, rooms: THREE.Texture, photos: Surfaces, colliders: ColliderMap, plan: Plan, pause: () => Promise<void>): Promise<Outskirts> {
  const tiles = new Map<number, Tile>();
  const tile = (x: number, z: number): Tile => {
    const k = Math.floor((x + EDGE) / TILE) * 64 + Math.floor((z + EDGE) / TILE);
    let v = tiles.get(k);
    if (!v)
      tiles.set(k, (v = {
        road: new GeoBuilder(), walk: new GeoBuilder(), kerb: new GeoBuilder(), green: new GeoBuilder(), stone: new GeoBuilder(),
        facade: new FacadeBuilder(), shops: new ShopBuilder(), plain: new GeoBuilder(), metal: new GeoBuilder(), rail: new GeoBuilder(), roof: new GeoBuilder(),
      }));
    return v;
  };
  // --- What the maps of the light show outside the centre: grass first, then asphalt.
  const E = EDGE;
  const lawn = (x0: number, z0: number, x1: number, z1: number): void => plan.top([[x0, z1], [x1, z1], [x1, z0], [x0, z0]], 0.005, LAWN);
  lawn(-E, -E, E, -515);
  lawn(-E, 515, E, E);
  lawn(-E, -515, -512, 515);
  lawn(512, -515, E, 515);

  for (const s of o.strips) street(o, s, tile, colliders, plan);
  await pause();
  for (const c of o.crossings) junction(o, c, tile, plan);
  median(o, tile, colliders);
  const beacons = bigBridge(o, tile);
  await pause();
  const level = (x: number, z: number): number => Math.max(WATER, o.ground(x, z));
  for (const [i, l] of t.lots.entries()) {
    const at = tile(l.x, l.z);
    buildLot(l, at, colliders, plan, level);
    if (l.drive) drive(o, l, at.walk);
    if (i % 150 === 149) await pause();
  }
  const mount = { x: -322, z: 925 };
  church(mount.x, mount.z, Math.max(...[-9, 0, 9].flatMap((a) => [-13, 0, 18].map((b) => o.ground(mount.x + a, mount.z + b)))) + 0.2, 0.35, tile(mount.x, mount.z), colliders, plan);
  for (const s of t.stacks) colliders.add({ kind: 'poly', points: [[s.x - 6.1, s.z + 1.25], [s.x + 6.1, s.z + 1.25], [s.x + 6.1, s.z - 1.25], [s.x - 6.1, s.z - 1.25]], low: s.y - 1, high: s.y + s.high * 2.6 });
  for (const c of t.cranes) crane(c, tile(c.x, c.z), colliders);
  await pause();

  // --- Meshes.
  const group = new THREE.Group();
  const shops: ShopSpot[] = [];
  const mFacade = facadeMaterial(wall, rooms, photos);
  const mShop = shopMaterials(wall, rooms);
  const mPlain = solid(0xffffff, 0.88, 0, { vertexColors: true, grit: 0.45 });
  const mMetal = solid(0xffffff, 0.42, 0.55, { vertexColors: true });
  const mRail = lit({ key: 'rail', rough: 0.03, color: 0x0c1110, alpha: 0.24, surface: 'f0 = vec3(0.09); alpha += 0.5 * pow(1.0 - abs(dot(G, V)), 4.0);', options: { ...GLASS, side: THREE.DoubleSide } });
  const mRoof = roofMaterial(photos);
  const mStone = concreteMaterial();
  /** `reach`: how far away it is still worth drawing, m from the edge of the tile. */
  const add = (g: GeoBuilder, m: THREE.Material, cast: boolean, reach = 0): void => {
    if (g.empty) return;
    const mesh = new THREE.Mesh(g.build(), m);
    mesh.castShadow = cast;
    mesh.geometry.computeBoundingSphere();
    if (reach) mesh.userData['reach'] = reach;
    group.add(mesh);
  };
  let n = 0;
  for (const v of tiles.values()) {
    add(v.road, ground.road, false);
    add(v.walk, ground.paving, false, 700);
    add(v.kerb, ground.kerb, false, 350);
    add(v.green, ground.grass, false, 700);
    add(v.stone, mStone, true);
    add(v.facade.geo, mFacade, true);
    add(v.shops.front, mShop.front, true, 450);
    add(v.shops.sign, mShop.sign, false, 300);
    add(v.shops.cloth, mShop.cloth, true, 300);
    add(v.plain, mPlain, true, 1000);
    add(v.metal, mMetal, true, 300);
    add(v.rail, mRail, false, 250);
    add(v.roof, mRoof, true);
    shops.push(...v.shops.spots);
    if (++n % 10 === 0) await pause();
  }
  land(o, group, landMaterial(tex));
  await pause();
  const water = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000, 24, 24).rotateX(-Math.PI / 2), waterMaterial());
  water.position.set(1200, WATER, 0);
  water.renderOrder = 1; // after the land that hides most of it
  group.add(water);
  return { group, shops, beacons };
}

/** Heights of the ground for the light, and of the bare land below the water. */
export function groundPicture(o: Outer): THREE.DataTexture {
  const data = new Uint16Array(SIDE * SIDE * 2);
  for (let i = 0; i < SIDE * SIDE; i++) {
    data[i * 2] = THREE.DataUtils.toHalfFloat(o.level[i]!);
    data[i * 2 + 1] = THREE.DataUtils.toHalfFloat(o.land[i]!);
  }
  const t = new THREE.DataTexture(data, SIDE, SIDE, THREE.RGFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  if (SIDE !== GROUND.pixels || EDGE * 2 !== GROUND.side) throw new Error('the ground picture has another size');
  return t;
}

// --- Streets.
/** One stretch of a path: `lats` are metres to the left, and `up` how much higher each of them lies. */
interface Run {
  g: GeoBuilder;
  path: Path;
  from: number;
  to: number;
}
type Of = (i: number) => number;
const put = (r: Run, i: number, left: number, up: number, attr?: readonly [string, number, number, number, number]): number => {
  const { path: p, g } = r;
  const [fx, fz] = [p.fx[i]!, p.fz[i]!];
  const a = Math.max(0, i - 1);
  const b = Math.min(p.count - 1, i + 1);
  const grade = (p.y[b]! - p.y[a]!) / (p.d[b]! - p.d[a]!);
  const l = Math.hypot(1, grade);
  const [x, z] = [p.x[i]! + fz * left, p.z[i]! - fx * left];
  const k = g.vertex(x, p.y[i]! + up, z, (-fx * grade) / l, 1 / l, (-fz * grade) / l, x, z);
  if (attr) g.attr(attr[0], 4, attr[1], attr[2], attr[3], attr[4]);
  return k;
};
/** A flat band between two lines beside the path, right one first. */
function band(r: Run, right: number | Of, left: number | Of, up: number | readonly [number | Of, number | Of], attr?: (i: number, lat: number) => readonly [string, number, number, number, number]): void {
  const [a, b] = [right, left].map((v): Of => (typeof v === 'number' ? () => v : v)) as [Of, Of];
  const [ua, ub] = (typeof up === 'number' ? [up, up] : up).map((v): Of => (typeof v === 'number' ? () => v : v)) as [Of, Of];
  let last: [number, number] | null = null;
  for (let i = r.from; i <= r.to; i++) {
    const now: [number, number] = [put(r, i, a(i), ua(i), attr?.(i, a(i))), put(r, i, b(i), ub(i), attr?.(i, b(i)))];
    if (last) r.g.quad(now[0], now[1], last[1], last[0]);
    last = now;
  }
}
/** An upright band that faces left (1) or right (-1). Its second texture coordinate is the height over the street. */
function face(r: Run, left: number | Of, low: number | Of, high: number | Of, way: 1 | -1): void {
  const [at, lo, hi] = [left, low, high].map((v): Of => (typeof v === 'number' ? () => v : v)) as [Of, Of, Of];
  const { path: p, g } = r;
  let last: [number, number] | null = null;
  for (let i = r.from; i <= r.to; i++) {
    const [fx, fz] = [p.fx[i]!, p.fz[i]!];
    const [x, z] = [p.x[i]! + fz * at(i), p.z[i]! - fx * at(i)];
    const v = (up: number): number => g.vertex(x, p.y[i]! + up, z, fz * way, 0, -fx * way, p.d[i]!, up);
    const now: [number, number] = [v(lo(i)), v(hi(i))];
    if (last) {
      if (way > 0) g.quad(now[0], last[0], last[1], now[1]);
      else g.quad(last[0], now[0], now[1], last[1]);
    }
    last = now;
  }
}
/** A wall on top of a street's edge that nothing drives through. */
function parapet(r: Run, left: number | Of, foot: number, colliders: ColliderMap, cap = true): void {
  const at: Of = typeof left === 'number' ? () => left : left;
  const w = 0.15;
  face(r, (i) => at(i) + w, foot, foot + RAIL, 1);
  face(r, (i) => at(i) - w, foot, foot + RAIL, -1);
  if (cap) band(r, (i) => at(i) - w, (i) => at(i) + w, foot + RAIL);
  const { path: p } = r;
  for (let i = r.from; i < r.to; i++) {
    const q = (j: number, d: number): P2 => [p.x[j]! + p.fz[j]! * (at(j) + d), p.z[j]! - p.fx[j]! * (at(j) + d)];
    colliders.add({ kind: 'poly', points: [q(i + 1, -w), q(i + 1, w), q(i, w), q(i, -w)], low: Math.min(p.y[i]!, p.y[i + 1]!) - 0.4, high: Math.max(p.y[i]!, p.y[i + 1]!) + RAIL + 0.2, rail: true });
  }
}

/** Splits a stretch where a condition changes. */
function* parts(from: number, to: number, on: (i: number) => boolean): Generator<[number, number]> {
  let start = -1;
  for (let i = from; i <= to; i++) {
    if (on(i) && start < 0) start = i;
    if ((!on(i) || i === to) && start >= 0) {
      if (i > start) yield [start, i];
      start = -1;
    }
  }
}

function street(o: Outer, s: Strip, tile: (x: number, z: number) => Tile, colliders: ColliderMap, plan: Plan): void {
  const { path: p, road } = s;
  const { half, walk, kind } = road;
  const edge = half + walk;
  const last = p.count - 1;
  const motorway = kind === 'motorway';
  const ramp = kind === 'ramp';
  // A slip road is cut off along the edge of the motorway.
  const gap = ramp ? Array.from({ length: p.count }, (_, i) => s.beside!.path.near(p.x[i]!, p.z[i]!).left - MOTORWAY.half) : null;
  const right: Of = gap ? (i) => -Math.min(half, Math.max(gap[i]!, -half + 0.05)) : () => -half;
  const joined = (i: number): boolean => !!s.joins?.some(([a, b]) => (p.d[i]! >= a && p.d[i]! <= b) || (p.d[i]! + p.len >= a && p.d[i]! + p.len <= b) || (p.d[i]! - p.len >= a && p.d[i]! - p.len <= b));
  const high = Array.from({ length: p.count }, (_, i) => motorway || raised(o, p, i, edge));
  const code = motorway ? 9 : ramp ? 10 : kind === 'road' ? 8 : kind === 'street' ? (s.front === 'old' ? 1.25 : 1) : 0;
  // Cars on a slip road up do not stop at its end.
  const up = ramp && !!s.pieces[0]?.yields;
  const attr = (i: number, lat: number): readonly [string, number, number, number, number] => ['aRoad', lat, p.d[i]!, motorway ? (joined(i) ? 1 : 0) : up ? p.len + 1000 : p.len, code];
  const bare = s.bare[0];
  const LONG = 22;
  for (let from = 0; from < last; from += LONG) {
    const to = Math.min(last, from + LONG);
    const m = (from + to) >> 1;
    const t = tile(p.x[m]!, p.z[m]!);
    const run = (g: GeoBuilder, a = from, b = to): Run => ({ g, path: p, from: a, to: b });
    band(run(t.road), right, half, 0, attr);
    if (!motorway) plan.top([...outer(p, from, to, -half), ...outer(p, from, to, half).reverse()].reverse(), 0.02, [0.085, 0.085, 0.09]);
    const deep: Of = (i) => (high[i] ? -DECK : -DEEP);
    t.kerb.color = [0.4, 0.396, 0.384];
    t.stone.color = [0.42, 0.415, 0.4];
    t.walk.color = [1, 1, 1];
    if (walk) {
      let first = from;
      while (first < to && p.d[first]! < bare - 0.5) first++;
      if (first < to)
        for (const k of [1, -1] as const) {
          const w = run(t.kerb, first);
          face(w, half * k, -0.02, KERB_H, k > 0 ? -1 : 1);
          if (k > 0) {
            band(w, half, half + 0.32, KERB_H);
            band(run(t.walk, first), half + 0.32, edge, KERB_H);
          } else {
            band(w, -half - 0.32, -half, KERB_H);
            band(run(t.walk, first), -edge, -half - 0.32, KERB_H);
          }
          face(run(t.stone, first), edge * k, deep, KERB_H, k);
          // Grass that falls from the pavement to the land.
          for (const [a, b] of parts(first, to, (i) => !high[i])) {
            const land: Of = (i) => o.ground(p.x[i]! + p.fz[i]! * (edge + VERGE) * k, p.z[i]! - p.fx[i]! * (edge + VERGE) * k) - p.y[i]! - 0.03;
            if (k > 0) band(run(t.green, a, b), edge, edge + VERGE, [0.1, land]);
            else band(run(t.green, a, b), -edge - VERGE, -edge, [land, 0.1]);
          }
          for (const [a, b] of parts(first, to, (i) => high[i]!)) parapet(run(t.stone, a, b), (edge - 0.15) * k, KERB_H, colliders);
        }
      if (kind === 'avenue') island(run(t.kerb), t.green);
    } else {
      // Motorway and slip roads: walls at the edges, open where they join.
      const near = (i: number): boolean => ramp && (up ? p.d[i]! : p.len - p.d[i]!) < 9;
      face(run(t.stone), half, deep, 0, 1);
      face(run(t.stone), right, deep, 0, -1);
      for (const [a, b] of parts(from, to, (i) => (motorway ? !joined(i) : !near(i)))) parapet(run(t.stone, a, b), half - 0.15, 0, colliders);
      if (ramp) for (const [a, b] of parts(from, to, (i) => !near(i) && gap![i]! > half + 0.7)) parapet(run(t.stone, a, b), -half + 0.15, 0, colliders);
    }
    // The bottom of bridges.
    for (const [a, b] of parts(from, to, (i) => high[i]!)) under(run(t.stone, a, b), walk ? -edge : right, walk ? edge : half);
  }
  pillars(o, s, high, tile, colliders);
}
/** Points beside a part of the path, for the maps of the light. */
const outer = (p: Path, from: number, to: number, left: number): P2[] => Array.from({ length: to - from + 1 }, (_, k): P2 => [p.x[from + k]! + p.fz[from + k]! * left, p.z[from + k]! - p.fx[from + k]! * left]);

function under(r: Run, right: number | Of, left: number): void {
  const at: Of = typeof right === 'number' ? () => right : right;
  const { path: p, g } = r;
  let last: [number, number] | null = null;
  for (let i = r.from; i <= r.to; i++) {
    const v = (l: number): number => g.vertex(p.x[i]! + p.fz[i]! * l, p.y[i]! - DECK, p.z[i]! - p.fx[i]! * l, 0, -1, 0, p.d[i]!, l);
    const now: [number, number] = [v(at(i)), v(left)];
    if (last) g.quad(last[0], last[1], now[1], now[0]);
    last = now;
  }
}

/** The planted strip in the middle of an avenue. */
function island(r: Run, green: GeoBuilder): void {
  const { path: p } = r;
  const w = MEDIAN_HALF - 0.15;
  const h = KERB_H + 0.03;
  // Whole steps of the path, but never into the junctions.
  let [a, b] = [r.from, r.to];
  while (a < b && p.d[a]! < 4.5) a++;
  while (b > a && p.len - p.d[b]! < 4.5) b--;
  if (a >= b) return;
  const part = { ...r, from: a, to: b };
  face(part, w, -0.02, h, 1);
  face(part, -w, -0.02, h, -1);
  band(part, w - 0.26, w, h);
  band(part, -w, -w + 0.26, h);
  band({ ...part, g: green }, -w + 0.26, w - 0.26, h - 0.01);
  for (const [i, way] of [[a, -1], [b, 1]] as const) {
    if (p.d[i]! > 12 && p.len - p.d[i]! > 12) continue;
    const [fx, fz] = [p.fx[i]! * way, p.fz[i]! * way];
    const v = (l: number, up: number): number => r.g.vertex(p.x[i]! + p.fz[i]! * l, p.y[i]! + up, p.z[i]! - p.fx[i]! * l, fx, 0, fz, l, up);
    r.g.quad(v(-w * way, -0.02), v(w * way, -0.02), v(w * way, h), v(-w * way, h));
  }
}

function pillars(o: Outer, s: Strip, high: readonly boolean[], tile: (x: number, z: number) => Tile, colliders: ColliderMap): void {
  const { path: p, road } = s;
  const wide = road.half * (road.walk ? 1.7 : 1.15);
  const step = 30;
  for (let d = step / 2; d < p.len; d += step) {
    const q = p.at(d);
    const i = Math.min(p.count - 1, Math.round((d / p.len) * (p.count - 1)));
    if (!high[i]) continue;
    const y = o.ground(q.x, q.z);
    if (road.kind === 'motorway' && Math.abs(o.ring.near(q.x, q.z).d - BRIDGE.at) < BRIDGE.span / 2 + 8) continue;
    if (q.y - y < 2.4 || o.taken(q.x, q.z, wide / 2 + 0.6, s)) continue;
    const g = tile(q.x, q.z).stone;
    g.color = [0.4, 0.395, 0.38];
    const yaw = Math.atan2(q.fx, q.fz);
    const h = q.y - DECK - y + 1;
    g.box(q.x, y - 1, q.z, wide, h, 1.3, yaw, true);
    g.box(q.x, q.y - DECK - 0.9, q.z, wide + 1.8, 0.92, 1.7, yaw, false);
    const c = { x: q.x, z: q.z, yaw };
    colliders.add({ kind: 'poly', points: [inLot(c, -wide / 2, 0.65), inLot(c, wide / 2, 0.65), inLot(c, wide / 2, -0.65), inLot(c, -wide / 2, -0.65)], low: y - 2, high: q.y - DECK });
  }
}

/** Where the motorway hangs on cables over the sea, m along the ring: the middle, between the two towers, and to each side of a tower. */
const BRIDGE = { at: 3830, span: 190, side: 92, high: 82 } as const;

/** Two towers, and cables from them to both edges of the motorway. Gives the tips of the towers. */
function bigBridge(o: Outer, tile: (x: number, z: number) => Tile): THREE.Vector3[] {
  const edge = MOTORWAY.off + MOTORWAY.half + 0.45;
  const at = (d: number, left: number, up: number): THREE.Vector3 => {
    const q = o.ring.at(d);
    return new THREE.Vector3(q.x + q.fz * left, q.y + up, q.z - q.fx * left);
  };
  const tips: THREE.Vector3[] = [];
  const { at: mid, span, side, high } = BRIDGE;
  // Girders along both edges carry the cables.
  for (let d = mid - span / 2 - side; d < mid + span / 2 + side - 1; d += 11)
    for (const k of [-1, 1]) {
      const a = at(d, edge * k, -0.75);
      const g = tile(a.x, a.z).stone;
      g.color = [0.62, 0.62, 0.6];
      g.bar(a, at(d + 11, edge * k, -0.75), 0.55);
    }
  for (const d of [mid - span / 2, mid + span / 2]) {
    const c = o.ring.at(d);
    const { stone, plain } = tile(c.x, c.z);
    stone.color = [0.66, 0.655, 0.63];
    const foot = o.ground(c.x, c.z) - c.y - 1;
    const yaw = Math.atan2(c.fx, c.fz);
    // Straight up to the road, then leaning towards each other.
    for (const k of [-1, 1]) {
      stone.bar(at(d, 14.6 * k, foot), at(d, 14.6 * k, 0.6), 2, 10);
      stone.bar(at(d, 14.6 * k, 0), at(d, 3.4 * k, high - 22), 1.7, 10);
      stone.bar(at(d, 3.4 * k, high - 23), at(d, 3.4 * k, high), 1.5, 10);
    }
    stone.box(c.x, c.y - 3.6, c.z, 29, 2.2, 3, yaw, false);
    for (const [up, w] of [[high - 24, 8], [high - 12, 7], [high - 1.6, 10.4]] as const) stone.box(c.x, c.y + up, c.z, w, 1.8, 3.2, yaw, false);
    plain.color = [0.86, 0.86, 0.84];
    for (const way of [-1, 1])
      for (let n = 1; n <= 8; n++) for (const k of [-1, 1]) plain.bar(at(d, 3.4 * k, high - 23 + n * 2.6), at(d + way * n * 11.2, edge * k, -0.3), 0.11);
    for (const k of [-1, 1]) tips.push(at(d, 3.4 * k, high + 0.8));
  }
  return tips;
}

/** Between the two sides of the motorway: a strip of concrete with a wall on it. */
function median(o: Outer, tile: (x: number, z: number) => Tile, colliders: ColliderMap): void {
  const p = o.ring;
  const w = MOTORWAY.off - MOTORWAY.half + 0.05;
  for (let from = 0; from < p.count - 1; from += 20) {
    const to = Math.min(p.count - 1, from + 20);
    const g = tile(p.x[(from + to) >> 1]!, p.z[(from + to) >> 1]!).stone;
    g.color = [0.4, 0.395, 0.38];
    band({ g, path: p, from, to }, -w, w, 0.01);
    parapet({ g, path: p, from, to }, 0, 0, colliders);
  }
}

function junction(o: Outer, c: Crossing, tile: (x: number, z: number) => Tile, plan: Plan): void {
  const t = tile(c.x, c.z);
  const mid = Math.min(...c.edge.map((e) => Math.hypot(e.x - c.x, e.z - c.z)));
  const old = o.strips.some((s) => s.front === 'old' && [0, s.path.count - 1].some((i) => Math.hypot(s.path.x[i]! - c.x, s.path.z[i]! - c.z) < c.reach + 4));
  const v = (x: number, z: number, d: number): number => {
    const k = t.road.vertex(x, c.y, z, 0, 1, 0, x, z);
    t.road.attr('aRoad', 4, d, 0, 0, old ? 11.25 : 11);
    return k;
  };
  const m = v(c.x, c.z, mid);
  const ring = c.edge.map((e) => v(e.x, e.z, e.mouth ? 3.5 : 0));
  ring.forEach((k, i) => t.road.idx.push(m, ring[(i + 1) % ring.length]!, k));
  plan.top(c.edge.map((e): P2 => [e.x, e.z]), 0.02, [0.085, 0.085, 0.09]);
  t.kerb.color = [0.4, 0.396, 0.384];
  t.stone.color = [0.42, 0.415, 0.4];
  t.walk.color = [1, 1, 1];
  const top = c.y + KERB_H;
  for (const { kerb, rim } of c.corners)
    for (let i = 0; i < kerb.length - 1; i++) {
      const [a, b, p, q] = [kerb[i + 1]!, kerb[i]!, rim[i + 1]!, rim[i]!];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-3;
      const [nx, nz] = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len]; // towards the junction
      const up = (g: GeoBuilder, x: P2, y: number, h: readonly [number, number, number] = [0, 1, 0]): number => g.vertex(x[0], y, x[1], ...h, x[0], x[1]);
      const inner = (x: P2, y: P2): P2 => {
        const k = 0.32 / Math.max(0.33, Math.hypot(y[0] - x[0], y[1] - x[1]));
        return [x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k];
      };
      const [e, f] = [inner(a, p), inner(b, q)];
      const low = (x: P2, y: number, w: number): number => t.kerb.vertex(x[0], c.y + y, x[1], nx, 0, nz, w, y);
      t.kerb.quad(low(b, -0.02, len), low(a, -0.02, 0), low(a, KERB_H, 0), low(b, KERB_H, len));
      t.kerb.quad(up(t.kerb, b, top), up(t.kerb, a, top), up(t.kerb, e, top), up(t.kerb, f, top));
      t.walk.quad(up(t.walk, f, top), up(t.walk, e, top), up(t.walk, p, top), up(t.walk, q, top));
      // Outside: down into the land, and grass.
      const out = (x: P2): P2 => {
        const l = Math.hypot(x[0] - c.x, x[1] - c.z) || 1;
        return [x[0] + ((x[0] - c.x) / l) * VERGE, x[1] + ((x[1] - c.z) / l) * VERGE];
      };
      const l2 = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-3;
      const side = (x: P2, y: number): number => t.stone.vertex(x[0], y, x[1], -(q[1] - p[1]) / l2, 0, (q[0] - p[0]) / l2, 0, y - c.y);
      if (l2 > 0.05) t.stone.quad(side(p, c.y - DEEP), side(q, c.y - DEEP), side(q, top), side(p, top));
      const [g, h] = [out(p), out(q)];
      if (l2 > 0.05) t.green.quad(up(t.green, q, c.y + 0.1), up(t.green, p, c.y + 0.1), up(t.green, g, o.ground(...g) - 0.03), up(t.green, h, o.ground(...h) - 0.03));
    }
}

/** The way from the street to the garage. */
function drive(o: Outer, l: Lot, g: GeoBuilder): void {
  const r = l.drive * (l.w / 2 + 1.75);
  const [near, far] = [3.7, l.d / 2 + l.yard + 0.25];
  g.color = [1, 1, 1];
  let last: [number, number] | null = null;
  const n = 7;
  for (let i = 0; i <= n; i++) {
    const out = near + ((far - near) * i) / n;
    const v = (k: number): number => {
      const [x, z] = inLot(l, r + k * 1.5, out);
      return g.vertex(x, o.footing(x, z, 1e3).base + (i === n ? 0.03 : 0.07), z, 0, 1, 0, x, z);
    };
    const now: [number, number] = [v(-1), v(1)];
    if (last) g.quad(now[0], now[1], last[1], last[0]);
    last = now;
  }
}

/** A crane for ships: four legs, a long arm over the water, a cabin. */
function crane(c: { x: number; y: number; z: number }, t: Tile, colliders: ColliderMap): void {
  const g = t.plain;
  const tone = [0.52, 0.13, 0.05] as const;
  g.color = tone;
  const [x, y, z] = [c.x, c.y - 4, c.z];
  for (const dx of [-8, 8])
    for (const dz of [-9, 9]) {
      g.box(x + dx, y, z + dz, 1.3, 38, 1.3);
      colliders.add({ kind: 'post', x: x + dx, z: z + dz, r: 1 });
    }
  for (const dz of [-9, 9]) {
    g.box(x, y + 16, z + dz, 17, 1.4, 1.1, 0, false);
    g.box(x, y + 36, z + dz, 17, 1.5, 1.1, 0, false);
  }
  for (const dx of [-8, 8]) for (const h of [16, 36]) g.box(x + dx, y + h, z, 1.1, 1.4, 18, 0, false);
  for (const dz of [-2.2, 2.2]) g.box(x + 18, y + 38, z + dz, 72, 1.6, 0.8, 0, false);
  for (let k = -16; k < 54; k += 5) g.box(x + k, y + 38.2, z, 0.5, 0.6, 4.4, 0, false);
  const v = (a: number, b: number, d: number): THREE.Vector3 => new THREE.Vector3(x + a, y + b, z + d);
  for (const d of [-2.2, 2.2]) {
    g.bar(v(-8, 37, d * 4), v(-3, 56, d), 0.5);
    g.bar(v(8, 37, d * 4), v(-3, 56, d), 0.5);
    g.bar(v(-3, 56, d), v(34, 39.4, d), 0.16);
    g.bar(v(-3, 56, d), v(52, 39.4, d), 0.16);
    g.bar(v(-3, 56, d), v(-17, 39.4, d), 0.16);
  }
  g.color = [0.6, 0.6, 0.58];
  g.box(x - 12, y + 39.6, z, 9, 4.6, 6, 0, false);
  g.box(x + 24, y + 34.6, z + 3.4, 3, 2.8, 2.6, 0, false);
  t.metal.color = [0.1, 0.1, 0.1];
  for (const d of [-1.6, 1.6]) t.metal.bar(v(30, 38, d), v(30, 20, d), 0.06);
  t.metal.box(x + 30, y + 19.2, z, 12, 0.8, 2.4, 0, false);
}

// --- Land.
function land(o: Outer, group: THREE.Group, m: THREE.Material): void {
  const N = 47;
  // Weights of what covers the ground: sand, rock, paving, woods.
  const cover = new Float32Array(SIDE * SIDE * 4);
  const nor = new Float32Array(SIDE * SIDE * 3);
  const L = o.land;
  // Woods change slowly, so every second point is enough.
  const half = (SIDE + 1) >> 1;
  const trees = new Float32Array(half * half);
  for (let j = 0; j < half; j++)
    for (let i = 0; i < half; i++) {
      const [x, z] = [i * 2 * CELL - EDGE, j * 2 * CELL - EDGE];
      trees[j * half + i] = Math.max(0, wood(x, z) - 0.12) * (hills(x, z) > 60 ? 1.15 : 1);
    }
  const woods = (i: number, j: number): number => {
    const at = (a: number, b: number): number => trees[Math.min(half - 1, b) * half + Math.min(half - 1, a)]!;
    const [a, b] = [i >> 1, j >> 1];
    return (at(a, b) + at(a + (i & 1), b) + at(a, b + (j & 1)) + at(a + (i & 1), b + (j & 1))) / 4;
  };
  for (let j = 0; j < SIDE; j++)
    for (let i = 0; i < SIDE; i++) {
      const k = j * SIDE + i;
      const [x, z, y] = [i * CELL - EDGE, j * CELL - EDGE, L[k]!];
      const gx = (L[j * SIDE + Math.min(SIDE - 1, i + 1)]! - L[j * SIDE + Math.max(0, i - 1)]!) / (2 * CELL);
      const gz = (L[Math.min(SIDE - 1, j + 1) * SIDE + i]! - L[Math.max(0, j - 1) * SIDE + i]!) / (2 * CELL);
      const l = Math.hypot(1, gx, gz);
      nor.set([-gx / l, 1 / l, -gz / l], k * 3);
      const sea = x - shoreAt(z);
      const bank = Math.abs(z - riverAt(x)) - RIVER;
      const sand = Math.max(sea > -92 ? 1 : 0, bank < 9 ? 0.75 : 0, y < WATER + 1.4 ? 1 : 0);
      const yard = x > 235 && x < 905 && z > 716 && z < 1020;
      const old = Math.hypot((x + 400) / 215, (z - 880) / 140) < 1;
      const paved = yard ? 1 : old && !sand ? 0.65 : 0;
      cover.set([yard ? 0 : sand, Math.min(1, Math.max(0, (Math.hypot(gx, gz) - 0.34) * 5)), paved, woods(i, j)], k * 4);
    }
  for (let a = 0; a < SIDE - 1; a += N)
    for (let b = 0; b < SIDE - 1; b += N) {
      const [w, h] = [Math.min(N, SIDE - 1 - a), Math.min(N, SIDE - 1 - b)];
      const count = (w + 1) * (h + 1);
      const [pos, nn, cc] = [new Float32Array(count * 3), new Float32Array(count * 3), new Float32Array(count * 4)];
      for (let j = 0; j <= h; j++)
        for (let i = 0; i <= w; i++) {
          const n = j * (w + 1) + i;
          const k = (b + j) * SIDE + a + i;
          pos.set([(a + i) * CELL - EDGE, L[k]!, (b + j) * CELL - EDGE], n * 3);
          nn.set(nor.subarray(k * 3, k * 3 + 3), n * 3);
          cc.set(cover.subarray(k * 4, k * 4 + 4), n * 4);
        }
      const idx: number[] = [];
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const [x, z] = [(a + i + 0.5) * CELL - EDGE, (b + j + 0.5) * CELL - EDGE];
          if (o.inCentre(x, z, 82)) continue;
          const n = j * (w + 1) + i;
          // The same two triangles as in `Outer.ground`.
          idx.push(n, n + w + 1, n + 1, n + 1, n + w + 1, n + w + 2);
        }
      if (!idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      g.setAttribute('aCover', new THREE.BufferAttribute(cc, 4));
      g.setIndex(idx);
      group.add(new THREE.Mesh(g, m));
    }
}

function landMaterial(t: GroundTextures): THREE.ShaderMaterial {
  return lit({
    key: 'land',
    uniforms: { uA: { value: t.grass.c }, uAN: { value: t.grass.n }, uP: { value: t.paving.c }, ...groundUniforms(t.land) },
    vertexPars: 'attribute vec4 aCover; varying vec4 vCover;',
    vertexMain: 'vCover = aCover;',
    fragmentPars: `varying vec4 vCover; uniform sampler2D uA, uAN, uP; ${LAND_PHOTOS}`,
    surface: /* glsl */ `
    {
      vec2 w = vWPos.xz; const mat2 R = mat2(0.8, -0.6, 0.6, 0.8);
      float px = max(fwidth(w.x), fwidth(w.y)), k = smoothstep(0.35, 0.65, vnoise(w * 0.3)), big = fbm(w * 0.021), mid = fbm(w * 0.16);
      vec3 a = mix(texture2D(uA, w / 2.1).rgb, texture2D(uA, R * w / 3.0).rgb, k), nm = mix(texture2D(uAN, w / 2.1).xyz, texture2D(uAN, R * w / 3.0).xyz, k);
      float lum = dot(a, vec3(0.333)), nk = smoothstep(0.06, 0.008, px);
      vec3 grass = mix(vec3(lum), a, 0.8) * mix(vec3(0.4, 0.62, 0.3), vec3(0.62, 0.64, 0.34), smoothstep(0.35, 0.65, big)) * (0.42 + 0.5 * mid);
      vec2 dx = dFdx(w), dy = dFdy(w), sl = (nm.xy * 2.0 - 1.0) * vec2(1.0, -1.0); vec3 ps;
      // Far away the small slopes do not show.
      landFine = nk > 0.0;
      float wooded = smoothstep(0.05, 0.6, vCover.w + 0.3 * (mid - 0.5)), s = smoothstep(0.35, 0.65, vCover.x + 0.35 * (mid - 0.5)), open = step(max(wooded, s), 0.98);
      // A meadow is not one green: moss and gravel in wide patches, low plants and stones on the hills, bare earth here and there.
      float heath = open * 0.55 * smoothstep(0.5, 0.7, fbm(w * 0.011 + 40.0)), alp = open * 0.75 * smoothstep(24.0, 62.0, vWPos.y + 16.0 * (mid - 0.5));
      float earth = open * 0.5 * smoothstep(0.64, 0.74, fbm(w * 0.05 + 17.0) + 0.12 * (mid - 0.5));
      if (heath > 0.01) { grass = mix(grass, landOf(w, dx, dy, ${LAND.heath}, 19.0, ps) * vec3(0.2, 0.19, 0.07) * (0.7 + 0.5 * mid), heath); sl = mix(sl, ps.xy, heath); }
      if (alp > 0.01) { grass = mix(grass, landMix(w, dx, dy, ${LAND.alp}, 6.0, k, ps) * vec3(0.13, 0.16, 0.05) * (0.7 + 0.5 * mid), alp); sl = mix(sl, ps.xy, alp); }
      if (earth > 0.01) { grass = mix(grass, landMix(w, dx, dy, ${LAND.earth}, 3.4, k, ps) * vec3(0.15, 0.118, 0.078), earth); sl = mix(sl, ps.xy * 0.6, earth); }
      color = grass;
      // Under the trees: dead leaves, twigs and shade.
      if (wooded > 0.01) { color = mix(color, landMix(w, dx, dy, ${LAND.floor}, 3.2, k, ps) * vec3(0.085, 0.07, 0.038) * (0.6 + 0.6 * mid), wooded); sl = mix(sl, ps.xy, wooded); }
      float ripple = sin(w.x * 5.0 + 3.0 * vnoise(w * 0.6)) * nk;
      float wet = smoothstep(1.1, 0.1, vWPos.y - ${WATER.toFixed(2)});
      if (s > 0.01) {
        vec3 sand = landMix(w, dx, dy, ${LAND.sand}, 3.1, k, ps) * vec3(0.5, 0.42, 0.29) * (0.92 + 0.25 * (mid - 0.5)) * (1.0 - 0.5 * wet);
        color = mix(color, sand, s); sl = mix(sl, ps.xy * 0.6 + vec2(ripple * 0.12, 0.0), s);
      }
      // Rock: the photo hangs on the face, not on the ground below it.
      float rock = smoothstep(0.3, 0.7, vCover.y + 0.4 * (mid - 0.5)); vec3 bump = vec3(0.0);
      if (rock > 0.01) {
        bool level = G.y > 0.74, east = abs(G.x) > abs(G.z); vec2 face = level ? w : east ? vec2(vWPos.z, vWPos.y) : vec2(vWPos.x, vWPos.y);
        // Level rock is broken stone; the layers of a cliff would lie on it as stripes.
        vec3 stone = level ? landMix(face, dx, dy, ${LAND.sand}, 4.2, k, ps) : landOf(face, dFdx(face), dFdy(face), ${LAND.cliff}, 6.5, ps);
        color = mix(color, mix(vec3(dot(stone, vec3(0.333))), stone, 0.4) * vec3(0.2, 0.19, 0.17) * (0.7 + 0.5 * mid), rock);
        bump = (level ? vec3(ps.x, 0.0, ps.y) : (east ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)) * ps.x + vec3(0.0, 1.0, 0.0) * ps.y) * rock;
      }
      float paved = smoothstep(0.3, 0.6, vCover.z + 0.25 * (mid - 0.5));
      color = mix(color, texture2D(uP, w / 2.8).rgb * (0.4 + 0.35 * big) * (1.0 - 0.3 * smoothstep(0.5, 0.7, mid)), paved);
      sl *= nk * (1.0 - max(rock, paved));
      N = normalize(G + vec3(sl.x, 0.0, sl.y) + bump * nk);
      rough = mix(0.95, 0.5, wet * s); f0 = vec3(0.018 + 0.02 * wet * s);
    }`,
  });
}

function waterMaterial(): THREE.ShaderMaterial {
  return lit({
    key: 'water',
    rough: 0.06,
    water: true,
    fragmentPars: WAVES,
    surface: /* glsl */ `
    {
      // Behind the last haze the sky takes over.
      vec2 w = vWPos.xz; float far = distance(cameraPosition, vWPos), t = uTime; if (far > 4300.0) discard;
      vec2 s = waves(w, far, t);
      N = normalize(vec3(-s.x, 1.0, -s.y));
      float shore = smoothstep(925.0 - 60.0, 925.0 + 70.0, w.x);
      // Shallow water shows its bed; deep water keeps the light.
      float depth = max(${WATER.toFixed(2)} - bedAt(w), 0.0), thin = exp(-depth * mix(1.6, 0.8, shore));
      vec3 bed = mix(vec3(0.15, 0.17, 0.1), vec3(0.2, 0.24, 0.19), shore);
      color = mix(mix(vec3(0.03, 0.055, 0.045), vec3(0.008, 0.035, 0.05), shore), bed, thin);
      f0 = vec3(0.02);
      rough = mix(0.05, 0.22, smoothstep(40.0, 700.0, far));
      // Foam where the water laps at the land, and on the low waves that roll up the beach.
      float crumbs = smoothstep(0.25, 0.8, vnoise(w * 0.9 + vec2(t * 0.25, -t * 0.2)) + 0.4 * vnoise(w * 3.3 - t * 0.3));
      float lap = smoothstep(0.08, 0.0, depth - 0.02 - 0.03 * sin(t * 0.9 + 6.28 * vnoise(w * 0.05)));
      float roll = smoothstep(0.82, 1.0, sin(depth * 5.5 + t * 0.75 + 5.0 * vnoise(w * 0.03))) * smoothstep(1.7, 0.25, depth) * shore;
      float foam = clamp(lap * (0.12 + 0.88 * crumbs) + roll * crumbs * 0.8, 0.0, 1.0) * smoothstep(0.0, 0.04, depth);
      color = mix(color, vec3(0.78, 0.8, 0.8), foam);
      rough = mix(rough, 0.7, foam);
      N = normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.7 * foam));
      alpha = 1.0 - foam;
    }`,
  });
}

function roofMaterial(photos: Surfaces): THREE.ShaderMaterial {
  return lit({
    key: 'roof',
    vertexColors: true,
    rough: 0.75,
    uniforms: { uLayers: { value: photos.c }, uLayersN: { value: photos.n } },
    vertexPars: 'varying vec2 vAt;',
    vertexMain: 'vAt = uv;',
    fragmentPars: `varying vec2 vAt; ${PHOTOS}`,
    surface: /* glsl */ `
    {
      // Round clay tiles on red roofs, slates on grey ones.
      bool clay = vTint.r > vTint.b * 1.9; vec3 sl, k = photoOf(vAt, clay ? 5.0 : 6.0, clay ? 0.55 : 0.9, sl);
      color *= k * (0.75 + 0.5 * fbm(vAt * 0.7 + vWPos.xz * 0.05));
      // Moss and dirt.
      color = mix(color, vec3(0.05, 0.06, 0.03), 0.45 * smoothstep(0.5, 0.75, fbm(vAt * 1.3 + 9.0)));
      vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), G) + vec3(1e-4, 0.0, 0.0)), U = cross(G, T);
      N = normalize(G + (T * sl.x + U * sl.y) * 1.1 * smoothstep(0.08, 0.015, fwidth(vAt.x)));
      rough = 0.78; f0 = vec3(0.03);
    }`,
    options: { side: THREE.DoubleSide },
  });
}

/** Concrete of bridges and walls: rain streaks and joints. */
function concreteMaterial(): THREE.ShaderMaterial {
  return lit({
    key: 'concrete',
    vertexColors: true,
    rough: 0.86,
    surface: /* glsl */ `
    {
      float run = abs(G.y) > 0.5 ? 0.0 : dot(vWPos.xz, normalize(vec2(-G.z, G.x) + 1e-5));
      float stain = vnoise(vec2(run * 1.7, vWPos.y * 0.22)) * 0.6 + vnoise(vec2(run * 6.0, vWPos.y * 0.5)) * 0.4;
      color *= (0.62 + 0.6 * fbm(vWPos.xz * 0.5 + vWPos.y * 0.7)) * (abs(G.y) > 0.5 ? 1.0 : 1.0 - 0.35 * smoothstep(0.35, 0.8, stain));
      float px = fwidth(run), joint = smoothstep(0.02 + px, 0.012, abs(fract(run / 6.0) - 0.5) * 6.0) * smoothstep(0.3, 0.05, px);
      color *= 1.0 - 0.45 * joint * step(abs(G.y), 0.5);
      f0 = vec3(0.03);
      // Below a deck: the ground there lies in its shadow and sends little light up.
      if (G.y < -0.5) occ = 0.14;
    }`,
  });
}
