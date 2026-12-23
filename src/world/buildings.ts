import * as THREE from 'three';
import type { Plan } from '../core/bake.ts';
import { GLASS, lit, solid, withRays } from '../core/lit.ts';
import { Rng } from '../core/rng.ts';
import type { ColliderMap } from './colliders.ts';
import { FacadeBuilder, facadeMaterial, WALL, type FacadeStyle } from './facade.ts';
import { GeoBuilder, inset, rectOutline, type P2 } from './geometry.ts';
import { CORNER, KERB_H, type Block, type CityLayout, type Rect } from './layout.ts';
import { STUB, type Photo } from './roads.ts';
import { ShopBuilder, shopMaterials, type ShopSpot } from './shops.ts';

type RGB = readonly [number, number, number];

const COATED: readonly RGB[] = [
  [0.3, 0.39, 0.44],
  [0.24, 0.35, 0.38],
  [0.42, 0.45, 0.47],
  [0.36, 0.31, 0.24],
  [0.2, 0.29, 0.38],
];
const CLEAR: readonly RGB[] = [
  [0.17, 0.19, 0.2],
  [0.22, 0.24, 0.25],
];

type Make = (r: Rng) => FacadeStyle;
const wallTone = (r: Rng, list: readonly RGB[]): RGB => {
  const c = r.pick(list);
  const k = r.range(0.9, 1.1);
  return [c[0] * k, c[1] * k, c[2] * k];
};
const STONE: readonly RGB[] = [[0.6, 0.57, 0.51], [0.67, 0.66, 0.63], [0.52, 0.5, 0.47], [0.7, 0.67, 0.6]];
const DARK: readonly RGB[] = [[0.07, 0.075, 0.08], [0.12, 0.12, 0.125], [0.16, 0.14, 0.12]];
/** Tone and material of homes. */
const HOME: readonly (readonly [RGB, FacadeStyle['kind']])[] = [
  [[0.63, 0.55, 0.44], WALL.plaster],
  [[0.4, 0.17, 0.105], WALL.brick],
  [[0.66, 0.63, 0.57], WALL.plaster],
  [[0.3, 0.275, 0.25], WALL.brick],
  [[0.46, 0.33, 0.2], WALL.brick],
  [[0.29, 0.125, 0.085], WALL.brick],
  [[0.5, 0.51, 0.5], WALL.plaster],
];
const home = (r: Rng): Pick<FacadeStyle, 'wall' | 'kind' | 'rough'> => {
  const [tone, kind] = r.pick(HOME);
  return { wall: wallTone(r, [tone]), kind, rough: 0.88 };
};

const TOWER: readonly Make[] = [
  // All-glass skin with thin bars.
  (r) => ({ bay: r.range(1.35, 1.7), floor: 3.9, side: 0.035, sill: 0.02, head: r.pick([0.06, 0.75, 1.0]), depth: 0.05, panes: 1, wall: wallTone(r, DARK), kind: WALL.panel, rough: 0.3, glass: r.pick(COATED), office: 1 }),
  (r) => ({ bay: 1.5, floor: 3.8, side: 0.05, sill: 0.75, head: 0.05, depth: 0.06, panes: 1, wall: wallTone(r, DARK), kind: WALL.panel, rough: 0.28, glass: r.pick(COATED), office: 1 }),
  // Pale grid with deep windows.
  (r) => ({ bay: 3.1, floor: 3.8, side: 0.3, sill: 0.25, head: 0.3, depth: 0.42, panes: 2, wall: wallTone(r, STONE), kind: WALL.slabs, rough: 0.75, glass: r.pick(CLEAR), office: 1 }),
  // Stone or metal fins from top to bottom.
  (r) => {
    const stone = r.chance(0.6);
    return { bay: 1.9, floor: 3.8, side: 0.3, sill: 0.0, head: r.pick([0.0, 0.55]), depth: 0.5, panes: 1, wall: wallTone(r, stone ? STONE : DARK), kind: stone ? WALL.plaster : WALL.panel, rough: 0.6, glass: r.pick(COATED), office: 1 };
  },
  // Black frame.
  (r) => ({ bay: 3.4, floor: 3.9, side: 0.14, sill: 0.16, head: 0.18, depth: 0.28, panes: 2, wall: wallTone(r, DARK), kind: WALL.panel, rough: 0.4, glass: r.pick(CLEAR), office: 1 }),
];
const OFFICE: readonly Make[] = [
  (r) => ({ bay: 4.6, floor: 3.7, side: 0, sill: 0.95, head: 0.55, depth: 0.28, panes: 3, wall: wallTone(r, STONE), kind: WALL.slabs, rough: 0.8, glass: r.pick(CLEAR), office: 1 }),
  TOWER[2] as Make,
  TOWER[4] as Make,
  (r) => ({ bay: 2.6, floor: 3.7, side: 0.55, sill: 0.7, head: 0.45, depth: 0.32, panes: 1, wall: wallTone(r, STONE), kind: WALL.slabs, rough: 0.85, glass: r.pick(CLEAR), office: 1 }),
  (r) => ({ bay: 2.9, floor: 3.7, side: 0.5, sill: 0.8, head: 0.6, depth: 0.3, panes: 2, wall: wallTone(r, [[0.36, 0.16, 0.1], [0.27, 0.24, 0.22]]), kind: WALL.brick, rough: 0.88, glass: r.pick(CLEAR), office: 1 }),
];
const HOMES: readonly Make[] = [
  (r) => ({ bay: r.range(3.1, 3.7), floor: 3.15, side: r.range(0.75, 1.0), sill: 0.85, head: 0.42, depth: 0.22, panes: 2, ...home(r), glass: r.pick(CLEAR), office: 0 }),
  (r) => ({ bay: 3.6, floor: 3.2, side: 0.6, sill: 0.12, head: 0.4, depth: 0.26, panes: 3, ...home(r), glass: r.pick(CLEAR), office: 0 }),
  (r) => ({ bay: 2.5, floor: 3.2, side: 0.55, sill: 0.55, head: 0.4, depth: 0.24, panes: 2, ...home(r), glass: r.pick(CLEAR), office: 0 }),
];

