import { Rng } from '../core/rng.ts';
import type { P2 } from './geometry.ts';
import { bare, hills, shoreAt, WATER } from './land.ts';
import { at, FREE, type Piece } from './lanes.ts';
import { BAYS, KERB_H, STOP_LINE } from './layout.ts';
import { NOISE_SEED, noise } from './noise.ts';
import { HIGH, type Outer, type Strip } from './outer.ts';
import type { Path } from './path.ts';

// What stands along the streets outside the centre, as plain numbers: houses on their lots, lamps, trees,
// hedges, signals and parked cars. houses.ts and furniture.ts make the pictures.

export type LotKind = 'house' | 'town' | 'hotel' | 'hall';
/** A building: its middle, the way its front looks, and its size. */
export interface Lot {
  kind: LotKind;
  x: number;
  z: number;
  /** Heights of its floor, and of the lowest ground at its walls. */
  y: number;
  foot: number;
  yaw: number;
  w: number;
  d: number;
  floors: number;
  seed: number;
  /** House: from the front wall to the pavement, and the side with garage and drive (0 for none). */
  yard: number;
  drive: -1 | 0 | 1;
}
/** Something that stands on the ground. */
export interface Spot3 {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale?: number;
}
export interface SignalHead extends Spot3 {
  i: number;
  j: number;
  dir: number;
}
/** A stack of containers in the harbour: how many are on top of each other. */
export interface Stack extends Spot3 {
  high: number;
  tone: number;
}

export interface Things {
  lots: Lot[];
  lampsTall: Spot3[];
  lampsLow: Spot3[];
  /** Where the light of the lamps falls. */
  /** Where lamps light the street, and how far when that is not the usual distance, m. */
  lights: { x: number; z: number; tall: boolean; r?: number }[];
  trees: (Spot3 & { shape: number })[];
  /** Trees of the woods: they stand further away from the roads and are shown to a smaller distance. */
  woods: (Spot3 & { shape: number })[];
  hedges: Spot3[];
  grates: Spot3[];
  benches: Spot3[];
  poles: Spot3[];
  heads: SignalHead[];
  parking: (Spot3 & { grade: number })[];
  bays: (Spot3 & { grade: number; piece: Piece; s: number })[];
  stacks: Stack[];
  cranes: Spot3[];
}

/** The point `right` metres to the right-hand side and `out` metres in front of a lot's middle. */
export const inLot = (l: { x: number; z: number; yaw: number }, right: number, out: number): P2 => {
  const [s, c] = [Math.sin(l.yaw), Math.cos(l.yaw)];
  return [l.x + right * c + out * s, l.z - right * s + out * c];
};
/** The four corners of a box in a lot, in the order of `rectOutline`: front left first. */
export const lotOutline = (l: { x: number; z: number; yaw: number }, r0: number, r1: number, o0: number, o1: number): P2[] => [inLot(l, r0, o1), inLot(l, r1, o1), inLot(l, r1, o0), inLot(l, r0, o0)];

