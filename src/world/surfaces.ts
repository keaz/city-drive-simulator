import type * as THREE from 'three';
import { layered } from '../core/pictures.ts';

// Photos of bricks, stone, plaster, roof tiles and cobbles, in layers of one texture (made by `tools/surfaces.mjs`).

export interface Surfaces {
  /** Colours, and slope with roughness in blue. */
  c: THREE.Texture;
  n: THREE.Texture;
}
/** Mean colours as `tools/surfaces.mjs` prints them, and how many metres a photo shows. */
const MEAN = [[0.155, 0.1, 0.083], [0.435, 0.193, 0.102], [0.45, 0.35, 0.247], [0.407, 0.366, 0.351], [0.273, 0.247, 0.2], [0.312, 0.086, 0.027], [0.194, 0.201, 0.199], [0.282, 0.23, 0.151]] as const;
const SIZE = [1, 3, 3, 2, 1.4, 2.5, 1.5, 1.7];
const byte = (v: number): number => Math.round(255 * (1.055 * Math.pow(v, 1 / 2.4) - 0.055));

export const loadSurfaces = (anisotropy: number): Surfaces => ({
  c: layered('walls_c.webp', MEAN.map(([r, g, b]) => [byte(r), byte(g), byte(b)] as const), true, anisotropy),
  n: layered('walls_n.webp', MEAN.map(() => [128, 128, 215] as const), false, anisotropy),
});

/** `photoOf` gives a colour around 1 to multiply paint with, and the slope with the roughness. `at` is in metres, right and up. */
export const PHOTOS = /* glsl */ `
uniform highp sampler2DArray uLayers, uLayersN;
const float SIZE[8] = float[8](${SIZE.map((v) => v.toFixed(2)).join()});
const vec3 MEAN[8] = vec3[8](${MEAN.map((v) => `vec3(${v.join()})`).join()});
vec3 photoOf(vec2 at, float layer, float hue, out vec3 slope){
  int i = int(layer + 0.5); vec3 p = vec3(at.x / SIZE[i], -at.y / SIZE[i], layer);
  vec3 k = texture(uLayers, p).rgb / MEAN[i], n = texture(uLayersN, p).rgb;
  slope = vec3(n.xy * 2.0 - 1.0, n.z);
  return min(mix(vec3(dot(k, vec3(0.3333))), k, hue), vec3(2.6));
}
`;
