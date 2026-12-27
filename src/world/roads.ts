import * as THREE from 'three';
import { groundUniforms, LAND, LAND_PHOTOS, type GroundPhotos } from './ground.ts';
import { PHOTOS, type Surfaces } from './surfaces.ts';
import type { Plan } from '../core/bake.ts';
import { lit, solid } from '../core/lit.ts';
import type { ColliderMap } from './colliders.ts';
import { GeoBuilder, inset, rectOutline } from './geometry.ts';
import { BAYS, CORNER, CROSSING, KERB_H, LANE_W, MEDIAN_HALF, STOP_LINE, type CityLayout, type Road } from './layout.ts';

/** Colour, and slope with roughness. */
export interface Photo {
  c: THREE.Texture;
  n: THREE.Texture;
}
export interface GroundTextures {
  /** Photos of open ground, in layers. */
  land: GroundPhotos;
  asphalt: Photo;
  paving: Photo;
  grass: Photo;
  photos: Surfaces;
}

/** How far roads run on beyond the last junction, up to the barriers. */
export const STUB = 70;

/** Materials of everything on the ground, for the centre and for what lies outside it. */
export interface GroundMaterials {
  road: THREE.Material;
  paving: THREE.Material;
  kerb: THREE.Material;
  grass: THREE.Material;
}
export const groundMaterials = (t: GroundTextures): GroundMaterials => ({ road: roadMaterial(t), paving: pavingMaterial(t), kerb: kerbMaterial(), grass: grassMaterial(t) });