/** Boxes that are taken, in a grid. */
class Boxes {
  private readonly cells = new Map<number, { x: number; z: number; yaw: number; w: number; d: number }[]>();
  private keys(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    for (let i = Math.floor((x - r) / 32); i <= Math.floor((x + r) / 32); i++) for (let j = Math.floor((z - r) / 32); j <= Math.floor((z + r) / 32); j++) out.push(i * 4096 + j);
    return out;
  }
  add(b: { x: number; z: number; yaw: number; w: number; d: number }): void {
    for (const k of this.keys(b.x, b.z, Math.hypot(b.w, b.d) / 2)) this.cells.set(k, [...(this.cells.get(k) ?? []), b]);
  }
  /** Does a box with `more` metres round it touch another one? */
  hit(b: { x: number; z: number; yaw: number; w: number; d: number }, more: number): boolean {
    const a = lotOutline(b, -b.w / 2 - more, b.w / 2 + more, -b.d / 2 - more, b.d / 2 + more);
    return this.keys(b.x, b.z, Math.hypot(b.w, b.d) / 2 + more).some((k) => this.cells.get(k)?.some((o) => apart(a, lotOutline(o, -o.w / 2, o.w / 2, -o.d / 2, o.d / 2)) < 0));
  }
  near(x: number, z: number, r: number): boolean {
    return this.hit({ x, z, yaw: 0, w: 0.1, d: 0.1 }, r);
  }
}
/** Largest gap between two convex shapes along any of their sides; negative when they overlap. */
function apart(a: readonly P2[], b: readonly P2[]): number {
  let most = -Infinity;
  for (const [p, q] of [[a, b], [b, a]] as const)
    for (let i = 0; i < p.length; i++) {
      const [s, t] = [p[i]!, p[(i + 1) % p.length]!];
      const l = Math.hypot(t[0] - s[0], t[1] - s[1]);
      const [nx, nz] = [-(t[1] - s[1]) / l, (t[0] - s[0]) / l];
      most = Math.max(most, Math.min(...q.map((v) => (v[0] - s[0]) * nx + (v[1] - s[1]) * nz)));
    }
  return most;
}

/** Does the street stand on pillars here? */
export const raised = (o: Outer, path: Path, i: number, half: number): boolean => {
  const [x, y, z, fx, fz] = [path.x[i]!, path.y[i]!, path.z[i]!, path.fx[i]!, path.fz[i]!];
  return y - Math.min(o.ground(x, z), o.ground(x + fz * half, z - fx * half), o.ground(x - fz * half, z + fx * half)) > HIGH;
};

export function layOut(o: Outer): Things {
  const t: Things = { lots: [], lampsTall: [], lampsLow: [], lights: [], trees: [], woods: [], hedges: [], grates: [], benches: [], poles: [], heads: [], parking: [], bays: [], stacks: [], cranes: [] };
  const rng = new Rng(4711);
  const boxes = new Boxes();
  for (const s of o.strips) if (s.front !== 'none') for (const p of s.pieces) front(o, s, p, rng, boxes, t);
  for (const s of o.strips) if (s.road.walk) for (const p of s.pieces) kerbside(o, s, p, rng, boxes, t);
  // Double lamps between the two sides of the motorway.
  for (let d = 20; d < o.ring.len - 10; d += 46) {
    const q = o.ring.at(d);
    const yaw = Math.atan2(q.fx, q.fz);
    for (const k of [1, -1]) {
      t.lampsTall.push({ x: q.x, y: q.y, z: q.z, yaw: yaw + (k * Math.PI) / 2 });
      t.lights.push({ x: q.x + q.fz * 5 * k, z: q.z - q.fx * 5 * k, tall: true, r: 29 });
    }
  }
  harbour(o, rng, boxes, t);
  woods(o, rng, boxes, t);
  return t;
}

