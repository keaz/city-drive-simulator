import { NOISE_SEED, noise } from './noise.ts';

// The shape of the land outside the centre, before roads are built into it. x grows to the east, z to the south.

/** Height of river and sea, m. The centre lies at 0. */
export const WATER = -3.4;
/** Half the side of the square that has any ground at all. */
export const EDGE = 1500;

const smooth = (a: number, b: number, v: number): number => {
  const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
/** The middle of the river. */
export const riverAt = (x: number): number => 645 + 26 * Math.sin(x / 260) + (x < -600 ? (x + 600) * 0.06 : 0);
export const RIVER = 60;
/** Where the beach meets the sea. */
export const shoreAt = (z: number): number => 925 + 16 * Math.sin(z / 150) + 9 * Math.sin(z / 57);

const HILLS: readonly (readonly [x: number, z: number, radius: number, height: number])[] = [
  [-830, -680, 400, 50],
  [-930, -330, 230, 9],
  [-760, 330, 260, 9],
  [-360, -800, 230, 9],
  [330, -800, 200, 6],
  [-440, 890, 250, 17],
  [620, -790, 230, 15],
];

/** Height without river and sea. */
export function hills(x: number, z: number): number {
  let h = 0;
  for (const [cx, cz, r, top] of HILLS) {
    const d = ((x - cx) ** 2 + (z - cz) ** 2) / (r * r);
    if (d < 1) h += top * (1 - d) ** 2;
  }
  // Beyond the motorway the land rises and hides where the world ends.
  const out = Math.max(-x - 1150, -z - 1050, z - 1260);
  const land = smooth(1000, 700, x);
  if (land === 0) return h;
  if (out > 0) h += smooth(0, 330, out) * (46 + 60 * noise(x / 210, z / 210, NOISE_SEED)) * land;
  const away = smooth(600, 780, Math.max(Math.abs(x), Math.abs(z)));
  return away === 0 ? h : h + away * 2.4 * (noise(x / 90, z / 90, 3) - 0.5) * land;
}

/** Height of the bare land, with the beds of river and sea. */
export function bare(x: number, z: number): number {
  let h = hills(x, z);
  const bank = Math.abs(z - riverAt(x)) - RIVER;
  h += (-9 - h) * smooth(14, -8, bank);
  const sea = x - shoreAt(z);
  if (sea > -90) {
    // A flat beach, then steadily deeper.
    const beach = sea < 0 ? 0.4 + (WATER - 0.4) * ((sea + 90) / 90) ** 1.6 : WATER - Math.min(9, sea * 0.07);
    h += (Math.min(h, beach) - h) * smooth(-90, -60, sea);
  }
  // The island that carries the slip roads of the eastern junction.
  const island = Math.hypot((x - 1078) / 95, (z + 3) / 270);
  const pier = Math.max(island, 0);
  if (pier < 1.25) h = Math.max(h, 1.4 - 9 * smooth(0.86, 1.25, pier));
  const dam = Math.abs(z + 2.7);
  if (x > 840 && x < 1080 && dam < 34) h = Math.max(h, 1.2 - 9 * smooth(12, 34, dam));
  return h;
}