interface Out {
  facade: FacadeBuilder;
  shops: ShopBuilder;
  plain: GeoBuilder;
  metal: GeoBuilder;
  rail: GeoBuilder;
}
/** What every building needs to know besides its own shape. */
interface Site {
  colliders: ColliderMap | null;
  beacons: THREE.Vector3[];
  plan: Plan;
  /** Is this point on a pavement? Walls that face one get shops. */
  walk: (x: number, z: number) => boolean;
}

export interface CityBuildings {
  group: THREE.Group;
  /** Red warning lamps on the tallest roofs. */
  beacons: THREE.Vector3[];
  shops: ShopSpot[];
}

/** Built in steps, with a pause for the browser between them. */
export async function buildBuildings(
  c: CityLayout,
  wall: Photo,
  rooms: THREE.Texture,
  colliders: ColliderMap,
  plan: Plan,
  pause: () => Promise<void>,
): Promise<CityBuildings> {
  const group = new THREE.Group();
  const beacons: THREE.Vector3[] = [];
  const shops: ShopSpot[] = [];
  const mFacade = facadeMaterial(wall, rooms);
  const mFarFacade = facadeMaterial(wall, rooms);
  const mShop = shopMaterials(wall, rooms);
  const mPlain = solid(0xffffff, 0.88, 0, { vertexColors: true, grit: 0.45 });
  const mMetal = solid(0xffffff, 0.42, 0.55, { vertexColors: true });
  const mRail = lit({
    key: 'rail',
    rough: 0.03,
    color: 0x0c1110,
    alpha: 0.24,
    surface: 'f0 = vec3(0.09); alpha += 0.5 * pow(1.0 - abs(dot(G, V)), 4.0);',
    options: { ...GLASS, side: THREE.DoubleSide },
  });
  const flush = (o: Out, cast = true): void => {
    const add = (g: GeoBuilder, m: THREE.Material, shadow: boolean, rays = false): void => {
      if (g.empty) return;
      const mesh = new THREE.Mesh(g.build(), m);
      mesh.castShadow = shadow && cast;
      group.add(rays ? withRays(mesh) : mesh);
    };
    add(o.facade.geo, cast ? mFacade : mFarFacade, true, cast);
    add(o.shops.front, mShop.front, true, true);
    add(o.shops.sign, mShop.sign, false);
    add(o.shops.cloth, mShop.cloth, true);
    add(o.plain, mPlain, true);
    add(o.metal, mMetal, true);
    add(o.rail, mRail, false);
    shops.push(...o.shops.spots);
  };
  const fresh = (): Out => ({ facade: new FacadeBuilder(), shops: new ShopBuilder(), plain: new GeoBuilder(), metal: new GeoBuilder(), rail: new GeoBuilder() });

  // Four neighbouring blocks go into one set of meshes.
  const sets = new Map<string, Block[]>();
  for (const b of c.blocks) {
    if (b.use === 'park') continue;
    const k = `${String(Math.floor((b.i + 1) / 2))},${String(Math.floor((b.j + 1) / 2))}`;
    sets.set(k, [...(sets.get(k) ?? []), b]);
  }
  const walk = (x: number, z: number): boolean =>
    c.blocks.some(({ rect: r, walk: w }) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1 && (x < r.x0 + w.x0 || x > r.x1 - w.x1 || z < r.z0 + w.z0 || z > r.z1 - w.z1));
  const site: Site = { colliders, beacons, plan, walk };
  let n = 0;
  for (const blocks of sets.values()) {
    const o = fresh();
    for (const b of blocks) fillBlock(b, new Rng((b.i + 5) * 131 + (b.j + 9) * 977), o, site);
    flush(o);
    if (++n % 4 === 0) await pause();
  }

  // A building closes the view at the end of every road, and more towers stand in the haze.
  const o = fresh();
  const rng = new Rng(99);
  const end = STUB + CORNER + 16;
  const edge: Site = { colliders: null, beacons, plan, walk: () => true };
  for (const r of c.xRoads)
    for (const [z, d] of [[c.bounds.z0, -1], [c.bounds.z1, 1]] as const)
      building({ x0: r.pos - 17, x1: r.pos + 17, z0: z + d * end - 12, z1: z + d * end + 12 }, rng.int(8, 20), 'offices', rng, o, edge);
  for (const r of c.zRoads)
    for (const [x, d] of [[c.bounds.x0, -1], [c.bounds.x1, 1]] as const)
      building({ x0: x + d * end - 12, x1: x + d * end + 12, z0: r.pos - 17, z1: r.pos + 17 }, rng.int(8, 20), 'offices', rng, o, edge);
  flush(o);
  const far = fresh();
  for (let i = 0; i < 230; i++) {
    const a = rng.range(0, Math.PI * 2);
    const R = rng.range(680, 1500);
    const w = rng.range(12, 26);
    const x = Math.cos(a) * R;
    const z = Math.sin(a) * R;
    if (Math.max(Math.abs(x), Math.abs(z)) < 640) continue;
    const tall = Math.pow(rng.next(), 2.4) * (1.2 - R / 1900);
    const s = rng.pick(tall > 0.25 ? TOWER : [...OFFICE, ...HOMES])(rng);
    const p = rectOutline(x - w, z - w, x + w, z + w);
    const top = far.facade.walls(p, 0, rng.int(6, 14) + Math.floor(tall * 48), s, rng.range(0, 50));
    far.plain.color = [0.3, 0.3, 0.3];
    far.plain.cap(p, top);
  }
  flush(far, false);
  return { group, beacons, shops };
}