/** Buildings along the left side of a street. */
function front(o: Outer, strip: Strip, p: Piece, rng: Rng, boxes: Boxes, t: Things): void {
  const { half, walk } = p.road;
  const edge = half + walk;
  const kind = ({ houses: 'house', old: 'town', hotels: 'hotel', yard: 'hall', none: 'house' } as const)[strip.front];
  let s = kind === 'town' ? 0 : 4;
  while (s < p.len - 5) {
    const w = kind === 'house' ? rng.range(9, 13) : kind === 'town' ? rng.range(7, 11.5) : kind === 'hotel' ? rng.range(24, 40) : rng.range(36, 58);
    const d = kind === 'house' ? rng.range(8, 10.5) : kind === 'town' ? rng.range(9.5, 12) : kind === 'hotel' ? rng.range(14, 18) : rng.range(24, 34);
    const drive = kind === 'house' && rng.chance(0.8) ? (rng.chance(0.5) ? 1 : -1) : 0;
    const wide = kind === 'house' ? w + 3.6 + rng.range(4, 8) : kind === 'town' ? w : w + rng.range(7, 13);
    const yard = kind === 'house' ? rng.range(6, 9) : kind === 'town' ? 0.02 : kind === 'hotel' ? rng.range(5, 7) : rng.range(12, 17);
    const m = at(p, s + wide / 2, edge + yard + d / 2);
    // The front looks to the right of the driver, back to the street.
    const lot: Lot = { kind, x: m.x, z: m.z, y: 0, foot: 0, yaw: m.yaw - Math.PI / 2, w, d, floors: kind === 'house' ? (rng.chance(0.25) ? 1 : 2) : kind === 'town' ? rng.int(2, 4) : kind === 'hotel' ? rng.int(4, 9) : 1, seed: rng.range(0, 90), yard, drive };
    const all = { x: m.x, z: m.z, yaw: lot.yaw, w: kind === 'house' ? w + 7.4 : w, d };
    const corners = [...lotOutline(all, -all.w / 2, all.w / 2, -d / 2, d / 2), [m.x, m.z] as P2];
    const ground = corners.map(([x, z]) => o.ground(x, z));
    // Long walls can cross a street although their corners do not.
    const n = Math.ceil(Math.max(all.w, d) / 6);
    const rim = corners.slice(0, 4).flatMap(([x, z], i) => {
      const [u, v] = corners[(i + 1) % 4]!;
      return Array.from({ length: n }, (_, k): P2 => [x + ((u - x) * k) / n, z + ((v - z) * k) / n]);
    });
    const free =
      !boxes.hit(all, kind === 'town' ? -0.9 : 0.8) &&
      [...rim, corners[4]!].every(([x, z]) => !o.taken(x, z, kind === 'town' ? 0.4 : 2.5, strip)) &&
      Math.min(...ground) > WATER + 2.6 &&
      Math.max(...ground) - Math.min(...ground) < (kind === 'hall' ? 1.6 : 3) &&
      p.path!.at(s + wide / 2).y - Math.min(...ground) < 2.2;
    if (!free) {
      s += kind === 'town' ? 2 : 5;
      continue;
    }
    // A town house has its door on the pavement, the others a floor a little above their garden.
    lot.y = kind === 'town' ? Math.max(p.path!.at(s + wide / 2).y + KERB_H, ...ground) : Math.max(...ground) + 0.16;
    lot.foot = Math.min(...ground, lot.y) - 0.6;
    t.lots.push(lot);
    boxes.add(all);
    if (kind === 'house') garden(o, lot, rng, t);
    s += wide;
  }
}

function garden(o: Outer, l: Lot, rng: Rng, t: Things): void {
  const put = (right: number, out: number): Spot3 => {
    const [x, z] = inLot(l, right, out);
    return { x, z, y: o.footing(x, z, 1e3).base, yaw: 0 };
  };
  const side = l.w / 2 + 3.7;
  const near = l.d / 2 + l.yard - 0.8;
  // A hedge towards the street, with a gap for the drive and one for the path to the door.
  if (rng.chance(0.62))
    for (let r = -side + 1; r < side - 0.5; r += 2) {
      if (l.drive && Math.abs(r - l.drive * (l.w / 2 + 1.8)) < 2.7) continue;
      if (Math.abs(r) < 1.7) continue;
      t.hedges.push({ ...put(r, near), yaw: l.yaw });
    }
  if (rng.chance(0.55)) {
    const q = put((l.drive ? -l.drive : rng.pick([-1, 1])) * rng.range(l.w / 2 - 1, side - 0.5), l.d / 2 + l.yard * 0.5);
    t.trees.push({ ...q, yaw: rng.range(0, 6.28), scale: rng.range(0.62, 0.85), shape: rng.int(2, 3) });
  }
  for (let k = rng.int(0, 2); k > 0; k--) {
    const q = put(rng.range(-side, side), -l.d / 2 - rng.range(5, 11));
    if (!o.taken(q.x, q.z, 4)) t.trees.push({ ...q, yaw: rng.range(0, 6.28), scale: rng.range(0.75, 1.15), shape: rng.int(0, 3) });
  }
  if (l.drive && rng.chance(0.45)) {
    const q = put(l.drive * (l.w / 2 + 1.8), l.d / 2 + l.yard * 0.45);
    t.parking.push({ ...q, y: q.y + 0.06, yaw: l.yaw + (rng.chance(0.3) ? Math.PI : 0), grade: 0 });
  }
}

