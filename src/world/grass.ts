import * as THREE from 'three';
import { SMALL } from '../core/layers.ts';
import { Rng } from '../core/rng.ts';
import type { ColliderMap } from './colliders.ts';
import { riverAt, RIVER, shoreAt, WATER } from './land.ts';
import { wood } from './lots.ts';
import { noise, NOISE_SEED } from './noise.ts';
import type { Outer } from './outer.ts';
import { LEAF, leafMaterial, PlantBuilder, type LeafSheet } from './trees.ts';

// Grass that stands up from the land outside the centre, with flowers in the meadows. Only the land round
// the car has any: a square of cells goes along with it, and a cell that falls out at the back comes in again
// at the front with what grows there.

/** Cells along one side of the square, and their size, m. */
const SIDE = 68;
const CELL = 2.1;
/** Where the grass thins out and ends, m from the eye. */
const FADE = [44, 68] as const;
const UP = new THREE.Vector3(0, 1, 0);
const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);

const hash = (i: number, j: number, n: number): number => {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(n + 7, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** A few tufts side by side, as one shape. `flowers`: how many of its stalks carry flowers. */
function patch(seed: number, tufts: number, size: number, spread: number, flowers: number): THREE.BufferGeometry {
  const g = new PlantBuilder();
  const rng = new Rng(seed);
  for (let t = 0; t < tufts; t++) {
    const [ox, oz] = t === 0 ? [0, 0] : [rng.range(-spread, spread), rng.range(-spread, spread)];
    const tall = size * rng.range(0.75, 1.2);
    const tile = t < flowers ? LEAF.lavender : LEAF.grass;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI + rng.range(-0.3, 0.3);
      const face = V(Math.cos(a), 0, Math.sin(a));
      const lean = V(Math.cos(a) * 0.25 * (i % 2 ? 1 : -1), 1, Math.sin(a) * 0.25 * (i % 2 ? 1 : -1)).normalize();
      g.card(V(ox + rng.range(-0.06, 0.06), -0.04, oz + rng.range(-0.06, 0.06)), lean, face, tall * rng.range(0.85, 1.1), tile, UP, 0.85, rng.range(0.62, 0.84), 0, 1.8);
    }
  }
  return g.build();
}

/** Open land where grass grows: how high it is there, and how thick the grass, down to 0.25 in the woods. */
export function openLand(o: Outer, solid: ColliderMap, x: number, z: number): { y: number; thick: number } | null {
  if (o.inCentre(x, z, 83)) return null;
  const land = o.ground(x, z);
  if (land < WATER + 1.5 || x - shoreAt(z) > -94 || Math.abs(z - riverAt(x)) - RIVER < 10) return null;
  // The container yard and the old town are paved.
  if (x > 230 && x < 910 && z > 711 && z < 1025) return null;
  if (Math.hypot((x + 400) / 215, (z - 880) / 140) < 1.05) return null;
  const f = o.footing(x, z, land + 0.4);
  if (f.road || f.base > land + 2.5) return null;
  const steep = Math.hypot(o.ground(x + 2, z) - o.ground(x - 2, z), o.ground(x, z + 2) - o.ground(x, z - 2)) / 4;
  if (steep > 0.33 || solid.solid(x, z, f.base + 0.3)) return null;
  // Little grows in the shade of the woods.
  return { y: f.base, thick: 1 - 0.75 * Math.min(1, Math.max(0, (wood(x, z) - 0.2) * 2.2)) };
}

export class Grass {
  readonly group = new THREE.Group();
  private readonly low: THREE.InstancedMesh;
  private readonly high: THREE.InstancedMesh;
  /** Which cell of the land each place in the square shows now. */
  private readonly held = new Int32Array(SIDE * SIDE * 2).fill(1 << 30);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly o: Outer;
  private readonly solid: ColliderMap;

  constructor(o: Outer, solid: ColliderMap, sheet: LeafSheet) {
    this.o = o;
    this.solid = solid;
    const material = leafMaterial(sheet, [0, ...FADE]);
    const make = (g: THREE.BufferGeometry): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(g, material, SIDE * SIDE);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.layers.set(SMALL); // not in the car's reflections
      const none = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < SIDE * SIDE; i++) mesh.setMatrixAt(i, none);
      this.group.add(mesh);
      return mesh;
    };
    this.low = make(patch(11, 4, 0.5, 0.75, 0));
    this.high = make(patch(23, 3, 0.95, 0.6, 1));
  }

  /** Brings the grass to where the eye is. */
  update(x: number, z: number): void {
    const [ci, cj] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    const half = SIDE >> 1;
    let changed = false;
    for (let b = cj - half; b < cj + half; b++)
      for (let a = ci - half; a < ci + half; a++) {
        const k = (((b % SIDE) + SIDE) % SIDE) * SIDE + (((a % SIDE) + SIDE) % SIDE);
        if (this.held[k * 2] === a && this.held[k * 2 + 1] === b) continue;
        this.held[k * 2] = a;
        this.held[k * 2 + 1] = b;
        changed = true;
        const px = (a + hash(a, b, 0)) * CELL;
        const pz = (b + hash(a, b, 1)) * CELL;
        const here = openLand(this.o, this.solid, px, pz);
        const grows = here && hash(a, b, 2) < here.thick;
        // Meadows with long grass and flowers lie in patches.
        const meadow = grows ? noise(px / 38, pz / 38, NOISE_SEED + 9) + 0.25 * (hash(a, b, 3) - 0.5) : 0;
        for (const [mesh, on, n] of [[this.low, !!grows, 4], [this.high, meadow > 0.56, 6]] as const) {
          if (on && here) {
            const size = 0.75 + 0.6 * hash(a, b, n);
            this.m.compose(this.p.set(px, here.y, pz), this.q.setFromAxisAngle(UP, hash(a, b, n + 1) * 6.283), this.s.set(size, size * (0.85 + 0.4 * hash(a, b, n + 2)), size));
          } else this.m.makeScale(0, 0, 0);
          mesh.setMatrixAt(k, this.m);
        }
      }
    if (changed) this.low.instanceMatrix.needsUpdate = this.high.instanceMatrix.needsUpdate = true;
  }
}