function fillBlock(b: Block, rng: Rng, o: Out, site: Site): void {
  const { rect, walk } = b;
  const area: Rect = { x0: rect.x0 + walk.x0, z0: rect.z0 + walk.z0, x1: rect.x1 - walk.x1, z1: rect.z1 - walk.z1 };
  if (b.use === 'plaza') {
    // One tall building set back behind an open square.
    const w = area.x1 - area.x0;
    building({ x0: area.x0 + w * 0.52, x1: area.x1, z0: area.z0, z1: area.z1 }, rng.int(34, 44), 'towers', rng, o, site);
    return;
  }
  const lots: Rect[] = [];
  const size = b.use === 'towers' ? 46 : b.use === 'offices' ? 40 : 30;
  const split = (r: Rect): void => {
    const w = r.x1 - r.x0;
    const d = r.z1 - r.z0;
    if (Math.max(w, d) < size * 1.35 || (Math.max(w, d) < size * 1.8 && rng.chance(0.25))) {
      lots.push(r);
      return;
    }
    const k = rng.range(0.4, 0.6);
    const gap = b.use === 'homes' ? rng.pick([0, 0, 3.5]) : rng.pick([0, 0, 4]);
    if (w > d) {
      const m = r.x0 + w * k;
      split({ ...r, x1: m - gap / 2 });
      split({ ...r, x0: m + gap / 2 });
    } else {
      const m = r.z0 + d * k;
      split({ ...r, z1: m - gap / 2 });
      split({ ...r, z0: m + gap / 2 });
    }
  };
  split(area);
  for (const lot of lots) {
    const d = b.outer ? 0.12 : b.density;
    const tall =
      b.use === 'towers' ? rng.int(16, 26) + Math.floor(d * rng.range(6, 40)) : b.use === 'offices' ? rng.int(6, 14) + Math.floor(d * 14) : rng.int(4, 9) + Math.floor(d * 8);
    building(lot, tall, b.use, rng, o, site);
  }
}

