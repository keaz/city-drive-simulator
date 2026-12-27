/** Even noise from 0 to 1, the same on every visit. */
export const NOISE_SEED = 17;

const cell = (i: number, j: number, seed: number): number => {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
export function noise(x: number, z: number, seed: number): number {
  const [i, j] = [Math.floor(x), Math.floor(z)];
  const s = (v: number): number => v * v * (3 - 2 * v);
  const [u, v] = [s(x - i), s(z - j)];
  const a = cell(i, j, seed) * (1 - u) + cell(i + 1, j, seed) * u;
  const b = cell(i, j + 1, seed) * (1 - u) + cell(i + 1, j + 1, seed) * u;
  return a * (1 - v) + b * v;
}