/** `open`: streets that go on outside, as "axis,index,end". */
export function buildRoads(c: CityLayout, mat: GroundMaterials, colliders: ColliderMap, plan: Plan, open: ReadonlySet<string>): THREE.Group {
  const group = new THREE.Group();
  const g = new GeoBuilder();
  // aRoad: metres left of the middle, metres along the piece, its length, and its kind. At a junction:
  // metres from its middle both ways, half its size along x, and 2 plus half its size along z / 1000.
  const patch = (x0: number, z0: number, x1: number, z1: number, at: (x: number, z: number) => [number, number, number, number]) => {
    const p = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]].map(([x, z]) => {
      const k = g.vertex(x as number, 0, z as number, 0, 1, 0, x, z);
      g.attr('aRoad', 4, ...at(x as number, z as number));
      return k;
    });
    g.quad(p[0] as number, p[1] as number, p[2] as number, p[3] as number);
  };
  const run = (r: Road, cross: readonly Road[]): void => {
    const kind = r.kind === 'avenue' ? 0 : 1;
    const piece = (s0: number, s1: number, k: number): void => {
      if (r.axis === 'z')
        patch(r.pos - r.half, s0, r.pos + r.half, s1, (x, z) => [x - r.pos, z - s0, s1 - s0, k]);
      else patch(s0, r.pos - r.half, s1, r.pos + r.half, (x, z) => [-(z - r.pos), x - s0, s1 - s0, k]);
    };
    cross.forEach((a, i) => {
      const b = cross[i + 1];
      if (b) piece(a.pos + a.half + CORNER, b.pos - b.half - CORNER, kind);
    });
    const a = cross[0] as Road;
    const b = cross[cross.length - 1] as Road;
    if (!open.has(`${r.axis},${String(r.index)},0`)) piece(a.pos - a.half - CORNER - STUB, a.pos - a.half - CORNER, kind + 4);
    if (!open.has(`${r.axis},${String(r.index)},1`)) piece(b.pos + b.half + CORNER, b.pos + b.half + CORNER + STUB, kind + 4);
  };
  for (const r of c.xRoads) run(r, c.zRoads);
  for (const r of c.zRoads) run(r, c.xRoads);
  for (const a of c.xRoads)
    for (const b of c.zRoads) {
      const hx = a.half + CORNER;
      const hz = b.half + CORNER;
      patch(a.pos - hx, b.pos - hz, a.pos + hx, b.pos + hz, (x, z) => [x - a.pos, z - b.pos, hx, 2 + hz / 1000]);
    }
  group.add(new THREE.Mesh(g.build(), mat.road));

  // --- Pavements: a slab per block with a stone kerb, and planted islands along the avenues.
  const walk = new GeoBuilder();
  const kerb = new GeoBuilder();
  const green = new GeoBuilder();
  const stone = (v: number): void => {
    kerb.color = [v, v * 0.99, v * 0.96];
  };
  for (const b of c.blocks) {
    const { x0, z0, x1, z1 } = b.rect;
    const edge = rectOutline(x0, z0, x1, z1, CORNER, 8);
    const inner = inset(edge, 0.32);
    stone(0.4);
    kerb.skirt(edge, -0.02, KERB_H);
    kerb.ring(edge, inner, KERB_H);
    walk.cap(inner, KERB_H);
    plan.top(edge, KERB_H, [0.3, 0.29, 0.27]);
    if (b.use === 'park') {
      const lawn = rectOutline(x0 + b.walk.x0, z0 + b.walk.z0, x1 - b.walk.x1, z1 - b.walk.z1, 3);
      stone(0.36);
      kerb.skirt(lawn, KERB_H, KERB_H + 0.12);
      kerb.ring(lawn, inset(lawn, 0.2), KERB_H + 0.12);
      green.cap(inset(lawn, 0.2), KERB_H + 0.1);
      plan.top(lawn, KERB_H + 0.12, LAWN);
    }
  }
  const island = (r: Road, cross: readonly Road[]): void => {
    if (r.kind !== 'avenue') return;
    cross.forEach((a, i) => {
      const b = cross[i + 1];
      if (!b) return;
      const s0 = a.pos + a.half + CORNER + 4.5;
      const s1 = b.pos - b.half - CORNER - 4.5;
      const w = MEDIAN_HALF - 0.15;
      const o =
        r.axis === 'z'
          ? rectOutline(r.pos - w, s0, r.pos + w, s1, w * 0.95, 6)
          : rectOutline(s0, r.pos - w, s1, r.pos + w, w * 0.95, 6);
      stone(0.4);
      kerb.skirt(o, -0.02, KERB_H + 0.03);
      const n = inset(o, 0.26);
      kerb.ring(o, n, KERB_H + 0.03);
      green.cap(n, KERB_H + 0.02);
      plan.top(n, KERB_H + 0.03, LAWN);
    });
  };
  for (const r of c.xRoads) island(r, c.zRoads);
  for (const r of c.zRoads) island(r, c.xRoads);

  // --- Studded slabs where people cross.
  walk.color = [0.56, 0.42, 0.2];
  const mid = (CROSSING.from + CROSSING.to) / 2;
  const wide = CROSSING.to - CROSSING.from;
  const studs = (r: Road, cross: readonly Road[]): void => {
    for (const a of cross)
      for (const side of [-1, 1])
        for (const end of [-1, 1]) {
          const along = a.pos + end * (a.half + CORNER + mid);
          const across = r.pos + side * (r.half + 0.32 + 0.6);
          const [x, z, w, d] = r.axis === 'z' ? [across, along, 1.2, wide] : [along, across, wide, 1.2];
          walk.cap(rectOutline(x - w / 2, z - d / 2, x + w / 2, z + d / 2), KERB_H + 0.004);
        }
  };
  for (const r of c.xRoads) studs(r, c.zRoads);
  for (const r of c.zRoads) studs(r, c.xRoads);

  // --- Concrete barriers where the city ends.
  stone(0.5);
  const block = (x: number, z: number, along: 'x' | 'z', half: number): void => {
    for (let s = -half; s < half - 0.1; s += 2) {
      const bx = along === 'x' ? x + s + 1 : x;
      const bz = along === 'x' ? z : z + s + 1;
      const w = along === 'x' ? 1.94 : 0.6;
      const d = along === 'x' ? 0.6 : 1.94;
      kerb.box(bx, 0, bz, w, 0.3, d);
      kerb.box(bx, 0.3, bz, along === 'x' ? w : 0.3, 0.55, along === 'x' ? 0.3 : d);
    }
    const hw = along === 'x' ? half : 0.3;
    const hd = along === 'x' ? 0.3 : half;
    colliders.add({ kind: 'poly', points: rectOutline(x - hw, z - hd, x + hw, z + hd) });
  };
  for (const r of c.xRoads)
    for (const [z, end] of [[c.bounds.z0 - CORNER - 14, 0], [c.bounds.z1 + CORNER + 14, 1]] as const) if (!open.has(`z,${String(r.index)},${String(end)}`)) block(r.pos, z, 'x', r.half);
  for (const r of c.zRoads)
    for (const [x, end] of [[c.bounds.x0 - CORNER - 14, 0], [c.bounds.x1 + CORNER + 14, 1]] as const) if (!open.has(`x,${String(r.index)},${String(end)}`)) block(x, r.pos, 'z', r.half);

  const add = (b: GeoBuilder, m: THREE.Material, cast = false): void => {
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = cast;
    group.add(mesh);
  };
  add(walk, mat.paving);
  add(kerb, mat.kerb, true);
  add(green, mat.grass);

  // Dark ground under everything, so no gap ever shows the sky.
  const { x0, x1, z0, z1 } = c.bounds;
  const base = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + 180, z1 - z0 + 180).rotateX(-Math.PI / 2), solid(0x4c4e50, 0.95));
  base.position.set((x0 + x1) / 2, -0.06, (z0 + z1) / 2);
  group.add(base);
  return group;
}
export const LAWN = [0.07, 0.11, 0.035] as const;

