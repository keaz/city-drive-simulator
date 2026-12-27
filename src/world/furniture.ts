import * as THREE from 'three';
import type { Plan } from '../core/bake.ts';
import { GLASS, lit, plain, solid } from '../core/lit.ts';
import { Rng } from '../core/rng.ts';
import { boxPoints, type ColliderMap } from './colliders.ts';
import { GeoBuilder } from './geometry.ts';
import { at, buildPieces, signal, type Lamp, type Piece } from './lanes.ts';
import { BAYS, CORNER, KERB_H, STOP_LINE, type CityLayout } from './layout.ts';
import { Reach, scatter, type Placement } from './scatter.ts';
import type { ShopSpot } from './shops.ts';
import type { Things } from './lots.ts';
import { buildTrees, bush, CROWN, hedge, hedgeCore, hedgeMaterial, LEAF, leafMaterial, tuft, type LeafSheet, type Tree } from './trees.ts';

export interface ParkedSpot {
  x: number;
  z: number;
  yaw: number;
  /** Outside the centre: height and climb per metre. */
  y?: number;
  grade?: number;
}

/** A marked parking bay with no car in it. */
export interface Bay extends ParkedSpot {
  piece: Piece;
  /** Its middle, m from the start of the street piece. */
  s: number;
}

export interface Street {
  group: THREE.Group;
  parking: ParkedSpot[];
  bays: Bay[];
  pieces: Piece[];
  /** Changes the lamps of every signal to match the time, and the trees to match the place. */
  update: (time: number, x: number, z: number) => void;
}

interface Head {
  i: number;
  j: number;
  dir: number;
}

