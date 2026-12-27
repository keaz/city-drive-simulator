// Puts the photos of walls, roofs and cobbles (Poly Haven, CC0) into two tall pictures, one square below the other: colours, and
// slope with roughness in blue. The game cuts them into layers again (`src/world/surfaces.ts`).
//
//   node tools/surfaces.mjs <folder with one folder per photo: Diffuse.jpg, nor_gl.jpg, arm.jpg>
import sharp from 'sharp';

const NAMES = ['red_brick_03', 'brick_wall_006', 'sandstone_blocks_05', 'painted_plaster_wall', 'white_plaster_02', 'clay_roof_tiles_02', 'grey_roof_tiles_02', 'cobblestone_floor_04'];
const S = 1024;
const from = process.argv[2];
const raw = (name, file) => sharp(`${from}/${name}/${file}.jpg`).removeAlpha().toColourspace('srgb').resize(S, S).raw().toBuffer();
const [colour, slope] = [Buffer.alloc(S * S * 3 * NAMES.length), Buffer.alloc(S * S * 3 * NAMES.length)];
const linear = (v) => (v <= 10.3 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
await Promise.all(
  NAMES.map(async (name, i) => {
    const [c, n, arm] = await Promise.all(['Diffuse', 'nor_gl', 'arm'].map((f) => raw(name, f)));
    const at = i * S * S * 3;
    c.copy(colour, at);
    const mean = [0, 0, 0];
    for (let k = 0; k < c.length; k += 3) {
      slope[at + k] = n[k];
      slope[at + k + 1] = n[k + 1];
      slope[at + k + 2] = arm[k + 1];
      for (let j = 0; j < 3; j++) mean[j] += linear(c[k + j]);
    }
    console.log(i, name, 'mean', mean.map((v) => (v / S / S).toFixed(3)).join(', '));
  }),
);
const save = (data, file, options) => sharp(data, { raw: { width: S, height: S * NAMES.length, channels: 3 } }).webp(options).toFile(`public/assets/${file}`);
const made = await Promise.all([save(colour, 'walls_c.webp', { quality: 66 }), save(slope, 'walls_n.webp', { quality: 58 })]);
console.log(made.map((m) => `${Math.round(m.size / 1024)} kB`).join(', '));
