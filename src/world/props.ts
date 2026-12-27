import * as THREE from 'three';
import { solid } from '../core/lit.ts';
import { Rng } from '../core/rng.ts';
import type { ColliderMap } from './colliders.ts';
import { GeoBuilder } from './geometry.ts';
import { openLand } from './grass.ts';
import type { Lot } from './lots.ts';
import { noise, NOISE_SEED } from './noise.ts';
import { HIGH, VERGE, type Outer } from './outer.ts';
import { Reach } from './scatter.ts';

// Things on the open land that break when a vehicle drives into them: wooden fences along the country
// roads, marker posts, the arrow boards of bends, and bales of hay in the meadows. They cost a little
// speed, fly apart, and stand again once the vehicle is far away.

export type PropKind = 'fence' | 'post' | 'board' | 'bale';
interface Sort {
  name: PropKind;
  /** Half of its width for a hit, m. */
  r: number;
  /** Share of the speed that it takes. */
  loss: number;
  /** How far away it is still drawn, m. */
  reach: number;
  /** The pieces it leaves: size and colour. */
  parts: readonly (readonly [w: number, h: number, d: number, colour: number])[];
}
const WOOD = 0x4a3826;
const STRAW = 0x9a7b32;
const SORTS: readonly Sort[] = [
  { name: 'fence', r: 1.05, loss: 0.02, reach: 330, parts: [[2.4, 0.11, 0.045, WOOD], [2.4, 0.11, 0.045, WOOD], [0.11, 1.05, 0.11, WOOD], [0.11, 1.05, 0.11, WOOD]] },
  { name: 'post', r: 0.2, loss: 0.006, reach: 190, parts: [[0.12, 0.95, 0.05, 0xd8d8d2]] },
  { name: 'board', r: 0.85, loss: 0.025, reach: 330, parts: [[1.7, 0.5, 0.04, 0xc99b12], [0.07, 1.2, 0.07, 0x6a6d70], [0.07, 1.2, 0.07, 0x6a6d70]] },
  { name: 'bale', r: 0.8, loss: 0.07, reach: 420, parts: Array.from({ length: 9 }, () => [0.5, 0.38, 0.44, STRAW] as const) },
];
const TILE = 300;
const HASH = 12;
const PIECES = 200;
/** Broken things stand again when the vehicle is this far away, m. */
const BACK = 240;

const rgb = (hex: number): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};

function shapes(): THREE.BufferGeometry[] {
  const fence = new GeoBuilder();
  fence.color = rgb(WOOD);
  for (const x of [-1.2, 1.2]) fence.box(x, -0.3, 0, 0.11, 1.35, 0.11);
  for (const y of [0.4, 0.78]) fence.box(0, y, 0.07, 2.4, 0.11, 0.045, 0, false);

  const post = new GeoBuilder();
  post.color = rgb(0xd8d8d2);
  post.box(0, -0.2, 0, 0.12, 1.15, 0.05);
  post.color = rgb(0xb3120c);
  post.box(0, 0.66, 0, 0.085, 0.16, 0.064, 0, false);

  const board = new GeoBuilder();
  board.color = rgb(0x6a6d70);
  for (const x of [-0.75, 0.75]) board.box(x, -0.3, 0, 0.07, 1.5, 0.07);
  board.color = rgb(0x0b0b0b);
  board.box(0, 0.72, 0, 1.7, 0.5, 0.04, 0, false);
  // Three arrow heads that point along +x, on both faces.
  board.color = rgb(0xe0b020);
  for (const face of [1, -1])
    for (let k = -1; k <= 1; k++) {
      const [x, y, z, t] = [k * 0.5, 0.97, face * 0.023, 0.13];
      for (const up of [1, -1]) {
        const y0 = y + up * 0.2;
        const mid = y;
        const pts = [[x - 0.16, y0], [x - 0.16 + t, y0], [x + 0.09 + t, mid], [x + 0.09, mid]] as const;
        const v = pts.map(([px, py]) => board.vertex(px, py, z, 0, 0, face));
        if (face * up > 0) board.quad(v[0]!, v[3]!, v[2]!, v[1]!);
        else board.quad(v[0]!, v[1]!, v[2]!, v[3]!);
      }
    }

  // A round bale that lies on its side, along x.
  const bale = new GeoBuilder();
  const [R, L, N] = [0.7, 0.62, 14];
  for (let i = 0; i < N; i++) {
    const [a, b] = [(i / N) * Math.PI * 2, ((i + 1) / N) * Math.PI * 2];
    const ring = (x: number, t: number): number => bale.vertex(x, R + R * Math.cos(t), R * Math.sin(t), 0, Math.cos(t), Math.sin(t));
    bale.color = rgb(i % 2 ? 0x8e7230 : STRAW);
    bale.quad(ring(-L, b), ring(L, b), ring(L, a), ring(-L, a));
    bale.color = rgb(0xa98a3c);
    for (const side of [1, -1]) {
      const [c, p, q] = [bale.vertex(side * L, R, 0, side, 0, 0), bale.vertex(side * L, R + R * Math.cos(a), R * Math.sin(a), side, 0, 0), bale.vertex(side * L, R + R * Math.cos(b), R * Math.sin(b), side, 0, 0)];
      bale.idx.push(...(side > 0 ? [c, p, q] : [c, q, p]));
    }
  }
  return [fence.build(), post.build(), board.build(), bale.build()];
}