function building(lot: Rect, floors: number, use: Block['use'], rng: Rng, o: Out, site: Site): void {
  const seed = rng.range(0, 90);
  const list = use === 'towers' ? TOWER : use === 'offices' ? OFFICE : HOMES;
  const style = rng.pick(list)(rng);
  const y = KERB_H - 0.02;
  const base = rectOutline(lot.x0, lot.z0, lot.x1, lot.z1);
  site.colliders?.add({ kind: 'poly', points: base });
  const w = lot.x1 - lot.x0;
  const d = lot.z1 - lot.z0;
  const shopH = 4.8;
  const cx = (lot.x0 + lot.x1) / 2;
  const cz = (lot.z0 + lot.z1) / 2;
  const mean = (s: FacadeStyle): RGB => [s.wall[0] * 0.85 + 0.02, s.wall[1] * 0.85 + 0.02, s.wall[2] * 0.85 + 0.02];
  const shopRow = (h: number, wall: RGB): number => {
    base.forEach((p, i) => {
      const q = base[(i + 1) % 4] as P2;
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [nx, nz] = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
      if (site.walk((p[0] + q[0]) / 2 + nx * 1.5, (p[1] + q[1]) / 2 + nz * 1.5)) o.shops.row(p, q, y, h, wall, seed, o.plain, o.metal);
      else {
        o.plain.color = wall;
        const put = (a: P2, v: number): number => o.plain.vertex(a[0], v, a[1], nx, 0, nz);
        o.plain.quad(put(p, y), put(q, y), put(q, y + h), put(p, y + h));
      }
    });
    return y + h;
  };

  if (use === 'towers' && floors > 14 && Math.min(w, d) > 24) {
    // Podium with shops, then a slimmer tower, sometimes stepping in again near the top.
    const podStyle = rng.pick(OFFICE)(rng);
    const podTop = o.facade.walls(base, shopRow(shopH, podStyle.wall), rng.int(1, 4), podStyle, seed + 3);
    roof(base, podTop, rng, o, podStyle.wall, false);
    site.plan.top(base, podTop + 1, mean(podStyle), true);
    const m = rng.range(2.5, 5.5);
    const [x0, x1, z0, z1] = [lot.x0 + m, lot.x1 - m, lot.z0 + m, lot.z1 - m];
    const shape = rng.next();
    const round = shape < 0.28;
    let out = rectOutline(x0, z0, x1, z1, round ? rng.range(5, 9) : 0, 7);
    if (shape > 0.72) {
      const k = Math.min(x1 - x0, z1 - z0) * rng.range(0.14, 0.24); // cut corners
      out = rectOutline(x0, z0, x1, z1, k, 1);
    }
    let top = podTop;
    let left = floors;
    const steps = rng.chance(0.45) && !round ? 2 : 1;
    for (let i = 0; i < steps; i++) {
      const n = i === steps - 1 ? left : Math.floor(left * rng.range(0.55, 0.75));
      left -= n;
      const s = round ? { ...style, depth: Math.min(style.depth, 0.12) } : style;
      top = o.facade.walls(out, top, n, s, seed + i, round);
      site.plan.top(out, top + 1, mean(s), true);
      const lastStep = i === steps - 1;
      roof(out, top, rng, o, style.wall, lastStep);
      if (!lastStep) out = inset(out, rng.range(2, 3.5));
    }
    if (floors > 34) {
      o.metal.color = [0.5, 0.5, 0.52];
      const h = rng.range(9, 24);
      o.metal.tube(cx, top, cz, 0.35, 0.08, h, 8);
      site.beacons.push(new THREE.Vector3(cx, top + h + 0.3, cz));
    } else site.beacons.push(new THREE.Vector3(lot.x0 + m + 1, top + 2, lot.z0 + m + 1));
    return;
  }

  const shop = use === 'homes' ? (rng.chance(0.62) ? 4.4 : 0) : shopH;
  const from = shop ? shopRow(shop, style.wall) : y;
  const top = o.facade.walls(base, from, floors, style, seed);
  site.plan.top(base, top + 1, mean(style), shop > 0);
  roof(base, top, rng, o, style.wall, true);
  if (use === 'homes' && rng.chance(0.75)) balconies(lot, y + shop, floors, style, rng, o);
  else if (use !== 'homes' && rng.chance(0.5)) {
    // Thin stone ledges between storeys catch the light.
    o.plain.color = style.wall as [number, number, number];
    const every = rng.pick([1, 2, 4]);
    const edge = inset(base, -0.16);
    for (let f = every; f < floors; f += every) {
      const yy = y + shop + f * style.floor;
      o.plain.skirt(edge, yy - 0.1, yy + 0.08);
      o.plain.ring(edge, base, yy + 0.08);
    }
  }
}