function kerbMaterial(): THREE.ShaderMaterial {
  return lit({
      key: 'kerb',
      wet: true,
      vertexColors: true,
      rough: 0.85,
      // Upright faces have their height over the road in their second texture coordinate.
      vertexPars: 'varying float vUp;',
      vertexMain: 'vUp = normal.y > 0.5 ? 1.0 : uv.y;',
      fragmentPars: 'varying float vUp;',
      surface: /* glsl */ `
      float seam = min(abs(fract(vWPos.x) - 0.5), abs(fract(vWPos.z) - 0.5)), low = smoothstep(0.1, 0.0, vUp);
      vec2 stone = floor(vWPos.xz + 0.5);
      color *= (0.6 + 0.45 * fbm(vWPos.xz * 1.9 + vWPos.y * 3.0)) * (0.84 + 0.32 * hash21(stone)) * (0.86 + 0.28 * vnoise((vWPos.xz + vWPos.y) * 120.0)) * (1.0 - 0.5 * smoothstep(0.012, 0.004, seam)) * (1.0 - 0.35 * low);
      occ = 1.0 - 0.4 * low;`,
  });
}

const n = (v: number): string => v.toFixed(3);
const BAND = /* glsl */ `
float band(float v, float c, float hw, float f){ return clamp((hw - abs(v - c)) / max(f, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, 2.0 * hw / max(f, 1e-4)); }
// Slope of a ground photo in the world, from a picture whose rows run along +z.
vec2 slopeOf(vec3 t){ return (t.xy * 2.0 - 1.0) * vec2(1.0, -1.0); }`;