/** Lamps, trees, parked cars and signals along the left side of a street. */
function kerbside(o: Outer, strip: Strip, p: Piece, rng: Rng, boxes: Boxes, t: Things): void {
  const { half, kind, walk } = p.road;
  const big = kind === 'avenue';
  const first = p === strip.pieces[0];
  const path = p.path!;
  const place = (s: number, left: number, up = KERB_H): Spot3 => {
    const q = at(p, s, left);
    return { x: q.x, y: q.y + up, z: q.z, yaw: q.yaw };
  };
  const high = (s: number): boolean => {
    const i = Math.min(path.count - 1, Math.max(0, Math.round((s / path.len) * (path.count - 1))));
    return raised(o, path, i, half + walk);
  };
  const country = kind === 'road' && strip.front === 'none' && !belt(strip);
  if (!country) {
    const step = big ? 27 : 36;
    for (let s = big ? 8 : first ? 8 : 26; s < p.len - 5; s += step) {
      (big ? t.lampsTall : t.lampsLow).push({ ...place(s, half + 0.75), yaw: at(p, s, 0).yaw - Math.PI / 2 });
      const under = at(p, s, half - (big ? 1.6 : 0.8));
      t.lights.push({ x: under.x, z: under.z, tall: big });
    }
    if (big || kind === 'street')
      for (let s = big ? 17 : 14; s < p.len - 8; s += big ? 13.5 : 21) {
        const near = (s - 8) % step;
        if (rng.chance(0.15) || high(s) || near < 3 || near > step - 3 || strip.front === 'old') continue;
        const q = place(s, half + 1.15);
        t.trees.push({ ...q, yaw: rng.range(0, 6.28), scale: rng.range(0.8, 1.04), shape: big ? rng.int(0, 1) : rng.int(2, 3) });
        t.grates.push({ ...q, y: q.y + 0.006 });
      }
    if (big && first)
      for (let s = 10; s < p.len - 8; s += 11.5) {
        if (high(s)) continue;
        if (rng.chance(0.8)) t.trees.push({ ...place(s, 0), yaw: rng.range(0, 6.28), scale: rng.range(0.66, 0.8), shape: rng.int(2, 3) });
        for (let u = s + 2.1; u < Math.min(s + 10.4, p.len - 6.2); u += 2) t.hedges.push({ ...place(u, 0, KERB_H + 0.02), yaw: at(p, u, 0).yaw - Math.PI / 2 });
      }
    if (strip.front === 'hotels') for (let s = 22; s < p.len - 10; s += 54) t.benches.push({ ...place(s, half + walk - 0.6), yaw: at(p, s, 0).yaw - Math.PI / 2 });
  }
  // --- Parked cars, only where bays are marked.
  if (kind === 'street')
    for (let k = 0; ; k++) {
      const edge = BAYS.from + BAYS.len / 2;
      let s = p.len - edge - BAYS.len * k;
      if (s < edge) break;
      const free = rng.chance(0.4);
      if (s < p.len / 2) s = edge + BAYS.len * Math.round((s - edge) / BAYS.len);
      if (Math.abs(s - p.len / 2) <= BAYS.len / 2) continue;
      const q = at(p, s, BAYS.left);
      if (free) t.bays.push({ ...q, piece: p, s });
      else t.parking.push(q);
    }
  // --- Signals: by the stop line, and across the junction.
  signals(o, p, t);
  void boxes;
}
/** The ring round the centre is lit all the way. */
const belt = (s: Strip): boolean => s.pieces.every((p) => p.from.j !== FREE && p.to.j !== FREE);

