import * as THREE from 'three';
import { enhance } from '../core/materials.ts';
import { Rng } from '../core/rng.ts';
import type { ColliderMap } from './colliders.ts';
import { FacadeBuilder, facadeMaterial, type FacadeStyle } from './facade.ts';
import { GeoBuilder, inset, rectOutline, type P2 } from './geometry.ts';
import { CORNER, KERB_H, type Block, type CityLayout, type Rect } from './layout.ts';
import { STUB } from './roads.ts';

type RGB = readonly [number, number, number];

const GLASS: readonly RGB[] = [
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
const HOME: readonly RGB[] = [[0.63, 0.55, 0.44], [0.47, 0.25, 0.17], [0.66, 0.63, 0.57], [0.4, 0.37, 0.34], [0.55, 0.42, 0.31], [0.34, 0.17, 0.12]];

const TOWER: readonly Make[] = [
  // All-glass skin with thin bars.
  (r) => ({ bay: r.range(1.35, 1.7), floor: 3.9, side: 0.035, sill: 0.02, head: r.pick([0.06, 0.75, 1.0]), depth: 0.05, panes: 1, wall: wallTone(r, DARK), rough: 0.25, glass: r.pick(GLASS), office: 1 }),
  (r) => ({ bay: 1.5, floor: 3.8, side: 0.05, sill: 0.75, head: 0.05, depth: 0.06, panes: 1, wall: wallTone(r, DARK), rough: 0.22, glass: r.pick(GLASS), office: 1 }),
  // Pale grid with deep windows.
  (r) => ({ bay: 3.1, floor: 3.8, side: 0.3, sill: 0.25, head: 0.3, depth: 0.42, panes: 2, wall: wallTone(r, STONE), rough: 0.75, glass: r.pick(CLEAR), office: 1 }),
  // Stone or metal fins from top to bottom.
  (r) => ({ bay: 1.9, floor: 3.8, side: 0.3, sill: 0.0, head: r.pick([0.0, 0.55]), depth: 0.5, panes: 1, wall: wallTone(r, r.chance(0.6) ? STONE : DARK), rough: 0.6, glass: r.pick(GLASS), office: 1 }),
  // Black frame.
  (r) => ({ bay: 3.4, floor: 3.9, side: 0.14, sill: 0.16, head: 0.18, depth: 0.28, panes: 2, wall: wallTone(r, DARK), rough: 0.4, glass: r.pick(CLEAR), office: 1 }),
];
const OFFICE: readonly Make[] = [
  (r) => ({ bay: 4.6, floor: 3.7, side: 0, sill: 0.95, head: 0.55, depth: 0.28, panes: 3, wall: wallTone(r, STONE), rough: 0.8, glass: r.pick(CLEAR), office: 1 }),
  TOWER[2] as Make,
  TOWER[4] as Make,
  (r) => ({ bay: 2.6, floor: 3.7, side: 0.55, sill: 0.7, head: 0.45, depth: 0.32, panes: 1, wall: wallTone(r, STONE), rough: 0.85, glass: r.pick(CLEAR), office: 1 }),
];
const HOMES: readonly Make[] = [
  (r) => ({ bay: r.range(3.1, 3.7), floor: 3.15, side: r.range(0.75, 1.0), sill: 0.85, head: 0.42, depth: 0.22, panes: 2, wall: wallTone(r, HOME), rough: 0.88, glass: r.pick(CLEAR), office: 0 }),
  (r) => ({ bay: 3.6, floor: 3.2, side: 0.6, sill: 0.12, head: 0.4, depth: 0.26, panes: 3, wall: wallTone(r, HOME), rough: 0.88, glass: r.pick(CLEAR), office: 0 }),
  (r) => ({ bay: 2.5, floor: 3.2, side: 0.55, sill: 0.55, head: 0.4, depth: 0.24, panes: 2, wall: wallTone(r, HOME), rough: 0.88, glass: r.pick(CLEAR), office: 0 }),
];

interface Out {
  facade: FacadeBuilder;
  plain: GeoBuilder;
  metal: GeoBuilder;
  rail: GeoBuilder;
}

export interface CityBuildings {
  group: THREE.Group;
  /** Red warning lamps on the tallest roofs. */
  beacons: THREE.Vector3[];
}

export function buildBuildings(
  c: CityLayout,
  concrete: THREE.Texture,
  concreteN: THREE.Texture,
  colliders: ColliderMap,
): CityBuildings {
  const group = new THREE.Group();
  const beacons: THREE.Vector3[] = [];
  const mFacade = facadeMaterial(concrete, concreteN);
  const mPlain = enhance(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), {
    key: 'plain-wall',
    surface: 'diffuseColor.rgb *= 0.74 + 0.42 * fbm(vWPos.xz * 0.6 + vWPos.y * 0.8);',
    occlusion: 'mix(0.6, 1.0, smoothstep(0.0, 40.0, vWPos.y))',
  });
  const mMetal = enhance(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.75 }), { key: 'metal' });
  const mRail = enhance(
    new THREE.MeshStandardMaterial({ color: 0x9fb4b8, roughness: 0.08, metalness: 0.35, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
    { key: 'rail' },
  );
  const flush = (o: Out): void => {
    const add = (g: GeoBuilder, m: THREE.Material, cast: boolean): void => {
      if (g.empty) return;
      const mesh = new THREE.Mesh(g.build(), m);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    add(o.facade.geo, mFacade, true);
    add(o.plain, mPlain, true);
    add(o.metal, mMetal, true);
    add(o.rail, mRail, false);
  };
  const fresh = (): Out => ({ facade: new FacadeBuilder(), plain: new GeoBuilder(), metal: new GeoBuilder(), rail: new GeoBuilder() });

  for (const b of c.blocks) {
    if (b.use === 'park') continue;
    const o = fresh();
    const rng = new Rng((b.i + 5) * 131 + (b.j + 9) * 977);
    fillBlock(b, rng, o, colliders, beacons);
    flush(o);
  }

  // A building closes the view at the end of every road, and more towers stand in the haze.
  const o = fresh();
  const rng = new Rng(99);
  const end = STUB + CORNER + 16;
  for (const r of c.xRoads)
    for (const [z, d] of [[c.bounds.z0, -1], [c.bounds.z1, 1]] as const)
      building({ x0: r.pos - 17, x1: r.pos + 17, z0: z + d * end - 12, z1: z + d * end + 12 }, rng.int(8, 20), 'offices', rng, o, null, beacons);
  for (const r of c.zRoads)
    for (const [x, d] of [[c.bounds.x0, -1], [c.bounds.x1, 1]] as const)
      building({ x0: x + d * end - 12, x1: x + d * end + 12, z0: r.pos - 17, z1: r.pos + 17 }, rng.int(8, 20), 'offices', rng, o, null, beacons);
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
  flush(far);
  for (const m of group.children.slice(-3)) m.castShadow = false;
  return { group, beacons };
}

function fillBlock(b: Block, rng: Rng, o: Out, colliders: ColliderMap, beacons: THREE.Vector3[]): void {
  const { rect, walk } = b;
  const area: Rect = { x0: rect.x0 + walk.x0, z0: rect.z0 + walk.z0, x1: rect.x1 - walk.x1, z1: rect.z1 - walk.z1 };
  if (b.use === 'plaza') {
    // One tall building set back behind an open square.
    const w = area.x1 - area.x0;
    building({ x0: area.x0 + w * 0.52, x1: area.x1, z0: area.z0, z1: area.z1 }, rng.int(34, 44), 'towers', rng, o, colliders, beacons);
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
    building(lot, tall, b.use, rng, o, colliders, beacons);
  }
}

function building(
  lot: Rect,
  floors: number,
  use: Block['use'],
  rng: Rng,
  o: Out,
  colliders: ColliderMap | null,
  beacons: THREE.Vector3[],
): void {
  const seed = rng.range(0, 90);
  const list = use === 'towers' ? TOWER : use === 'offices' ? OFFICE : HOMES;
  const style = rng.pick(list)(rng);
  const y = KERB_H - 0.02;
  const base = rectOutline(lot.x0, lot.z0, lot.x1, lot.z1);
  colliders?.add({ kind: 'poly', points: base });
  const w = lot.x1 - lot.x0;
  const d = lot.z1 - lot.z0;
  const shopH = 4.8;
  const cx = (lot.x0 + lot.x1) / 2;
  const cz = (lot.z0 + lot.z1) / 2;

  if (use === 'towers' && floors > 14 && Math.min(w, d) > 24) {
    // Podium with shops, then a slimmer tower, sometimes stepping in again near the top.
    const podStyle = rng.pick(OFFICE)(rng);
    const podTop = o.facade.walls(base, y, rng.int(1, 4), podStyle, seed + 3, shopH);
    roof(base, podTop, rng, o, podStyle.wall, false);
    canopy(lot, y + shopH - 1.05, o);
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
      top = o.facade.walls(out, top, n, s, seed + i, 0, round);
      const lastStep = i === steps - 1;
      roof(out, top, rng, o, style.wall, lastStep);
      if (!lastStep) out = inset(out, rng.range(2, 3.5));
    }
    if (floors > 34) {
      o.metal.color = [0.5, 0.5, 0.52];
      const h = rng.range(9, 24);
      o.metal.tube(cx, top, cz, 0.35, 0.08, h, 8);
      beacons.push(new THREE.Vector3(cx, top + h + 0.3, cz));
    } else beacons.push(new THREE.Vector3(lot.x0 + m + 1, top + 2, lot.z0 + m + 1));
    return;
  }

  const shop = use === 'homes' ? (rng.chance(0.55) ? 4.4 : 0) : shopH;
  const top = o.facade.walls(base, y, floors, style, seed, shop);
  roof(base, top, rng, o, style.wall, true);
  if (shop) canopy(lot, y + shop - 1.05, o);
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

/** Slim metal canopy over the shop windows. */
function canopy(lot: Rect, y: number, o: Out): void {
  o.metal.color = [0.1, 0.1, 0.105];
  const a = rectOutline(lot.x0, lot.z0, lot.x1, lot.z1);
  const e = inset(a, -1.15);
  o.metal.skirt(e, y - 0.14, y + 0.04);
  o.metal.ring(e, a, y + 0.04);
  const base = o.metal.pos.length / 3;
  e.forEach((q, i) => {
    const n = a[i] as P2;
    o.metal.vertex(q[0], y - 0.14, q[1], 0, -1, 0);
    o.metal.vertex(n[0], y - 0.14, n[1], 0, -1, 0);
  });
  for (let i = 0; i < 4; i++) {
    const k = base + i * 2;
    const m = base + ((i + 1) % 4) * 2;
    o.metal.quad(k, k + 1, m + 1, m);
  }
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
        const x = wx + side.n[0] * (deep / 2);
        const z = wz + side.n[1] * (deep / 2);
        const y = y0 + f * s.floor;
        const w = wide * bay - 0.3;
        const along = side.n[0] === 0;
        o.plain.color = [0.6, 0.59, 0.56];
        o.plain.box(x, y - 0.1, z, along ? w : deep, 0.18, along ? deep : w, 0, false);
        // Glass on three sides with a metal handrail.
        const fx = wx + side.n[0] * (deep - 0.04);
        const fz = wz + side.n[1] * (deep - 0.04);
        o.rail.box(fx, y + 0.12, fz, along ? w : 0.02, 0.92, along ? 0.02 : w);
        o.metal.color = [0.16, 0.16, 0.17];
        o.metal.box(fx, y + 1.04, fz, along ? w : 0.05, 0.05, along ? 0.05 : w);
        for (const k of [-1, 1]) {
          const sx = along ? x + (k * w) / 2 : x;
          const sz = along ? z : z + (k * w) / 2;
          o.rail.box(sx, y + 0.12, sz, along ? 0.02 : deep, 0.92, along ? deep : 0.02);
          o.metal.box(sx, y + 1.04, sz, along ? 0.05 : deep, 0.05, along ? deep : 0.05);
        }
      }
  }
}