function roadMaterial(t: GroundTextures): THREE.ShaderMaterial {
  return lit({
    key: 'road',
    wet: true,
    rough: 0.9,
    uniforms: { uA: { value: t.asphalt.c }, uAN: { value: t.asphalt.n }, uLayers: { value: t.photos.c }, uLayersN: { value: t.photos.n }, ...groundUniforms(t.land) },
    vertexPars: 'attribute vec4 aRoad; varying vec3 vRoad; flat varying float vKind;',
    vertexMain: 'vRoad = aRoad.xyz; vKind = aRoad.w;',
    fragmentPars: /* glsl */ `
      varying vec3 vRoad; flat varying float vKind;
      uniform sampler2D uA, uAN;
      ${BAND} ${PHOTOS} ${LAND_PHOTOS}
      float boxed(vec2 p, vec2 c, vec2 h){ vec2 d = abs(p - c) - h; return max(d.x, d.y); }
      // Distance to a crack that wanders across the road (along q.x), one in every cell of q.y; z of the hash decides how many there are.
      float crack(vec2 q, float cell, float seed, float keep){
        float c = floor(q.y / cell); vec3 h = hash23(vec2(c + 0.5, seed));
        if (h.z > keep) return 9.0;
        float y = (c + 0.25 + 0.5 * h.x) * cell + (vnoise(vec2(q.x * 0.5, c * 3.7 + seed)) - 0.5) * 0.36 * cell + (vnoise(vec2(q.x * 2.9, c + seed)) - 0.5) * 0.2 + (vnoise(vec2(q.x * 11.0, c - seed)) - 0.5) * 0.05;
        // It starts somewhere and ends somewhere, getting thinner.
        return abs(q.y - y) + 0.05 * smoothstep(0.75, 1.0, abs(q.x - (h.y - 0.5) * 9.0) / (2.5 + 5.0 * fract(h.y * 7.3)));
      }
      // Arrow on the road, 4.4 m long: straight on, with a branch to the side (+1 or -1).
      float arrow(vec2 p, float side){
        float d = boxed(p, vec2(0.0, 1.5), vec2(0.07, 1.5));
        d = min(d, max(max(3.0 - p.y, p.y - 4.4), (abs(p.x) - 0.36 * (4.4 - p.y) / 1.4) * 0.9));
        vec2 q = vec2(p.x * side, p.y);
        d = min(d, boxed(q, vec2(0.26, 1.72), vec2(0.26, 0.09)));
        return min(d, max(max(0.52 - q.x, q.x - 1.02), (abs(q.y - 1.72) - 0.62 * (1.02 - q.x)) * 0.8));
      }`,
    surface: /* glsl */ `
    {
      vec2 w = vWPos.xz;
      const mat2 R = mat2(0.8, -0.6, 0.6, 0.8);
      float big = fbm(w * 0.035), mid = fbm(w * 0.4), fine = vnoise(w * 2.7);
      // Two copies of the photo, blended by noise, so no repeat shows. It is mirrored to and fro across.
      vec2 rb = R * w, ua = vec2(w.x / 0.961, w.y / 3.1), ub = vec2(rb.x / 1.333, rb.y / 4.3);
      float k = smoothstep(0.35, 0.65, vnoise(w * 0.27));
      vec3 a = mix(texture2D(uA, ua).rgb, texture2D(uA, ub).rgb, k), na = texture2D(uAN, ua).xyz, nb = texture2D(uAN, ub).xyz;
      vec2 sl = mix(slopeOf(na) * vec2(1.0 - 2.0 * mod(floor(ua.x), 2.0), 1.0), (slopeOf(nb) * vec2(1.0 - 2.0 * mod(floor(ub.x), 2.0), 1.0)) * R, k);
      float rg = mix(na.z, nb.z, k), lum = dot(a, vec3(0.333));
      float lat = vRoad.x, lon = vRoad.y, len = vRoad.z, al = abs(lat);
      float fa = fwidth(lat), fo = fwidth(lon), px = max(fwidth(w.x), fwidth(w.y));
      // A quarter more: cobbles of the old town.
      bool cobbled = abs(fract(vKind) - 0.25) < 0.01 && (vKind < 2.0 || vKind > 11.0);
      // Outside the centre: 8 road, 9 motorway, 10 slip road, 11 junction with the distance to its kerb in vRoad.x.
      bool stub = vKind > 3.5 && vKind < 7.0; float kind = floor(stub ? vKind - 4.0 : vKind);
      bool cross_ = (kind > 1.5 && kind < 7.0) || kind > 10.5, fast = kind > 8.5 && kind < 10.5;
      float half_ = kind < 0.5 ? ${n(MEDIAN_HALF + 2 * LANE_W + 0.5)} : kind < 7.0 ? 6.0 : kind < 8.5 ? 4.0 : kind < 9.5 ? 5.35 : 2.9;
      // How far it is to the kerb.
      float edge = kind > 10.5 ? vRoad.x : cross_ ? length(vec2(len, fract(vKind) * 1000.0) - abs(vRoad.xy)) - ${n(CORNER)} : half_ - al;

      // Outside the centre the asphalt is older and paler.
      if (kind > 7.5) {
        vec3 ps, old = landMix(w, dFdx(w), dFdy(w), ${LAND.asphalt}, 3.3, k, ps) * vec3(0.128, 0.126, 0.114);
        a = mix(a, old, 0.6); sl = mix(sl, ps.xy, 0.6); rg = mix(rg, ps.z, 0.6); lum = dot(a, vec3(0.333));
      }
      // Weathered asphalt: stones show pale, the binder between them dark.
      vec3 col = mix(vec3(lum), a, 0.6) * mix(0.5, 0.8, big + 0.3 * mid) * mix(0.92, 1.06, fine);
      float along = 0.0, oil = 0.0;
      if (!cross_) {
        // Tyres polish two strips in every lane; oil darkens the middle, most of all before the lights.
        float lc = kind < 0.5 ? mod(al - ${n(MEDIAN_HALF)}, ${n(LANE_W)}) - ${n(LANE_W / 2)} : kind < 7.0 ? al - 1.75 : kind < 8.5 ? al - 1.95 : kind < 9.5 ? (lat > -0.75 ? lat - 1.05 : lat + 2.55) : lat;
        along = exp(-pow((abs(lc) - 0.8) / 0.33, 2.0)) * (0.7 + 0.5 * vnoise(vec2(lat * 1.7, lon * 0.06)));
        float wait_ = stub || fast ? 0.0 : smoothstep(34.0, 6.0, lat > 0.0 ? len - lon : lon);
        oil = exp(-pow(lc / 0.42, 2.0)) * (0.25 + 0.75 * wait_) * smoothstep(0.25, 0.7, vnoise(vec2(lat * 2.0, lon * 0.35)) * 0.6 + mid * 0.7);
        // Seams where the machine laid one strip beside the next.
        float seam = kind < 0.5 ? band(al, ${n(MEDIAN_HALF + LANE_W + 0.16)}, 0.008, fa) : band(lat, 0.17, 0.008, fa);
        col *= 1.0 - 0.45 * seam;
      } else {
        // Turning cars leave a smooth dark field in the middle of a junction.
        along = 0.5 * smoothstep(1.0, 8.0, edge) * (0.5 + 0.7 * big);
        oil = 0.2 * smoothstep(3.0, 9.0, edge) * smoothstep(0.15, 0.95, mid + 0.15 * fine);
      }
      col *= (1.0 - 0.13 * along) * (1.0 - 0.34 * oil);
      rg -= 0.17 * along + 0.16 * oil;
      // Repairs: patches of newer, darker asphalt with a sealed edge.
      vec2 pc = floor(w / 13.0), pf = fract(w / 13.0) * 13.0;
      vec3 ph = hash23(pc);
      if (ph.x > 0.45) {
        bool trench = ph.x > 0.86;
        vec2 hs = trench ? (ph.y > 0.5 ? vec2(0.45, 5.4) : vec2(5.4, 0.45)) : vec2(0.7 + 1.5 * ph.y, 0.6 + 1.9 * ph.z);
        vec2 dd = hs - abs(pf - (trench ? vec2(6.5) : 3.4 + 6.0 * ph.yz)) + 0.02 * (vnoise(w * 6.0) - 0.5);
        float e = min(dd.x, dd.y), in_ = smoothstep(-px, px, e);
        col = mix(col, col * (ph.z > 0.5 ? 0.66 : 1.22) * vec3(0.98, 1.0, 1.03), in_);
        float tar = band(e, 0.0, 0.035, px) * (0.55 + 0.45 * fine);
        col = mix(col, vec3(0.012), tar * 0.85); rg = mix(rg, 0.42, tar); sl *= 1.0 - 0.8 * tar;
      }
      // Cracks run roughly along or across the road. Old ones are filled with tar.
      vec2 rq = cross_ ? w : vec2(lat, lon); float ps = cross_ ? 5.0 : fast ? 77.0 : floor(len * 3.0 + 0.5) + step(0.5, kind) * 40.0, part = floor(lon / 31.0) * 7.0;
      vec2 rl = vec2(rq.y - (floor(rq.y / 31.0) + 0.5) * 31.0, rq.x); rl.x *= 0.42;
      float cw = max(px * 0.45, 1e-4), age = smoothstep(0.3, 0.62, fbm(w * 0.045 + 40.0));
      float cd = min(crack(rq, 9.7, ps, 0.5), crack(rl, 3.3, ps + part + 3.0, 0.34)), hw = 0.011 + 0.012 * fine;
      float fill = clamp((hw - cd) / cw + 0.5, 0.0, 1.0) * min(1.0, 2.0 * hw / cw) * step(0.2, age);
      col = mix(col, vec3(0.014), 0.82 * fill); rg = mix(rg, 0.4, fill); sl *= 1.0 - 0.7 * fill;
      float td = min(crack(rq, 4.3, ps + 11.0, 0.42), crack(rl, 1.9, ps + part + 17.0, 0.4));
      col *= 1.0 - 0.62 * clamp((0.0032 - td) / cw + 0.5, 0.0, 1.0) * min(1.0, 0.0064 / cw) * age;

      if (cobbled) {
        vec3 st, k = photoOf(w, 7.0, 0.55, st);
        col = vec3(0.2, 0.19, 0.175) * k * mix(0.62, 1.05, big + 0.4 * mid) * (1.0 - 0.16 * along) * (1.0 - 0.25 * oil);
        sl = st.xy * vec2(1.0, -1.0) * 0.9; rg = clamp(st.z - 0.12 * along, 0.35, 1.0);
      }

      // --- paint
      float paint = 0.0, yellow = 0.0;
      if (fast) {
        if (kind < 9.5) {
          // Lines between the lanes and at both edges; the left one is broken where slip roads join.
          float cut = clamp((1.0 - abs(mod(lon, 4.0) - 2.0)) / max(fo, 1e-3) + 0.5, 0.0, 1.0);
          paint = band(lat, -0.75, 0.075, fa) * clamp((1.5 - abs(mod(lon, 9.0) - 4.5)) / max(fo, 1e-3) + 0.5, 0.0, 1.0);
          paint = max(paint, max(band(lat, 2.95, 0.1, fa) * mix(1.0, cut, step(0.5, len)), band(lat, -4.45, 0.1, fa)));
        } else {
          paint = band(al, 2.25, 0.08, fa);
          paint = max(paint, band(len - lon, ${n(STOP_LINE - 0.2)}, 0.2, fo) * step(al, 2.25));
        }
        col *= 0.88;
      } else if (!cross_) {
        float a0 = stub ? 1e3 : lon, a1 = stub ? 1e3 : len - lon, ends = min(a0, a1);
        float toEnd = lat > 0.0 ? a1 : a0, body = smoothstep(${n(STOP_LINE)} - 0.05, ${n(STOP_LINE)} + 0.05, ends);
        if (kind < 0.5) {
          float dash = clamp((1.0 - abs(mod(lon, 6.0) - 3.0)) / max(fo, 1e-3) + 0.5, 0.0, 1.0);
          paint = band(al, ${n(MEDIAN_HALF + LANE_W)}, 0.06, fa) * mix(dash, 1.0, smoothstep(24.0, 23.9, ends)) * body;
          paint = max(paint, band(al, ${n(MEDIAN_HALF + 0.14)}, 0.06, fa) * body);
          yellow = max(band(edge, 0.52, 0.045, fa), band(edge, 0.7, 0.045, fa)) * step(1.0, ends);
          // Arrows before the lights: the outer lane may also turn left, the inner one right.
          bool outer = al > ${n(MEDIAN_HALF + LANE_W)};
          vec2 ap = vec2((al - (outer ? ${n(MEDIAN_HALF + 1.5 * LANE_W)} : ${n(MEDIAN_HALF + 0.5 * LANE_W)})), 17.4 - toEnd);
          if (ap.y > -0.2 && ap.y < 4.6) paint = max(paint, clamp(-arrow(ap, outer ? 1.0 : -1.0) / max(max(fa, fo), 1e-3) + 0.5, 0.0, 1.0));
        } else {
          float dash = clamp((1.5 - abs(mod(lon, 6.0) - 3.0)) / max(fo, 1e-3) + 0.5, 0.0, 1.0);
          paint = (cobbled ? 0.0 : 1.0) * band(al, 0.0, 0.06, fa) * mix(dash, 1.0, smoothstep(20.0, 19.9, ends)) * body;
          // Parking bays.
          float inBay = step(${n(BAYS.from)}, ends) * step(kind, 7.0), bl = mod(ends - ${n(BAYS.from)}, ${n(BAYS.len)});
          paint = max(paint, band(al, 3.55, 0.05, fa) * inBay * step(abs(bl - ${n(BAYS.len / 2)}), 2.9));
          paint = max(paint, band(min(bl, ${n(BAYS.len)} - bl), 0.0, 0.05, fo) * inBay * step(3.5, al) * step(0.36, edge));
          yellow = band(edge, 0.52, 0.045, fa) * step(1.0, ends) * (1.0 - inBay) * step(kind, 7.0);
        }
        // Stop lines, only on the side that drives towards the junction (left-hand traffic).
        float lane = step(kind < 0.5 ? ${n(MEDIAN_HALF + 0.2)} : 0.12, al) * step(0.5, edge);
        paint = max(paint, band(toEnd, ${n(STOP_LINE - 0.2)}, 0.2, fo) * lane);
        // Zebra crossings.
        float zebra = clamp((0.27 - abs(mod(lat + 0.5, 1.08) - 0.54)) / max(fa, 1e-3) + 0.5, 0.0, 1.0);
        zebra = mix(zebra, 0.5, smoothstep(0.3, 0.9, fa));
        paint = max(paint, zebra * smoothstep(${n(CROSSING.from)} - fo, ${n(CROSSING.from)} + fo, ends) * smoothstep(${n(CROSSING.to)} + fo, ${n(CROSSING.to)} - fo, ends) * step(0.4, edge));
      }
      // Paint wears off the tops of the stones first, and fastest under the tyres.
      float worn = smoothstep(0.3, 0.62, fbm(w * 2.6) + 0.55 * (1.0 - lum / 0.32) + 0.22 - 0.2 * along - 0.12 * oil);
      float pk = max(paint, yellow) * mix(0.32, 0.96, worn);
      vec3 ink = mix(vec3(0.66, 0.66, 0.63), vec3(0.62, 0.4, 0.045), step(paint, yellow - 0.01));
      col = mix(col, ink * (0.74 + 0.3 * mid) * (1.0 - 0.22 * along) * mix(0.9, 1.0, fine), pk);
      rg = mix(rg, 0.58, pk); sl *= 1.0 - 0.45 * pk;

      // Concrete gutter with drains; dirt gathers along the kerb.
      float gut = fast ? 0.0 : clamp((0.3 - edge) / max(px, 1e-4) + 0.5, 0.0, 1.0);
      float dirt = (fast ? 0.3 : 1.0) * exp(-max(edge, 0.0) * 1.9) * (0.35 + 0.9 * fbm(w * 0.8));
      if (gut > 0.0) {
        float run = cross_ ? w.x + w.y : lon;
        vec3 gc = vec3(0.3, 0.295, 0.28) * (0.62 + 0.55 * fbm(w * 1.9)) * (1.0 - 0.5 * band(mod(run, 3.0), 1.5, 0.007, fo));
        float dl = mod(lon, 31.0) - 11.0;
        if (!cross_ && abs(dl) < 0.32) {
          float bars = smoothstep(0.35, 0.65, abs(fract(dl / 0.055) - 0.5) * 2.0);
          gc = abs(dl) > 0.27 || edge > 0.26 ? vec3(0.05) : mix(vec3(0.004), vec3(0.075, 0.07, 0.065), mix(bars, 0.5, smoothstep(0.02, 0.05, fo)));
          rg = 0.5;
        }
        col = mix(col, gc, gut); rg = mix(rg, 0.85, gut * 0.8); sl *= 1.0 - 0.6 * gut;
        col *= 1.0 - 0.5 * band(edge, 0.3, 0.008, px);
      }
      col = mix(col, vec3(0.06, 0.052, 0.042), clamp(dirt * 0.62, 0.0, 0.75));
      rg = mix(rg, 0.95, clamp(dirt, 0.0, 1.0));

      // Covers over the pipes.
      vec2 mc = floor(w / 23.0); vec3 mh = hash23(mc + 5.0);
      vec2 md = (fract(w / 23.0) - (0.2 + 0.6 * mh.xy)) * 23.0;
      float mr = length(md);
      if (mh.z > 0.45 && mr < 0.62 && edge > 1.0) {
        float in_ = smoothstep(0.42 + px, 0.42 - px, mr), rim = band(mr, 0.375, 0.012, px);
        vec2 cell = abs(fract(md * 11.0) - 0.5);
        float stud = smoothstep(0.32, 0.26, max(cell.x, cell.y)) * smoothstep(0.02, 0.008, px) * step(mr, 0.35);
        col = mix(col * (1.0 - 0.35 * smoothstep(0.62, 0.45, mr)), mix(vec3(0.05, 0.047, 0.044), vec3(0.11, 0.105, 0.1), stud) * (1.0 - 0.7 * rim), in_);
        rg = mix(rg, 0.46, in_); metal = 0.6 * in_; sl = mix(sl, (fract(md * 11.0) - 0.5) * stud * 0.6, in_);
      }
      color = col;
      float nk = smoothstep(0.06, 0.006, px);
      // Asphalt is never quite level, so its dull shine is uneven.
      sl = sl * nk + (vec2(vnoise(w * 0.7), vnoise(w * 0.7 + 31.0)) - 0.5) * 0.02;
      rough = clamp(rg + 0.06 * (1.0 - nk), 0.3, 1.0);
      N = normalize(G + vec3(sl.x, 0.0, sl.y));
      occ = 1.0 - (fast ? 0.0 : 0.45) * exp(-max(edge, 0.0) * 9.0);
    }`,
  });
}

