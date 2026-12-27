import type * as THREE from 'three';
import { layered } from '../core/pictures.ts';

// Photos of rock, snow, forest floor, earth, meadow, sand and old asphalt, in layers of one texture (made by
// `tools/ground.mjs`).

export interface GroundPhotos {
  /** Colours, and slope with roughness in blue. */
  c: THREE.Texture;
  n: THREE.Texture;
}
/** The layers. */
export const LAND = { cliff: 0, alp: 1, snow: 2, floor: 3, earth: 4, heath: 5, sand: 6, asphalt: 7 } as const;
/** Mean colours as `tools/ground.mjs` prints them. */
const MEAN = [[0.213, 0.092, 0.034], [0.083, 0.078, 0.014], [0.379, 0.379, 0.389], [0.294, 0.25, 0.121], [0.241, 0.201, 0.148], [0.171, 0.123, 0.029], [0.227, 0.174, 0.11], [0.24, 0.225, 0.212]] as const;
const byte = (v: number): number => Math.round(255 * (1.055 * Math.pow(v, 1 / 2.4) - 0.055));

export const loadGround = (anisotropy: number): GroundPhotos => ({
  c: layered('ground_c.webp', MEAN.map(([r, g, b]) => [byte(r), byte(g), byte(b)] as const), true, anisotropy),
  n: layered('ground_n.webp', MEAN.map(() => [128, 128, 215] as const), false, anisotropy),
});
export const groundUniforms = (g: GroundPhotos): Record<string, { value: unknown }> => ({ uLand: { value: g.c }, uLandN: { value: g.n } });

/**
 * `landOf` gives a colour around 1 to multiply a tone with, and the slope with the roughness. `at` is in metres, `dx`
 * and `dy` say how far one pixel of the screen goes, `size` how many metres a photo shows. Set `landFine` to false
 * where the slope is not used: that saves half the work.
 */
export const LAND_PHOTOS = /* glsl */ `
uniform highp sampler2DArray uLand, uLandN;
bool landFine = true;
const vec3 LAND_MEAN[8] = vec3[8](${MEAN.map((v) => `vec3(${v.join()})`).join()});
vec3 landOf(vec2 at, vec2 dx, vec2 dy, int layer, float size, out vec3 slope){
  vec3 p = vec3(at / size, float(layer));
  vec3 n = landFine ? textureGrad(uLandN, p, dx / size, dy / size).rgb : vec3(0.5, 0.5, 0.85);
  slope = vec3((n.xy * 2.0 - 1.0) * vec2(1.0, -1.0), n.z);
  return min(textureGrad(uLand, p, dx / size, dy / size).rgb / LAND_MEAN[layer], vec3(3.0));
}
// The same from two copies that noise blends (k), so no repeat shows.
vec3 landMix(vec2 at, vec2 dx, vec2 dy, int layer, float size, float k, out vec3 slope){
  const mat2 T = mat2(0.8, -0.6, 0.6, 0.8);
  vec3 sa, sb;
  vec3 a = landOf(at, dx, dy, layer, size, sa), b = landOf(T * at, T * dx, T * dy, layer, size * 1.37, sb);
  slope = mix(sa, vec3(sb.xy * T, sb.z), k);
  return mix(a, b, k);
}
`;
