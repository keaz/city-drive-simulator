import * as THREE from 'three';
import { enhance } from '../core/materials.ts';
import type { ColliderMap } from './colliders.ts';
import { GeoBuilder, inset, rectOutline } from './geometry.ts';
import { CORNER, CROSSING, KERB_H, LANE_W, MEDIAN_HALF, STOP_LINE, type CityLayout, type Road } from './layout.ts';

export interface GroundTextures {
  asphalt: THREE.Texture;
  asphaltN: THREE.Texture;
  asphaltR: THREE.Texture;
  paving: THREE.Texture;
  pavingN: THREE.Texture;
  pavingR: THREE.Texture;
  grass: THREE.Texture;
  grassN: THREE.Texture;
}

/** How far roads run on beyond the last junction, up to the barriers. */
export const STUB = 70;

export function buildRoads(c: CityLayout, tex: GroundTextures, colliders: ColliderMap): THREE.Group {
  const group = new THREE.Group();
  const g = new GeoBuilder();
  // aRoad: metres left of the middle, metres along the piece, its length, and its kind.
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
    piece(a.pos - a.half - CORNER - STUB, a.pos - a.half - CORNER, kind + 4);
    piece(b.pos + b.half + CORNER, b.pos + b.half + CORNER + STUB, kind + 4);
  };
  for (const r of c.xRoads) run(r, c.zRoads);
  for (const r of c.zRoads) run(r, c.xRoads);
  for (const a of c.xRoads)
    for (const b of c.zRoads) {
      const hx = a.half + CORNER;
      const hz = b.half + CORNER;
      patch(a.pos - hx, b.pos - hz, a.pos + hx, b.pos + hz, (x, z) => [x - a.pos, z - b.pos, hx, 2]);
    }
  const road = new THREE.Mesh(g.build(), roadMaterial(tex));
  road.receiveShadow = true;
  group.add(road);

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
    stone(0.62);
    kerb.skirt(edge, -0.02, KERB_H);
    kerb.ring(edge, inner, KERB_H);
    walk.cap(inner, KERB_H);
    if (b.use === 'park') {
      const lawn = rectOutline(x0 + b.walk.x0, z0 + b.walk.z0, x1 - b.walk.x1, z1 - b.walk.z1, 3);
      stone(0.5);
      kerb.skirt(lawn, KERB_H, KERB_H + 0.12);
      kerb.ring(lawn, inset(lawn, 0.2), KERB_H + 0.12);
      green.cap(inset(lawn, 0.2), KERB_H + 0.1);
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
      stone(0.6);
      kerb.skirt(o, -0.02, KERB_H + 0.03);
      const n = inset(o, 0.26);
      kerb.ring(o, n, KERB_H + 0.03);
      green.cap(n, KERB_H + 0.02);
    });
  };
  for (const r of c.xRoads) island(r, c.zRoads);
  for (const r of c.zRoads) island(r, c.xRoads);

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
    for (const z of [c.bounds.z0 - CORNER - 14, c.bounds.z1 + CORNER + 14]) block(r.pos, z, 'x', r.half);
  for (const r of c.zRoads)
    for (const x of [c.bounds.x0 - CORNER - 14, c.bounds.x1 + CORNER + 14]) block(x, r.pos, 'z', r.half);

  const add = (b: GeoBuilder, m: THREE.Material, cast = false): void => {
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    group.add(mesh);
  };
  add(walk, pavingMaterial(tex));
  add(kerb, enhance(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), {
    key: 'kerb',
    surface: `diffuseColor.rgb *= 0.72 + 0.4 * fbm(vWPos.xz * 1.7 + vWPos.y) ;
      float jt = min(abs(fract(vWPos.x) - 0.5), abs(fract(vWPos.z) - 0.5));
      diffuseColor.rgb *= 1.0 - 0.25 * smoothstep(0.012, 0.004, abs(jt - 0.0));`,
    occlusion: '0.75',
  }), true);
  add(green, grassMaterial(tex));

  // Dark ground under everything, so no gap ever shows the sky.
  const base = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2),
    enhance(new THREE.MeshStandardMaterial({ color: 0x55585a, roughness: 0.95 }), { key: 'plain' }),
  );
  base.position.y = -0.06;
  group.add(base);
  return group;
}