function pavingMaterial(t: GroundTextures): THREE.ShaderMaterial {
  return lit({
    key: 'paving',
    wet: true,
    vertexColors: true,
    uniforms: { uA: { value: t.paving.c }, uAN: { value: t.paving.n } },
    fragmentPars: `uniform sampler2D uA, uAN; ${BAND}`,
    surface: /* glsl */ `
    {
      vec2 w = vWPos.xz, u = w / 2.8; float px = max(fwidth(w.x), fwidth(w.y));
      vec3 a = texture2D(uA, u).rgb, nm = texture2D(uAN, u).xyz;
      float big = fbm(w * 0.09), mid = fbm(w * 0.7);
      color = a * (0.62 + 0.5 * big) * mix(vec3(1.0), vec3(0.93, 0.95, 1.0), big);
      // Old stains, and chewing gum trodden flat.
      color *= 1.0 - 0.28 * smoothstep(0.52, 0.72, mid);
      vec2 gc = floor(w / 0.55); vec3 gh = hash23(gc);
      float gum = smoothstep(0.024 + px, 0.018, length(w - (gc + 0.2 + 0.6 * gh.xy) * 0.55)) * step(0.66, gh.z) * smoothstep(0.03, 0.01, px);
      color *= 1.0 - 0.42 * gum;
      rough = clamp(nm.z + 0.05, 0.4, 1.0);
      vec2 sl = slopeOf(nm);
      if (vTint.b < 0.9) {
        // Raised studs that people who cannot see feel with their feet at a crossing.
        vec2 c = fract(w / 0.0667) - 0.5, tile = fract(w / 0.4);
        float r = length(c), stud = smoothstep(0.36, 0.26, r), show = smoothstep(0.02, 0.006, px);
        color = vTint * (0.75 + 0.35 * mid) * (1.0 - 0.45 * max(band(tile.x, 0.0, 0.012, px / 0.4), band(tile.y, 0.0, 0.012, px / 0.4)));
        color *= mix(1.0, 0.9 + 0.2 * stud, show);
        sl = c / max(r, 1e-3) * smoothstep(0.2, 0.3, r) * smoothstep(0.4, 0.33, r) * 0.9 * show;
        rough = 0.8;
      }
      float nk = smoothstep(0.05, 0.006, px);
      N = normalize(G + vec3(sl.x * nk, 0.0, sl.y * nk));
    }`,
  });
}