function signals(o: Outer, p: Piece, t: Things): void {
  if (p.to.j !== 0 || p.to.i < 100) return;
  const c = o.crossings.find((k) => k.i === p.to.i);
  if (!c) return;
  const h = p.road.half;
  const add = (q: { x: number; y: number; z: number; yaw: number }): void => {
    const head = { x: q.x, y: q.y, z: q.z, yaw: q.yaw + Math.PI };
    t.poles.push(head);
    t.heads.push({ ...head, i: p.to.i, j: p.to.j, dir: p.dir });
  };
  const a = at(p, p.len - STOP_LINE + 0.3, h + (p.road.walk ? 0.55 : 0.8));
  add({ ...a, y: a.y + (p.road.walk ? KERB_H : 0) });
  const e = at(p, p.len, 0);
  const across = Math.hypot(c.x - e.x, c.z - e.z) * 2 + 1.2;
  for (const left of [h + 0.55, h + 2, -h - 0.55]) {
    const q = { x: e.x + p.ex * across + p.ez * left, z: e.z + p.ez * across - p.ex * left };
    const f = o.footing(q.x, q.z, c.y + 1);
    if (f.road && f.kerb < KERB_H * 0.9) continue;
    add({ ...q, y: f.base + f.kerb, yaw: Math.atan2(p.ex, p.ez) });
    break;
  }
}

/** Containers in rows between the halls, and cranes at the sea. */
function harbour(o: Outer, rng: Rng, boxes: Boxes, t: Things): void {
  for (let x = 250; x < 870; x += 15.5)
    for (let z = 805; z < 1010; z += 9) {
      if (Math.floor(x / 62) % 3 === 0 || Math.floor(z / 36) % 3 === 2 || rng.chance(0.3)) continue;
      const b = { x, z, yaw: 0, w: 12.2, d: 2.5 };
      if (boxes.hit(b, 2.6) || [-6, 0, 6].some((d) => o.taken(x + d, z, 4.5))) continue;
      const y = Math.max(...[-6, 6].map((d) => o.ground(x + d, z)));
      if (y < WATER + 2.6) continue;
      for (const row of [0, 2.7]) t.stacks.push({ x, z: z + row, y, yaw: 0, high: rng.int(1, 3), tone: rng.int(0, 5) });
      boxes.add({ ...b, z: z + 1.35, d: 5.4 });
    }
  for (const z of [730, 800, 870, 940]) t.cranes.push({ x: shoreAt(z) - 22, z, y: 1.1, yaw: 0 });
}

/** Trees on the hills, in the fields and round the motorway. */
function woods(o: Outer, rng: Rng, boxes: Boxes, t: Things): void {
  const step = 13;
  for (let gx = -1330; gx < 1000; gx += step)
    for (let gz = -1280; gz < 1430; gz += step) {
      const [x, z] = [gx + rng.range(-5.5, 5.5), gz + rng.range(-5.5, 5.5)];
      const scale = rng.range(0.8, 1.35);
      const [yaw, shape, dice] = [rng.range(0, 6.28), rng.int(0, 3), rng.next()];
      const yards = Math.hypot((x + 400) / 215, (z - 880) / 140) < 1 ? 0.3 : 0;
      if (dice > Math.max(wood(x, z), yards) || o.inCentre(x, z, 116) || boxes.near(x, z, 5) || o.taken(x, z, 4.2)) continue;
      const y = o.ground(x, z);
      if (y < WATER + 2.8 || bare(x, z) < -0.6) continue;
      t.woods.push({ x, y: y - 0.1, z, yaw, scale, shape });
    }
}
/** How thick the woods are here, 0 to 1. */
export function wood(x: number, z: number): number {
  const patch = noise(x / 140, z / 140, NOISE_SEED + 5);
  const hill = Math.min(1, Math.max(0, (hills(x, z) - 9) / 14));
  const k = Math.max((patch - 0.56) * 5, hill * (0.35 + patch));
  return Math.min(0.85, Math.max(0.02, k));
}