function roadMaterial(t: GroundTextures): THREE.MeshStandardMaterial {
  const n = (v: number): string => v.toFixed(3);
  return enhance(new THREE.MeshStandardMaterial({ roughness: 1 }), {
    key: 'road',
    uniforms: { uA: { value: t.asphalt }, uAN: { value: t.asphaltN }, uAR: { value: t.asphaltR } },
    vertexPars: 'attribute vec4 aRoad; varying vec3 vRoad; flat varying float vKind;',
    vertexMain: 'vRoad = aRoad.xyz; vKind = aRoad.w;',
    fragmentPars: /* glsl */ `
      varying vec3 vRoad; flat varying float vKind;
      uniform sampler2D uA, uAN, uAR;
      // The photo has long cracks. Only the sound part of it is used, mirrored to and fro; z tells which way round.
      vec3 sound(vec2 uv){ float m = mod(uv.x / 0.31, 2.0); return vec3(0.17 + 0.31 * (1.0 - abs(m - 1.0)), uv.y, m < 1.0 ? 1.0 : -1.0); }
      float band(float v, float c, float hw, float f){ return clamp((hw - abs(v - c)) / max(f, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, 2.0 * hw / max(f, 1e-4)); }`,
    surface: /* glsl */ `
    {
      vec2 w = vWPos.xz;
      float big = fbm(w * 0.035), mid = fbm(w * 0.4);
      // Two copies of the texture, blended by noise, so no repeat shows.
      vec2 ua = w / 3.1, ub = mat2(0.8, -0.6, 0.6, 0.8) * w / 4.3;
      float k = smoothstep(0.35, 0.65, vnoise(w * 0.27));
      vec2 ax = dFdx(ua), ay = dFdy(ua), bx = dFdx(ub), by = dFdy(ub);
      vec3 sa = sound(ua), sb = sound(ub);
      vec3 a = mix(textureGrad(uA, sa.xy, ax, ay).rgb, textureGrad(uA, sb.xy, bx, by).rgb, k);
      vec3 nm = mix((textureGrad(uAN, sa.xy, ax, ay).xyz * 2.0 - 1.0) * vec3(sa.z, 1.0, 1.0),
                    (textureGrad(uAN, sb.xy, bx, by).xyz * 2.0 - 1.0) * vec3(sb.z, 1.0, 1.0), k);
      float rg = mix(textureGrad(uAR, sa.xy, ax, ay).g, textureGrad(uAR, sb.xy, bx, by).g, k);
      float lat = vRoad.x, lon = vRoad.y, len = vRoad.z, al = abs(lat);
      float fa = fwidth(lat), fo = fwidth(lon);
      bool stub = vKind > 3.5; float kind = stub ? vKind - 4.0 : vKind;
      bool cross_ = kind > 1.5;

      vec3 col = a * mix(0.55, 0.86, big + 0.25 * mid);
      // Tyres polish two strips in every lane; oil darkens the middle.
      if (!cross_) {
        float lc = kind < 0.5 ? mod(al - ${n(MEDIAN_HALF)}, ${n(LANE_W)}) - ${n(LANE_W / 2)} : al - 1.75;
        float tr = exp(-pow((abs(lc) - 0.82) / 0.3, 2.0));
        col *= 1.0 - 0.12 * tr - 0.14 * exp(-pow(lc / 0.4, 2.0)) * (0.4 + big);
        rg -= 0.13 * tr;
      }
      // Repairs: darker patches with a sealed edge.
      vec2 pc = floor(w / 11.0), pf = fract(w / 11.0) * 11.0;
      vec3 ph = hash23(pc);
      if (ph.x > 0.62) {
        vec2 c0 = 2.5 + 6.0 * ph.yz, hs = vec2(0.7 + 1.6 * ph.y, 0.6 + 1.9 * ph.z);
        vec2 dd = hs - abs(pf - c0);
        float e = min(dd.x, dd.y);
        col *= 1.0 - 0.24 * smoothstep(0.0, 0.03, e);
        col *= 1.0 - 0.5 * smoothstep(0.05, 0.0, abs(e - 0.02));
      }
      // Cracks.
      float cr = abs(vnoise(w * 0.55 + 3.0 * vnoise(w * 1.3)) - 0.5);
      col *= 1.0 - 0.34 * smoothstep(0.008, 0.001, cr) * smoothstep(0.78, 0.9, big + 0.2);

      // --- paint
      float paint = 0.0; float yellow = 0.0;
      if (!cross_) {
        float half_ = kind < 0.5 ? ${n(MEDIAN_HALF + 2 * LANE_W + 0.5)} : 6.0;
        float a0 = stub ? 1e3 : lon, a1 = stub ? 1e3 : len - lon;
        float ends = min(a0, a1);
        float body = smoothstep(${n(STOP_LINE)} - 0.05, ${n(STOP_LINE)} + 0.05, ends);
        if (kind < 0.5) {
          float dash = clamp((1.0 - abs(mod(lon, 6.0) - 3.0)) / max(fo, 1e-3) + 0.5, 0.0, 1.0);
          paint = band(al, ${n(MEDIAN_HALF + LANE_W)}, 0.06, fa) * mix(dash, 1.0, smoothstep(24.0, 23.9, ends)) * body;
          paint = max(paint, band(al, ${n(MEDIAN_HALF + 0.14)}, 0.06, fa) * body);
          yellow = max(band(al, half_ - 0.22, 0.05, fa), band(al, half_ - 0.42, 0.05, fa)) * step(1.0, ends);
        } else {
          float dash = clamp((1.5 - abs(mod(lon, 6.0) - 3.0)) / max(fo, 1e-3) + 0.5, 0.0, 1.0);
          paint = band(al, 0.0, 0.06, fa) * mix(dash, 1.0, smoothstep(20.0, 19.9, ends)) * body;
          // Parking bays.
          float inBay = step(${n(9)}, ends);
          float bl = mod(ends - 9.0, 6.2);
          paint = max(paint, band(al, 3.55, 0.05, fa) * inBay * step(abs(bl - 3.1), 2.9));
          paint = max(paint, band(min(bl, 6.2 - bl), 0.0, 0.05, fo) * inBay * step(3.5, al));
          yellow = band(al, half_ - 0.22, 0.05, fa) * step(1.0, ends) * (1.0 - inBay);
        }
        // Stop lines, only on the side that drives towards the junction (left-hand traffic).
        float lane = step(kind < 0.5 ? ${n(MEDIAN_HALF + 0.2)} : 0.12, al) * step(al, half_ - 0.5);
        paint = max(paint, band(lat > 0.0 ? a1 : a0, ${n(STOP_LINE - 0.2)}, 0.2, fo) * lane);
        // Zebra crossings.
        float zebra = clamp((0.27 - abs(mod(lat + 0.5, 1.08) - 0.54)) / max(fa, 1e-3) + 0.5, 0.0, 1.0);
        zebra = mix(zebra, 0.5, smoothstep(0.3, 0.9, fa));
        paint = max(paint, zebra * step(${n(CROSSING.from)}, ends) * step(ends, ${n(CROSSING.to)}) * step(al, half_ - 0.35));
      }
      float worn = smoothstep(0.28, 0.5, fbm(w * 3.3) + 0.35 * (a.r / 0.3) - 0.12);
      float pk = max(paint, yellow) * mix(0.55, 0.96, worn);
      vec3 pc3 = mix(vec3(0.72,0.72,0.69), vec3(0.7,0.47,0.06), step(paint, yellow - 0.01));
      col = mix(col, pc3 * (0.8 + 0.25 * mid), pk);
      rg = mix(rg, 0.55, pk);

      // Manhole covers.
      vec2 mc = floor(w / 23.0); vec3 mh = hash23(mc + 5.0);
      vec2 md = (fract(w / 23.0) - (0.2 + 0.6 * mh.xy)) * 23.0;
      float mr = length(md);
      if (mh.z > 0.45 && mr < 0.42) {
        float ring = smoothstep(0.02, 0.0, abs(mr - 0.36));
        float grid = step(0.35, abs(fract(md.x * 9.0) - 0.5) + abs(fract(md.y * 9.0) - 0.5));
        col = mix(vec3(0.075), vec3(0.03), max(ring, 0.6 * grid)) * (mr > 0.4 ? 0.4 : 1.0);
        rg = 0.45; metalnessFactor = 0.7;
      }
      diffuseColor.rgb = col;
      roughnessFactor = clamp(rg, 0.3, 1.0);
      float nk = smoothstep(0.05, 0.008, fa + fo) * (1.0 - 0.6 * pk);
      vec3 nW = normalize(vec3(nm.x * nk, 1.0, -nm.y * nk));
      normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
    }`,
    occlusion: '0.82',
  });
}