interface Prop {
  sort: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  mesh: THREE.InstancedMesh;
  index: number;
  broken: boolean;
}
export type Place = Pick<Prop, 'sort' | 'x' | 'y' | 'z' | 'yaw'>;

/** Where everything stands. */
export function layProps(o: Outer, walls: ColliderMap, lots: readonly Lot[]): Place[] {
  const out: Place[] = [];
  const homes = new Map<number, Lot[]>();
  const cell = (x: number, z: number): number => (Math.floor(x / 60) + 64) * 256 + Math.floor(z / 60) + 64;
  for (const l of lots)
    for (const [a, b] of [[-30, -30], [30, -30], [-30, 30], [30, 30], [0, 0]] as const) {
      const k = cell(l.x + a, l.z + b);
      const list = homes.get(k);
      if (!list) homes.set(k, [l]);
      else if (!list.includes(l)) list.push(l);
    }
  const home = (x: number, z: number, more: number): boolean => (homes.get(cell(x, z)) ?? []).some((l) => Math.hypot(l.x - x, l.z - z) < Math.max(l.w, l.d) / 2 + l.yard + more);

  o.strips.forEach((s, n) => {
    const { road, path } = s;
    if (road.kind === 'motorway' || road.kind === 'ramp' || s.front !== 'none') return;
    const edge = road.half + road.walk;
    const STEP = 2.4;
    for (let i = 6; i * STEP < path.len - 14; i++) {
      const d = i * STEP;
      const q = path.at(d);
      const [lx, lz] = [q.fz, -q.fx];
      const next = path.at(d + 8);
      // Positive: the road turns left.
      const turn = (next.fx * lx + next.fz * lz) / 8;
      for (const side of [1, -1]) {
        const put = (sort: number, off: number, yaw: number, more: number): void => {
          const [x, z] = [q.x + lx * side * off, q.z + lz * side * off];
          if (o.inCentre(x, z, 96) || o.taken(x, z, more, s) || home(x, z, 4)) return;
          const land = o.ground(x, z);
          if (q.y - land > HIGH || land < -1.5) return;
          const f = o.footing(x, z, q.y + 0.5);
          if (f.road || walls.solid(x, z, f.base + 0.4)) return;
          out.push({ sort, x, y: f.base, z, yaw });
        };
        const along = Math.atan2(-q.fz, q.fx);
        const bend = Math.abs(turn) > 1 / 105 && side * turn < 0;
        if (bend && i % 4 === 0) put(2, edge + 2.3, Math.atan2(lz * side, -lx * side), 0.8);
        else if (!bend && i % 10 === 0) put(1, edge + 0.7, Math.atan2(-lz, lx), 0.3);
        if (noise(d / 46 + n * 7.7, side * 3.1 + n, NOISE_SEED + 31) > 0.52) put(0, edge + VERGE + 1.1, along, 1.4);
      }
    }
  });

  // Bales of hay lie in the meadows, a few together.
  const rng = new Rng(4711);
  for (let tries = 0, groups = 0; tries < 5000 && groups < 120; tries++) {
    const [x, z] = [rng.range(-1380, 1380), rng.range(-1380, 1380)];
    const here = openLand(o, walls, x, z);
    if (!here || here.thick < 0.95 || o.taken(x, z, 9) || home(x, z, 22)) continue;
    if (Math.abs(o.ground(x + 6, z) - o.ground(x - 6, z)) + Math.abs(o.ground(x, z + 6) - o.ground(x, z - 6)) > 1.6) continue;
    groups++;
    for (let k = rng.int(1, 3); k > 0; k--) {
      const [bx, bz] = [x + rng.range(-5, 5), z + rng.range(-5, 5)];
      const at = openLand(o, walls, bx, bz);
      if (at && !o.taken(bx, bz, 3)) out.push({ sort: 3, x: bx, y: at.y - 0.06, z: bz, yaw: rng.range(0, 6.28) });
    }
  }
  return out;
}