export async function buildStreet(
  c: CityLayout,
  colliders: ColliderMap,
  plan: Plan,
  leaves: LeafSheet,
  shops: readonly ShopSpot[],
  pause: () => Promise<void>,
  /** Everything of this kind outside the centre. */
  more?: Things,
  far?: THREE.Object3D,
): Promise<Street> {
  const group = new THREE.Group();
  const pieces = buildPieces(c);
  const rng = new Rng(21);
  const lampsTall: Placement[] = [];
  const lampsLow: Placement[] = [];
  const trees: Tree[] = [];
  const bins: Placement[] = [];
  const benches: Placement[] = [];
  const shelters: Placement[] = [];
  const bollards: Placement[] = [];
  const grates: Placement[] = [];
  const poles: Placement[] = [];
  const heads: (Head & Placement)[] = [];
  const parking: ParkedSpot[] = [];
  const bays: Bay[] = [];
  const hedges: Placement[] = [];
  const lavender: Placement[] = [];
  const grasses: Placement[] = [];
  const shrubs: Placement[] = [];
  const keepLeft: Placement[] = [];
  const woods: Tree[] = [];
  const blockAt = (x: number, z: number) => c.blocks.find((b) => x > b.rect.x0 && x < b.rect.x1 && z > b.rect.z0 && z < b.rect.z1);
  const tint = (): THREE.Color => new THREE.Color().setHSL(rng.range(0.17, 0.3), rng.range(0.1, 0.55), rng.range(0.78, 0.95), THREE.LinearSRGBColorSpace);
  const plant = (x: number, z: number, scale: number, shape: number): void => {
    trees.push({ x, z, y: KERB_H, yaw: rng.range(0, 6.28), scale, shape, color: tint() });
    plan.crowns.push({ x, z, r: CROWN[shape]! * scale * 1.12 });
  };
  const post = (x: number, z: number, r: number): void => colliders.add({ kind: 'post', x, z, r });

  pieces.forEach((p, n) => {
    const yaw = Math.atan2(p.fx, p.fz); // driving direction
    const h = p.road.half;
    const big = p.road.kind === 'avenue';
    // --- Lamps and trees take turns along the kerb.
    const step = big ? 27 : 31;
    const first = big ? 7 : p.dir < 2 ? 6 : 21;
    for (let s = first; s < p.len - 5; s += step) {
      const q = at(p, s, h + 0.75);
      // The lamp's arm reaches over the road, to the right of the driver.
      (big ? lampsTall : lampsLow).push({ ...q, y: KERB_H, yaw: yaw - Math.PI / 2 });
      post(q.x, q.z, 0.13);
      const under = at(p, s, h - (big ? 1.6 : 1.1));
      plan.lamps.push({ ...under, r: big ? 17 : 14, k: big ? 1 : 0.85 });
    }
    const beside = at(p, p.len / 2, h + 8);
    const use = blockAt(beside.x, beside.z)?.use;
    const every = use === 'homes' || use === 'park' || big ? 13.5 : 31;
    for (let s = first + (big ? 9 : 10); s < p.len - 8; s += every) {
      if (rng.chance(0.13)) continue;
      const near = (s - first) % step;
      if (near < 3 || near > step - 3) continue;
      const q = at(p, s, h + 1.15);
      plant(q.x, q.z, rng.range(0.82, 1.06), big ? rng.int(0, 1) : rng.int(2, 3));
      grates.push({ ...q, y: KERB_H + 0.006, yaw });
      post(q.x, q.z, 0.2);
    }
    if (big && p.dir < 2) {
      // The island: small trees, and between them hedges or beds of flowers.
      const along = yaw - Math.PI / 2;
      for (let s = 9, k = n; s < p.len - 8; s += 11.5, k++) {
        const q = at(p, s, 0);
        if (rng.chance(0.85)) {
          plant(q.x, q.z, rng.range(0.66, 0.8), rng.int(2, 3));
          post(q.x, q.z, 0.17);
        }
        const last = Math.min(s + 10.4, p.len - 6.2);
        if (k % 3 !== 0) {
          for (let u = s + 2.1; u < last; u += 2) hedges.push({ ...at(p, u, 0), y: KERB_H + 0.02, yaw: along, color: tint() });
          continue;
        }
        for (let u = s + 1.1; u < last; u += 0.42)
          for (const v of [-0.75, -0.27, 0.27, 0.75]) {
            const flower = Math.abs(v) < 0.5 ? grasses : lavender;
            flower.push({ ...at(p, u + rng.range(-0.12, 0.12), v + rng.range(-0.1, 0.1)), y: KERB_H + 0.02, yaw: rng.range(0, 6.28), scale: rng.range(0.7, 1.05) });
          }
      }
      for (const [s, turn] of [[5.4, Math.PI], [p.len - 5.4, 0]] as const) {
        const q = at(p, s, 0);
        keepLeft.push({ ...q, y: KERB_H, yaw: yaw + turn });
        post(q.x, q.z, 0.1);
      }
    }
    // --- Small things.
    const small = (list: Placement[], s: number, off: number, turn: number, r: number): void => {
      if (s > p.len - 4) return;
      const q = at(p, s, h + off);
      list.push({ ...q, y: KERB_H, yaw: yaw + turn });
      if (r) post(q.x, q.z, r);
    };
    if (rng.chance(0.75)) small(bins, first + 3.2, 0.8, 0, 0.28);
    if (rng.chance(0.55)) small(benches, first + 16.5, 1.2, Math.PI / 2, 0.35);
    if (big && n % 3 === 0) {
      const q = at(p, p.len * 0.5, h + 2.0);
      shelters.push({ ...q, y: KERB_H, yaw: yaw - Math.PI / 2 });
      colliders.add({ kind: 'poly', points: boxPoints(q.x, q.z, yaw, 0.85, 2.3) }); // as large as the roof, which a bus would hit
    }
    for (let k = 0; k < 4; k++) small(bollards, p.len - 0.8 - k * 1.5, 0.45, 0, 0.09);
    // --- Parked cars in the bays of small streets.
    if (!big)
      for (let k = 0; ; k++) {
        const edge = BAYS.from + BAYS.len / 2;
        let s = p.len - edge - BAYS.len * k;
        if (s < edge) break;
        if (Math.abs(s - p.len / 2) < 4) continue;
        const free = rng.chance(0.34);
        // Bays are marked from the nearer end, and the middle, where the two rows meet, stays empty.
        if (s < p.len / 2) s = edge + BAYS.len * Math.round((s - edge) / BAYS.len);
        const room = Math.abs(s - p.len / 2) > BAYS.len / 2;
        if (free) {
          if (room) bays.push({ piece: p, s, ...at(p, s, BAYS.left), yaw });
          continue;
        }
        const q = at(p, s, BAYS.left + rng.range(-0.06, 0.08));
        const turned = yaw + rng.range(-0.015, 0.015);
        if (room) parking.push({ ...q, yaw: turned });
      }
    // --- Signals: one by the stop line, one across the junction.
    const a = at(p, p.len - STOP_LINE + 0.3, h + 0.55);
    poles.push({ ...a, y: KERB_H, yaw: yaw + Math.PI });
    heads.push({ ...a, y: KERB_H, yaw: yaw + Math.PI, i: p.to.i, j: p.to.j, dir: p.dir });
    post(a.x, a.z, 0.09);
    const across = (p.dir % 2 === 0 ? c.zRoads[p.to.j]! : c.xRoads[p.to.i]!).half * 2 + CORNER * 2;
    const b = at(p, p.len + across + 1.2, h + 0.55);
    poles.push({ ...b, y: KERB_H, yaw: yaw + Math.PI });
    heads.push({ ...b, y: KERB_H, yaw: yaw + Math.PI, i: p.to.i, j: p.to.j, dir: p.dir });
    post(b.x, b.z, 0.09);
  });

  // --- Parks and squares.
  for (const b of c.blocks) {
    const { x0, x1, z0, z1 } = b.rect;
    if (b.use === 'park') {
      for (let i = 0; i < 74; i++) {
        const x = rng.range(x0 + 9, x1 - 9);
        const z = rng.range(z0 + 9, z1 - 9);
        if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 5.2)) continue;
        plant(x, z, rng.range(0.95, 1.3), rng.int(0, 3));
        post(x, z, 0.26);
      }
      // Shrubs along the edge of the lawn.
      for (let i = 0; i < 150; i++) {
        const side = rng.int(0, 3);
        const u = rng.next();
        const d = rng.range(5.6, 7.4);
        const [x, z] = side === 0 ? [x0 + d, z0 + (z1 - z0) * u] : side === 1 ? [x1 - d, z0 + (z1 - z0) * u] : side === 2 ? [x0 + (x1 - x0) * u, z0 + d] : [x0 + (x1 - x0) * u, z1 - d];
        if (Math.sin(u * 40 + side) < -0.2) continue;
        shrubs.push({ x, z, y: KERB_H, yaw: rng.range(0, 6.28), scale: rng.range(0.7, 1.35), color: tint() });
      }
    }
    if (b.use === 'plaza') {
      const w = x1 - x0;
      for (let u = 0.12; u < 0.5; u += 0.1)
        for (let v = 0.15; v < 0.9; v += 0.14) {
          const x = x0 + w * u;
          const z = z0 + (z1 - z0) * v;
          plant(x, z, 0.85, 3);
          grates.push({ x, z, y: KERB_H + 0.006, yaw: 0 });
          post(x, z, 0.2);
          if (rng.chance(0.5)) benches.push({ x: x + 2.4, z, y: KERB_H, yaw: 0 });
        }
    }
  }

  // --- In front of cafés and shops.
  const tables: Placement[] = [];
  const parasols: Placement[] = [];
  const planters: Placement[] = [];
  const onWalk = (x: number, z: number): boolean => {
    const b = blockAt(x, z);
    if (!b) return false;
    const { rect: r, walk: w } = b;
    return x < r.x0 + w.x0 || x > r.x1 - w.x1 || z < r.z0 + w.z0 || z > r.z1 - w.z1;
  };
  for (const s of shops) {
    const [tx, tz] = [s.nz, -s.nx];
    const spot = (u: number, out: number): { x: number; z: number } => ({ x: s.x + tx * u + s.nx * out, z: s.z + tz * u + s.nz * out });
    const m = spot(0, 1.5);
    if (!onWalk(m.x, m.z)) continue;
    const face = Math.atan2(s.nx, s.nz);
    if (s.kind === 'cafe' || s.kind === 'bakery') {
      for (let u = -s.width / 2 + 1.5; u < s.width / 2 - 1; u += 2.3) {
        if (rng.chance(0.3)) continue;
        const q = spot(u, 1.15);
        tables.push({ ...q, y: KERB_H, yaw: face + rng.range(-0.25, 0.25) });
        if (rng.chance(0.4)) parasols.push({ ...q, y: KERB_H, yaw: rng.range(0, 1) });
        post(q.x, q.z, 0.4);
      }
    } else if (rng.chance(0.45))
      for (const u of [-s.width / 2 + 0.3, s.width / 2 - 0.3]) {
        const q = spot(u, 0.5);
        planters.push({ ...q, y: KERB_H, yaw: face, color: tint() });
        post(q.x, q.z, 0.35);
      }
  }

  if (more) {
    const far = new Rng(77);
    const tone = (): THREE.Color => new THREE.Color().setHSL(far.range(0.17, 0.3), far.range(0.1, 0.55), far.range(0.78, 0.95), THREE.LinearSRGBColorSpace);
    lampsTall.push(...more.lampsTall);
    lampsLow.push(...more.lampsLow);
    for (const l of more.lights) plan.lamps.push({ x: l.x, z: l.z, r: l.r ?? (l.tall ? 17 : 14), k: l.tall ? 1 : 0.85 });
    for (const l of [...more.lampsTall, ...more.lampsLow]) colliders.add({ kind: 'post', x: l.x, z: l.z, r: 0.13, low: l.y - 1, high: l.y + 8 });
    for (const w of [...more.trees, ...more.woods]) {
      plan.crowns.push({ x: w.x, z: w.z, r: CROWN[w.shape]! * (w.scale ?? 1) * 1.12 });
      colliders.add({ kind: 'post', x: w.x, z: w.z, r: 0.2, low: w.y - 1, high: w.y + 6 });
    }
    trees.push(...more.trees.map((w) => ({ ...w, color: tone() })));
    woods.push(...more.woods.map((w) => ({ ...w, color: tone() })));
    hedges.push(...more.hedges.map((h) => ({ ...h, color: tone() })));
    grates.push(...more.grates);
    benches.push(...more.benches);
    poles.push(...more.poles);
    heads.push(...more.heads);
    for (const h of more.poles) colliders.add({ kind: 'post', x: h.x, z: h.z, r: 0.09, low: h.y - 1, high: h.y + 3 });
    parking.push(...more.parking);
    bays.push(...more.bays);
  }
  await pause();
  group.add(buildTrees(trees, leaves));
  if (woods.length) group.add(buildTrees(woods, leaves, 760));
  if (more) group.add(containers(more));
  await pause();
  const low = leafMaterial(leaves, [0, 110, 135]);
  const round = leafMaterial(leaves, [0, 110, 135], 0.9); // bushes are too small to shade themselves well
  const beds = { cell: 110, reach: 135, small: true };
  group.add(
    scatter(hedge(LEAF.box, 5), low, hedges, { ...beds, cast: false }),
    scatter(hedgeCore(), hedgeMaterial(leaves), hedges, { ...beds, reach: 260 }),
    scatter(tuft(LEAF.lavender, 0.62, 2), low, lavender, { ...beds, cast: false }),
    scatter(tuft(LEAF.grass, 0.78, 4), low, grasses, { ...beds, cast: false }),
    scatter(bush(LEAF.laurel, 74, 0.62, [0.75, 0.62, 0.75], 8), round, shrubs, beds),
    scatter(bush(LEAF.box, 64, 0.36, [0.36, 0.36, 0.36], 9).translate(0, 0.42, 0), round, planters, beds),
  );

  // --- Models.
  const metal = solid(0xffffff, 0.45, 0.5, { vertexColors: true });
  const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const lampModel = (height: number, reach: number): { pole: THREE.BufferGeometry; glow: THREE.BufferGeometry } => {
    const g = new GeoBuilder();
    g.color = [0.13, 0.135, 0.145];
    g.tube(0, 0, 0, 0.13, 0.12, 0.9, 12);
    g.tube(0, 0.9, 0, 0.085, 0.055, height - 0.9, 10);
    let last = V(0, height - 0.05, 0);
    for (let i = 1; i <= 6; i++) {
      const k = i / 6;
      const next = V(0, height + 0.42 * Math.sin((k * Math.PI) / 2), reach * k);
      g.bar(last, next, 0.042, 8);
      last = next;
    }
    g.box(0, height + 0.36, reach + 0.3, 0.3, 0.085, 0.85, 0, false);
    const l = new GeoBuilder();
    const y = height + 0.352;
    const z = reach + 0.3;
    l.quad(l.vertex(-0.11, y, z - 0.34, 0, -1, 0), l.vertex(0.11, y, z - 0.34, 0, -1, 0), l.vertex(0.11, y, z + 0.34, 0, -1, 0), l.vertex(-0.11, y, z + 0.34, 0, -1, 0));
    return { pole: g.build(), glow: l.build() };
  };
  const lampGlow = plain(
    'lamp',
    'void main(){ gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    'uniform float uLamps; void main(){ gl_FragColor = vec4(mix(vec3(0.5), vec3(26.0, 19.0, 11.5), uLamps), 0.0); }',
    { side: THREE.DoubleSide },
  );
  for (const [list, hgt, reach] of [[lampsTall, 9.2, 1.7], [lampsLow, 7, 1.15]] as const) {
    const m = lampModel(hgt, reach);
    group.add(scatter(m.pole, metal, list, { cell: 220, reach: 480 }), scatter(m.glow, lampGlow, list, { cast: false, cell: 380 }));
  }

  const bin = new GeoBuilder();
  bin.color = [0.09, 0.1, 0.1];
  bin.tube(0, 0, 0, 0.25, 0.27, 0.95, 14);
  bin.color = [0.4, 0.4, 0.4];
  bin.tube(0, 0.95, 0, 0.29, 0.27, 0.06, 14);
  group.add(scatter(bin.build(), metal, bins, { small: true }));

  const bench = new GeoBuilder();
  bench.color = [0.34, 0.2, 0.1];
  for (let i = 0; i < 4; i++) bench.box(0, 0.43, -0.2 + i * 0.13, 1.8, 0.035, 0.1, 0, false);
  for (let i = 0; i < 3; i++) bench.box(0, 0.58 + i * 0.13, 0.29 + i * 0.03, 1.8, 0.1, 0.03, 0, false);
  bench.color = [0.1, 0.1, 0.11];
  for (const x of [-0.75, 0.75]) {
    bench.box(x, 0, 0, 0.05, 0.43, 0.42);
    bench.box(x, 0.43, 0.33, 0.05, 0.48, 0.04);
  }
  const wood = solid(0xffffff, 0.68, 0, { vertexColors: true, grit: 0.35 });
  group.add(scatter(bench.build(), wood, benches, { small: true }));

  const bollard = new GeoBuilder();
  bollard.color = [0.1, 0.1, 0.11];
  bollard.tube(0, 0, 0, 0.065, 0.06, 0.92, 10);
  bollard.color = [0.8, 0.8, 0.78];
  bollard.tube(0, 0.72, 0, 0.066, 0.066, 0.09, 10, false);
  group.add(scatter(bollard.build(), metal, bollards, { small: true }));

  const grate = new GeoBuilder();
  grate.box(0, 0, 0, 1.3, 0.012, 1.3);
  group.add(
    scatter(
      grate.build(),
      lit({
        key: 'grate',
        rough: 0.85,
        vertexPars: 'varying vec2 vAt;',
        vertexMain: 'vAt = position.xz;',
        fragmentPars: 'varying vec2 vAt;',
        surface: `float r = length(vAt), px = max(fwidth(vAt.x), fwidth(vAt.y)), show = smoothstep(0.03, 0.008, px);
          float bars = smoothstep(0.32, 0.38, abs(fract(r * 15.0) - 0.5)), spoke = step(abs(fract(atan(vAt.y, vAt.x) * 2.5465) - 0.5), 0.06), rim = step(0.6, max(abs(vAt.x), abs(vAt.y)));
          color = mix(vec3(0.045, 0.034, 0.024), vec3(0.085, 0.07, 0.058), mix(0.5, max(max(bars, spoke), rim), show)) * (0.7 + 0.6 * vnoise(vWPos.xz * 14.0));
          if (r < 0.24) color = vec3(0.04, 0.03, 0.02);`,
      }),
      grates,
      { cast: false, small: true },
    ),
  );

  // Tables outside cafés, parasols, planters.
  const set = new GeoBuilder();
  set.color = [0.5, 0.33, 0.18];
  set.tube(0, 0.71, 0, 0.35, 0.35, 0.03, 18);
  set.color = [0.06, 0.06, 0.065];
  set.tube(0, 0, 0, 0.2, 0.03, 0.05, 12);
  set.tube(0, 0.05, 0, 0.025, 0.025, 0.66, 8, false);
  for (const s of [-1, 1]) {
    const x = s * 0.68;
    set.color = [0.44, 0.28, 0.15];
    set.box(x, 0.44, 0, 0.4, 0.03, 0.4, 0, false);
    for (let i = 0; i < 3; i++) set.box(x + s * 0.2, 0.6 + i * 0.11, 0, 0.02, 0.07, 0.38, 0, false);
    set.color = [0.06, 0.06, 0.065];
    for (const [px, pz, h] of [[0.18, 0.18, 0.88], [0.18, -0.18, 0.88], [-0.18, 0.18, 0.44], [-0.18, -0.18, 0.44]] as const) set.box(x + s * px, 0, pz, 0.025, h, 0.025);
  }
  group.add(scatter(set.build(), wood, tables, { small: true }));
  const shade = new GeoBuilder();
  shade.color = [0.35, 0.35, 0.36];
  shade.tube(0, 0, 0, 0.022, 0.022, 2.5, 8);
  shade.color = [0.62, 0.58, 0.48];
  for (let i = 0; i < 8; i++) {
    const [a, b] = [(i / 8) * Math.PI * 2, ((i + 1) / 8) * Math.PI * 2];
    const mid = (a + b) / 2;
    for (const k of [1, -1]) {
      const v = (x: number, y: number, z: number): number => shade.vertex(x, y, z, Math.sin(mid) * 0.34 * k, 0.94 * k, Math.cos(mid) * 0.34 * k);
      const t = [v(0, 2.52, 0), v(Math.sin(a) * 1.25, 2.1, Math.cos(a) * 1.25), v(Math.sin(b) * 1.25, 2.1, Math.cos(b) * 1.25)];
      shade.idx.push(...(k > 0 ? t : t.reverse()));
    }
  }
  group.add(scatter(shade.build(), wood, parasols, { small: true }));
  const box = new GeoBuilder();
  box.color = [0.2, 0.2, 0.205];
  box.box(0, 0, 0, 0.62, 0.52, 0.62);
  box.color = [0.05, 0.035, 0.025];
  box.box(0, 0.5, 0, 0.54, 0.025, 0.54);
  group.add(scatter(box.build(), wood, planters.map(({ color: _, ...p }) => p), { small: true }));

  // Blue arrows at the tips of the islands: keep left.
  const sign = new GeoBuilder();
  sign.color = [0.3, 0.31, 0.32];
  sign.tube(0, 0, 0, 0.035, 0.035, 1.32, 10);
  const plate = (r: number, z: number, color: readonly [number, number, number], back: boolean): void => {
    sign.color = color;
    const m = sign.vertex(0, 1.02, z, 0, 0, back ? -1 : 1);
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const k = sign.vertex(Math.sin(a) * r, 1.02 + Math.cos(a) * r, z, 0, 0, back ? -1 : 1);
      if (i > 0) sign.idx.push(...(back ? [m, k - 1, k] : [m, k, k - 1]));
    }
  };
  plate(0.3, 0.036, [0.3, 0.31, 0.32], true);
  plate(0.3, 0.042, [0.75, 0.75, 0.75], false);
  plate(0.284, 0.045, [0.008, 0.07, 0.36], false);
  sign.color = [0.8, 0.8, 0.8];
  // Seen from the front, the arrow points down to the left.
  const arrow = (pts: readonly (readonly [number, number])[]): void => {
    const k = pts.map(([u, v]) => sign.vertex(-(u + v) * 0.7071, 1.02 + (u - v) * 0.7071, 0.048, 0, 0, 1));
    for (let i = 1; i < k.length - 1; i++) sign.idx.push(k[0]!, k[i]!, k[i + 1]!);
  };
  arrow([[-0.035, -0.19], [0.035, -0.19], [0.035, 0.06], [-0.035, 0.06]]);
  arrow([[-0.12, 0.05], [0.12, 0.05], [0, 0.2]]);
  group.add(scatter(sign.build(), solid(0xffffff, 0.35, 0, { vertexColors: true }), keepLeft, { small: true }));

  // Bus shelters: glass walls, thin roof, bench and a lit poster.
  const frame = new GeoBuilder();
  frame.color = [0.12, 0.125, 0.13];
  frame.box(0, 2.45, 0.1, 4.6, 0.12, 1.7, 0, false);
  for (const x of [-2.2, -0.75, 0.75, 2.2]) frame.box(x, 0, -0.62, 0.06, 2.45, 0.06);
  frame.box(0, 0.45, -0.35, 2.6, 0.05, 0.36, 0, false);
  frame.box(2.2, 0.2, 0.05, 0.14, 2.1, 1.25, 0, false);
  const panes = new GeoBuilder();
  panes.box(0, 0.3, -0.62, 4.3, 2.05, 0.015, 0, false);
  const poster = new GeoBuilder();
  for (const s of [-1, 1]) {
    const x = 2.2 + s * 0.075;
    const q = [[-s, 0.3], [s, 0.3], [s, 2.2], [-s, 2.2]].map(([k, y], i) =>
      poster.vertex(x, y!, 0.05 - k! * 0.54, s, 0, 0, i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0),
    );
    poster.quad(q[0]!, q[1]!, q[2]!, q[3]!);
  }
  group.add(scatter(frame.build(), metal, shelters, { small: true }));
  group.add(
    scatter(panes.build(), lit({ key: 'rail', rough: 0.03, color: 0x0c1110, alpha: 0.16, surface: 'f0 = vec3(0.08); alpha += 0.5 * pow(1.0 - abs(dot(G, V)), 4.0);', options: GLASS }), shelters, { cast: false, small: true }),
    scatter(poster.build(), lit({
      key: 'poster',
      rough: 0.2,
      vertexPars: 'varying vec2 vPos2;',
      vertexMain: 'vPos2 = uv;',
      fragmentPars: 'varying vec2 vPos2;',
      surface: `{ vec2 p = vPos2; float id = hash21(floor(vWPos.xz / 9.0));
        vec3 a = 0.5 + 0.45 * cos(6.28 * (id + vec3(0.0, 0.33, 0.6))), b = 0.5 + 0.45 * cos(6.28 * (id * 3.0 + vec3(0.5, 0.2, 0.0)));
        vec3 c = mix(a, b, smoothstep(0.2, 0.9, p.y + 0.25 * sin(p.x * 3.0 + id * 9.0)));
        c = mix(c, vec3(0.96), smoothstep(0.3, 0.29, length((p - vec2(0.5, 0.58)) * vec2(1.0, 1.7))));
        float t = step(abs(p.y - 0.2), 0.02) * step(abs(p.x - 0.5), 0.34) + step(abs(p.y - 0.13), 0.01) * step(abs(p.x - 0.5), 0.24);
        c = mix(c, vec3(1.0), min(t, 1.0)); c *= c;
        color = c * 0.6; glow = c * mix(0.25, 1.7, uLamps); }`,
    }), shelters, { cast: false, small: true }),
  );

  // --- Signals.
  const pole = new GeoBuilder();
  pole.color = [0.1, 0.105, 0.11];
  pole.tube(0, 0, 0, 0.075, 0.065, 3.5, 10);
  pole.color = [0.022, 0.022, 0.024];
  pole.box(0, 2.42, 0.13, 0.46, 1.14, 0.03, 0, false);
  pole.box(0, 2.5, 0.22, 0.3, 0.98, 0.2, 0, false);
  for (let k = 0; k < 3; k++) {
    // Hoods over the lamps.
    const y = 2.66 + k * 0.32;
    pole.box(0, y + 0.115, 0.4, 0.25, 0.014, 0.2, 0, false);
    for (const x of [-0.12, 0.12]) pole.box(x, y - 0.03, 0.39, 0.012, 0.15, 0.16, 0, false);
  }
  group.add(scatter(pole.build(), metal, poles, { small: true, cell: 260, reach: 300 }));
  const disc = new THREE.CircleGeometry(0.105, 20);
  const lampMat = plain(
    'signal',
    'varying vec3 vC; varying vec2 vP; void main(){ vC = instanceColor; vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    `varying vec3 vC; varying vec2 vP; void main(){ float d = length(vP) / 0.105;
      vec2 g = abs(fract(vP * 62.0) - 0.5); float led = 0.65 + 0.6 * smoothstep(0.4, 0.1, length(g));
      gl_FragColor = vec4(vC * led * (1.15 - 0.4 * d * d), 0.0); }`,
  );
  const lamps = new THREE.InstancedMesh(disc, lampMat, heads.length * 3);
  lamps.frustumCulled = false;
  const m = new THREE.Matrix4();
  heads.forEach((h, n) => {
    const s = Math.sin(h.yaw);
    const k = Math.cos(h.yaw);
    for (let r = 0; r < 3; r++) {
      m.makeRotationY(h.yaw).setPosition(h.x + s * 0.325, h.y + 3.3 - r * 0.32, h.z + k * 0.325);
      lamps.setMatrixAt(n * 3 + r, m);
      lamps.setColorAt(n * 3 + r, OFF[r]!);
    }
  });
  group.add(lamps);
  const shown: (Lamp | '')[] = heads.map(() => '');
  const updateSignals = (time: number): void => {
    let changed = false;
    heads.forEach((h, n) => {
      const now = signal(h.i, h.j, h.dir, time);
      if (now === shown[n]) return;
      shown[n] = now;
      changed = true;
      const on = [now === 'red' || now === 'ready', now === 'amber' || now === 'ready', now === 'green'];
      for (let r = 0; r < 3; r++) lamps.setColorAt(n * 3 + r, (on[r] ? ON : OFF)[r]!);
    });
    if (changed && lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
  };
  updateSignals(0);
  const reach = new Reach(group);
  if (far) reach.add(far);
  const update = (time: number, x: number, z: number): void => {
    updateSignals(time);
    reach.update(x, z);
  };
  return { group, parking, bays, pieces, update };
}
/** Containers in the harbour, painted and ribbed. */
function containers(t: Things): THREE.Group {
  const g = new GeoBuilder();
  g.box(0, 0, 0, 12.19, 2.56, 2.44);
  const tones = [[0.36, 0.06, 0.03], [0.03, 0.12, 0.27], [0.05, 0.2, 0.12], [0.5, 0.24, 0.03], [0.4, 0.4, 0.39], [0.2, 0.07, 0.1]].map(([r, gr, b]) => new THREE.Color(r, gr, b));
  const m = lit({
    key: 'container',
    rough: 0.55,
    surface: `{ float run = abs(G.x) > 0.5 ? vWPos.z : vWPos.x, px = fwidth(run), rib = sin(run * 22.0), show = smoothstep(0.12, 0.03, px) * step(abs(G.y), 0.5);
      color *= (1.0 - 0.22 * show * smoothstep(0.2, -0.6, rib)) * (0.75 + 0.45 * fbm(vWPos.xz * 0.5 + vWPos.y));
      color = mix(color, vec3(0.12, 0.05, 0.025), 0.7 * smoothstep(0.62, 0.8, fbm(vec2(run * 1.3, vWPos.y * 1.1) + 5.0)));
      N = normalize(G + (abs(G.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)) * cos(run * 22.0) * 0.4 * show); }`,
  });
  return scatter(g.build(), m, t.stacks.flatMap((s, i) => Array.from({ length: s.high }, (_, k) => ({ x: s.x, y: s.y + k * 2.58, z: s.z, yaw: 0, color: tones[(s.tone + k * 2 + i) % 6]! }))), { cell: 260 });
}
const ON = [new THREE.Color(9, 0.35, 0.12), new THREE.Color(9, 3.4, 0.2), new THREE.Color(0.25, 7.5, 2.6)];
const OFF = [new THREE.Color(0.05, 0.008, 0.006), new THREE.Color(0.05, 0.026, 0.006), new THREE.Color(0.006, 0.04, 0.02)];
