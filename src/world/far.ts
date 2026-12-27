import * as THREE from 'three';
import { lit } from '../core/lit.ts';
import { groundUniforms, LAND, LAND_PHOTOS, type GroundPhotos } from './ground.ts';
import { EDGE, hills } from './land.ts';
import { noise, NOISE_SEED } from './noise.ts';

// Mountains behind the land. Nobody drives there: they close the view to the west, north and south,
// where the land would end at a bare edge. To the east lies the sea.

/** How far out the mountains reach, and the size of one square of their mesh, m. */
const OUT = 3240;
const STEP = 60;
/** Hides the seam: the mountains begin a little inside the land, below it. */
const LAP = 120;

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Ridges: noise folded at its middle, in three sizes. */
function ridges(x: number, z: number): number {
  let [sum, size, weight] = [0, 760, 1];
  for (let i = 0; i < 3; i++) {
    const n = 1 - Math.abs(2 * noise(x / size + i * 11.3, z / size - i * 7.1, NOISE_SEED + 21 + i) - 1);
    sum += weight * n * n;
    size *= 0.42;
    weight *= 0.42;
  }
  return sum / 1.6;
}

export function mountainHeight(x: number, z: number): number {
  const out = Math.max(Math.abs(x), Math.abs(z)) - EDGE;
  const land = smooth(1000, 640, x);
  const rise = smooth(60, 950, out) * smooth(OUT - EDGE + 40, OUT - EDGE - 500, out) * land;
  // Far out and towards the sea the ground sinks below the water.
  const sink = smooth(OUT - EDGE - 300, OUT - EDGE, out) + (1 - land);
  return hills(x, z) + rise * (90 + 610 * ridges(x, z)) - 70 * Math.min(1, sink) - (out < 0 ? 5 : 0);
}

export function buildMountains(photos: GroundPhotos): THREE.Mesh {
  const n = Math.round((OUT * 2) / STEP);
  const pos: number[] = [];
  const idx: number[] = [];
  const at = new Map<number, number>();
  const point = (i: number, j: number): number => {
    const k = j * (n + 1) + i;
    let v = at.get(k);
    if (v === undefined) {
      const [x, z] = [i * STEP - OUT, j * STEP - OUT];
      at.set(k, (v = pos.length / 3));
      pos.push(x, mountainHeight(x, z), z);
    }
    return v;
  };
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [x, z] = [(i + 0.5) * STEP - OUT, (j + 0.5) * STEP - OUT];
      if (Math.max(Math.abs(x), Math.abs(z)) < EDGE - LAP) continue;
      const [a, b, c, d] = [point(i, j), point(i + 1, j), point(i, j + 1), point(i + 1, j + 1)];
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(
    g,
    lit({
      key: 'mountains',
      uniforms: groundUniforms(photos),
      fragmentPars: LAND_PHOTOS,
      surface: /* glsl */ `
      {
        vec2 w = vWPos.xz; float h = vWPos.y, big = fbm(w * 0.0035), mid = fbm(w * 0.022), fine = fbm(w * 0.11);
        // Ridges and gullies that the coarse shape cannot hold: they turn the light, and rock and snow follow them.
        float up = smoothstep(90.0, 300.0, h), n0 = fbm(w * 0.013), m0 = fbm(w * 0.047 + 5.0);
        vec2 tilt = (vec2(fbm((w + vec2(6.0, 0.0)) * 0.013), fbm((w + vec2(0.0, 6.0)) * 0.013)) - n0) * 5.5 + (vec2(fbm((w + vec2(2.0, 0.0)) * 0.047 + 5.0), fbm((w + vec2(0.0, 2.0)) * 0.047 + 5.0)) - m0) * 4.0;
        N = normalize(G + vec3(-tilt.x, 0.0, -tilt.y) * up);
        float slope = 1.0 - mix(G.y, N.y, 0.6);
        // Woods below, meadows above them, rock where it is steep, snow on top.
        vec3 woods = vec3(0.035, 0.07, 0.03) * (0.6 + 0.8 * mid) * (0.75 + 0.5 * fine);
        // Photos of stony meadow, of rock (hung on the face, at two sizes) and of snow give each its grain.
        vec3 ps, pr, pq; vec2 dx = dFdx(w), dy = dFdy(w);
        vec2 face = abs(G.x) > abs(G.z) ? vec2(vWPos.z, vWPos.y) : vec2(vWPos.x, vWPos.y), fx = dFdx(face), fy = dFdy(face);
        vec3 alp = vec3(0.17, 0.2, 0.09) * (0.7 + 0.6 * mid) * landOf(w, dx, dy, ${LAND.alp}, 38.0, ps);
        vec3 stone = landOf(face, fx, fy, ${LAND.cliff}, 46.0, pr) * landOf(face * vec2(1.0, 1.3) + 31.0, fx, fy * 1.3, ${LAND.cliff}, 170.0, pq);
        vec3 rock = vec3(0.21, 0.2, 0.19) * (0.6 + 0.5 * mid) * mix(vec3(dot(stone, vec3(0.333))), stone, 0.35);
        float meadow = smoothstep(210.0, 330.0, h + 110.0 * (big - 0.5)), bare = smoothstep(0.18, 0.42, slope + 0.25 * (mid - 0.5) - 0.12 * (pr.z - 0.6)) * smoothstep(150.0, 300.0, h);
        color = mix(mix(woods, alp, meadow), rock, bare);
        float snow = smoothstep(430.0, 500.0, h + 120.0 * (big - 0.5) + 60.0 * (mid - 0.5)) * smoothstep(0.62, 0.3, slope);
        vec3 white = vec3(0.8, 0.83, 0.88) * (0.8 + 0.2 * landOf(w, dx, dy, ${LAND.snow}, 60.0, pq));
        color = mix(color, white, snow);
        // The grain of the rock also turns the light.
        vec3 along = abs(G.x) > abs(G.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        N = normalize(N + (along * pr.x + vec3(0.0, 1.0, 0.0) * pr.y) * 0.7 * bare * (1.0 - snow) + vec3(ps.x, 0.0, ps.y) * 0.4 * meadow * (1.0 - bare) * (1.0 - snow));
        rough = mix(0.95, 0.55, snow); f0 = vec3(0.02);
      }`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}