export interface Hitter {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  speed: number;
  level: number;
  spec: { shape: { half: number; long: number } };
}

export class Props {
  readonly group = new THREE.Group();
  readonly count: number;
  private readonly cells = new Map<number, Prop[]>();
  private readonly broken: Prop[] = [];
  private readonly reach: Reach;
  private readonly debris: THREE.InstancedMesh;
  private readonly bits = Array.from({ length: PIECES }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, a: 0, b: 0, c: 0, wa: 0, wb: 0, wc: 0, w: 0, h: 0, d: 0, age: 9, ground: 0 }));
  private next = 0;
  private live = 0;
  private since = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly colour = new THREE.Color();
  private readonly ground: (x: number, z: number) => number;

  constructor(o: Outer, walls: ColliderMap, lots: readonly Lot[]) {
    this.ground = (x, z) => o.ground(x, z);
    const places = layProps(o, walls, lots);
    this.count = places.length;
    const geo = shapes();
    const paint = solid(0xffffff, 0.82, 0, { vertexColors: true, grit: 0.3 });
    const tiles = new Map<string, Place[]>();
    for (const p of places) {
      const k = `${String(p.sort)},${String(Math.floor(p.x / TILE))},${String(Math.floor(p.z / TILE))}`;
      const list = tiles.get(k);
      if (list) list.push(p);
      else tiles.set(k, [p]);
    }
    for (const list of tiles.values()) {
      const sort = SORTS[list[0]!.sort]!;
      const mesh = new THREE.InstancedMesh(geo[list[0]!.sort]!, paint, list.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      list.forEach((p, index) => {
        const prop: Prop = { ...p, mesh, index, broken: false };
        mesh.setMatrixAt(index, this.stand(prop));
        const k = this.key(p.x, p.z);
        const here = this.cells.get(k);
        if (here) here.push(prop);
        else this.cells.set(k, [prop]);
      });
      mesh.castShadow = sort.name !== 'post';
      mesh.computeBoundingSphere();
      mesh.userData['reach'] = sort.reach;
      this.group.add(mesh);
    }
    this.reach = new Reach(this.group);
    this.debris = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), solid(0xffffff, 0.85, 0), PIECES);
    this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.frustumCulled = false;
    this.debris.castShadow = true;
    for (let i = 0; i < PIECES; i++) {
      this.debris.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.debris.setColorAt(i, this.colour.set(WOOD));
    }
    this.group.add(this.debris);
  }

  private key(x: number, z: number): number {
    return (Math.floor(x / HASH) + 512) * 1024 + Math.floor(z / HASH) + 512;
  }
  private stand(p: Prop): THREE.Matrix4 {
    return this.m.compose(this.p.set(p.x, p.y, p.z), this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.yaw), this.s.set(1, 1, 1));
  }

  /** Breaks what the vehicle drives into, and moves the pieces that fly. `hit` hears what broke. */
  step(dt: number, car: Hitter, eye: { x: number; z: number }, hit: (kind: PropKind) => void): void {
    this.reach.update(eye.x, eye.z);
    const { half, long } = car.spec.shape;
    if (car.speed > 0.8) {
      const [sin, cos] = [Math.sin(car.yaw), Math.cos(car.yaw)];
      const far = long + 1.2;
      for (let i = Math.floor((car.x - far) / HASH); i <= Math.floor((car.x + far) / HASH); i++)
        for (let j = Math.floor((car.z - far) / HASH); j <= Math.floor((car.z + far) / HASH); j++)
          for (const p of this.cells.get((i + 512) * 1024 + j + 512) ?? []) {
            if (p.broken || Math.abs(p.y - car.level) > 2.5) continue;
            const sort = SORTS[p.sort]!;
            const [dx, dz] = [p.x - car.x, p.z - car.z];
            if (Math.abs(dx * sin + dz * cos) > long + sort.r || Math.abs(dx * cos - dz * sin) > half + sort.r) continue;
            this.smash(p, sort, car);
            car.vx *= 1 - sort.loss;
            car.vz *= 1 - sort.loss;
            hit(sort.name);
          }
    }
    if (this.live > 0) this.fly(dt);
    // Far behind the vehicle, broken things stand again.
    if ((this.since += dt) > 1.5 && this.broken.length) {
      this.since = 0;
      for (let i = this.broken.length - 1; i >= 0; i--) {
        const p = this.broken[i]!;
        if (Math.hypot(p.x - car.x, p.z - car.z) < BACK) continue;
        p.broken = false;
        p.mesh.setMatrixAt(p.index, this.stand(p));
        p.mesh.instanceMatrix.needsUpdate = true;
        this.broken.splice(i, 1);
      }
    }
  }

  private smash(p: Prop, sort: Sort, car: Hitter): void {
    p.broken = true;
    this.broken.push(p);
    p.mesh.setMatrixAt(p.index, this.m.makeScale(0, 0, 0));
    p.mesh.instanceMatrix.needsUpdate = true;
    const r = (): number => Math.random() - 0.5;
    for (const [w, h, d, colour] of sort.parts) {
      const b = this.bits[this.next]!;
      const push = 0.5 + Math.random() * 0.55;
      Object.assign(b, {
        x: p.x + r() * sort.r, y: p.y + 0.3 + Math.random() * 0.7, z: p.z + r() * sort.r,
        vx: car.vx * push + r() * (3 + car.speed * 0.12), vy: 2.2 + Math.random() * (2.5 + car.speed * 0.14), vz: car.vz * push + r() * (3 + car.speed * 0.12),
        a: r() * 6, b: p.yaw + r(), c: r() * 6, wa: r() * 14, wb: r() * 9, wc: r() * 14, w, h, d, age: 0, ground: p.y,
      });
      this.debris.setColorAt(this.next, this.colour.set(colour));
      this.next = (this.next + 1) % PIECES;
    }
    this.debris.instanceColor!.needsUpdate = true;
    this.live = 1;
  }

  private fly(dt: number): void {
    let any = false;
    this.bits.forEach((b, i) => {
      if (b.age > 5) return;
      b.age += dt;
      if (b.age > 5) {
        this.debris.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        return;
      }
      any = true;
      b.vy -= 14 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      const floor = Math.max(b.ground - 3, this.ground(b.x, b.z)) + Math.min(b.w, b.h, b.d) / 2 + 0.03;
      if (b.y < floor) {
        b.y = floor;
        b.vy = b.vy < -2 ? -b.vy * 0.3 : 0;
        const k = Math.max(0, 1 - dt * 5);
        b.vx *= k;
        b.vz *= k;
        b.wa *= k;
        b.wb *= k;
        b.wc *= k;
      }
      b.a += b.wa * dt;
      b.b += b.wb * dt;
      b.c += b.wc * dt;
      const fade = Math.min(1, (5 - b.age) / 0.5);
      this.debris.setMatrixAt(i, this.m.compose(this.p.set(b.x, b.y, b.z), this.q.setFromEuler(this.e.set(b.a, b.b, b.c)), this.s.set(b.w * fade, b.h * fade, b.d * fade)));
    });
    this.debris.instanceMatrix.needsUpdate = true;
    if (!any) this.live = 0;
  }
}