function grassMaterial(t: GroundTextures): THREE.ShaderMaterial {
  return lit({
    key: 'grass',
    uniforms: { uA: { value: t.grass.c }, uAN: { value: t.grass.n } },
    fragmentPars: `uniform sampler2D uA, uAN; ${BAND}`,
    surface: /* glsl */ `
    {
      vec2 w = vWPos.xz; const mat2 R = mat2(0.8, -0.6, 0.6, 0.8);
      float k = smoothstep(0.35, 0.65, vnoise(w * 0.3)), big = fbm(w * 0.12);
      vec3 a = mix(texture2D(uA, w / 2.1).rgb, texture2D(uA, R * w / 3.0).rgb, k), nm = mix(texture2D(uAN, w / 2.1).xyz, texture2D(uAN, R * w / 3.0).xyz, k);
      color = mix(vec3(dot(a, vec3(0.333))), a, 0.8) * mix(vec3(0.4, 0.62, 0.3), vec3(0.52, 0.6, 0.34), smoothstep(0.45, 0.7, big)) * (0.42 + 0.48 * big);
      float nk = smoothstep(0.06, 0.008, max(fwidth(w.x), fwidth(w.y)));
      vec2 sl = slopeOf(nm) * nk;
      N = normalize(G + vec3(sl.x, 0.0, sl.y)); rough = 0.95; f0 = vec3(0.018);
    }`,
  });
}