/** Flat roof with a parapet, lift housing and air units. */
function roof(out: readonly P2[], y: number, rng: Rng, o: Out, wall: RGB, plant: boolean): void {
  const p = o.plain;
  const h = 1.05;
  p.color = [wall[0] * 0.92, wall[1] * 0.92, wall[2] * 0.92];
  const inner = inset(out, 0.35);
  p.skirt(out, y, y + h);
  p.ring(out, inner, y + h);
  p.skirt(inner, y, y + h, true);
  p.color = [0.34, 0.335, 0.32];
  p.cap(inner, y + 0.05);
  if (!plant) return;
  const xs = out.map((q) => q[0]);
  const zs = out.map((q) => q[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs) + 3, Math.max(...xs) - 3, Math.min(...zs) + 3, Math.max(...zs) - 3];
  if (x1 - x0 < 6 || z1 - z0 < 6) return;
  p.color = [0.5, 0.49, 0.47];
  p.box((x0 + x1) / 2 + rng.range(-2, 2), y, (z0 + z1) / 2 + rng.range(-2, 2), rng.range(5, 9), rng.range(3, 4.6), rng.range(5, 8));
  o.metal.color = [0.55, 0.56, 0.57];
  for (let i = rng.int(3, 7); i > 0; i--)
    o.metal.box(rng.range(x0, x1), y + 0.25, rng.range(z0, z1), rng.range(1.4, 3.2), rng.range(1, 1.9), rng.range(1.2, 2.2));
  if (rng.chance(0.4)) o.metal.tube(rng.range(x0, x1), y, rng.range(z0, z1), 1.3, 1.3, 2.4, 16);
}

function balconies(lot: Rect, y0: number, floors: number, s: FacadeStyle, rng: Rng, o: Out): void {
  const sides = [
    { n: [0, 1], len: lot.x1 - lot.x0, at: (u: number): P2 => [lot.x0 + u, lot.z1] },
    { n: [1, 0], len: lot.z1 - lot.z0, at: (u: number): P2 => [lot.x1, lot.z1 - u] },
    { n: [0, -1], len: lot.x1 - lot.x0, at: (u: number): P2 => [lot.x1 - u, lot.z0] },
    { n: [-1, 0], len: lot.z1 - lot.z0, at: (u: number): P2 => [lot.x0, lot.z0 + u] },
  ] as const;
  const wide = rng.int(1, 2);
  const skip = rng.int(2, 3);
  const deep = 1.35;
  for (const side of sides) {
    const n = Math.max(1, Math.round(side.len / s.bay));
    const bay = side.len / n;
    for (let i = 1; i + wide < n; i += wide + skip - 1)
      for (let f = 0; f < floors; f++) {
        const u = (i + wide / 2) * bay;
        const [wx, wz] = side.at(u);
        const y = y0 + f * s.floor;
        const w = wide * bay - 0.3;
        // A slab, glass on three sides and a metal handrail. Tops are never seen from the street.
        const [tx, tz] = [side.n[1], -side.n[0]];
        const shelf = (g: GeoBuilder, out: number, y0: number, y1: number): void => {
          const p = (k: number, d: number): P2 => [wx + tx * k * (w / 2) + side.n[0] * d, wz + tz * k * (w / 2) + side.n[1] * d];
          const face = (a: P2, b: P2, nx: number, nz: number): void =>
            g.quad(g.vertex(a[0], y0, a[1], nx, 0, nz), g.vertex(b[0], y0, b[1], nx, 0, nz), g.vertex(b[0], y1, b[1], nx, 0, nz), g.vertex(a[0], y1, a[1], nx, 0, nz));
          const [a, b, c, d] = [p(-1, 0), p(-1, out), p(1, out), p(1, 0)];
          face(a, b, -tx, -tz);
          face(b, c, side.n[0], side.n[1]);
          face(c, d, tx, tz);
          if (g === o.plain) g.quad(...([a, d, c, b].map((q) => g.vertex(q[0], y0, q[1], 0, -1, 0)) as [number, number, number, number]));
        };
        o.plain.color = [0.6, 0.59, 0.56];
        shelf(o.plain, deep, y - 0.1, y + 0.08);
        shelf(o.rail, deep - 0.05, y + 0.08, y + 1.04);
        o.metal.color = [0.16, 0.16, 0.17];
        shelf(o.metal, deep - 0.02, y + 1.04, y + 1.09);
      }
  }
}