function pavingMaterial(t: GroundTextures): THREE.MeshStandardMaterial {
  return enhance(new THREE.MeshStandardMaterial({ roughness: 1 }), {
    key: 'paving',
    uniforms: { uA: { value: t.paving }, uAN: { value: t.pavingN }, uAR: { value: t.pavingR } },
    fragmentPars: 'uniform sampler2D uA, uAN, uAR;',
    surface: /* glsl */ `
    {
      vec2 w = vWPos.xz, u = w / 2.8;
      vec3 a = texture2D(uA, u).rgb;
      vec3 nm = texture2D(uAN, u).xyz * 2.0 - 1.0;
      float big = fbm(w * 0.09), spots = smoothstep(0.62, 0.7, vnoise(w * 3.1));
      diffuseColor.rgb = a * (0.72 + 0.5 * big) * (1.0 - 0.18 * spots);
      roughnessFactor = clamp(texture2D(uAR, u).g, 0.35, 1.0);
      float nk = smoothstep(0.05, 0.008, fwidth(w.x) + fwidth(w.y));
      normal = normalize((viewMatrix * vec4(normalize(vec3(nm.x * nk, 1.0, -nm.y * nk)), 0.0)).xyz);
    }`,
    occlusion: '0.7',
  });
}

function grassMaterial(t: GroundTextures): THREE.MeshStandardMaterial {
  return enhance(new THREE.MeshStandardMaterial({ roughness: 0.95 }), {
    key: 'grass',
    uniforms: { uA: { value: t.grass }, uAN: { value: t.grassN } },
    fragmentPars: 'uniform sampler2D uA, uAN;',
    surface: /* glsl */ `
    {
      vec2 w = vWPos.xz;
      float k = smoothstep(0.35, 0.65, vnoise(w * 0.3));
      vec3 a = mix(texture2D(uA, w / 2.1).rgb, texture2D(uA, mat2(0.8,-0.6,0.6,0.8) * w / 3.0).rgb, k);
      vec3 nm = texture2D(uAN, w / 2.1).xyz * 2.0 - 1.0;
      diffuseColor.rgb = a * vec3(0.55, 0.92, 0.42) * (0.65 + 0.7 * fbm(w * 0.12));
      float nk = smoothstep(0.06, 0.01, fwidth(w.x) + fwidth(w.y));
      normal = normalize((viewMatrix * vec4(normalize(vec3(nm.x * nk, 1.0, -nm.y * nk)), 0.0)).xyz);
    }`,
    occlusion: '0.8',
  });
}
