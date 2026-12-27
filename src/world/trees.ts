import * as THREE from 'three';
import { SMALL } from '../core/layers.ts';
import { shared } from '../core/light.ts';
import { lit } from '../core/lit.ts';
import { Rng } from '../core/rng.ts';
import { CAST, shadowMaterial } from '../core/shadows.ts';
import { GeoBuilder } from './geometry.ts';
import { scatter, type Placement } from './scatter.ts';

// Trees grow from a trunk over limbs and branches to leafy twigs. A twig is a picture of real leaf
// shapes on a small bent card. Far trees use fewer, larger twigs; the two versions melt into each other.

export interface LeafSheet {
  c: THREE.Texture;
  n: THREE.Texture;
}
/** Place of each plant in the leaf sheet, 4 across and 2 down. */
export const LEAF = { plane: 0, lime: 2, box: 4, grass: 5, lavender: 6, laurel: 7 } as const;
const BARK = { none: 0, plane: 1, ridged: 2 } as const;

const UP = new THREE.Vector3(0, 1, 0);
const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Collects bark tubes and leaf cards into one mesh. */
export class PlantBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly out: number[] = [];
  private readonly leaf: number[] = [];
  private readonly idx: number[] = [];

  private put(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, o: THREE.Vector3, occ: number, tone: number, sway: number, bark: number): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.out.push(o.x, o.y, o.z);
    this.leaf.push(occ, tone, sway, bark);
    return this.pos.length / 3 - 1;
  }

  /** Round branch along a path, thinner towards its end. */
  tube(path: readonly THREE.Vector3[], r0: number, r1: number, sides: number, bark: number): void {
    let side = V(1, 0, 0);
    let last = -1;
    path.forEach((p, i) => {
      const d = (path[i + 1] ?? p).clone().sub(path[i - 1] ?? p).normalize();
      side = side.clone().addScaledVector(d, -side.dot(d)).normalize();
      const turn = V().crossVectors(d, side);
      const k = i / (path.length - 1);
      const r = r0 + (r1 - r0) * Math.pow(k, 0.8);
      let first = -1;
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(turn, Math.sin(a));
        const v = this.put(p.clone().addScaledVector(n, r), n, j / sides, p.y, n, 0.75, 1, 0, bark);
        if (j === 0) first = v;
      }
      if (last >= 0) for (let j = 0; j < sides; j++) this.idx.push(last + j, last + j + 1, first + j + 1, last + j, first + j + 1, first + j);
      last = first;
    });
  }

  /** Leafy twig that starts at `p` and grows along `d`; `n` is the light side of the crown there. */
  card(p: THREE.Vector3, d: THREE.Vector3, face: THREE.Vector3, size: number, tile: number, n: THREE.Vector3, occ: number, tone: number, bend: number, sway = 1): void {
    const s = V().crossVectors(d, face).normalize();
    const o = V().crossVectors(s, d).normalize();
    const [cx, cy] = [tile % 4, Math.floor(tile / 4)];
    const steps = bend > 0 ? 2 : 1;
    let last: [number, number] | null = null;
    const at = p.clone();
    const dir = d.clone();
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      if (i > 0) {
        at.addScaledVector(dir, size / steps);
        dir.addScaledVector(UP, -bend).normalize();
      }
      const v = (cy + 1 - k * 0.985 - 0.006) / 2;
      const row: [number, number] = [
        this.put(at.clone().addScaledVector(s, -size / 2), n, (cx + 0.006) / 4, v, o, occ, tone, sway * k, BARK.none),
        this.put(at.clone().addScaledVector(s, size / 2), n, (cx + 0.994) / 4, v, o, occ, tone, sway * k, BARK.none),
      ];
      if (last) this.idx.push(last[0], last[1], row[1], last[0], row[1], row[0]);
      last = row;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aOut', new THREE.Float32BufferAttribute(this.out, 3));
    g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.leaf, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

interface Shape {
  height: number;
  /** Height of the lowest limb. */
  clear: number;
  radius: number;
  trunk: number;
  limbs: number;
  tile: number;
  twig: number;
  bark: number;
  /** How far down the crown is widest, 0 at the bottom. */
  belly: number;
  droop: number;
}
/** Trees by kind of place; `Placement.color` tints them. */
const SHAPES: readonly Shape[] = [
  { height: 10.6, clear: 3.3, radius: 3.6, trunk: 0.2, limbs: 12, tile: LEAF.plane, twig: 0.98, bark: BARK.plane, belly: 0.42, droop: 0.3 },
  { height: 9.4, clear: 3.0, radius: 3.2, trunk: 0.18, limbs: 11, tile: LEAF.plane, twig: 0.94, bark: BARK.plane, belly: 0.5, droop: 0.32 },
  { height: 8.8, clear: 2.6, radius: 2.5, trunk: 0.15, limbs: 12, tile: LEAF.lime, twig: 0.86, bark: BARK.ridged, belly: 0.3, droop: 0.24 },
  { height: 7.4, clear: 2.4, radius: 2.3, trunk: 0.13, limbs: 11, tile: LEAF.lime, twig: 0.84, bark: BARK.ridged, belly: 0.38, droop: 0.22 },
];
export const CROWN = SHAPES.map((s) => s.radius);

function grow(s: Shape, seed: number): { near: THREE.BufferGeometry; far: THREE.BufferGeometry } {
  const near = new PlantBuilder();
  const far = new PlantBuilder();
  const rng = new Rng(seed);
  const top = s.height * 0.9;
  const mid = V(0, s.clear + (s.height - s.clear) * 0.48, 0);
  const half = V(s.radius, (s.height - s.clear) * 0.56, s.radius);
  // Trunk, a little crooked, wider at the foot.
  const lean = [rng.range(-0.25, 0.25), rng.range(-0.25, 0.25)] as const;
  const spine = (k: number): THREE.Vector3 => V(lean[0] * k * k + 0.05 * Math.sin(k * 9 + seed), k * top, lean[1] * k * k + 0.05 * Math.sin(k * 7 + seed * 2));
  const trunk = Array.from({ length: 9 }, (_, i) => spine(i / 8));
  near.tube([V(0, -0.1, 0), V(0, 0.12, 0), spine(0.05)], s.trunk * 1.5, s.trunk * 1.02, 10, s.bark);
  near.tube(trunk.slice(0), s.trunk, 0.03, 10, s.bark);
  far.tube([V(0, -0.1, 0), spine(0.3), spine(0.65), spine(1)], s.trunk * 1.1, 0.03, 5, s.bark);

  let count = 0;
  const twig = (p: THREE.Vector3, d: THREE.Vector3, size: number): void => {
    const e = p.clone().addScaledVector(d, size * 0.5).sub(mid).divide(half);
    const depth = Math.min(1, e.length());
    const n = p.clone().addScaledVector(d, size * 0.5).sub(mid).divide(half).normalize().multiplyScalar(0.8).add(V(0, 0.4, 0)).normalize();
    const face = V(rng.range(-0.75, 0.75), 1, rng.range(-0.75, 0.75)).addScaledVector(n, 0.5).normalize();
    const occ = (0.34 + 0.66 * Math.pow(depth, 1.6)) * (0.72 + 0.28 * THREE.MathUtils.clamp(e.y * 0.6 + 0.5, 0, 1));
    const tone = rng.range(0.82, 1.16);
    const tile = s.tile + rng.int(0, 1);
    near.card(p, d, face, size, tile, n, occ, tone, s.droop * rng.range(0.5, 1.4));
    if (count++ % 4 === 0) far.card(p.clone().addScaledVector(d, -size * 0.35), d, face, size * 1.95, tile, n, Math.min(1, occ * 1.08), tone, 0);
  };
  const bend = (from: THREE.Vector3, dir: THREE.Vector3, len: number, parts: number, rise: number): THREE.Vector3[] => {
    const path = [from.clone()];
    const d = dir.clone();
    for (let i = 0; i < parts; i++) {
      d.add(V(rng.range(-0.16, 0.16), rise + rng.range(-0.08, 0.08), rng.range(-0.16, 0.16))).normalize();
      path.push(path[path.length - 1]!.clone().addScaledVector(d, len / parts));
    }
    return path;
  };
  const along = (path: readonly THREE.Vector3[], k: number): [THREE.Vector3, THREE.Vector3] => {
    const f = Math.min(path.length - 1.001, k * (path.length - 1));
    const i = Math.floor(f);
    return [path[i]!.clone().lerp(path[i + 1]!, f - i), path[i + 1]!.clone().sub(path[i]!).normalize()];
  };
  const leafy = (path: readonly THREE.Vector3[], from: number, n: number, size: number): void => {
    for (let i = 0; i < n; i++) {
      const k = from + (1 - from) * ((i + 0.6) / n);
      const [p, d] = along(path, k);
      const side = V().crossVectors(d, UP).normalize().multiplyScalar(i % 2 ? 1 : -1);
      twig(p, d.multiplyScalar(0.75).addScaledVector(side, i === n - 1 ? 0.1 : rng.range(0.4, 1.0)).add(V(0, rng.range(-0.1, 0.45), 0)).normalize(), size * rng.range(0.82, 1.12));
    }
  };
  for (let i = 0; i < s.limbs; i++) {
    const k = i / (s.limbs - 1);
    const h = s.clear + (top * 0.94 - s.clear) * Math.pow(k, 0.9);
    const profile = k < s.belly ? 0.72 + 0.28 * Math.sin((k / s.belly) * (Math.PI / 2)) : Math.pow(1 - (k - s.belly) / (1 - s.belly) * 0.82, 0.75);
    const len = s.radius * profile * rng.range(0.86, 1.08);
    const a = i * 2.39996 + rng.range(-0.3, 0.3);
    const pitch = THREE.MathUtils.lerp(0.32, 1.15, k) + rng.range(-0.1, 0.1);
    const dir = V(Math.cos(a) * Math.cos(pitch), Math.sin(pitch), Math.sin(a) * Math.cos(pitch));
    const from = spine(h / top);
    const limb = bend(from, dir, len, 4, 0.05);
    const r = s.trunk * (0.42 - 0.2 * k);
    near.tube(limb, r, 0.014, 6, s.bark);
    if (i % 2 === 0) far.tube([limb[0]!, limb[4]!], r, 0.02, 3, s.bark);
    leafy(limb, 0.45, 5, s.twig);
    const subs = 5;
    for (let j = 0; j < subs; j++) {
      const t = 0.22 + 0.68 * (j / (subs - 1));
      const [p, d] = along(limb, t);
      const side = V().crossVectors(d, UP).normalize().multiplyScalar(j % 2 ? 1 : -1);
      const go = d.multiplyScalar(0.7).addScaledVector(side, rng.range(0.55, 0.95)).add(V(0, rng.range(-0.15, 0.6), 0)).normalize();
      const branch = bend(p, go, len * rng.range(0.3, 0.5) * (1.1 - 0.4 * t), 2, 0.06);
      near.tube(branch, r * 0.42, 0.008, 4, s.bark);
      leafy(branch, 0.2, 5, s.twig);
    }
  }
  leafy([spine(0.78), spine(1), spine(1).add(V(0, s.height - top, 0))], 0.1, 12, s.twig);
  // Twigs all round close the gaps between the limbs.
  const more = Math.round(s.radius * s.radius * 17);
  for (let i = 0; i < more; i++) {
    const y = 1 - ((i + 0.5) / more) * 1.72;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.39996 + rng.range(-0.4, 0.4);
    const n = V(Math.cos(a) * r, y, Math.sin(a) * r);
    const d = n.clone().add(V(rng.range(-0.7, 0.7), rng.range(-0.1, 0.7), rng.range(-0.7, 0.7))).normalize();
    const size = s.twig * rng.range(0.72, 1);
    const out = rng.range(0.66, 0.92) * (0.93 + 0.1 * Math.sin(a * 3 + seed) + 0.06 * Math.sin(y * 9 + seed));
    twig(n.multiply(half).multiplyScalar(out).add(mid).addScaledVector(d, -size * 0.45), d, size);
  }
  return { near: near.build(), far: far.build() };
}

const SWAY = /* glsl */ `
  vec3 root = toWorld[3].xyz;
  float ph = dot(root.xz, vec2(0.13, 0.17)), lean = sin(uTime * 0.83 + ph) * 0.6 + sin(uTime * 1.9 + ph * 1.7) * 0.4;
  transformed.xz += lean * 0.0011 * position.y * position.y * vec2(0.8, 0.5);
  transformed += aOut * aLeaf.z * 0.035 * sin(uTime * 3.1 + position.x * 4.0 + position.z * 5.0 + ph);`;
const MOVE = /* glsl */ `${SWAY}
  float away = distance(root.xz, uEye.xz), fade = smoothstep(uLod.y, uLod.z, away);
  if (uPlain > 0.5) fade = uLod.x; // the car mirrors simple trees only
  if (uLod.x < 0.5 ? fade >= 1.0 : fade <= 0.0) transformed = vec3(0.0);`;

const ALPHA = /* glsl */ `
  float leafLod(vec2 u){ vec2 a = dFdx(u) * vec2(2048.0, 1024.0), b = dFdy(u) * vec2(2048.0, 1024.0); return max(0.5 * log2(max(dot(a, a), dot(b, b))), 0.0); }
  // Leaves would thin out in the distance, where the picture is averaged; this keeps them full.
  float leafAlpha(vec2 u, float lod){ return texture2D(uLeaves, u).a * (1.0 + 0.3 * lod); }`;

/** Material for everything with leaves. `lod` is 0 (shown near) or 1 (shown far), and where the change starts and ends, m. */
export function leafMaterial(sheet: LeafSheet, lod: readonly [number, number, number], lift = 0.1): THREE.ShaderMaterial {
  const uniforms = { uLeaves: { value: sheet.c }, uLeavesN: { value: sheet.n }, uLod: { value: new THREE.Vector3(...lod) }, uEye: shared.uEye, uLift: { value: lift } };
  const m = lit({
    key: 'leaves',
    leaf: true,
    rough: 0.55,
    uniforms,
    vertexPars: 'attribute vec3 aOut; attribute vec4 aLeaf; uniform vec3 uLod, uEye; uniform float uPlain; varying vec2 vAt; varying vec3 vOut; varying vec4 vLeaf; varying float vFade;',
    vertexMain: `vAt = uv; vLeaf = aLeaf; ${MOVE} vFade = fade; vOut = mat3(toWorld) * aOut;`,
    fragmentPars: `varying vec2 vAt; varying vec3 vOut; varying vec4 vLeaf; varying float vFade; uniform sampler2D uLeaves, uLeavesN; uniform vec3 uLod, uEye; uniform float uLift; ${ALPHA}`,
    surface: /* glsl */ `
    {
      float dice = ign(gl_FragCoord.xy + uFrame * 5.588238);
      if (uLod.x < 0.5 ? dice < vFade : dice >= vFade) discard;
      occ = vLeaf.x;
      if (vLeaf.w > 0.5) {
        vec2 q = vec2(vWPos.x * 0.8 + vWPos.z, vWPos.y);
        float big = vnoise(q * vec2(15.0, 7.0) + 2.0 * vnoise(q * 9.0)), small = fbm(q * vec2(23.0, 7.0));
        if (vLeaf.w < 1.5) {
          // Plane trees shed their bark in patches.
          color = mix(vec3(0.2, 0.185, 0.135), vec3(0.37, 0.345, 0.265), smoothstep(0.44, 0.5, big));
          color = mix(color, vec3(0.135, 0.11, 0.08), smoothstep(0.62, 0.68, vnoise(q * vec2(19.0, 8.0) + 7.0)));
          color *= 0.8 + 0.4 * small;
        } else color = vec3(0.17, 0.135, 0.1) * (0.35 + 1.25 * smoothstep(0.2, 0.75, fbm(q * vec2(17.0, 2.2))));
        rough = 0.92; N = G; f0 = vec3(0.02);
      } else {
        // Far away a twig is finer than a pixel: grain lets the sky through it as real leaves do.
        float lod = leafLod(vAt), airy = uGrain * smoothstep(0.6, 2.2, lod);
        vec3 o = normalize(vOut), crown = normalize(vWN);
        // A twig seen from its edge would be a streak; it gives way to its neighbours.
        float thinning = smoothstep(0.42, 0.1, abs(dot(o, V)));
        if (leafAlpha(vAt, lod * (1.0 - 0.45 * airy)) < mix(0.5, 0.12 + 0.86 * fract(dice + vLeaf.y * 7.0), max(airy, uGrain * step(0.01, thinning))) + thinning * 0.8) discard;
        vec3 t = texture2D(uLeaves, vAt).rgb;
        color *= t * vec3(0.5, 0.44, 0.4) * vLeaf.y;
        vec2 sl = texture2D(uLeavesN, vAt).xy * 2.0 - 1.0;
        if (dot(o, V) < 0.0) o = -o;
        // Each leaf tilts its own way, the crown as a whole is round.
        N = normalize(o * 0.3 + crown * 0.85 + vec3(sl.x, 0.0, sl.y) * 0.95);
        // Far away a pixel holds many leaves that face all ways, so together they hardly shine.
        thin = 0.8; f0 = vec3(0.018); rough = mix(0.52, 0.95, smoothstep(0.0, 2.2, lod));
        // Twigs deep inside the crown get little sun. Shadow pictures are too coarse for that far away.
        lift = max(uLift, 0.012 * distance(uEye, vWPos)); sunK = mix(0.3, 1.0, smoothstep(0.45, 0.9, vLeaf.x));
      }
    }`,
    options: { side: THREE.DoubleSide },
  });
  m.userData['shadow'] = shadowMaterial(
    'shadow-leaves',
    { ...uniforms },
    `varying vec2 vAt; varying float vBark; uniform sampler2D uLeaves; ${ALPHA}`,
    'attribute vec3 aOut; attribute vec4 aLeaf; uniform vec3 uLod, uEye; varying vec2 vAt; varying float vBark;',
    `vAt = uv; vBark = aLeaf.w; ${SWAY}`,
    'if (vBark < 0.5 && leafAlpha(vAt, leafLod(vAt)) < 0.5) discard;',
  );
  return m;
}

export interface Tree extends Placement {
  shape: number;
}
const SWITCH = [78, 94] as const;

/** `reach`: how far away the trees are still drawn at all, m. */
export function buildTrees(trees: readonly Tree[], sheet: LeafSheet, reach = 0): THREE.Group {
  const group = new THREE.Group();
  const mNear = leafMaterial(sheet, [0, ...SWITCH]);
  const mFar = leafMaterial(sheet, [1, ...SWITCH]);
  SHAPES.forEach((s, k) => {
    const mine = trees.filter((t) => t.shape === k);
    if (mine.length === 0) return;
    const g = grow(s, k * 17 + 3);
    const near = scatter(g.near, mNear, mine, { cell: 110, reach: SWITCH[1] });
    const far = scatter(g.far, mFar, mine, { cell: reach ? 200 : 260, reach });
    // The near shadow pictures show the detailed trees, the far ones the simple trees.
    for (const m of near.children) {
      m.userData['cast'] = { layer: CAST.near };
      m.layers.set(SMALL); // not in the car's reflections
    }
    for (const m of far.children) m.userData['cast'] = { layer: CAST.far };
    group.add(near, far);
  });
  return group;
}

/** Round bush of leaf cards. */
export function bush(tile: number, cards: number, size: number, half: readonly [number, number, number], seed: number): THREE.BufferGeometry {
  const g = new PlantBuilder();
  const rng = new Rng(seed);
  for (let i = 0; i < cards; i++) {
    const y = 1 - ((i + 0.5) / cards) * 1.7;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.39996;
    const n = V(Math.cos(a) * r, y, Math.sin(a) * r);
    const p = V(n.x * half[0] * 0.62, half[1] * (1 + n.y * 0.62), n.z * half[2] * 0.62);
    const d = n.clone().add(V(rng.range(-0.5, 0.5), rng.range(0, 0.7), rng.range(-0.5, 0.5))).normalize();
    g.card(p, d, V(rng.range(-1, 1), rng.range(-0.3, 1), rng.range(-1, 1)).normalize(), size * rng.range(0.8, 1.15), tile, n.clone().add(V(0, 0.4, 0)).normalize(), 0.55 + 0.45 * Math.max(0, n.y * 0.5 + 0.5), rng.range(0.85, 1.12), 0, 0.4);
  }
  return g.build();
}

/** Clipped hedge, 2 m of it along x: a solid block with a picture of leaves, and sprigs that stick out of it. */
const HEDGE = { L: 2, H: 0.7, W: 0.6 } as const;
export function hedge(sheetTile: number, seed: number): THREE.BufferGeometry {
  const g = new PlantBuilder();
  const rng = new Rng(seed);
  const { L, H, W } = HEDGE;
  const put = (x: number, y: number, z: number, n: THREE.Vector3): void => {
    const d = n.clone().multiplyScalar(0.5).add(V(rng.range(-0.8, 0.8), rng.range(0.2, 0.9), rng.range(-0.8, 0.8))).normalize();
    const p = V(x, y, z).addScaledVector(d, -0.17);
    g.card(p, d, n.clone().add(V(rng.range(-0.4, 0.4), rng.range(-0.4, 0.4), rng.range(-0.4, 0.4))).normalize(), rng.range(0.17, 0.24), sheetTile, n.clone().add(V(0, 0.35, 0)).normalize(), 0.55 + 0.45 * (y / H), rng.range(0.85, 1.15), 0, 0.12);
  };
  for (let i = 0; i < 13; i++)
    for (const s of [-1, 1]) {
      put(-L / 2 + (L * (i + rng.next())) / 13, H - 0.01, (s * W) / 2, V(0, 0.7, s * 0.7).normalize());
      put(-L / 2 + (L * (i + rng.next())) / 13, rng.range(0.15, H - 0.08), (s * W) / 2, V(0, 0, s));
    }
  for (let i = 0; i < 14; i++) put(-L / 2 + (L * (i + rng.next())) / 14, H, rng.range(-W / 2, W / 2) * 0.8, V(0, 1, 0));
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) put((s * L) / 2, rng.range(0.15, H), rng.range(-W / 2, W / 2), V(s, 0, 0));
  return g.build();
}
export function hedgeCore(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.box(0, 0, 0, HEDGE.L, HEDGE.H, HEDGE.W);
  return g.build();
}
/** Three layers of leaves, one behind the other, on the faces of the block. */
export function hedgeMaterial(sheet: LeafSheet): THREE.ShaderMaterial {
  return lit({
    key: 'hedge',
    rough: 0.6,
    uniforms: { uLeaves: { value: sheet.c }, uLeavesN: { value: sheet.n } },
    fragmentPars: 'uniform sampler2D uLeaves, uLeavesN;',
    surface: /* glsl */ `
    {
      bool top = G.y > 0.5; vec3 T = abs(G.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), B = top ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      vec2 q = vec2(dot(vWPos, T), dot(vWPos, B)), go = vec2(dot(-V, T), dot(-V, B)) / max(dot(V, G), 0.25);
      vec2 fw = fwidth(q); float px = max(sqrt(fw.x * fw.y) * 1.2, 1e-4), lod = clamp(log2(px * 512.0 / 0.4), 0.0, 6.0), shown = 0.0;
      vec3 c = vec3(0.004, 0.007, 0.002), n = vec3(0.0);
      for (int i = 0; i < 4; i++) {
        float k = float(i); vec2 m = (q + go * k * 0.022) / (0.4 - 0.02 * k) + vec2(0.37, 0.71) * k, id = floor(m), f = m - id; vec3 h = hash23(id + k * 17.0);
        if (h.x > 0.5) f.x = 1.0 - f.x;
        if (top && h.y > 0.5) f = f.yx;
        vec2 u = vec2(${LEAF.box % 4}.0 + 0.08 + 0.84 * f.x, ${Math.floor(LEAF.box / 4) + 1}.0 - 0.14 - 0.62 * f.y) / vec2(4.0, 2.0);
        vec4 t = textureLod(uLeaves, u, lod); float a = smoothstep(0.35, 0.6, t.a + 0.1 * lod) * (1.0 - shown);
        c += t.rgb * a * (1.0 - 0.27 * k) * (0.8 + 0.4 * h.z); n += vec3(textureLod(uLeavesN, u, lod).xy * 2.0 - 1.0, 0.0) * a; shown += a;
        if (shown > 0.97) break;
      }
      color *= c * vec3(0.6, 0.55, 0.5);
      N = normalize(G + (T * n.x + B * n.y) * 0.9 + vec3(0.0, 0.25, 0.0));
      occ = 0.45 + 0.55 * smoothstep(0.0, 0.6, vWPos.y - 0.15); f0 = vec3(0.018); rough = mix(0.7, 0.95, smoothstep(0.0, 2.0, lod));
    }`,
  });
}

/** Tuft of upright leaves or flowers. */
export function tuft(tile: number, size: number, seed: number): THREE.BufferGeometry {
  const g = new PlantBuilder();
  const rng = new Rng(seed);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI + rng.range(-0.2, 0.2);
    const face = V(Math.cos(a), 0, Math.sin(a));
    const lean = V(Math.cos(a) * 0.22 * (i % 2 ? 1 : -1), 1, Math.sin(a) * 0.22 * (i % 2 ? 1 : -1)).normalize();
    g.card(V(rng.range(-0.08, 0.08), -0.03, rng.range(-0.08, 0.08)), lean, face, size * rng.range(0.85, 1.1), tile, UP, 0.8, rng.range(0.55, 0.75), 0, 1.6);
  }
  return g.build();
}
